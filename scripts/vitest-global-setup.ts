// Vitest globalSetup: runs once in the main process, before any test worker.
//
// src/data/index.gen.ts is generated from the timeseries files and git-ignored,
// so a fresh clone has none. Generating it here covers every way tests start:
// `npm test`, `npx vitest`, and the editor's runner. Tests don't read
// public/data, so skip the dataset copies and CSVs that build and dev write.
import { buildTimeseriesFiles } from "./build-timeseries-files.ts";

export default async function setup(): Promise<void> {
  const { errors } = await buildTimeseriesFiles({ publicData: false });
  if (errors.length) {
    throw new Error(
      `build:timeseries found ${errors.length} problem(s); nothing was indexed:\n${errors.join("\n")}`,
    );
  }
}
