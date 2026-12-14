---
name: add-benchmark-data
description: Guide a content-team member through adding or updating TPR benchmark data (the numbers behind the charts) - run the preparation pipeline, review its checks, import the result into this repository and open a pull request. Use when someone wants to add, refresh or re-import benchmark or timeseries data.
disable-model-invocation: true
---

# Add or update benchmark data

The person running this is on the content team and may not be a developer. Use plain language, explain each step before running it, and stop for their confirmation where marked. Guide: `docs/content/add-benchmark-data.md`. Background for you: "Adding or updating benchmark data" in `README.md`, and the preparation repository's README.

## What this covers

Running the preparation pipeline as it stands and bringing its output into the site. Typical reasons are that a developer added or changed a source in the preparation repository, a pathway description changed, or the source files on Azure were updated.

**A source the pipeline doesn't read yet needs a developer:** it needs new R code. Say so and point to the "Benchmark data from a new source" issue form. Don't try to work around it.

## Rules

- **Never show the Azure token.** Never print `PBTA_SAS_TOKEN`, read `~/.Renviron`, list environment variables, or run R one-liners (`Rscript -e`).
- **Change only data.** Never edit code, schemas, scripts, tests or settings in this repository, nor anything in the preparation repository (including its `data/*.csv` mappings), to make a check pass. Explain the problem and who can fix it instead.
- **Quote what the person gives you.** Put the preparation repository's path (`<prep>`) and the run folder in single quotes in every command, e.g. `git -C '/Users/ana/git/tpr_benchmark_data_preparation' status`. If a path contains a single quote, stop and ask the person to move or rename the folder. Never put a publication name into a command: see steps 3 and 9.
- Never commit to `main`, force-push, or delete branches.
- If something unexpected happens, stop and explain it. Suggest asking a developer rather than improvising.

## Steps

1. **Check the setup.** Find the preparation repository: `../tpr_benchmark_data_preparation`, or ask where it is. Check that `node_modules` exists, then run `Rscript .claude/skills/content-setup/check-r.R` (ignore the tidyverse start-up lines). Stop and suggest `/content-setup` if `node_modules` is missing, R or any R package is missing, it says `Azure token set: FALSE`, or `TPR_REPO_PATH` is not exactly this folder's full path (compare with `pwd`). Step 4 must not run with `TPR_REPO_PATH` pointing to another copy of this repository.

2. **Ask what's being added or updated,** e.g. "NESO Future Energy Scenarios 2025". You'll use this for the branch name and the pull request.

3. **Start from the latest version of both repositories.**
   - Here:
     - `git remote get-url origin` and `git remote get-url --push origin` must both be `https://github.com/RMI/tpr.git` (or `git@github.com:RMI/tpr.git`). Anything else: stop and ask a developer, since step 9 pushes and opens a pull request there.
     - `git status --short` must show no changes. If it does, stop and ask what they are.
     - `git fetch origin main`, `git switch main`, `git merge --ff-only origin/main`.
     - `git rev-parse HEAD origin/main` must print the same commit twice. If the merge refused or the commits differ, local `main` has commits GitHub doesn't: stop and ask a developer, since they would end up in the pull request.
     - Make the branch name from the publication yourself, using only lowercase letters, digits and hyphens, e.g. `data/benchmark-neso-fes-2025`. If `git rev-parse --verify --quiet 'refs/heads/<branch>'` finds it already exists, add `-2`. Then `git switch -c '<branch>'`.
   - In the preparation repository:
     - `git -C '<prep>' remote get-url origin` must be `https://github.com/RMI/tpr_benchmark_data_preparation.git` (or `git@github.com:RMI/tpr_benchmark_data_preparation.git`). Anything else: stop and ask a developer. Step 4 runs R code from this folder while the token is available, so it must be the real repository.
     - `git -C '<prep>' status --short` must show no changes.
     - `git -C '<prep>' fetch origin main`, `git -C '<prep>' switch main`, `git -C '<prep>' merge --ff-only origin/main`.
     - `git -C '<prep>' rev-parse HEAD origin/main` must print the same commit twice.

     If any of this fails, stop and ask a developer: step 4 must only run the code on GitHub's `main`, which has been reviewed.

