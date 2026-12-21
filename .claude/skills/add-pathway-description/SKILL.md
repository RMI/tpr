---
name: add-pathway-description
description: Guide a content-team member through bringing pathway descriptions from the shared workbook into the TPR site - dry run, plain-language report, import, a consistency review and a pull request. Use when someone wants to add a new pathway or publication, a new edition, or update a live pathway's description.
disable-model-invocation: true
---

# Add or update a pathway description

The person running this is on the content team and may not be a developer. Use plain language, explain each step before running it, and stop for their confirmation where marked. Guide: `docs/content/add-pathway.md`. Background for you: "Adding or updating a pathway description" in `README.md`.

## What this covers

Bringing the rows of one publication from the workbook `pathway_data_prepared.xlsx` into the site: new pathways (Import "New") or changes to live ones (Import "Update"). The person fills in the workbook first; this skill doesn't write in it.

**Needs a developer instead:** a value the workbook's lists don't offer (a technology, metric, sector, key-feature value, search region) or a change to text on the site. Suggest `/request-developer-change`. A new **publisher** does not need a developer: see step 5.

## Rules

- **Change only data.** The import writes files under `src/data/`. The one other file you may change is `src/schema/common/publisher.v1.json`, and only to add a publisher the person has confirmed (step 5). Never edit code, other schemas, scripts, tests or settings, and never edit a file in `src/data/` by hand: the next import would overwrite it. Problems are fixed in the workbook.
- **Quote what the person gives you.** Put the workbook path in single quotes in every command, e.g. `--xlsx '/Users/ana/Downloads/pathway_data_prepared.xlsx'`. If the path contains a single quote, ask the person to move or rename the file. Never put a publication or pathway name into a command: see step 9.
- **Pathway IDs** go into commands only if they use nothing but capital letters, digits and hyphens. Otherwise stop: the workbook's ID is wrong, and the import would refuse it anyway.
- Never commit to `main`, force-push, or delete branches.
- If something unexpected happens, stop and explain it. Suggest asking a developer rather than improvising.

## Steps

1. **Check the setup.** `node_modules` must exist in this folder, and `git config user.name` and `git config user.email` must both print something: step 9 saves the change under that name. The email must also be linked to the person's GitHub account: check it as `/content-setup` check 5 describes (where the value comes from, and the noreply or verified-email lookup). If any check fails, stop and suggest `/content-setup`.

2. **Ask what's being added or updated:**
   - the publication, e.g. "Energy Systems Catapult Innovating to Net Zero 2026". You'll use it for the branch name and the pull request;
   - its **Pathway IDs**, from the workbook's Pathway ID column, e.g. `ESC-HD-2026, ESC-HR-2026`. Their rows must say "New" or "Update" in the Import column;
   - the **workbook**: the person downloads the current copy from SharePoint and tells you where it is. It must be outside this folder, e.g. in Downloads, so it never ends up in the pull request.

   One pull request holds one publication. Other people's rows can be on "New" at the same time: the import leaves them alone (step 4).

3. **Start from the latest version of the site.**
   - `git remote get-url origin` and `git remote get-url --push origin` must both be `https://github.com/RMI/tpr.git` (or `git@github.com:RMI/tpr.git`). Anything else: stop and ask a developer, since step 9 pushes and opens a pull request there.
   - `git status --short` must show no changes. If it does, stop and ask what they are.
   - `git fetch origin main`, `git switch main`, `git merge --ff-only origin/main`.
   - `git rev-parse HEAD origin/main` must print the same commit twice. If the merge refused or the commits differ, local `main` has commits GitHub doesn't: stop and ask a developer, since they would end up in the pull request.
   - Make the branch name from the publication yourself, using only lowercase letters, digits and hyphens, e.g. `data/pathways-esc-net-zero-2026`. If `git rev-parse --verify --quiet 'refs/heads/<branch>'` finds it already exists, add `-2`. Then `git switch -c '<branch>'`.

4. **Check the workbook against the site (dry run).** This writes nothing. `<IDs>` is the list from step 2, separated by commas without spaces:

   ```sh
   npx ts-node --esm scripts/import-pathway-data.ts --xlsx '<workbook>' --only '<IDs>' --dry-run
   ```

   - **Errors** ("authoring error(s) -- nothing written"): explain each one in a sentence: which tab, which pathway or publication, what's wrong, and what to pick instead. The person fixes them in the workbook on SharePoint, downloads a fresh copy, and you run the dry run again. A publisher "not on the site's list" is step 5.

     Some checks cover the whole workbook, not just the IDs from step 2: repeated Pathway IDs or titles, metadata rows without a Pathway ID, and rows on other tabs that match no metadata row. These still stop the import, on purpose. If such an error names an ID that isn't in the list from step 2, or a row with no ID, it's probably someone else's work in progress. Say so, and don't suggest editing that row: the person checks with whoever is working on it, and runs the dry run again once it's sorted out.

   - **Not taken from the workbook:** a section at the end of the report, also when there are no errors. It lists values the import would drop or skip, or where it would keep the site's old value instead, e.g. a technology that isn't valid for the sector, a country code that isn't ISO, or a blank Regions cell on an update. It also lists a metric that data availability covers but the Metric column doesn't list: the pathway won't show up in that metric's search. To fix that, add the metric to the Metric column, or mark it Not covered on the data availability tab if it really isn't covered. The import still goes ahead without them, so go through every one. The same item in several pathways is listed once, ending with "in N pathways:" and their IDs: it is one decision, so the person doesn't accept it again for each pathway. Explain each in a sentence: which pathway or pathways, which tab and column, which value, and why it isn't used. Then the person chooses, item by item:
     - fix it in the workbook, download a fresh copy, and you run the dry run again;
     - ask for a value the site doesn't have yet (a technology, metric, sector or region) with `/request-developer-change`;
     - or accept the loss. They must say so; don't assume it. Note each accepted item for the pull request (step 9).
   - **Clean:** no errors, and every item under "Not taken from the workbook" is fixed or accepted. The report lists a `NEW` or `UPD` line for each pathway, ending with its publication. They must be exactly the IDs from step 2, and **all must name the same publication**. If they name more than one, stop: one pull request holds one publication, so ask which IDs belong to this one and run the dry run again with only those. Then say which pathways are new and which are updates, and **ask the person to confirm** before going on.
   - A line like `no dependencies rows -- dependencies left empty` means that tab has no rows with this Pathway ID. A pathway may rightly have none, but more often the Pathway ID is spelled differently on that tab. Name each tab this applies to, and ask the person to confirm it really has no rows for the pathway. If it should have rows, they fix the Pathway IDs there and you run the dry run again.
   - `SKIP` lines are other rows on "New" or "Update" that this import leaves alone. Mention them in one sentence, in case one of them belongs to this publication too.

