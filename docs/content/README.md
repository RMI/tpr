# Content guides

These guides are for the content team: how to add and update what the Transition Pathways Repository (TPR) shows, mostly with Claude's help and without a developer. They're written for people without a coding background. The words in **bold** are explained in the [glossary](#glossary) below.

**New here?** Start with [setting up your computer](setup.md). You do that once.

## Which guide do I need?

| I want to…                                                 | Guide                                                       | Developer needed?                                      |
| ---------------------------------------------------------- | ----------------------------------------------------------- | ------------------------------------------------------ |
| add a new pathway, or change the description of a live one | [Adding or updating a pathway description](add-pathway.md)  | No                                                     |
| add the new edition of a publication the site already has  | [A new edition of a publication](new-edition.md)            | No for the description; usually yes for benchmark data |
| add a pathway from a publisher the site doesn't list yet   | [A new publisher](new-publisher.md)                         | No                                                     |
| add or refresh the numbers behind a pathway's charts       | [Adding or updating benchmark data](add-benchmark-data.md)  | Only for a source not read yet                         |
| cover a new country or region                              | [A new region or country](add-region.md)                    | Only for a new search-filter region                    |
| cover a new sector                                         | [A new sector](add-sector.md)                               | Yes                                                    |
| change text on the website                                 | [Updating site text](update-site-text.md)                   | Only outside the coverage text                         |
| ask for something only a developer can do                  | [Requesting a change from a developer](request-a-change.md) | That's what it's for                                   |

## How a change gets onto the site

Pathway descriptions and benchmark data take the same route, whoever makes the change:

1. **Prepare it** in the workbook (pathway descriptions) or the preparation repository (benchmark data).
2. **Import it** with Claude. The import checks everything and writes nothing if there's a single problem. Claude explains each problem and where to fix it.
3. **Open a pull request.** Claude does this for you. The pull request gets its own preview site after a few minutes.
4. **Check the preview**, and tick the box in the pull request.
5. **Get an approval** from another content team member or a developer. GitHub doesn't count an approval from the person who made the last change.
6. **Merge it.** The change shows on the [development site](https://proud-glacier-0f640931e-main.westus2.2.azurestaticapps.net/) within a few minutes, and on the live site with the next release.

A problem is always fixed at its source, the workbook or the preparation repository, never in the pathway or benchmark files themselves: the next import would overwrite a fix made there.

**Two changes edit a file directly** instead of going through an import. They still take steps 3 to 6: a pull request, the preview, an approval and the merge.

- **A new publisher:** Claude adds it to the publisher list during the pathway import ([A new publisher](new-publisher.md)).
- **The coverage text:** you edit `src/content/coverage.json` on GitHub ([Updating site text](update-site-text.md)).

## Glossary

- **Benchmark data:** the numbers behind a pathway's charts and its data download, e.g. installed solar capacity in Southeast Asia, year by year. Optional for a pathway. Also called timeseries.
- **Branch:** a separate copy of the site's files where a change is made, so it doesn't affect the live site until it's merged. Claude creates one for each change.
- **Checks:** tests that run automatically on every pull request. A pull request can't be merged while one fails. "Run JSON validator" is the one that checks the data.
- **Code owners:** the people who may approve a change to a given part of the site. The content team owns the data files, the publisher list, the coverage text and these guides; developers own the code.
- **Cookbook:** the classification rules that say which values a pathway description may use and how to choose them.
- **Dry run:** an import that only checks and reports, and writes nothing. Claude always runs one first.
- **Import:** the step that turns the workbook, or the preparation's output, into the files the website reads.
- **Import column:** the column on the workbook's metadata tab that says what the import does with a pathway: **New** (add it), **Update** (change the live one), **No change** (live, untouched) or **Not yet** (still being written).
- **Merge:** accepting a pull request, so its change becomes part of the site.
- **Pathway description:** who published a pathway, which sectors and regions it covers, its key features, drivers and dependencies, and what data it offers. Also called metadata. Every pathway needs one.
- **Pathway ID:** a pathway's short, permanent name, e.g. `IEA-STEPS-2025`. It's part of the pathway page's web address, so it never changes once the pathway is live.
- **Preparation repository:** a separate project, `RMI/tpr_benchmark_data_preparation`, that turns the source publications into benchmark data.
- **Preview site:** a private copy of the website with a pull request's change in it. The link appears on the pull request.
- **Publication:** the report or dataset pathways come from, e.g. the World Energy Outlook 2025. One publication usually has several pathways. Its details are written once, on the workbook's Publications tab.
- **Publisher list:** the publishers the site knows, in `src/schema/common/publisher.v1.json`. A pathway's publisher must be on it, spelled exactly the same.
- **Pull request:** a proposed change to the site, which someone reviews before it's merged.
- **Release:** when developers publish the merged changes to the live site.
- **Skill:** a set of steps Claude follows for a task, started by typing its name, e.g. `/add-pathway-description`.
- **Workbook:** the shared Excel file `pathway_data_prepared.xlsx` on SharePoint, where pathway descriptions are written.

## The skills

Open the `tpr` folder in the Claude app's Code tab and type the skill's name:

- `/content-setup`: checks that your computer is ready.
- `/add-pathway-description`: brings pathway descriptions from the workbook into the site.
- `/add-benchmark-data`: runs the preparation and brings benchmark data into the site.
- `/request-developer-change`: fills in a request for the developers.

Claude asks before running most commands and waits for you to confirm before importing or opening a pull request. If something looks unexpected, say no and ask a developer.
