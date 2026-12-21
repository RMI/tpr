import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";

/*
 * staticwebapp.config.json serves /assets/* with a year-long, immutable cache
 * (#1123). That is safe only because every file Vite writes there has a
 * content hash in its name, so a changed file gets a new address. Vite copies
 * public/ unchanged, so a file in public/assets/ would be served at /assets/
 * without a hash, and browsers would keep a stale copy for a year (#1222).
 * Put static files in another folder under public/.
 */
describe("hosting config", () => {
  it("has no public/assets folder, whose files would be cached for a year unhashed", () => {
    expect(existsSync("public/assets")).toBe(false);
  });

  it("answers a missing asset, data or schema file with a 404, not the app page (#1122)", () => {
    const config = JSON.parse(
      readFileSync("staticwebapp.config.json", "utf8"),
    ) as { navigationFallback: { exclude: string[] } };
    expect(config.navigationFallback.exclude).toEqual(
      expect.arrayContaining(["/assets/*", "/data/*", "/schema/*"]),
    );
  });
});
