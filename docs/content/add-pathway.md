# Adding or updating a pathway description

A pathway's description says who published it, which sectors and regions it covers, its key features, drivers and dependencies, and what data it offers. It's written in the shared workbook `pathway_data_prepared.xlsx` on SharePoint, then brought into the site.

**Before you start:** your computer is set up ([setup guide](setup.md)), and the pathway's rows are filled in on the workbook. The README's section "Adding or updating a pathway description" says which tabs to fill in, in which order, and how to paste a classification from tpr-tpc.

**In the workbook,** set the Import cell of each pathway you're bringing in:

- **New** for a pathway that isn't on the site yet. It needs a new Pathway ID, e.g. `IEA-STEPS-2025`. A new edition of a publication is a new pathway with its own ID.
- **Update** for a live pathway you changed.

Then download a copy of the workbook, e.g. to your Downloads folder.

**UN SDSN (ASEAN Green Future) pathways end their names with the country's two-letter code,** in both the full and the short name, e.g. `Existing Policy Scenario LA (EP LA)`. The project uses the same scenario names for several countries, and the code tells them apart in search and on the comparison page.

**A value the workbook doesn't offer,** such as a new technology or a new key-feature value, needs a developer first. See [Requesting a change from a developer](request-a-change.md).

## With Claude

Open the `tpr` folder in the Claude app's Code tab and type `/add-pathway-description`. Claude walks you through these steps and explains every problem in plain language. It waits for you to confirm before importing and before opening the pull request. The import and the checks are pre-approved for this repository, so they run without a separate permission prompt:

1. **Say what you're adding:** the publication, its Pathway IDs, and where your copy of the workbook is. One pull request holds one publication. Other rows on "New" are left alone, so several people can work in the workbook at once.
2. **Get the latest version** of the site and start a new branch for your change.
3. **Check the workbook against the site** without changing anything. Claude explains each problem and which cell to fix. Fix it in the workbook on SharePoint, download a fresh copy, and Claude checks again. A problem on someone else's row, such as a repeated Pathway ID, also stops the import: check with whoever is working on that row instead of changing it. Claude also explains each value the import would leave out, such as a technology the site doesn't allow for that sector. For each one you fix it in the workbook, ask a developer to add it, or say that you accept leaving it out. When it's clean, Claude lists which pathways are new and which are updated, and asks you to confirm.
4. **A new publisher** is fine ([details](new-publisher.md)). If the publisher isn't on the site's list yet, Claude first checks it isn't another spelling of one that is. If it's really new, Claude suggests its full and short name for you to confirm, adds it to the site's list, and asks you to add the same full name to the workbook's hidden **Lists** tab (right-click any tab → Unhide).
5. **Import**, then a review: Claude compares the new text with the rest of the site, e.g. a licence spelled differently from other pathways, or an unusual link label. These are suggestions; you decide.
6. **Open a pull request.**

## After the pull request is open

1. A preview of the site is linked on the pull request after a few minutes. Check each pathway there, and tick the box in the pull request.
2. Ask another content team member, or a developer, to approve it. GitHub doesn't count an approval from the person who made the last change.
3. Once it's approved, merge it. The change goes live with the next release.
4. In the workbook, set the pathways' Import cells back to **No change**.

## If something goes wrong

Claude explains the message and where to fix it. Almost every problem is fixed in the workbook, never in the site's files: the next import would overwrite a change made there.

Claude doesn't change code to make a check pass. If you're unsure, stop and ask a developer.
