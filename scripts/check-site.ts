// Checks a built site before it is published: the manifest's shape, and that every listed
// tile exists, carries the same build stamp, and holds only well-formed venues in cells that
// belong to the tile and are marked covered. Usage: node scripts/check-site.ts <siteDir>
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cellId } from '../src/rules.ts';
import { decodeCover, type Manifest, type TileFile } from '../src/site.ts';

const KINDS = new Set(['brewery', 'cidery', 'meadery', 'pub', 'bar', 'biergarten', 'bottle_shop']);
const root = join(process.argv[2] ?? '', 'v1');
const errors: string[] = [];
const fail = (msg: string) => {
	if (errors.length < 50) errors.push(msg);
};

const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8')) as Manifest;
if (manifest.version !== 1) fail('manifest.version is not 1');
if (typeof manifest.built !== 'string' || Number.isNaN(Date.parse(manifest.built)))
	fail('manifest.built is not a date');
if (!Array.isArray(manifest.tiles) || manifest.tiles.length === 0) fail('manifest lists no tiles');
if (!/ODbL/.test(manifest.source ?? '')) fail('manifest.source lacks the ODbL credit');

let venues = 0;
for (const key of manifest.tiles ?? []) {
	if (!/^-?\d+\/-?\d+$/.test(key)) {
		fail(`bad tile key ${key}`);
		continue;
	}
	const tile = JSON.parse(readFileSync(join(root, 'tiles', `${key}.json`), 'utf8')) as TileFile;
	if (tile.built !== manifest.built) fail(`${key}: built ${tile.built} != manifest`);
	let covered: Set<string>;
	try {
		covered = decodeCover(key, tile.cover);
	} catch {
		fail(`${key}: bad cover`);
		continue;
	}
	if (covered.size === 0) fail(`${key}: listed but covers no cells`);
	for (const [cell, list] of Object.entries(tile.cells)) {
		if (!covered.has(cell)) fail(`${key}: cell ${cell} is not in the tile's cover`);
		if (!Array.isArray(list) || list.length === 0) fail(`${key}: cell ${cell} is empty`);
		for (const v of list) {
			venues++;
			const ok =
				/^(node|way|relation)\/\d+$/.test(v.osmId) &&
				typeof v.name === 'string' &&
				v.name.length > 0 &&
				KINDS.has(v.kind) &&
				Number.isFinite(v.lat) &&
				Number.isFinite(v.lng) &&
				cellId(v.lat, v.lng) === cell &&
				(v.openingHours === null || typeof v.openingHours === 'string') &&
				(v.website === null || /^https?:\/\//.test(v.website)) &&
				!('cell' in v);
			if (!ok) fail(`${key}: bad venue ${JSON.stringify(v).slice(0, 200)}`);
		}
	}
}

if (errors.length) {
	console.error(errors.join('\n'));
	process.exit(1);
}
console.log(`site ok: ${manifest.tiles.length} tiles, ${venues} venues, built ${manifest.built}`);
