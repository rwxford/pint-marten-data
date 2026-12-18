#!/usr/bin/env bash
# Builds one US state's venues: download the extract and its polygon, keep only drinking
# venues, convert with the app's rules. Usage: build-state.sh <state> <outDir>
# Writes <outDir>/venues.json and <outDir>/region.poly, and a summary row to
# $GITHUB_STEP_SUMMARY (or stdout).
set -euo pipefail
state="$1"
out="$2"
work="${WORK:-${RUNNER_TEMP:-/tmp}/build-$state}"
report="${GITHUB_STEP_SUMMARY:-/dev/stdout}"
here="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$work" "$out"

# Geofabrik is the source. It refuses some runners' connections for long stretches (curl
# exit 7), and transfers can stop part-way (exit 18), so each file is retried with backoff.
# For the states openstreetmap.fr also publishes (osmfr.json), its copy is the fallback; for
# the rest, the job fails and the rerun workflow tries again on a fresh runner. The polygon
# always comes from the same source as the extract it describes.
geofabrik="${GEOFABRIK_BASE:-https://download.geofabrik.de/north-america/us}/$state"
osmfr_path=$(node -e 'const m=require(process.argv[1]);process.stdout.write(m[process.argv[2]]??"")' "$here/../osmfr.json" "$state")
osmfr_base="${OSMFR_BASE:-https://download.openstreetmap.fr}"

fetch() { # url dest attempts
	local url="$1" dest="$2" attempts="$3" wait_s="${RETRY_WAIT:-60}"
	rm -f "$dest"
	for ((i = 1; i <= attempts; i++)); do
		curl -sSfL --retry 3 -C - -o "$dest" "$url" && return 0
		((i == attempts)) && break
		echo "fetch $url failed (attempt $i); trying again in $wait_s s" >&2
		sleep "$wait_s"
		wait_s=$((wait_s * 2))
	done
	return 1
}

t0=$(date +%s)
if fetch "$geofabrik-latest.osm.pbf" "$work/state.osm.pbf" 4 && fetch "$geofabrik.poly" "$out/region.poly" 3; then
	source=geofabrik
elif [ -n "$osmfr_path" ] &&
	fetch "$osmfr_base/extracts/north-america/$osmfr_path-latest.osm.pbf" "$work/state.osm.pbf" 3 &&
	fetch "$osmfr_base/polygons/north-america/$osmfr_path.poly" "$out/region.poly" 3; then
	source=openstreetmap.fr
else
	echo "could not download $state (Geofabrik${osmfr_path:+ or openstreetmap.fr})" >&2
	exit 1
fi
t1=$(date +%s)
size=$(du -h "$work/state.osm.pbf" | cut -f1)

osmium tags-filter -O -o "$work/f.osm.pbf" "$work/state.osm.pbf" \
	nwr/amenity=bar,pub,biergarten nwr/craft=brewery,cider,winery,meadery \
	nwr/microbrewery=yes nwr/shop=alcohol,beverages
osmium export -O -o "$work/f.geojsonseq" -f geojsonseq -a type,id \
	--geometry-types=point,linestring,polygon "$work/f.osm.pbf"
stats=$(node "$here/cli.ts" convert "$out/venues.json" < "$work/f.geojsonseq")
t2=$(date +%s)
rm -rf "$work"

{
	echo "| State | Source | Extract | Download | Filter + convert | Venues |"
	echo "|---|---|---|---|---|---|"
	echo "| $state | $source | $size | $((t1 - t0)) s | $((t2 - t1)) s | $(node -e 'console.log(JSON.parse(process.argv[1]).venues)' "$stats") |"
} >> "$report"
echo "$state ($source): $stats" >&2
