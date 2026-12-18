// Venue rules shared with the pre-built data build (rwxford/pint-marten-data), which keeps a
// verbatim copy of this file and checks in CI that it matches. Keep it self-contained: no
// imports, and only TypeScript that Node can run by stripping types (no enums, no
// namespaces, no parameter properties).

/** Kinds of venue that OpenStreetMap data can produce. */
export type OsmVenueKind =
	'brewery' | 'cidery' | 'meadery' | 'pub' | 'bar' | 'biergarten' | 'bottle_shop';

/** A venue built from one OpenStreetMap feature. */
export interface RuleVenue {
	osmId: string;
	name: string;
	kind: OsmVenueKind;
	lat: number;
	lng: number;
	openingHours: string | null;
	website: string | null;
	cell: string;
}

/**
 * Venue searches are cached per grid cell (0.05° ≈ 5.5 km north–south), so panning around an
 * area already searched doesn't hit the network again. Pre-built tiles use the same cells.
 */
export const CELL_DEGREES = 0.05;

/** Grid index of a coordinate along one axis. */
export function cellIndex(deg: number): number {
	return Math.floor(deg / CELL_DEGREES + 1e-9);
}

export function cellId(lat: number, lng: number): string {
	return `${cellIndex(lat)}:${cellIndex(lng)}`;
}

const MEAD = /\bmead/i;
const CIDER = /\bcider/i;

export function venueKind(tags: Record<string, string>): OsmVenueKind | null {
	const name = tags.name ?? '';
	const craft = tags.craft;
	if (craft === 'meadery' || (craft === 'winery' && MEAD.test(name))) return 'meadery';
	if (craft === 'cider' || (craft === 'winery' && CIDER.test(name))) return 'cidery';
	if (craft === 'brewery' || tags.microbrewery === 'yes') return 'brewery';
	if (tags.amenity === 'pub') return 'pub';
	if (tags.amenity === 'biergarten') return 'biergarten';
	if (tags.amenity === 'bar') return 'bar';
	if (tags.shop === 'alcohol' || tags.shop === 'beverages') return 'bottle_shop';
	return null;
}

/** Collapses whitespace and trims; empty becomes null. */
export function cleanTag(value: unknown, maxLength: number): string | null {
	if (value === null || value === undefined) return null;
	const s = String(value).replace(/\s+/g, ' ').trim();
	return s ? s.slice(0, maxLength) : null;
}

/** Only http(s) links are kept, so a crafted tag can't become a javascript: link. */
export function safeHttpUrl(value: string | undefined): string | null {
	if (!value) return null;
	try {
		const url = new URL(value);
		return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
	} catch {
		return null;
	}
}

/**
 * Builds a venue from one OpenStreetMap feature: its type ("node", "way" or "relation"), id,
 * point (a node's position, or the centre of a way's or relation's bounding box, as Overpass's
 * `out center` gives) and tags. Unnamed, unrecognized or malformed features give null.
 */
export function toOsmVenue(
	type: string,
	id: number | string,
	lat: number | undefined,
	lng: number | undefined,
	tags: Record<string, string> | undefined
): RuleVenue | null {
	if (!tags || !['node', 'way', 'relation'].includes(type)) return null;
	const name = cleanTag(tags.name, 120);
	const kind = venueKind(tags);
	if (!name || !kind || typeof lat !== 'number' || typeof lng !== 'number') return null;
	if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
	return {
		osmId: `${type}/${id}`,
		name,
		kind,
		lat,
		lng,
		openingHours: cleanTag(tags.opening_hours, 200),
		website: safeHttpUrl(tags.website ?? tags['contact:website']),
		cell: cellId(lat, lng)
	};
}
