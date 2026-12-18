# pint-marten-data

Pre-built venue data for [Pint Marten](https://github.com/rwxford/pint-marten): bars, pubs,
breweries, cideries, meaderies, beer gardens and bottle shops from OpenStreetMap, cut into
1° tiles of 0.05° cells. A weekly GitHub Action rebuilds the data and publishes it with
GitHub Pages. The app loads these tiles where they cover a place and uses the Overpass API
elsewhere.

The build is described in the app repo's `docs/M3.5-PLAN.md`.

## How it works

- **`.github/workflows/build.yaml`** runs every Sunday at 04:17 UTC, or by hand from the
  Actions tab. It runs one job per state in `states.json`, 8 at a time:
  `scripts/build-state.sh` downloads the state's Geofabrik extract and boundary, retrying
  with backoff (and, for the 10 states in `osmfr.json`, falling back to openstreetmap.fr),
  keeps drinking venues with `osmium`, and converts them. A final job builds the site, checks
  it, and publishes it to the `gh-pages` branch, but only from `main` and only if every state
  succeeded. Otherwise last week's data stays live.
- **`.github/workflows/rerun.yaml`** re-runs a failed build's failed jobs, up to twice, five
  minutes after it ends. Geofabrik refuses some runners' connections outright; a re-run gets
  fresh runners.
- **`src/rules.ts`** is a byte-for-byte copy of the app's `src/lib/venues/rules.ts`, so these
  tiles and the app's live Overpass search build venues the same way. CI fails if they
  differ; `npm run sync-rules` copies the app's `main` version.
- **Output:** `v1/manifest.json` lists the tiles; `v1/tiles/{lat}/{lng}.json` holds one 1°
  square: which of its 400 cells are covered (`cover`) and their venues (`cells`).

## Development

Node 22.18 or later runs the TypeScript directly; there are no dependencies.

```sh
npm test                 # unit tests
npm run check-rules      # rules.ts matches the app
scripts/build-state.sh delaware out/delaware   # needs osmium-tool
node scripts/cli.ts site site out/delaware && node scripts/check-site.ts site
```

## Licence

The venue data is © OpenStreetMap contributors and is available under the
[Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/). See
<https://www.openstreetmap.org/copyright>. If you use these files, credit OpenStreetMap
contributors and share any changed database under the same licence.

The data is downloaded from [Geofabrik](https://download.geofabrik.de/) extracts.
