import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { convertLines, featurePoint, type Feature } from '../src/convert.ts';
import { toOsmVenue, type RuleVenue } from '../src/rules.ts';

interface OverpassElement {
	type: string;
	id: number;
	lat?: number;
	lon?: number;
	center?: { lat: number; lon: number };
	tags?: Record<string, string>;
}

const fixture = JSON.parse(
	readFileSync(new URL('./fixtures/overpass-raleigh.json', import.meta.url), 'utf8')
) as { elements: OverpassElement[] };

/** What the app's parseOverpass does with each element (src/lib/venues/osm.ts). */
function viaOverpass(elements: OverpassElement[]): RuleVenue[] {
	return elements
		.map((el) => toOsmVenue(el.type, el.id, el.lat ?? el.center?.lat, el.lon ?? el.center?.lon, el.tags))
		.filter((v): v is RuleVenue => v !== null);
}

/** The same features as osmium would export them: ways and relations as areas around their centre. */
function asGeojsonseq(elements: OverpassElement[]): string[] {
	return elements.map((el) => {
		const lat = el.lat ?? el.center!.lat;
		const lng = el.lon ?? el.center!.lon;
		const d = 0.0004;
		const ring = [
			[lng - d, lat - d],
			[lng + d, lat - d],
			[lng + d, lat + d],
			[lng - d, lat + d],
			[lng - d, lat - d]
		];
		const geometry =
			el.type === 'node'
				? { type: 'Point', coordinates: [lng, lat] }
				: el.type === 'way'
					? { type: 'Polygon', coordinates: [ring] }
					: { type: 'MultiPolygon', coordinates: [[ring]] };
		const f: Feature = {
			type: 'Feature',
			geometry,
			properties: { '@type': el.type, '@id': el.id, ...el.tags }
		};
		return '\u001e' + JSON.stringify(f);
	});
}

const byId = (a: RuleVenue, b: RuleVenue) => (a.osmId < b.osmId ? -1 : 1);

describe('convert', () => {
	it('gives the same venues as the app gets from Overpass for the Raleigh fixture', () => {
		const expected = viaOverpass(fixture.elements).sort(byId);
		assert.ok(expected.length >= 5, 'fixture should yield several venues');
		const { venues } = convertLines(asGeojsonseq(fixture.elements));
		assert.deepEqual(venues, expected);
	});

	it("uses the centre of a feature's bounding box, like Overpass's out center", () => {
		assert.deepEqual(featurePoint({ type: 'Point', coordinates: [-78.6, 35.7] }), {
			lat: 35.7,
			lng: -78.6
		});
		assert.deepEqual(
			featurePoint({
				type: 'LineString',
				coordinates: [
					[-78.64, 35.78],
					[-78.6, 35.8],
					[-78.62, 35.79]
				]
			}),
			{ lat: 35.79, lng: -78.62 }
		);
		assert.equal(featurePoint({ type: 'Polygon', coordinates: [] }), null);
		assert.equal(featurePoint(null), null);
	});

	it('keeps one venue per OSM object and drops unusable features', () => {
		const pub = { '@type': 'way', '@id': 5, amenity: 'pub', name: 'Twice Pub' };
		const square = [
			[0, 0],
			[0.001, 0],
			[0.001, 0.001],
			[0, 0]
		];
		const lines = [
			JSON.stringify({ geometry: { type: 'LineString', coordinates: square }, properties: pub }),
			'\u001e' + JSON.stringify({ geometry: { type: 'Polygon', coordinates: [square] }, properties: pub }),
			JSON.stringify({ geometry: { type: 'Point', coordinates: [0, 0] }, properties: { '@type': 'node', '@id': 6, amenity: 'pub' } }),
			JSON.stringify({ geometry: { type: 'Point', coordinates: [0, 0] }, properties: { amenity: 'pub', name: 'No id' } }),
			''
		];
		const { venues, read } = convertLines(lines);
		assert.equal(read, 4);
		assert.deepEqual(
			venues.map((v) => v.osmId),
			['way/5']
		);
	});
});
