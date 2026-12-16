# Transition Pathways Repository (TPR)

|                   |                                                                                                                                                         Production |                                                                                                                             Development (`main`) |
| ----------------- | -----------------------------------------------------------------------------------------------------------------------------------------------------------------: | -----------------------------------------------------------------------------------------------------------------------------------------------: |
| **Link**          |                                                                                            **[Production](https://proud-glacier-0f640931e.2.azurestaticapps.net)** |                                                           **[Development](https://proud-glacier-0f640931e-main.westus2.2.azurestaticapps.net/)** |
| **`node` checks** | [![Node Package Checks](https://github.com/RMI/tpr/actions/workflows/node.yml/badge.svg?branch=production)](https://github.com/RMI/tpr/actions/workflows/node.yml) | [![Node Package Checks](https://github.com/RMI/tpr/actions/workflows/node.yml/badge.svg)](https://github.com/RMI/tpr/actions/workflows/node.yml) |

## Running the application

1. Clone the Repo

```sh
git clone https://github.com/RMI/tpr
cd tpr
```

2. Create an `.env` file to store the desired frontend port

```sh
cp env.example .env
```

3. Run the service

```sh
npm run dev
```

## Deployments

The application is deployed using Azure Static Web Apps:

- **Production**: [View Production Site](https://proud-glacier-0f640931e.2.azurestaticapps.net/)  
  _Deployed automatically when changes are merged to the `production` branch_

- **Development**: [View Development Site](https://proud-glacier-0f640931e-main.westus2.2.azurestaticapps.net/)  
  _Reflects the current state of the `main` branch_

Pull requests automatically deploy to preview environments with URLs provided in the PR comments.

## Adding or updating pathways

Each pathway on the site has two parts:

1. **A description** (the "metadata"): who published it, which sectors and regions it covers, its key features, drivers, dependencies and what data it offers. Every pathway needs one.
2. **Benchmark data** (the "timeseries"): the numbers behind the charts and the download, for example installed solar capacity in Southeast Asia, year by year. This part is optional.

**The description always comes first.** Benchmark data may only use the region names its pathway's description lists, so a new pathway, or a new region, has to be in the description before its data can be added.

**Content team:** step-by-step guides for every common task, with a glossary, are in [docs/content](docs/content/README.md).

Neither part is edited by hand. Data people fill in a shared workbook or run a preparation script, and a developer brings the result into this repository with an import script that checks the data and prints a report of every problem it finds. Every change then goes through a pull request, which builds a preview of the site (the link appears in the pull request) so the new pathway can be checked before it goes live.

### Adding or updating a pathway description

**Who:** someone who knows the publication fills in the workbook. A developer does the import, or the content team with Claude Code. Claude runs the import and opens the pull request (step 3 and the start of step 4), with a review of the result. The person sets the Import cells (step 2) and merges the pull request. See [docs/content/add-pathway.md](docs/content/add-pathway.md).

1. **Fill in the workbook.** Descriptions are written in the shared workbook `pathway_data_prepared.xlsx` (on RMI's SharePoint; ask the TPR data team for access). The classification cookbook says which values are allowed and how to choose them. For a new pathway, work through the tabs in this order, because each tab's dropdowns read from the tabs before it:
   1. **Publisher.** Check that the publisher is on the **Lists** tab, which is hidden (right-click any tab → Unhide) and holds the site's list of publishers. If it isn't, first check that it isn't another spelling of one that is, such as "IEA" for "International Energy Agency". Then add its full name to the Lists tab, and its full and short name to `src/schema/common/publisher.v1.json` in the pull request that adds the pathway. The content team can approve that file.
   2. **Publications tab.** One row per publication, shared by all its pathways. Required: the title, the publisher (from the dropdown), the year and at least one link. Optional: short title, subtitle, month, day, city, authors (separated by semicolons), DOI, ISSN, licence and up to four links.
   3. **Metadata tab.** One row per pathway. Give it a new Pathway ID (see step 2), set Import to "Not yet" while it is being written, and pick its publication from the dropdown. The other columns follow the cookbook.
   4. **Key features, core drivers, dependencies and data availability tabs.** The pathway's rows, each with its Pathway ID in column A: pick it from the dropdown in the first row, then fill down.

   **Pasting a classification from tpr-tpc** works too. Paste each of its sheets into the matching tab, starting at the "Name of Publisher" column (column C on the metadata tab, column B on the others) and leaving out its `_Justification` columns, so that every value lands under the header of the same name. On the metadata tab, paste only up to "Metric": the workbook has a "Pathway Overview" column next, which the classification doesn't. Data Source and Data license can be pasted after it separately; the import reads neither, and takes the licence from the Publications tab. Then fill in the Pathway ID on every pasted row, and Import on the metadata row. A paste skips the dropdowns, but the import checks every value and names the cell to fix.

   **To change a live pathway,** edit its rows and set Import to "Update".

2. **Say what to import.** Every row starts with the pathway's **Pathway ID**, and the import matches rows by that alone. The metadata sheet's **Import** column says what happens to each pathway:
   - **New** adds it to the site. Give it an ID of capital letters, numbers and hyphens, such as `IEA-STEPS-2025`; a new edition is a new pathway with its own ID. The file is created in the folder that already holds the publisher's pathways. The import stops if the site already has the ID.
   - **Update** rewrites the pathway that has this ID. The import stops if the site has none. An ID never changes once the pathway is live, because it is the pathway page's address.
   - **No change** and **Not yet** rows are left alone: the first for live pathways nobody changed, the second for pathways that aren't ready.

   The workbook is the only source: the name, description and everything else come from it, and the publication details from its **Publications** sheet. So the next import overwrites any change made directly to a pathway file: correct the workbook instead.

   A few metadata columns are not read: **Name of Publisher** and **Year of Publication** (the publisher and year come from the publication's row on the Publications tab), and **Data Source** and **Data License** (the licence comes from the Publications tab too). Keep them for reading if useful, but a change there does not reach the site.

3. **Import.** Run a dry run first. It writes nothing and prints a report of everything it could not take over cleanly, such as a value that isn't allowed or a missing field. Some problems stop the import (for example a data-availability row that is only partly "Not covered"); others are skipped and listed in the report, and listed again at its end under "Not taken from the workbook", so read it all:

   ```bash
   npx ts-node --esm scripts/import-pathway-data.ts --xlsx <path/to/pathway_data_prepared.xlsx> --only <ID,ID,...> --dry-run
   ```

   `--only` takes the Pathway IDs of one publication, separated by commas, and leaves every other row alone, so one pull request holds one publication even while other rows are on "New". It stops on a listed ID whose Import is "No change" or "Not yet". Without `--only`, the import takes every row on "New" or "Update".

   Fix problems in the workbook (not in the files here) and repeat until the report shows nothing you want to fix. Then run the same command without `--dry-run`, followed by:

   ```bash
   npx prettier --write "src/data/**/*.json"
   npm run schema:check
   ```

   The report lists every pathway it will create or update. Check that every pathway you changed is on that list: a row left on "No change" is not imported, and the report does not compare it with the site.

4. **Review and publish.** Open a pull request. Check the pathway on the preview site, then merge. Afterwards, set the imported rows back to "No change" in the workbook.

### Adding or updating benchmark data

**Who:** the benchmark data is prepared in a separate repository, [RMI/tpr_benchmark_data_preparation](https://github.com/RMI/tpr_benchmark_data_preparation) (RMI internal), by someone with access to the raw publication files. A developer does the import, or the content team with Claude Code, which runs all of the steps below: see [docs/content/add-benchmark-data.md](docs/content/add-benchmark-data.md).

1. **Prepare the data.** Run the preparation pipeline as its README describes. It produces two things:
   - `benchmark_data_prepared.xlsx`, a workbook for checking the numbers by eye. Review it before going on.
   - a `tpr_timeseries` folder with one file per dataset, ready to import. A dataset usually belongs to one pathway but can be shared by several.
2. **Import** (a developer, or the content team with Claude Code). Again, a dry run first. This import is stricter: if anything is wrong it writes nothing at all, and it lists every problem in one go:

   ```bash
   npx ts-node --esm scripts/import-benchmark-data.ts --in <path/to/tpr_timeseries> --dry-run
   ```

   The most common problems, and what to do about them:

   | The import says                           | What it means                                                                                    | What to do                                                                                                                                                                                                                                                                           |
   | ----------------------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
   | "… is not a geography pathway … declares" | The data names a region that is not written exactly like any region in the pathway's description | Check the publication. If the data's name is a typo or differs from the publication's wording, fix it in the preparation repository. If the publication really covers that region and the description leaves it out, add it to the description (see above) and re-import that first. |
   | "… is not the id of any pathway"          | The data points to a pathway id that has no description                                          | If the id is mistyped, fix it in the preparation repository. If the pathway is new, add its description first.                                                                                                                                                                       |
   | "… is not a segment of …"                 | A row names a part of the sector that doesn't belong to that sector                              | Fix it in the preparation repository.                                                                                                                                                                                                                                                |

   Once the dry run is clean, run it again without `--dry-run`. It updates existing files and adds new ones next to their pathway's description; it never deletes anything. Then:

   ```bash
   npm run build:timeseries
   npm run schema:check
   ```

   `npm run build:timeseries` checks that the data builds: an unknown sector, metric or technology fails it. What it writes (`src/data/index.gen.ts` and `public/data/`) is git-ignored, so only your data files go in the pull request.

3. **Review and publish.** Open a pull request, check the charts and the data download on the preview site, then merge.

The file formats and every validation rule are described in [`src/data/README.md`](src/data/README.md).

## Development

### Set-Up

This project uses Node.js and npm for dependency management.

To install Node.js, follow the [official installation guide](https://nodejs.org/en/download/).

1. Install Dependencies

```bash
cd tpr
npm install
```

`src/data/index.gen.ts` is generated from the timeseries files and git-ignored. `npm run dev`, `npm run build`, `npm run lint` and `npm test` all generate it first. On a fresh clone, until one of them (or `npm run build:timeseries`) has run, your editor reports the `../data/index.gen` import as missing.

2. Running the Frontend
   You can locally serve the frontend _alone_ with:

```bash
npm run dev
```

The local development service will be accessible at `http://localhost:3000`. It automatically reloads on file changes.

3. Building the application
   To render the site,

```bash
npm run build

# or for a PROD BUILD
VITE_BUILD_MODE=production npm run build
```

Then you can serve the `dist/` directory using your favorite local server.
For example, to use python's server,

```bash
python3 -m http.server 9001 -d ./dist
```

## Contributing

Dependencies are managed using `npm`. To add a new library, run:

```bash
npm install <library> # for runtime dependencies
npm install --save-dev <library> # for development dependencies
```

## Testing

This project uses Vitest for unit testing. To run the tests, use:

```bash
npm run test
```

## Linting and Formatting

This project uses ESLint and Prettier for code consistency:

```bash
# Check code for issues
npm run lint

# Fix linting issues automatically
npm run lint:fix

# Format code with Prettier
npm run format
```

## Releases

This project uses [`semantic-release`](https://semantic-release.gitbook.io/semantic-release) to manage release versions.
See "Releases" on the right of the main GitHub repository page to see the latest released version, or click through to see pre-releases.

### Managing Releases (For developers)

To trigger an update in released version, use [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/) in your normal development process.
Commits with a `feat` prefix (in the commit summary) will cause a bump in the minor version (`x.X.x`), while a `fix`, `build`, `docs`, `perf`, `refactor`, `style`, or `test` prefix will bump the patch version (`x.x.X`).
The commit summary used will appear in the release notes.

The "released" version of the application is updated when the `production` branch is updated, but we can see pre-release versions by updating `main` (updates `x.x.x-dev.y`) or `next` (updates `x.x.x-rc.y`).
When opening a Pull Request, an GitHub workflow will dry-run the release process and comment with a preview of the expected version tag and release notes.

### Note on schemata

At the moment, schemata are for internal use only and are treated as malleable. We do not consider a minor schema change a breaking change for external users at the moment. Removing a schema version (as v2 did with the v1 metadata and timeseries schemata) is a breaking change, and any commit marked breaking (`type!:` or a `BREAKING CHANGE:` footer) bumps the major version, whatever its type. This is subject to change, once the use of the transition pathways repository requires it, e.g. once it has external consumers.

## License

This project is licensed under the [MIT License](LICENSE.txt)