5. **A new publisher.** Only when the dry run says a publisher "is not on the site's list":
   1. Read `src/schema/common/publisher.v1.json`. Check whether the workbook's name is another spelling of a listed publisher: an abbreviation ("IEA"), "and" instead of a comma, a short name in brackets ("(PIK)"), a different word order. If so, it's fixed in the workbook: the person picks the listed name from the Publisher dropdown on the Publications tab. Go back to step 4.
   2. Otherwise propose a **full name**, as the publication writes it, and a **short name**, the abbreviation the publication itself uses. Joint publishers are written as `<first>, <second>`, with short names `<A>, <B>`. Leave the short name out if the publisher has none. Neither name may already be on the list. **Ask the person to confirm both.**
   3. Add one entry to the list with the Edit tool, in alphabetical order of the full name, in the same format as its neighbours.
   4. Ask the person to add the same full name to the workbook's **Lists** tab (it's hidden: right-click any tab → Unhide), pick it on the Publications row, and download a fresh copy. Then run the dry run again.

6. **Import.** Run the same command without `--dry-run`, then:

   ```sh
   npx prettier --write "src/data/**/*.json"
   npm run schema:check
   ```

   `schema:check` must report 0 invalid files. If it doesn't, stop and ask a developer: the import checks every file it writes, so this shouldn't happen.

7. **Review the result.** The checks above catch values the site doesn't allow. They don't catch text that is allowed but inconsistent, so read each new or changed file and compare it with the rest of the site, using the Grep tool on `src/data/`:
   - **Licence:** the same licence should be spelled the same way as on other pathways, e.g. "CC BY 4.0", not "CC-BY 4.0". A copyright line such as "2026 Energy Systems Catapult" isn't a licence: if the publication names none, the cell should be empty.
   - **Link labels:** other pathways mostly use "Report", "Dataset" and "Technical Annex". Point out an unusual label (e.g. "Annex URL"), or two links with the same label.
   - **Names:** pathway names follow the site's style, e.g. "Reference Scenario" with a capital S, and the short name in brackets in the workbook gives the short name on the site.
   - **Year and month:** the year matches the publication. The month is optional; mention it if it's blank.

   Present these as suggestions: the person decides. Each fix is made in the workbook. Then, in this order:
   1. **Undo this import first.** The dry run compares the workbook with the files in `src/data`, so after an import it would see the new pathways as already on the site, and every "New" row would fail. Show the person the list of files `git clean -nd -- src/data` would remove, then run `git restore src/data` and `git clean -fd -- src/data` (only `src/data`). A publisher added in step 5 stays: it's outside `src/data`.
   2. The person downloads a fresh copy of the workbook.
   3. Go through the steps again from step 4.

8. **Check what changed.** Run `git status --short`.
   - Only JSON files under `src/data/` may have changed, plus `src/schema/common/publisher.v1.json` if step 5 added a publisher. Anything else: stop and ask a developer.
   - New pathway files are the `??` lines. `git diff --stat` shows how much the updated ones changed; `git diff` alone leaves out new files.
   - No changes at all means the site already has this description. Say so, and stop without a pull request.

9. **Open a pull request.** After the person agrees:
   - Write two files with the Write tool, outside this folder (e.g. in the system's temporary folder), so a publication name with quotes or `$` can't break a command:
     - the commit message: `feat(data): <add|update> <publication> pathways`;
     - the pull request body, built from `.github/pull_request_template.md`: a sentence on what changed under "What changes", naming each Pathway ID and any new publisher, and the content checklist. Tick "The import's dry run showed no problems" only if the last dry run had no "Not taken from the workbook" section. Otherwise leave it unticked, and under "What changes" list each item the person accepted, as the report wrote it.
   - `git add src/data`, plus `git add src/schema/common/publisher.v1.json` if step 5 added a publisher.
   - `git commit -F <message file>`
   - `git push -u origin <branch>`
   - `gh pr create --base main --title "$(head -n 1 <message file>)" --body-file <body file>`. The title comes out of the file as plain text, so it isn't run as a command.

10. **Next steps for the person:**
    - the preview link appears on the pull request after a few minutes. Check each pathway there, then tick "I checked the changed pathways on the preview site";
    - another member of the content team, or a developer, approves it. Once approved, the person who opened it merges it;
    - after the merge, set the pathways' Import cells back to "No change" in the workbook.
