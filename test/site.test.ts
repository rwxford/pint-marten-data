import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { inPoly, parsePoly } from '../src/poly.ts';
import { cellId, toOsmVenue, type RuleVenue } from '../src/rules.ts';
import { buildSite, coveredCells, decodeCover, encodeCover } from '../src/site.ts';

/** A rectangle as a .poly file, with an optional hole. */
function rectPoly(s: number, w: number, n: number, e: number, hole?: number[]): string {
	const ring = (a: number, b: number, c: number, d: number) =>
		[`${b} ${a}`, `${d} ${a}`, `${d} ${c}`, `${b} ${c}`, `${b} ${a}`].join('\n');
	let text = `test\n1\n${ring(s, w, n, e)}\nEND\n`;
	if (hole) text += `!2\n${ring(hole[0], hole[1], hole[2], hole[3])}\nEND\n`;
	return text + 'END\n';
}

const venue = (id: number, lat: number, lng: number): RuleVenue =>
	toOsmVenue('node', id, lat, lng, { amenity: 'bar', name: `Bar ${id}` })!;

describe('poly', () => {
	it('reads outer rings and holes', () => {
		const p = parsePoly(rectPoly(35, -79, 36, -78, [35.4, -78.6, 35.6, -78.4]));
		assert.equal(p.rings.length, 2);
		assert.ok(inPoly(p, 35.2, -78.8));
		assert.ok(!inPoly(p, 35.5, -78.5), 'inside the hole');
		assert.ok(!inPoly(p, 36.5, -78.5), 'outside');
	});

	it('rejects a file with no outer ring', () => {
		assert.throws(() => parsePoly('x\nEND\n'));
	});
});

describe('coverage', () => {
	it('covers only cells wholly inside the polygons, with negative longitudes', () => {
		// 0.1° x 0.1°, offset half a cell: 1 cell wholly inside (row 701, col -1573), others cut.
		const p = parsePoly(rectPoly(35.025, -78.675, 35.125, -78.575));
		const cells = coveredCells([p]);
		assert.deepEqual([...cells], ['701:-1573']);
	});

	it('covers cells that straddle two neighbouring polygons', () => {
		// Real boundaries never sit exactly on grid lines; pad the outer edges a little.
		const west = parsePoly(rectPoly(34.999, -79.001, 36.001, -78.525));
		const east = parsePoly(rectPoly(34.999, -78.525, 36.001, -77.999));
		const both = coveredCells([west, east]);
		assert.equal(both.size, 20 * 20, 'the whole 1° tile');
		assert.ok(!coveredCells([west]).has('700:-1571'));
		assert.ok(both.has('700:-1571'));
	});

	it('encodes a tile\'s cover as "all" or a mask that decodes back', () => {
		const all = decodeCover('35/-79', 'all');
		assert.equal(all.size, 400);
		assert.equal(encodeCover('35/-79', all), 'all');
		const some = new Set(['700:-1580', '719:-1561', '705:-1570']);
		const mask = encodeCover('35/-79', some);
		assert.notEqual(mask, 'all');
		assert.deepEqual(decodeCover('35/-79', mask), some);
	});
});

describe('buildSite', () => {
	const ncLike = parsePoly(rectPoly(34.999, -79.001, 36.0004, -77.999));
	const neighbour = parsePoly(rectPoly(36.0004, -79.001, 37.001, -77.999));

	it('puts venues in their tile and cell, dedupes across states, drops uncovered ones', () => {
		const a = venue(1, 35.78, -78.64);
		const edge = venue(2, 35.999, -78.001); // last cell of tile 35/-79
		const north = venue(3, 36.001, -78.999); // first cell of tile 36/-79
		const outside = venue(4, 40, -75);
		const { manifest, tiles } = buildSite(
			[[a, edge, outside], [a, north]],
			[ncLike, neighbour],
			'2026-12-21T04:00:00Z'
		);
		assert.deepEqual(manifest.tiles, ['35/-79', '36/-79']);
		const t35 = tiles.get('35/-79')!;
		assert.equal(t35.cover, 'all');
		assert.deepEqual(Object.keys(t35.cells), [cellId(35.78, -78.64), cellId(35.999, -78.001)].sort());
		const { cell: _cell, ...rest } = a;
		assert.deepEqual(t35.cells[a.cell], [rest]);
		assert.deepEqual(Object.keys(tiles.get('36/-79')!.cells), [north.cell]);
		assert.equal(JSON.stringify([...tiles.values()]).includes('Bar 4'), false);
	});

	it('lists covered tiles with no venues, and leaves out empty cells', () => {
		const { manifest, tiles } = buildSite([[]], [ncLike], 'x');
		assert.deepEqual(manifest.tiles, ['35/-79']);
		assert.deepEqual(tiles.get('35/-79')!.cells, {});
	});

	it('is deterministic', () => {
		const lists = [[venue(9, 35.5, -78.5), venue(8, 35.5, -78.5)], [venue(7, 35.1, -78.9)]];
		const one = buildSite(lists, [ncLike], 'x');
		const two = buildSite([lists[1], [...lists[0]].reverse()], [ncLike], 'x');
		assert.equal(JSON.stringify([...one.tiles]), JSON.stringify([...two.tiles]));
		assert.deepEqual(
			one.tiles.get('35/-79')!.cells[cellId(35.5, -78.5)].map((v) => v.osmId),
			['node/8', 'node/9']
		);
	});
});
