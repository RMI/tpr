# Requesting a change from a developer

Some changes need a developer, because they change what the site allows or how it works:

- a technology, metric, sector or sector segment the site doesn't have yet;
- adding, renaming or removing an allowed value for a key feature, core driver or dependency;
- a region for the search filter;
- benchmark data from a source the preparation doesn't read yet;
- text on the site's pages.

Each has a form on GitHub that asks for exactly what the developers need. A new **publisher** doesn't need a developer: it's added in the pull request that adds the pathway ([Adding or updating a pathway description](add-pathway.md)).

## With Claude

Open the `tpr` folder in the Claude app's Code tab and type `/request-developer-change`. Claude:

1. asks what you need, or sums up what it already knows, e.g. after an import stopped on a value the site doesn't allow;
2. picks the matching form and tells you which one;
3. asks you for the form's answers, skipping what it already knows;
4. shows you the finished request and waits until you agree;
5. opens it on GitHub and gives you the link.

**A file can't be attached from Claude.** If the request needs one, such as the spreadsheet for a new sector, open the link in your browser and drag the file into a comment.

## Without Claude

Open https://github.com/RMI/tpr/issues/new/choose and pick the form.

## Afterwards

A developer picks up the request and may ask questions in it, so keep an eye on your GitHub notifications. The request is closed when the change is done.
