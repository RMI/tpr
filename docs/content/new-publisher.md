# A new publisher

A new publication often brings a publisher the site doesn't list yet. You can add it yourself, in the same pull request as its pathways. No developer is needed.

A pathway's publisher must match an entry on the site's **publisher list** exactly, letter for letter. The list is in `src/schema/common/publisher.v1.json`. Each entry has a full name and, if the publisher has one, a short name:

```json
{
  "full": "Energy Systems Catapult",
  "short": "ESC"
}
```

## With Claude

Follow [Adding or updating a pathway description](add-pathway.md). When the check says a publisher "is not on the site's list", Claude:

1. **checks it isn't another spelling** of a listed publisher, e.g. "IEA" for "International Energy Agency", or "and" instead of a comma. If it is, you pick the listed name from the Publisher dropdown on the workbook's Publications tab instead;
2. **suggests a full and a short name** for you to confirm;
3. **adds it to the publisher list**;
4. asks you to **add the same full name to the workbook's Lists tab**, so the Publisher dropdown offers it. The tab is hidden: right-click any tab → Unhide.

## Choosing the names

- **Full name:** as the publication writes it, e.g. "Department for Energy Security and Net Zero".
- **Short name:** the abbreviation the publication itself uses, e.g. "DESNZ". Leave it out if there's none.
- **Joint publishers:** the full names separated by a comma, and the short names too, e.g. "Quantified Carbon, Clean Air Task Force" and "QC, CATF". Two older entries join their names with "and" instead; leave them as they are, because their pathways use those names.
- **Keep the list in alphabetical order** of the full name.

## Who approves it

The content team can approve changes to the publisher list, like changes to the data. The rest of that folder (`src/schema/`) is developer-only, because it holds the rules every pathway is checked against.
