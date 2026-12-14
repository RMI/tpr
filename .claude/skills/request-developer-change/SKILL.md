---
name: request-developer-change
description: Help a content-team member ask the TPR developers for a change they can't make themselves - a new technology, metric, sector, sector segment, allowed value, search region, benchmark source or site text - by filling in the matching GitHub issue form and opening the issue. Use when someone needs something only a developer can do, or when another content skill stops and says a developer is needed.
disable-model-invocation: true
---

# Request a change from a developer

The person running this is on the content team and may not be a developer. Use plain language, and ask only for what the form needs. Guide: `docs/content/request-a-change.md`.

## Rules

- **Only open an issue.** Don't change any file in this repository, and don't try to make the change yourself.
- **Don't invent answers.** Every answer comes from the person or from earlier in this conversation. If they don't know a required answer, say so in that field ("Not known yet: …") rather than guessing.
- **Show the issue before opening it**, and open it only after the person agrees.
- Never put text the person gave you into a command: see step 5.

## Steps

1. **Find out what's needed.** If this conversation already says (e.g. an import stopped on a value the site doesn't allow), sum it up in a sentence and check it with the person. Otherwise ask.

2. **Pick the form.** Read the `name` and `description` of each form in `.github/ISSUE_TEMPLATE/*.yml` and pick the one that fits. Tell the person which one and why. If none fits, say so: the issue gets a plain title and a short description instead of the form's fields, and no form label.

   Not for these, which the content team does itself:
   - a new **publisher**: it's added in the pull request that adds the pathway (`/add-pathway-description`);
   - a **pathway description** or its values: the workbook;
   - **benchmark data** from a source the preparation already reads: `/add-benchmark-data`.

3. **Fill in the form.** Read the chosen form file. Go through its fields in order, skipping `type: markdown` blocks (but read them: they explain what the developers need):
   - use what the conversation already says, and ask the person for the rest. Ask for required fields first, and offer to skip optional ones;
   - for a `dropdown`, the answer must be one of its `options`, written exactly. If the dropdown has `multiple: true` (e.g. Sector in "Add a technology"), the answer can be several options: ask for every one that applies, and write them separated by `, `, the way GitHub shows them;
   - for an `upload` field (e.g. the spreadsheet in "Add a sector"), the file can't be attached from here. Note it for step 6 and write "Attached in a comment below." as the answer.

4. **Show the draft.** Write the title as the form's `title` followed by a short summary, e.g. `Add technology: Hydrogen in Power`. Write the body the way GitHub shows a filled-in form: for each field, in order, a line `### <label>`, a blank line, and the answer. Write `_No response_` for an optional field left empty. Show the person the title and body, and **wait until they agree**. Change anything they ask.

5. **Open the issue.**
   - `git remote get-url origin` must be `https://github.com/RMI/tpr.git` (or `git@github.com:RMI/tpr.git`). Anything else: stop and ask a developer.
   - Write the title and the body to two files with the Write tool, outside this folder (e.g. in the system's temporary folder), so quotes or `$` in the text can't break a command.
   - `gh issue create --repo RMI/tpr --title "$(head -n 1 <title file>)" --body-file <body file> --label <label>`, with each of the form's `labels` as its own `--label`. For an issue without a form, leave out `--label`.

6. **Next steps for the person:**
   - give them the link `gh` printed;
   - if a file belongs to the issue, ask them to open the link in the browser and drag the file into a comment;
   - a developer picks it up and may ask questions in the issue, so they should keep an eye on their GitHub notifications.
