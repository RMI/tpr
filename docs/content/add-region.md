# A new region or country

"Region" means three different things on the site. Covering a new country or region can touch all three, plus the benchmark data, in the order of the sections below:

| What                                                                                                                                   | Where it's changed            | Developer needed?                                                              |
| -------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- | ------------------------------------------------------------------------------ |
| **A pathway's regions and countries:** what each pathway covers                                                                        | The workbook's Regions column | No                                                                             |
| **The search filter:** the regions readers can pick when searching                                                                     | The site's code               | Yes, for a new group of countries. Every single country is searchable already. |
| **The coverage text:** "pathways for Southeast Asia, the United Kingdom, and Canada" on the landing page and FAQ, and the coverage map | `src/content/coverage.json`   | No                                                                             |

## 1. The pathways: the Regions column

Each pathway lists what it covers in the **Regions** column of the workbook's metadata tab, separated by semicolons, e.g.:

```text
Global; Southeast Asia: [ID, MY, PH, SG, TH, VN]; CN: [CN, HK]; JP
```

- **Global** if the pathway covers the whole world.
- **A country** is its two-letter code, e.g. `JP`. If the publication counts territories with it, list them in brackets after it, the country's own code among them, e.g. IEA's China is `CN: [CN, HK]`.
- **A region** is the publication's own name for it, followed by its two-letter codes in brackets, e.g. `Southeast Asia: [ID, MY, PH, SG, TH, VN]`. It needs at least two countries.
- **Never give a single country a name instead of its code.** `China: [CN, HK]` is refused, because China is a country. Write `CN: [CN, HK]`.
- **The other tabs use the same names.** The geography columns on the key features and data availability tabs must match the Regions column exactly: `CN`, not `China`.

**Name regions as the publication does,** not to match the search. The search finds a pathway by the countries its regions contain, whatever they're called.

Then bring the pathways in with [Adding or updating a pathway description](add-pathway.md).

## 2. The search filter

Readers can always search for a single country, and for Global. They can also pick one of a fixed list of regions, such as "Southeast Asia" or "European Union (EU)". A pathway is found by any region that shares countries with its own regions, so a new country needs no change here.

**A new group of countries** for the filter, e.g. "Latin America", needs a developer: use the "Add a region to the search filter" form ([Requesting a change from a developer](request-a-change.md)). Give its countries and where the definition comes from, e.g. a UN or World Bank list.

## 3. The benchmark data

Benchmark data can only use the regions and countries a pathway's description lists, so the description comes first. Then follow [Adding or updating benchmark data](add-benchmark-data.md).

If the preparation repository doesn't yet read the data for that country or region, it needs a developer first: use the "Benchmark data from a new source" form.

## 4. The coverage text

If the new region is already planned in the coverage text, nothing needs to change: the map shows a country as covered as soon as a pathway that isn't marked Global names it as a country or in one of its regions, and the text calls the planned region covered once all its countries are. If it wasn't planned, the text won't name it until you add it to `currentRegions`: see [Updating site text](update-site-text.md). A pathway marked Global doesn't count, even if it also lists regions or countries: in the example in section 1, neither CN nor JP would be shown as having its own pathways.
