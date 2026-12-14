// scripts/schema-check-files.ts
import { promises as fs } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type {
  FileEntry,
  ValidationProblem,
} from "../src/utils/validateData.ts";
import { validateFilesBySchema } from "../src/utils/validateData.ts";
import { decideIncludeInvalid } from "../src/utils/loadData.ts";
import pathwayMetadataV2 from "../src/schema/pathwayMetadata.v2.json" with { type: "json" };
import pathwayTimeseriesV2 from "../src/schema/pathwayTimeseries.v2.json" with { type: "json" };
import { commonSchemas } from "../src/schema/common/index.ts";
import type { PathwayMetadataV2 } from "../src/types/pathwayMetadata.v2.d.ts";
import type { PathwayTimeseriesV2 } from "../src/types/pathwayTimeseries.v2.d.ts";
import {
  PATHWAY_METADATA_V2_ID,
  validateScopedEntries,
} from "../src/utils/validateScopes.ts";
import {
  PATHWAY_TIMESERIES_V2_ID,
  validateTimeseries,
} from "../src/utils/validateTimeseries.ts";

export async function run(dir: string) {
  async function getJsonFilesRecursive(base: string): Promise<string[]> {
    const dirents = await fs.readdir(base, { withFileTypes: true });
    const files: string[] = [];
    for (const d of dirents) {
      const full = join(base, d.name);
      if (d.isDirectory()) {
        files.push(...(await getJsonFilesRecursive(full)));
      } else if (d.isFile() && d.name.endsWith(".json")) {
        files.push(full);
      }
    }
    return files;
  }

  const jsonFiles = await getJsonFilesRecursive(dir);
  console.log(`Checking ${jsonFiles.length} JSON file(s) under ${dir}`);

  // A file that does not parse is reported like any other problem, so one
  // run lists every broken file instead of stopping at the first with a stack
  // trace. It is fatal in every mode: see shouldFail.
  const entries: FileEntry[] = [];
  const unparseable: CheckProblem[] = [];
  for (const file of jsonFiles) {
    const raw = await fs.readFile(file, "utf8");
    try {
      entries.push({ name: file, data: JSON.parse(raw) as unknown });
    } catch (e) {
      unparseable.push({
        name: file,
        errors: [`not valid JSON: ${(e as Error).message}`],
        unparseable: true,
      });
    }
  }

  // Only the current document schemas route files. A file whose $schema names
  // anything else -- a retired v1 schema, or a shared fragment, which is loaded
  // only so $refs resolve -- is marked `unroutable`; see shouldFail for why that
  // is always fatal.
  const { valid, invalid } = validateFilesBySchema(
    entries,
    [pathwayMetadataV2, pathwayTimeseriesV2],
    commonSchemas,
  );

  // Second pass over the AJV-valid v2 documents for the cross-field scope
  // constraint draft-07 cannot express — see src/utils/validateScopes.ts. A
  // document that fails here is reported exactly like a schema failure, so a
  // mistyped region label breaks the build instead of silently matching nothing.
  const scopeProblems = valid
    .filter((r) => r.schemaId === PATHWAY_METADATA_V2_ID)
    .map((r) => ({
      name: r.name,
      errors: validateScopedEntries(r.data as PathwayMetadataV2),
    }))
    .filter((p) => p.errors.length > 0);

  // Timeseries rows name a geography, sector and segments that must match the
  // pathway's metadata, which lives in other files -- see
  // src/utils/validateTimeseries.ts. Schema-invalid metadata counts too: in
  // lenient mode the app still shows that pathway, so its timeseries is judged
  // on its own rows. (In strict mode the metadata file fails the check anyway.)
  const metadataScopeById = new Map(
    [...valid, ...invalid]
      .map((r) => r.data)
      .filter(
        (data): data is PathwayMetadataV2 =>
          isRecord(data) &&
          data.$schema === PATHWAY_METADATA_V2_ID &&
          typeof data.id === "string",
      )
      .map((doc) => [
        doc.id,
        { geography: doc.geography, sectors: doc.sectors },
      ]),
  );
  const timeseriesProblems = valid
    .filter((r) => r.schemaId === PATHWAY_TIMESERIES_V2_ID)
    .map((r) => ({
      name: r.name,
      errors: validateTimeseries(
        r.data as PathwayTimeseriesV2,
        metadataScopeById,
      ),
    }))
    .filter((p) => p.errors.length > 0);

  const crossFileProblems = [...scopeProblems, ...timeseriesProblems];
  const badNames = new Set(crossFileProblems.map((p) => p.name));
  const problems: CheckProblem[] = [
    ...unparseable,
    ...[...invalid, ...crossFileProblems].map((p) => ({
      ...p,
      timeseries: isTimeseriesProblem(p, timeseriesProblems),
    })),
  ];
  return {
    dir,
    validCount: valid.filter((r) => !badNames.has(r.name)).length,
    invalid: problems,
    unroutableCount: problems.filter((p) => p.unroutable).length,
    timeseriesCount: problems.filter((p) => p.timeseries).length,
    unparseableCount: unparseable.length,
  };
}

/**
 * A problem with one file. `timeseries` marks an invalid timeseries file and
 * `unparseable` a file that is not JSON at all; like an unroutable one, both
 * fail the check in every mode: see shouldFail.
 */
export type CheckProblem = ValidationProblem & {
  timeseries?: boolean;
  unparseable?: boolean;
};

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isTimeseriesProblem(
  p: ValidationProblem,
  timeseriesProblems: readonly { name: string }[],
): boolean {
  if (p.unroutable) return false;
  if (timeseriesProblems.some((t) => t.name === p.name)) return true;
  return isRecord(p.data) && p.data.$schema === PATHWAY_TIMESERIES_V2_ID;
}

