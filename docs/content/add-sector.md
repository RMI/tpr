# A new sector

A new sector, e.g. Steel, needs a developer first: the site has to know its segments, technologies and metrics before any pathway can use them. After that, the content team adds the pathways as usual.

## 1. Request it

Use the "Add a sector" form ([Requesting a change from a developer](request-a-change.md)). It asks for:

- the sector's name and definition;
- **a spreadsheet** with one row per segment, technology and metric, each answering the same questions as the forms for a single segment, technology or metric. Claude can't attach files, so drag the spreadsheet into a comment on the request in your browser;
- whether the sector should have benchmark charts, and when its data will be ready;
- which pathways or publications cover it.

The **cookbook** has to cover the new sector too, so pathway descriptions use its values consistently. Agree the values with whoever maintains it before sending the request: the spreadsheet should match it.

**A smaller addition** to a sector the site already has, such as one technology, metric or segment, has its own form.

## 2. Describe the pathways

Once the developer's change is merged, the import accepts the new sector and its values. In the workbook:

- **New pathways** name the sector in their rows like any other sector.
- **Live pathways** that cover the new sector: add its rows and values, then set their Import to **Update**.

Then follow [Adding or updating a pathway description](add-pathway.md).

## 3. Benchmark data

Benchmark charts are built for Power today; other sectors are planned. The preparation repository also needs code to read each publication's data for the new sector. So benchmark data for a new sector comes later, together with a developer. Once it's ready, add it with [Adding or updating benchmark data](add-benchmark-data.md).

The coverage text on the landing page names every sector with benchmark data on the site, so it updates itself.
