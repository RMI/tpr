// `npm run check:pathway-ids`: fail if a pathway that is live on
// pathways.rmi.org would lose its address.
//
// "Live" means present on the production branch (origin/production, or the
// ref in PUBLISHED_REF). A pathway that is there must still be one production
// would show -- in src/data and valid against the metadata schema, since
// production builds leave invalid pathways out -- or have a redirect in
// staticwebapp.config.json. New pathways need nothing.
// CI fetches the production branch first; locally, `git fetch origin
// production` does the same.
import { execFileSync } from "node:child_process";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import {
  findRemovedIds,
  pathwayIds,
  redirectedPathwayIds,
  shownPathwayIds,
} from "./removed-pathways.ts";

const PREFIX = "[pathway-ids]";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA_DIR = "src/data";
const PUBLISHED_REF = process.env.PUBLISHED_REF || "origin/production";

function git(args: string[]): string {
  return execFileSync("git", args, {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
}

function parse(name: string, text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // An unparseable file is schema:check's to report.
    console.warn(`${PREFIX} Skipping ${name}: not valid JSON.`);
    return null;
  }
}

try {
  try {
    git(["rev-parse", "--verify", "--quiet", `${PUBLISHED_REF}^{commit}`]);
  } catch {
    console.error(
      `${PREFIX} Can't find ${PUBLISHED_REF}, the list of live pathways. ` +
        "Run `git fetch origin production` and try again.",
    );
    process.exit(2);
  }

  const publishedNames = git([
    "ls-tree",
    "-r",
    "--name-only",
    PUBLISHED_REF,
    "--",
    DATA_DIR,
  ])
    .split("\n")
    .filter((n) => n.endsWith(".json") && !n.endsWith("_timeseries.json"));
  const published = pathwayIds(
    publishedNames.map((name) => ({
      name,
      data: parse(name, git(["show", `${PUBLISHED_REF}:${name}`])),
    })),
  );

  const currentNames = (
    await fs.readdir(path.join(ROOT, DATA_DIR), { recursive: true })
  ).filter((n) => n.endsWith(".json") && !n.endsWith("_timeseries.json"));
  // Published ids are taken as they are: production's files may follow an
  // older schema, so validating them with today's would drop live pathways.
  // Current ids are only those production would show.
  const currentFiles = await Promise.all(
    currentNames.map(async (name) => ({
      name,
      data: parse(
        name,
        await fs.readFile(path.join(ROOT, DATA_DIR, name), "utf8"),
      ),
    })),
  );
  const current = shownPathwayIds(currentFiles);

  const config = JSON.parse(
    await fs.readFile(path.join(ROOT, "staticwebapp.config.json"), "utf8"),
  ) as unknown;
  const removed = findRemovedIds(
    published,
    current,
    redirectedPathwayIds(config),
  );

  if (removed.length === 0) {
    console.info(
      `${PREFIX} All ${published.size} live pathways still have an address.`,
    );
    process.exit(0);
  }

  console.error(
    [
      `${PREFIX} ${removed.length} pathway(s) live on pathways.rmi.org would lose their address:`,
      ...removed.map((id) => `  - ${id}`),
      "",
      "Removing or renaming a pathway breaks its address for bookmarks, links",
      "from other sites and search results. Keep the pathway, or add a",
      'redirect for each one to "routes" in staticwebapp.config.json:',
      `  { "route": "/pathway/${removed[0]}", "redirect": "/pathway/<new-id>", "statusCode": 301 }`,
      "Not sure where it should go? Ask a developer.",
    ].join("\n"),
  );
  process.exit(1);
} catch (e) {
  console.error(`${PREFIX} Fatal:`, e instanceof Error ? e.message : String(e));
  process.exit(1);
}
