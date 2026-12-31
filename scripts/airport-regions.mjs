// Builds src/data/regions.json: the state, province or region each airport is in.
//
//   pip download airportsdata --no-deps && unzip airportsdata-*.whl -d airportsdata
//   node scripts/airport-regions.mjs airportsdata/airportsdata/airports.csv
//
// Only airports in src/data/airports.json are kept. Codes are run together, three letters each.
import { readFileSync, writeFileSync } from 'node:fs';

const [csv] = process.argv.slice(2);
if (!csv) throw new Error('Usage: node scripts/airport-regions.mjs <airports.csv>');
const cells = (line) => [...line.matchAll(/"((?:[^"]|"")*)"|([^,]+)|(?<=,)(?=,|$)/g)].map((m) => (m[1] ?? m[2] ?? '').replaceAll('""', '"'));
const [head, ...rows] = readFileSync(csv, 'utf8').trim().split(/\r?\n/).map(cells);
const col = (name) => head.indexOf(name);
const root = new URL('../src/data/', import.meta.url);
const ours = new Map(JSON.parse(readFileSync(new URL('airports.json', root), 'utf8')).map(([iata, , , country]) => [iata, country]));

const out = {};
for (const r of rows) {
  const [iata, region, country] = [r[col('iata')], r[col('subd')], r[col('country')]];
  // Skip codes that have been reused for an airport in another country.
  if (!iata || !region || ours.get(iata) !== country) continue;
  ((out[country] ??= {})[region] ??= []).push(iata);
}
const sorted = (o, f) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, f(o[k])]));
const json = JSON.stringify(sorted(out, (regions) => sorted(regions, (codes) => codes.sort().join(''))));
writeFileSync(new URL('regions.json', root), json + '\n');
console.log(`${rows.length} rows, ${Object.keys(out).length} countries, ${(json.length / 1024).toFixed(0)} KB`);
