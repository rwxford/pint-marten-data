// Checks that src/rules.ts is a byte-for-byte copy of the app's src/lib/venues/rules.ts, so the
// pre-built tiles and the app's live Overpass search build venues the same way.
//   node scripts/check-rules.ts           fail if they differ
//   node scripts/check-rules.ts --write   replace the copy with the app's version
// RULES_REF picks the app branch or commit (default: main).
import { readFileSync, writeFileSync } from 'node:fs';

const ref = process.env.RULES_REF || 'main';
const url = `https://raw.githubusercontent.com/rwxford/pint-marten/${ref}/src/lib/venues/rules.ts`;
const local = new URL('../src/rules.ts', import.meta.url);

const res = await fetch(url);
if (!res.ok) {
	console.error(`Could not fetch the app's rules (${res.status}): ${url}`);
	process.exit(1);
}
const upstream = await res.text();
if (process.argv.includes('--write')) {
	writeFileSync(local, upstream);
	console.log(`src/rules.ts updated from ${ref}`);
} else if (readFileSync(local, 'utf8') !== upstream) {
	console.error(`src/rules.ts differs from the app's ${ref}. Run: npm run sync-rules`);
	process.exit(1);
} else {
	console.log(`src/rules.ts matches the app's ${ref}`);
}
