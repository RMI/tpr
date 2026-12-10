/**
 * All-or-nothing file writes, shared by the import scripts.
 *
 * Moved here from import-benchmark-data.ts so import-pathway-data.ts can use it
 * too (#1128 I7) without an import cycle: the benchmark importer already
 * imports `Report` from the pathway importer.
 */
import { promises as fs } from "node:fs";
import { dirname } from "node:path";

/** The file operations {@link commitWrites} needs; injectable for tests. */
export interface WriteFs {
  readFile(path: string): Promise<string | null>;
  writeFile(path: string, text: string): Promise<void>;
  removeFile(path: string): Promise<void>;
  /**
   * Folder operations, so a target in a folder that does not exist yet can be
   * written. Optional: without them, a missing folder fails the write. One
   * object rather than separate optional methods, so a WriteFs that can make
   * folders can always remove them again on rollback.
   */
  dirs?: {
    exists(path: string): Promise<boolean>;
    /** Create one folder whose parent exists -- never several at once. */
    make(path: string): Promise<void>;
    /** Remove an empty folder `make` created. */
    remove(path: string): Promise<void>;
  };
}

export const nodeFs: WriteFs = {
  readFile: async (path) => {
    try {
      return await fs.readFile(path, "utf8");
    } catch (error) {
      // Only a missing file is "new". Any other failure (an unreadable but
      // writable file, say) must stop the import: without a backup, a
      // rollback would delete the file instead of restoring it.
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  },
  writeFile: (path, text) => fs.writeFile(path, text),
  removeFile: (path) => fs.rm(path, { force: true }),
  dirs: {
    exists: async (path) => {
      try {
        await fs.stat(path);
        return true;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
        throw error;
      }
    },
    // Neither is recursive: `make` creates exactly the folder it is given, so
    // each one is recorded before the next is attempted, and `remove` only
    // ever removes a folder emptied by the rollback, refusing anything else.
    make: (path) => fs.mkdir(path).then(() => undefined),
    remove: (path) => fs.rmdir(path),
  },
};

/**
 * Write every staged file, or none: if any write fails, every file touched so
 * far — including the one whose write failed, which may already be truncated
 * — is restored to what it held before (or removed, if new), any folder made
 * for the import is removed again, and the error is rethrown. This is what
 * makes the import's all-or-nothing promise hold past validation, through to
 * the disk. A restore that itself fails does not stop the others; the error
 * names the files left as they are.
 */
export async function commitWrites(
  staged: readonly { path: string; text: string }[],
  io: WriteFs = nodeFs,
): Promise<void> {
  // Read every backup before writing anything; a read failure aborts here,
  // with nothing touched yet.
  const originals = await Promise.all(
    staged.map(async ({ path }) => ({ path, text: await io.readFile(path) })),
  );
  const touched: number[] = [];
  const madeDirs: string[] = [];
  try {
    // A target in a folder that does not exist yet (a new publisher) used to
    // stop the import with ENOENT after earlier files were written (#1128 I7).
    // Folders are made one level at a time, outermost first, and each is
    // recorded as soon as it exists: if a deeper one then fails, the rollback
    // still removes the ones already made.
    const { dirs } = io;
    if (dirs)
      for (const dir of new Set(staged.map(({ path }) => dirname(path)))) {
        const missing: string[] = [];
        for (let p = dir; !(await dirs.exists(p)); p = dirname(p)) {
          missing.unshift(p);
          if (dirname(p) === p) break;
        }
        for (const p of missing) {
          await dirs.make(p);
          madeDirs.push(p);
        }
      }
    for (const [i, { path, text }] of staged.entries()) {
      touched.push(i); // before the write: a failed write may still have changed the file
      await io.writeFile(path, text);
    }
  } catch (error) {
    const unrestored: string[] = [];
    for (const i of touched.reverse()) {
      const { path, text } = originals[i];
      try {
        if (text === null) await io.removeFile(path);
        else await io.writeFile(path, text);
      } catch {
        unrestored.push(path);
      }
    }
    // Innermost first, so each is empty by the time it is removed.
    for (const dir of madeDirs.reverse()) {
      try {
        await io.dirs?.remove(dir); // always present: only `dirs` made them
      } catch {
        unrestored.push(`${dir}/`);
      }
    }
    const outcome = unrestored.length
      ? `could NOT restore ${unrestored.join(", ")}; check them with git`
      : `the ${touched.length} file(s) touched were restored`;
    throw new Error(`writing failed, and ${outcome}: ${String(error)}`);
  }
}
