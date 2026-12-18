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

/**
 * Grid cells (as "y:x") lying wholly inside the union of the polygons: all four corners
 * inside. Cells crossing the edge of coverage are left out, so the app asks Overpass there
 * rather than wrongly showing "no venues". Longitudes beyond ±180° are ignored.
 */
export function coveredCells(polys: Poly[]): Set<string> {
	const corner = new Map<string, boolean>();
	const inside = (y: number, x: number): boolean => {
		const key = `${y}:${x}`;
		let v = corner.get(key);
		if (v === undefined) {
			const lat = y * CELL_DEGREES;
			const lng = x * CELL_DEGREES;
			v = Math.abs(lng) <= 180 && polys.some((p) => inPoly(p, lat, lng));
			corner.set(key, v);
		}
		return v;
	};
	const cells = new Set<string>();
	for (const p of polys) {
		const y0 = Math.floor(p.south / CELL_DEGREES);
		const y1 = Math.ceil(p.north / CELL_DEGREES);
		const x0 = Math.floor(Math.max(p.west, -180) / CELL_DEGREES);
		const x1 = Math.ceil(Math.min(p.east, 180) / CELL_DEGREES);
		for (let y = y0; y < y1; y++) {
			for (let x = x0; x < x1; x++) {
				if (inside(y, x) && inside(y + 1, x) && inside(y, x + 1) && inside(y + 1, x + 1))
					cells.add(`${y}:${x}`);
			}
		}
	}
	return cells;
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
