import { validateDataCollect } from "./validateData.ts";
import type { FileEntry, ValidationOutcome } from "./validateData.ts";
import type { SchemaObject } from "ajv";

type ImportMetaEnvShim = {
  meta?: {
    env?: {
      DEV?: boolean;
    };
  };
};

type ViteEnv =
  | {
      DEV?: boolean;
    }
  | undefined;

/**
 * Read a Vite-like env if one is present — the browser/preview build, or a test
 * shim. Access to import.meta must not use `typeof import` (keyword), which
 * esbuild rejects, hence the try/catch.
 */
function readViteEnv(): ViteEnv {
  let viteEnv: ViteEnv = undefined;
  try {
    // @ts-expect-error: import.meta is not defined in Node tests
    viteEnv = import.meta?.env;
  } catch {
    // Ignore runtime access failures and fall back to any injected shim below.
  }
  if (viteEnv === undefined) {
    // Fallback to a test shim placed at globalThis.import.meta.env
    viteEnv = (globalThis as typeof globalThis & { import?: ImportMetaEnvShim })
      .import?.meta?.env;
  }
  return viteEnv;
}

/**
 * True only when we are confidently running the Vite dev server.
 *
 * Deliberately conservative: Vite replaces `import.meta.env.DEV` with `false` in
 * production builds, and in Node/vitest there is no `import.meta.env` at all, so
 * both of those read as "not dev". That is the behaviour wanted for gating
 * developer-facing diagnostics — silent in production, and silent under test
 * (where src/test/failOnReactWarnings.ts spies on console.warn).
 */
export function isViteDev(): boolean {
  return !!readViteEnv()?.DEV;
}

/**
 * Core assembly: takes already-parsed entries, validates them, and returns the
 * data of the valid ones. Invalid files are always left out.
 */
export function assembleData<T>(
  entries: FileEntry[],
  schema: object | SchemaObject,
  referencedSchemas: Array<object | SchemaObject> = [],
  opts?: {
    warn?: (msg: string) => void;
    /** Optional structured hook for callers that want to annotate files, etc. */
    onInvalid?: (
      problems: Array<{ name: string; errors: string[]; data?: T[] }>,
    ) => void;
  },
): T[] {
  const onInvalid = opts?.onInvalid;

  const { valid: valid, invalid: invalid }: ValidationOutcome =
    validateDataCollect(entries, schema, referencedSchemas);

  if (invalid.length && opts?.warn) {
    const n = invalid.length;
    opts.warn(
      `[assembleData] ${n} data file${n !== 1 ? "s" : ""} failed the schema: ` +
        `${invalid.map((v) => v.name).join(", ")}. ` +
        "They are left out. " +
        "Run `npm run schema:check` for details.",
    );
    if (onInvalid) onInvalid(invalid);
  }

  return valid.map((v) => v.data).flat();
}