/**
 * Whether the check fails.
 *
 * Schema errors fail only in strict mode. CI runs strict for PRs into `main`
 * (#1161) and for PRs and pushes to `production` and `next` (#449), and lenient
 * everywhere else. node-build_release.yml sets VITE_INCLUDE_INVALID for every
 * PR except those to `production` and `next`, so a PR to `main` that fails here
 * still gets a preview showing the invalid pathway (#1117). The kinds of file
 * below get nothing from leniency, so they fail in every mode:
 *
 * - A file no schema accepts. The app loads only documents on the current
 *   schemas, so it can never be shown, valid or not.
 * - An invalid timeseries file. Nothing filters timeseries by validity:
 *   scripts/build-timeseries-files.ts publishes every one, so an invalid file
 *   would either go out as it is -- to production too -- or stop the build
 *   with a stack trace (#1118). Leniency would only hide which.
 * - A file that is not valid JSON. Vite cannot import it, so it breaks the
 *   app build outright, and build:timeseries stops on it too (#1121).
 */
export function shouldFail(opts: {
  strict: boolean;
  invalid: number;
  unroutable: number;
  timeseries: number;
  unparseable: number;
}): boolean {
  return (
    opts.unroutable > 0 ||
    opts.timeseries > 0 ||
    opts.unparseable > 0 ||
    (opts.strict && opts.invalid > 0)
  );
}

async function main() {
  const args = process.argv.slice(2);
  const dirs = args.length ? args : ["src/data"]; // default if none provided
  const strict = !decideIncludeInvalid();
  const inCI =
    String(process.env.GITHUB_ACTIONS || "").toLowerCase() === "true";
  const level = String(
    process.env.VALIDATION_ANNOTATION_LEVEL || "warning",
  ).toLowerCase(); // "warning" | "notice"
  const annotate = level === "notice" ? "notice" : "warning";

  let totalValid = 0;
  let totalInvalid = 0;
  let totalUnroutable = 0;
  let totalTimeseries = 0;
  let totalUnparseable = 0;
  let filesWithIssues = 0;

  const results = await Promise.all(dirs.map(run));

  // Emit human summary + GH annotations (without failing yet)
  for (const r of results) {
    totalValid += r.validCount;
    totalInvalid += r.invalid.length;
    totalUnroutable += r.unroutableCount;
    totalTimeseries += r.timeseriesCount;
    totalUnparseable += r.unparseableCount;

    if (r.invalid.length === 0) {
      console.log(`✔ ${r.dir}: OK (${r.validCount} items)`);
      continue;
    }

    console.error(
      `✖ ${r.dir}: ${r.invalid.length} schema-invalid file(s) found:`,
    );
    filesWithIssues += r.invalid.length;

    for (const p of r.invalid) {
      // Emit up to N errors per file as GH annotations.
      // `p.name` already carries the directory — getJsonFilesRecursive builds it
      // with join(base, d.name) — so re-prepending r.dir produced paths like
      // "src/data/src/data/foo.json" and the annotations pointed nowhere. Latent
      // until now because it only shows when a file actually fails.
      const file = p.name;
      const errs = p.errors.slice(0, 50);
      // Always an error: see shouldFail.
      const level =
        p.unroutable || p.timeseries || p.unparseable ? "error" : annotate;
      for (const e of errs) {
        console.log(`::${level} file=${file}::${e}`);
      }
      if (p.errors.length > errs.length) {
        console.log(
          `::notice file=${file}::…and ${
            p.errors.length - errs.length
          } more error(s)`,
        );
      }
    }
  }

  // Final summary
  console.log(
    `\nSummary: ${totalValid} valid item(s), ${totalInvalid} invalid file(s) across ${dirs.length} director${
      dirs.length === 1 ? "y" : "ies"
    }.`,
  );

  // Write a small Markdown summary for the job page
  if (inCI && process.env.GITHUB_STEP_SUMMARY) {
    const summary = [
      `### Schema validation summary`,
      ``,
      `| Metric | Value |`,
      `| :-- | --: |`,
      `| Directories checked | ${dirs.length} |`,
      `| Valid items | ${totalValid} |`,
      `| Files with issues | ${filesWithIssues} |`,
      `| Files no schema accepts (always fatal) | ${totalUnroutable} |`,
      `| Invalid timeseries files (always fatal) | ${totalTimeseries} |`,
      `| Files that are not valid JSON (always fatal) | ${totalUnparseable} |`,
      `| Annotation level | ${annotate.toUpperCase()} |`,
      ``,
      filesWithIssues > 0
        ? `_See per-file annotations above in the Logs tab._`
        : `All good ✅`,
      ``,
    ].join("\n");
    await fs.appendFile(
      process.env.GITHUB_STEP_SUMMARY,
      `${summary}\n`,
      "utf8",
    );
  }

  if (totalUnroutable > 0) {
    console.error(
      `✖ ${totalUnroutable} file(s) have a $schema no schema accepts. The app never loads these, so this fails the check even when invalid data is allowed.`,
    );
  }

  if (totalTimeseries > 0) {
    console.error(
      `✖ ${totalTimeseries} timeseries file(s) are invalid. The build publishes every timeseries file, valid or not, so this fails the check even when invalid data is allowed.`,
    );
  }

  if (totalUnparseable > 0) {
    console.error(
      `✖ ${totalUnparseable} file(s) are not valid JSON. The app build cannot import them, so this fails the check even when invalid data is allowed.`,
    );
  }

  if (
    shouldFail({
      strict,
      invalid: totalInvalid,
      unroutable: totalUnroutable,
      timeseries: totalTimeseries,
      unparseable: totalUnparseable,
    })
  ) {
    process.exit(1);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => {
    console.error(String(e?.stack || e));
    process.exit(1);
  });
}
