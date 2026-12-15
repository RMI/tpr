# A new edition of a publication

When a publisher brings out a new edition, e.g. the World Energy Outlook 2026 after the 2025 one, the new edition's pathways are **new pathways**. They get their own Pathway IDs, and the old edition stays on the site, so links to it keep working and readers can compare editions.

**Before you start:** your computer is set up ([setup guide](setup.md)).

## The pathway descriptions

Everything happens in the workbook, then follows [Adding or updating a pathway description](add-pathway.md).

1. **Publications tab:** add a row for the new edition, with its own title, year and links. Don't change the old edition's row: its pathways still use it.
2. **Metadata tab:** add a row for each of the new edition's pathways. Copying the old edition's rows is a good start, but go through every column: scenarios get renamed, dropped or added between editions, and their regions and values change.
   - Give each one a new **Pathway ID**, normally the old one with the new year, e.g. `IEA-STEPS-2025` → `IEA-STEPS-2026`.
   - Pick the new edition from the publication dropdown.
   - Set Import to **New**.
3. **The other tabs** (key features, core drivers, dependencies, data availability): add the new pathways' rows with their new IDs. If you copied the old rows, change their IDs and check every value.
4. Leave the old edition's rows as they are, on **No change**.

Then type `/add-pathway-description` in Claude and give it the new Pathway IDs.

**Pasting a classification from tpr-tpc** works the same as for any new pathway: see the README's section ["Adding or updating a pathway description"](../../README.md#adding-or-updating-a-pathway-description).

## The benchmark data

The new edition's pathway descriptions must be on the site first: benchmark data may only use the regions a description lists.

Each publication is read by its own code in the preparation repository, which expects that edition's files. So a new edition usually needs a developer first: request it with the "Benchmark data from a new source" form ([Requesting a change from a developer](request-a-change.md)), and name the edition it replaces. Once the developer's change is merged, add the data with [Adding or updating benchmark data](add-benchmark-data.md).

## Should the old edition stay?

Yes, by default. Pathway pages are linked from elsewhere, and their address contains the Pathway ID. If a publisher withdraws an edition, or it's superseded so far that it misleads, ask a developer: taking a pathway off the site is a decision, not an import.

The same goes for changing a live pathway's ID. Its address changes with it, so the old address stops working unless a developer adds a redirect. Keep IDs as they are once a pathway is live.
