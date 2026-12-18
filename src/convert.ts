// GeoJSON sequence (from `osmium export -f geojsonseq -a type,id`) -> venues, using the app's
// own rules (src/rules.ts is a verbatim copy of the app's src/lib/venues/rules.ts).
import { toOsmVenue, type RuleVenue } from './rules.ts';

type Position = number[];
interface Geometry {
	type: string;
	coordinates?: unknown;
	geometries?: Geometry[];
}
export interface Feature {
	type?: string;
	geometry?: Geometry | null;
	properties?: Record<string, unknown> | null;
}

/** Overpass writes coordinates with 7 decimals; match it so both paths give equal venues. */
const round7 = (n: number) => Math.round(n * 1e7) / 1e7;

function eachPosition(g: Geometry, visit: (p: Position) => void): void {
	if (g.type === 'GeometryCollection') {
		for (const child of g.geometries ?? []) eachPosition(child, visit);
		return;
	}
	const walk = (c: unknown): void => {
		if (!Array.isArray(c)) return;
		if (typeof c[0] === 'number') visit(c as Position);
		else for (const child of c) walk(child);
	};
	walk(g.coordinates);
}

/**
 * A feature's point: a node's position, or the centre of the bounding box of a way's or
 * relation's coordinates, which is what Overpass's `out center` returns.
 */
export function featurePoint(g: Geometry | null | undefined): { lat: number; lng: number } | null {
	if (!g) return null;
	let south = Infinity;
	let west = Infinity;
	let north = -Infinity;
	let east = -Infinity;
	eachPosition(g, ([lng, lat]) => {
		if (typeof lng !== 'number' || typeof lat !== 'number') return;
		south = Math.min(south, lat);
		north = Math.max(north, lat);
		west = Math.min(west, lng);
		east = Math.max(east, lng);
	});
	if (!Number.isFinite(south)) return null;
	return { lat: round7((south + north) / 2), lng: round7((west + east) / 2) };
}

/** Tags as strings, without osmium's `@type`/`@id` attributes. */
function tagsOf(props: Record<string, unknown>): Record<string, string> {
	const tags: Record<string, string> = {};
	for (const [k, v] of Object.entries(props)) {
		if (k.startsWith('@') || v === null || v === undefined) continue;
		tags[k] = String(v);
	}
	return tags;
}

export function featureToVenue(f: Feature): RuleVenue | null {
	const props = f.properties ?? {};
	const type = props['@type'];
	const id = props['@id'];
	if (typeof type !== 'string' || (typeof id !== 'number' && typeof id !== 'string')) return null;
	const point = featurePoint(f.geometry);
	return toOsmVenue(type, id, point?.lat, point?.lng, tagsOf(props));
}

/**
 * Converts GeoJSON-sequence lines to venues, one per OSM object (a closed way can come out as
 * both a line and an area), sorted by osmId so output is deterministic.
 */
export function convertLines(lines: Iterable<string>): { venues: RuleVenue[]; read: number } {
	const byId = new Map<string, RuleVenue>();
	let read = 0;
	for (const raw of lines) {
		// geojsonseq records may start with an ASCII record separator (U+001E).
		const line = (raw.startsWith('\u001e') ? raw.slice(1) : raw).trim();
		if (!line) continue;
		read++;
		const venue = featureToVenue(JSON.parse(line) as Feature);
		if (venue && !byId.has(venue.osmId)) byId.set(venue.osmId, venue);
	}
	const venues = [...byId.values()].sort((a, b) =>
		a.osmId < b.osmId ? -1 : a.osmId > b.osmId ? 1 : 0
	);
	return { venues, read };
}
