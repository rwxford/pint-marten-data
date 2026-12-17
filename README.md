# pint-marten-data

Pre-built venue data for [Pint Marten](https://github.com/rwxford/pint-marten): bars, pubs,
breweries, cideries, meaderies, beer gardens and bottle shops from OpenStreetMap, cut into
1° tiles of 0.05° cells. A weekly GitHub Action rebuilds the data and publishes it with
GitHub Pages. The app loads these tiles where they cover a place and uses the Overpass API
elsewhere.

The build is described in the app repo's `docs/M3.5-PLAN.md`.

## Licence

The venue data is © OpenStreetMap contributors and is available under the
[Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/). See
<https://www.openstreetmap.org/copyright>. If you use these files, credit OpenStreetMap
contributors and share any changed database under the same licence.

The data is downloaded from [Geofabrik](https://download.geofabrik.de/) extracts.
