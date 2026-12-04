import { describe, it, expect } from "vitest";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { commitWrites, nodeFs, type WriteFs } from "./commit-writes.ts";

// The restore logic is covered in import-benchmark-data.test.ts, where
// commitWrites started. These cover the folders it now creates (#1128 I7).

const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  );

describe("commitWrites: folders for new targets (#1128 I7)", () => {
  it("creates a missing folder, then writes into it", async () => {
    const dir = await mkdtemp(join(tmpdir(), "commit-writes-"));
    try {
      const file = join(dir, "new-publisher", "nested", "P.json");
      await commitWrites([{ path: file, text: "{}\n" }]);
      expect(await readFile(file, "utf8")).toBe("{}\n");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("on a failed write, restores files and removes the folders it made", async () => {
    const dir = await mkdtemp(join(tmpdir(), "commit-writes-"));
    try {
      const existing = join(dir, "old", "A.json");
      await commitWrites([{ path: existing, text: "old a\n" }]);
      const fresh = join(dir, "new-publisher", "B.json");
      const failing = join(dir, "old", "C.json");
      const io: WriteFs = {
        ...nodeFs,
        writeFile: async (path, text) => {
          if (path === failing) throw new Error("disk full");
          await writeFile(path, text);
        },
      };
      await expect(
        commitWrites(
          [
            { path: existing, text: "new a\n" },
            { path: fresh, text: "b\n" },
            { path: failing, text: "c\n" },
          ],
          io,
        ),
      ).rejects.toThrow(
        "writing failed, and the 3 file(s) touched were restored: Error: disk full",
      );
      expect(await readFile(existing, "utf8")).toBe("old a\n");
      expect(await exists(fresh)).toBe(false);
      expect(await exists(join(dir, "new-publisher"))).toBe(false);
      // A folder that was already there is left alone.
      expect(await exists(join(dir, "old"))).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("names a folder it could not remove", async () => {
    const io: WriteFs = {
      readFile: async () => null,
      writeFile: async () => {
        throw new Error("disk full");
      },
      removeFile: async () => {},
      makeDir: async (path) => [path],
      removeDir: async () => {
        throw new Error("busy");
      },
    };
    await expect(
      commitWrites([{ path: "pub/P.json", text: "{}" }], io),
    ).rejects.toThrow("could NOT restore pub/; check them with git");
  });

  it("still works with a WriteFs that cannot make folders", async () => {
    const files: Record<string, string> = {};
    const io: WriteFs = {
      readFile: async (path) => files[path] ?? null,
      writeFile: async (path, text) => {
        files[path] = text;
      },
      removeFile: async (path) => {
        delete files[path];
      },
    };
    await commitWrites([{ path: "pub/P.json", text: "{}" }], io);
    expect(files).toEqual({ "pub/P.json": "{}" });
  });
});
