// Osmosis polygon (.poly) files, as Geofabrik publishes next to each extract: which area an
// extract covers. https://wiki.openstreetmap.org/wiki/Osmosis/Polygon_Filter_File_Format

export interface Ring {
	hole: boolean;
	/** [lng, lat] pairs. */
	points: [number, number][];
	south: number;
	west: number;
	north: number;
	east: number;
}

export interface Poly {
	rings: Ring[];
	south: number;
	west: number;
	north: number;
	east: number;
}

export function parsePoly(text: string): Poly {
	const lines = text.split(/\r?\n/).map((l) => l.trim());
	const rings: Ring[] = [];
	let i = 1; // first line is the polygon's name
	while (i < lines.length) {
		const name = lines[i++];
		if (!name) continue;
		if (name === 'END') break;
		const points: [number, number][] = [];
		while (i < lines.length && lines[i] !== 'END') {
			const [lng, lat] = lines[i++].split(/\s+/).map(Number);
			if (Number.isFinite(lng) && Number.isFinite(lat)) points.push([lng, lat]);
		}
		i++; // the ring's END
		if (points.length < 3) continue;
		const lats = points.map((p) => p[1]);
		const lngs = points.map((p) => p[0]);
		rings.push({
			hole: name.startsWith('!'),
			points,
			south: Math.min(...lats),
			north: Math.max(...lats),
			west: Math.min(...lngs),
			east: Math.max(...lngs)
		});
	}
	if (!rings.some((r) => !r.hole)) throw new Error('Polygon file has no outer ring');
	const outer = rings.filter((r) => !r.hole);
	return {
		rings,
		south: Math.min(...outer.map((r) => r.south)),
		north: Math.max(...outer.map((r) => r.north)),
		west: Math.min(...outer.map((r) => r.west)),
		east: Math.max(...outer.map((r) => r.east))
	};
}

function inRing(r: Ring, lat: number, lng: number): boolean {
	if (lat < r.south || lat > r.north || lng < r.west || lng > r.east) return false;
	let inside = false;
	const pts = r.points;
	for (let a = 0, b = pts.length - 1; a < pts.length; b = a++) {
		const [xa, ya] = pts[a];
		const [xb, yb] = pts[b];
		if (ya > lat !== yb > lat && lng < ((xb - xa) * (lat - ya)) / (yb - ya) + xa) inside = !inside;
	}
	return inside;
}

/** Inside an outer ring and not inside a hole. */
export function inPoly(p: Poly, lat: number, lng: number): boolean {
	if (lat < p.south || lat > p.north || lng < p.west || lng > p.east) return false;
	let inside = false;
	for (const r of p.rings) {
		if (!inRing(r, lat, lng)) continue;
		if (r.hole) return false;
		inside = true;
	}
	return inside;
}
