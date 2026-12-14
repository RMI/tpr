// `npm run build:timeseries`: build src/data/index.gen.ts and public/data.
//
//   --index-only  write src/data/index.gen.ts only, skipping the dataset
//                 copies, CSVs and public/data/index.json (what lint uses)
//
// The build lives in build-timeseries-files.ts, which has no side effects on
// import. Keeping the CLI in its own file means it always runs, rather than
// relying on a check that this file is the entry point.
import { buildTimeseriesFiles } from "./build-timeseries-files.ts";

const PREFIX = "[timeseries-index]";
const args = process.argv.slice(2);
const unknown = args.filter((a) => a !== "--index-only");
if (unknown.length) {
  console.error(
    `${PREFIX} Unknown argument(s): ${unknown.join(" ")}. Usage: build-timeseries-files.cli.ts [--index-only]`,
  );
  process.exit(2);
}

try {
  const { errors } = await buildTimeseriesFiles({
    publicData: !args.includes("--index-only"),
  });
  if (errors.length) {
    for (const e of errors) console.error(PREFIX, e);
    console.error(
      `${PREFIX} ${errors.length} problem(s); nothing was indexed. Run \`npm run schema:check\` for details.`,
    );
    process.exit(1);
  }
} catch (e) {
  console.error(`${PREFIX} Fatal:`, e instanceof Error ? e.message : String(e));
  process.exit(1);
}
