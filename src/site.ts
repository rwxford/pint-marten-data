// Per-state venues + coverage polygons -> the published site:
//   v1/manifest.json          { version, built, source, tiles: ["35/-79", ...] }
//   v1/tiles/{lat}/{lng}.json { built, cover, cells: { cellId: [venue, ...] } }
// A tile is the 1° square whose south-west grid cell is (lat*20, lng*20); it holds 20 x 20
// cells. `cover` says which of its cells this build covers: "all", or a base64 bitmask of
// 400 bits (bit row*20+col, rows from the south, columns from the west). Covered cells with
// no venues are simply absent from `cells`; uncovered cells are for the app to look up
// elsewhere (Overpass). Every tile with at least one covered cell is listed and written.
import { CELL_DEGREES, type RuleVenue } from './rules.ts';
import { inPoly, type Poly } from './poly.ts';

export const CELLS_PER_TILE = Math.round(1 / CELL_DEGREES); // 20
export const SOURCE = 'OpenStreetMap contributors (ODbL), via Geofabrik extracts';

export interface TileFile {
	built: string;
	cover: string;
	cells: Record<string, Omit<RuleVenue, 'cell'>[]>;
}

export interface Manifest {
	version: 1;
	built: string;
	source: string;
	tiles: string[];
}

const tileOf = (y: number, x: number) =>
	`${Math.floor(y / CELLS_PER_TILE)}/${Math.floor(x / CELLS_PER_TILE)}`;

function parseCell(cell: string): [number, number] {
	const [y, x] = cell.split(':').map(Number);
	return [y, x];
}

/** How far either side of a boundary to probe, in degrees (about 1 cm). */
const PROBE = 1e-7;
/** Boundary segments are sampled at least this often inside a cell, in degrees. */
const SAMPLE_STEP = CELL_DEGREES / 10;

/** The part of segment a→b inside the box, as [t0, t1] along it, or null (Liang–Barsky). */
function clipSegment(
	ax: number,
	ay: number,
	bx: number,
	by: number,
	west: number,
	south: number,
	east: number,
	north: number
): [number, number] | null {
	const dx = bx - ax;
	const dy = by - ay;
	let t0 = 0;
	let t1 = 1;
	const edges: [number, number][] = [
		[-dx, ax - west],
		[dx, east - ax],
		[-dy, ay - south],
		[dy, north - ay]
	];
	for (const [p, q] of edges) {
		if (p === 0) {
			if (q < 0) return null;
			continue;
		}
		const r = q / p;
		if (p < 0) {
			if (r > t1) return null;
			if (r > t0) t0 = r;
		} else {
			if (r < t0) return null;
			if (r < t1) t1 = r;
		}
	}
	return [t0, t1];
}

/**
 * Grid cells (as "y:x") lying wholly inside the union of the polygons. A cell qualifies when
 * its four corners are inside, and no boundary passing through it has uncovered ground on
 * either side within the cell: each boundary segment crossing the cell is sampled along its
 * length, probing a hair's width to each side. That catches bays, notches and holes between
 * the corners, while a border shared by two states (covered on both sides) is fine. Cells
 * crossing the edge of coverage are left out, so the app asks Overpass there rather than
 * wrongly showing "no venues". Longitudes beyond ±180° are ignored.
 */
export function coveredCells(polys: Poly[]): Set<string> {
	const inUnion = (lat: number, lng: number) =>
		Math.abs(lng) <= 180 && polys.some((p) => inPoly(p, lat, lng));
	const corner = new Map<string, boolean>();
	const cornerInside = (y: number, x: number): boolean => {
		const key = `${y}:${x}`;
		let v = corner.get(key);
		if (v === undefined) corner.set(key, (v = inUnion(y * CELL_DEGREES, x * CELL_DEGREES)));
		return v;
	};

	// Cells with all four corners inside.
	const candidates = new Set<string>();
	for (const p of polys) {
		const y0 = Math.floor(p.south / CELL_DEGREES);
		const y1 = Math.ceil(p.north / CELL_DEGREES);
		const x0 = Math.floor(Math.max(p.west, -180) / CELL_DEGREES);
		const x1 = Math.ceil(Math.min(p.east, 180) / CELL_DEGREES);
		for (let y = y0; y < y1; y++) {
			for (let x = x0; x < x1; x++) {
				if (
					cornerInside(y, x) &&
					cornerInside(y + 1, x) &&
					cornerInside(y, x + 1) &&
					cornerInside(y + 1, x + 1)
				)
					candidates.add(`${y}:${x}`);
			}
		}
	}

	// Drop candidates where a boundary passing through leaves part of the cell uncovered.
	const gaps = new Set<string>();
	for (const p of polys) {
		for (const ring of p.rings) {
			const pts = ring.points;
			for (let i = 0; i + 1 < pts.length; i++) {
				const [ax, ay] = pts[i];
				const [bx, by] = pts[i + 1];
				const len = Math.hypot(bx - ax, by - ay);
				if (len === 0) continue;
				const nx = -(by - ay) / len;
				const ny = (bx - ax) / len;
				const cy0 = Math.floor(Math.min(ay, by) / CELL_DEGREES);
				const cy1 = Math.floor(Math.max(ay, by) / CELL_DEGREES);
				const cx0 = Math.floor(Math.min(ax, bx) / CELL_DEGREES);
				const cx1 = Math.floor(Math.max(ax, bx) / CELL_DEGREES);
				for (let y = cy0; y <= cy1; y++) {
					for (let x = cx0; x <= cx1; x++) {
						const id = `${y}:${x}`;
						if (!candidates.has(id) || gaps.has(id)) continue;
						const south = y * CELL_DEGREES;
						const west = x * CELL_DEGREES;
						const north = south + CELL_DEGREES;
						const east = west + CELL_DEGREES;
						const clip = clipSegment(ax, ay, bx, by, west, south, east, north);
						if (!clip) continue;
						const [t0, t1] = clip;
						const steps = Math.max(2, Math.ceil(((t1 - t0) * len) / SAMPLE_STEP) + 1);
						for (let k = 0; k <= steps; k++) {
							const t = t0 + ((t1 - t0) * k) / steps;
							const px = ax + (bx - ax) * t;
							const py = ay + (by - ay) * t;
							const gap = [1, -1].some((side) => {
								const qx = px + side * PROBE * nx;
								const qy = py + side * PROBE * ny;
								const inCell = qx > west && qx < east && qy > south && qy < north;
								return inCell && !inUnion(qy, qx);
							});
							if (gap) {
								gaps.add(id);
								break;
							}
						}
					}
				}
			}
		}
	}
	for (const id of gaps) candidates.delete(id);
	return candidates;
}

