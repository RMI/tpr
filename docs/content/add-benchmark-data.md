# Adding or updating benchmark data

Benchmark data is the numbers behind a pathway's charts and its data download. It is prepared from the source publications by the [preparation repository](https://github.com/RMI/tpr_benchmark_data_preparation), then brought into the site.

**Before you start:** your computer is set up ([setup guide](setup.md)), and the pathway's description is already on the site. Benchmark data can only use the regions its description lists.

**A source the preparation repository doesn't read yet** needs a developer first, because it needs new code. Request it with the "Benchmark data from a new source" issue form.

## With Claude

Open the `tpr` folder in the Claude app's Code tab and type `/add-benchmark-data`. Claude walks you through these steps and explains every problem in plain language. It waits for you to confirm before importing and before opening the pull request. The import and the checks are pre-approved for this repository, so they run without a separate permission prompt. Other commands, such as the preparation run, show one:

1. **Get the latest version** of both repositories and start a new branch for your change.
2. **Run the preparation**, which takes 2–3 minutes. Claude asks permission to run it. If the run finishes without the files to import (because `TPR_REPO_PATH` isn't set), Claude stops and points you to the [setup check](setup.md).
3. **Review the checks.** The run's validation report must show 0 failed checks. Then open `benchmark_data_prepared.xlsx` and look over the numbers for your publication. Claude waits for you.
4. **Check the data against the site** without changing anything. Claude lists which datasets are new and which are updated, and asks you to confirm.
5. **Import**, then check that only data files changed.
6. **Open a pull request.**

## After the pull request is open

1. A preview of the site is linked on the pull request after a few minutes. Check the charts and the data download for your pathways there, and tick the box in the pull request.
2. Ask another content team member, or a developer, to approve it.
3. Once it's approved, merge it. The change goes live with the next release.

## If something goes wrong

Claude explains the message and who can fix it. Most problems are fixed in one of two places:

- **the pathway's description**, e.g. a region missing: in the workbook;
- **the preparation repository**, e.g. a wrong mapping or a failed check: by a developer.

Claude doesn't change code to make a check pass. If you're unsure, stop and ask a developer.
