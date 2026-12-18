// Command-line entry points for the build workflow.
//   node scripts/cli.ts convert <out.json>          GeoJSON sequence on stdin -> venues JSON
//   node scripts/cli.ts site <siteDir> <stateDir>...  each stateDir has venues.json + region.poly
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { gzipSync } from 'node:zlib';
import { convertLines } from '../src/convert.ts';
import { parsePoly } from '../src/poly.ts';
import type { RuleVenue } from '../src/rules.ts';
import { buildSite } from '../src/site.ts';

const [command, ...args] = process.argv.slice(2);

async function convert(out: string) {
	const lines: string[] = [];
	for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity }))
		lines.push(line);
	const { venues, read } = convertLines(lines);
	writeFileSync(out, JSON.stringify(venues));
	console.log(JSON.stringify({ read, venues: venues.length }));
}

function site(siteDir: string, stateDirs: string[]) {
	const venueLists: RuleVenue[][] = [];
	const polys = [];
	for (const dir of stateDirs) {
		const names = readdirSync(dir);
		if (!names.includes('venues.json') || !names.includes('region.poly'))
			throw new Error(`${dir}: missing venues.json or region.poly`);
		venueLists.push(JSON.parse(readFileSync(join(dir, 'venues.json'), 'utf8')));
		polys.push(parsePoly(readFileSync(join(dir, 'region.poly'), 'utf8')));
	}
	const built = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
	const { manifest, tiles } = buildSite(venueLists, polys, built);
	const root = join(siteDir, 'v1');
	let raw = 0;
	let gz = 0;
	let venues = 0;
	let largest = { tile: '', bytes: 0 };
	for (const [key, tile] of tiles) {
		const body = JSON.stringify(tile);
		mkdirSync(join(root, 'tiles', key.split('/')[0]), { recursive: true });
		writeFileSync(join(root, 'tiles', `${key}.json`), body);
		const bytes = Buffer.byteLength(body);
		raw += bytes;
		gz += gzipSync(body).length;
		if (bytes > largest.bytes) largest = { tile: key, bytes };
		for (const list of Object.values(tile.cells)) venues += list.length;
	}
	writeFileSync(join(root, 'manifest.json'), JSON.stringify(manifest));
	console.log(
		JSON.stringify({ states: stateDirs.length, venues, tiles: tiles.size, raw, gz, largest })
	);
}

if (command === 'convert' && args.length === 1) await convert(args[0]);
else if (command === 'site' && args.length >= 2) site(args[0], args.slice(1));
else {
	console.error('usage: cli.ts convert <out.json> | site <siteDir> <stateDir>...');
	process.exit(2);
}