/** "all" or a base64 400-bit mask of the covered cells in one tile. */
export function encodeCover(tile: string, covered: Iterable<string>): string {
	const [ty, tx] = tile.split('/').map(Number);
	const bits = new Uint8Array((CELLS_PER_TILE * CELLS_PER_TILE) / 8);
	let count = 0;
	for (const cell of covered) {
		const [y, x] = parseCell(cell);
		const bit = (y - ty * CELLS_PER_TILE) * CELLS_PER_TILE + (x - tx * CELLS_PER_TILE);
		bits[bit >> 3] |= 1 << (bit & 7);
		count++;
	}
	return count === CELLS_PER_TILE * CELLS_PER_TILE ? 'all' : Buffer.from(bits).toString('base64');
}

/** Inverse of encodeCover, for tests and checks. */
export function decodeCover(tile: string, cover: string): Set<string> {
	const [ty, tx] = tile.split('/').map(Number);
	const cells = new Set<string>();
	const bits = cover === 'all' ? null : Buffer.from(cover, 'base64');
	for (let bit = 0; bit < CELLS_PER_TILE * CELLS_PER_TILE; bit++) {
		if (bits && !(bits[bit >> 3] & (1 << (bit & 7)))) continue;
		const row = Math.floor(bit / CELLS_PER_TILE);
		const col = bit % CELLS_PER_TILE;
		cells.add(`${ty * CELLS_PER_TILE + row}:${tx * CELLS_PER_TILE + col}`);
	}
	return cells;
}

/**
 * Builds every tile and the manifest. Venues are deduplicated by osmId (state extracts
 * overlap at borders) and kept only in covered cells. Output is deterministic for the same
 * input and `built` stamp.
 */
export function buildSite(
	venueLists: RuleVenue[][],
	polys: Poly[],
	built: string
): { manifest: Manifest; tiles: Map<string, TileFile> } {
	const covered = coveredCells(polys);
	const byId = new Map<string, RuleVenue>();
	for (const list of venueLists) for (const v of list) byId.set(v.osmId, v);

	const coverByTile = new Map<string, string[]>();
	for (const cell of covered) {
		const [y, x] = parseCell(cell);
		const t = tileOf(y, x);
		let list = coverByTile.get(t);
		if (!list) coverByTile.set(t, (list = []));
		list.push(cell);
	}

	const cellsByTile = new Map<string, Map<string, Omit<RuleVenue, 'cell'>[]>>();
	const sorted = [...byId.values()].sort((a, b) =>
		a.osmId < b.osmId ? -1 : a.osmId > b.osmId ? 1 : 0
	);
	for (const v of sorted) {
		if (!covered.has(v.cell)) continue;
		const [y, x] = parseCell(v.cell);
		const t = tileOf(y, x);
		let cells = cellsByTile.get(t);
		if (!cells) cellsByTile.set(t, (cells = new Map()));
		const { cell, ...rest } = v;
		let list = cells.get(cell);
		if (!list) cells.set(cell, (list = []));
		list.push(rest);
	}

	const keys = [...coverByTile.keys()].sort();
	const tiles = new Map<string, TileFile>();
	for (const key of keys) {
		const cellMap = cellsByTile.get(key) ?? new Map();
		const cells: TileFile['cells'] = {};
		for (const id of [...cellMap.keys()].sort()) cells[id] = cellMap.get(id)!;
		tiles.set(key, { built, cover: encodeCover(key, coverByTile.get(key)!), cells });
	}
	return { manifest: { version: 1, built, source: SOURCE, tiles: keys }, tiles };
}