4. **Run the preparation pipeline.** Tell the person it takes about 2–3 minutes and that Claude will ask permission to run it. Run it from the preparation repository's folder, with a 10-minute timeout:

   ```sh
   cd '<prep>' && LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8 Rscript main.R
   ```

   It has finished when the last line says `manifest written`. If it stops early, explain the message using the "If it stops early" table in the preparation repository's README. An expired token is the most common cause.

   Then check the output:
   - **The run folder** is the path on the `run directory:` line. A full path (starting with `/` on a Mac, or with a drive letter such as `C:\` or with `\\` on Windows) is used as it is; any other path is inside `<prep>`. Use this path, not the newest folder in `outputs/`: the run folder can be set elsewhere (`BENCHMARK_PREP_OUTPUTS_PATH`).
   - **A line saying `tpr timeseries: skipped`, or no `tpr_timeseries` folder in the run folder:** the run finished without the files to import, even though it says `manifest written`. Stop: `TPR_REPO_PATH` isn't set. Suggest `/content-setup`, then run again.

5. **Review the checks.** In the run folder, read `validation_report.md`:
   - the summary line must say **0 failed**. Otherwise stop: list the failed checks in plain language. The fix is in the preparation repository, so a developer is needed;
   - summarise any warnings in a sentence each, so the person can judge them.

   **Ask the person to open `benchmark_data_prepared.xlsx`** in that folder and look over the numbers for the publication they're adding. Wait until they confirm.

6. **Check the data against the site (dry run).** This writes nothing:

   ```sh
   npx ts-node --esm scripts/import-benchmark-data.ts --in '<run folder>/tpr_timeseries' --dry-run
   ```

   - **Errors:** nothing can be imported until they're fixed. Explain each one using the table in `README.md` ("Adding or updating benchmark data"). Most are fixed either in the pathway's description (the workbook) or in the preparation repository.
   - **Clean:** the report lists every file as `NEW` (a dataset the site doesn't have yet) or `UPD` (one it has). The pipeline prepares every source each time, so most files will be `UPD` with no real change. Say how many are new, name them, and **ask the person to confirm** before going on.
   - **"Not in this import, left as they are":** datasets the site has but this run didn't produce. The import never deletes them. On an up-to-date `main` of the preparation repository there should be none; if there are, say which and suggest checking with a developer before going on.

7. **Import.** Run the same command without `--dry-run`, then `npm run build:timeseries` and `npm run schema:check`. `build:timeseries` fails on an unknown sector, metric or technology; treat that like an import error. What it writes (`src/data/index.gen.ts`, `public/data/`) is git-ignored and never part of the pull request.

8. **Check what changed.** Run `git status --short`.
   - Only JSON files under `src/data/` may have changed. Anything else, including a `src/data/index.gen.ts` line (it is git-ignored, so it should never appear): stop and ask a developer.
   - Summarise the changes by publication: new files are the `??` lines of `git status --short`, and `git diff --stat` shows how much the existing ones changed. `git diff` alone leaves out new files.
   - No changes at all means the site already has this data. Say so, and stop without a pull request.

9. **Open a pull request.** After the person agrees:
   - Write two files with the Write tool, outside this folder (e.g. in the system's temporary folder), so a publication name with quotes or `$` can't break a command:
     - the commit message: `feat(data): <add|update> <publication> benchmark timeseries`;
     - the pull request body, built from `.github/pull_request_template.md`: a sentence on what changed under "What changes", and the content checklist with "The import's dry run showed no problems" ticked.
   - `git add src/data`
   - `git commit -F <message file>`
   - `git push -u origin <branch>`
   - `gh pr create --base main --title "$(head -n 1 <message file>)" --body-file <body file>`. The title comes out of the file as plain text, so it isn't run as a command.

10. **Next steps for the person:**
    - the preview link appears on the pull request after a few minutes. Check the charts and the data download for the changed pathways there, then tick "I checked the changed pathways on the preview site";
    - another member of the content team, or a developer, approves it. Once approved, the person who opened it merges it.
