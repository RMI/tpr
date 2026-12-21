# Updating site text

Most text on the site is part of its code and changed by a developer. One part is yours to change directly: **the coverage text**, which says where the site has pathways and where they're coming next.

## The coverage text

The FAQ says, for example, "Pathways built for a specific region or country are available for Southeast Asia, the United Kingdom, and Canada". It and the landing page also name the regions coming next. The coverage map colours the planned countries. All of this comes from one file, [`src/content/coverage.json`](../../src/content/coverage.json):

```json
{
  "currentRegions": ["Southeast Asia", "the United Kingdom", "Canada"],
  "comingNext": [
    { "name": "the European Union", "filterRegion": "European Union (EU)" }
  ],
  "comingAfterThat": [
    { "name": "India", "countries": ["IN"] },
    { "name": "East Asia", "countries": ["CN", "HK", "JP", "KR", "TW"] }
  ]
}
```

- **`currentRegions`:** where the site has pathways built for specific regions or countries.
- **`comingNext`** and **`comingAfterThat`:** the planned ones, in two stages. Each entry has a `name` and either `countries` (two-letter codes) or `filterRegion` (a region from the search filter, spelled exactly as the filter shows it). The map colours those countries as planned.
- **Write each name as it reads in a sentence,** e.g. "the United Kingdom", with "the" where it belongs.
- **Lists are joined for you:** "Southeast Asia, the United Kingdom, and Canada".

**Updated without you:**

- the **sectors** named in the text: every sector with benchmark data on the site;
- **what's covered:** a planned country is shown as covered on the map as soon as a pathway for it is on the site. Once every country of a planned entry is covered, the text lists that entry with the current regions and stops calling it coming next. If nothing is left coming next, the later stage moves up. Pathways marked Global don't count here, even if they also list countries. You can still move a covered entry to `currentRegions` yourself; that only changes the order the names are listed in.

### Changing it in the browser

This is a small edit, so GitHub's website is the simplest way:

1. Open [`src/content/coverage.json` on GitHub](https://github.com/RMI/tpr/blob/main/src/content/coverage.json) and click the pencil icon ("Edit this file").
2. Make the change. Keep the quotes, commas and brackets as they are.
3. Click **Commit changes…**, describe the change in a few words, choose **Create a new branch for this commit and start a pull request**, then **Propose changes** and **Create pull request**.
4. The checks run on the pull request. "Run unit tests" checks the file:
   - every country code exists, and every `filterRegion` is a region the search offers;
   - each planned entry has a name, and either `countries` or `filterRegion`, not both;
   - no country is planned twice;
   - `comingAfterThat` has entries only if `comingNext` has some.

   If the check fails, its details name the problem.

5. Check the landing page, the FAQ and the map on the preview site, then ask another content team member, or a developer, to approve it, and merge.

## Any other text

Text on the landing page, the FAQ, the methodology page or the help texts needs a developer. Use the "Change text on the website" form ([Requesting a change from a developer](request-a-change.md)): say which page, quote the current text, and give the new text.

When a page's subtitle or web address changes, the developer also updates that page's line in [`public/llms.txt`](../../public/llms.txt), the short description of the site for AI tools: its page descriptions repeat the subtitles. A check fails if a link there no longer leads to a page.
