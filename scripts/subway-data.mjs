#!/usr/bin/env node
// Builds src/data/subway.json from the MTA's static GTFS feed for the subway.
//
//   curl -sSLo gtfs.zip https://rrgtfsfeeds.s3.amazonaws.com/gtfs_subway.zip && unzip -d gtfs gtfs.zip
//   node scripts/subway-data.mjs gtfs
//
// Keeps what the Subway tab needs: every station (GTFS parent stop) with its name and
// position, and for each line the distinct stop patterns its trains run, most common first.
// The Staten Island Railway is left out. Express variants (6X, 7X, FX) count as their line.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
if (!dir) {
  console.error('usage: node scripts/subway-data.mjs <unzipped gtfs folder>');
  process.exit(1);
}

/** Minimal CSV reader: GTFS quotes fields that contain commas. */
function* rows(file) {
  const text = readFileSync(join(dir, file), 'utf8').replace(/^﻿/, '');
  let header;
  for (const line of text.split(/\r?\n/)) {
    if (!line) continue;
    const cells = [];
    let cur = '';
    let quoted = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (quoted) {
        if (ch === '"' && line[i + 1] === '"') (cur += '"'), i++;
        else if (ch === '"') quoted = false;
        else cur += ch;
      } else if (ch === '"') quoted = true;
      else if (ch === ',') cells.push(cur), (cur = '');
      else cur += ch;
    }
    cells.push(cur);
    if (!header) header = cells;
    else yield Object.fromEntries(header.map((h, i) => [h, cells[i] ?? '']));
  }
}

const lineOf = (route) => route.replace(/X$/, '');
const SKIP = new Set(['SI']);
const MIN_TRIPS = 3;

const stations = new Map();
for (const s of rows('stops.txt')) if (s.location_type === '1') stations.set(s.stop_id, s);

const routes = new Map();
for (const r of rows('routes.txt')) if (!SKIP.has(r.route_id) && !r.route_id.endsWith('X')) routes.set(r.route_id, r);

const trips = new Map();
for (const t of rows('trips.txt')) if (!SKIP.has(t.route_id)) trips.set(t.trip_id, t);

const seqs = new Map();
for (const st of rows('stop_times.txt')) {
  if (!trips.has(st.trip_id)) continue;
  const parent = /[NS]$/.test(st.stop_id) ? st.stop_id.slice(0, -1) : st.stop_id;
  let list = seqs.get(st.trip_id);
  if (!list) seqs.set(st.trip_id, (list = []));
  list.push([Number(st.stop_sequence), parent]);
}

// Count each distinct pattern per line, all written in direction 1's order.
const counts = new Map();
for (const [tripId, list] of seqs) {
  const t = trips.get(tripId);
  list.sort((a, b) => a[0] - b[0]);
  let ids = list.map((x) => x[1]).filter((id, i, a) => id !== a[i - 1]);
  if (t.direction_id === '0') ids = ids.reverse();
  const line = lineOf(t.route_id);
  let byPattern = counts.get(line);
  if (!byPattern) counts.set(line, (byPattern = new Map()));
  const key = ids.join(' ');
  byPattern.set(key, (byPattern.get(key) ?? 0) + 1);
}

const used = new Set();
const lines = [];
for (const [id, r] of routes) {
  const byPattern = counts.get(id);
  if (!byPattern) continue;
  const patterns = [...byPattern.entries()]
    .filter(([, n]) => n >= MIN_TRIPS)
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .map(([k]) => k.split(' '))
    .filter((p) => p.length > 1);
  if (!patterns.length) continue;
  patterns.flat().forEach((s) => used.add(s));
  lines.push({
    id,
    name: r.route_long_name,
    color: `#${r.route_color || '7C858C'}`,
    text: `#${r.route_text_color || 'FFFFFF'}`,
    sort: Number(r.route_sort_order) || 99,
    patterns,
  });
}
lines.sort((a, b) => a.sort - b.sort);

const out = {
  source: 'MTA New York City Transit static GTFS (subway)',
  version: [...rows('feed_info.txt')][0]?.feed_version ?? '',
  stations: Object.fromEntries(
    [...used].sort().map((id) => {
      const s = stations.get(id);
      return [id, [s.stop_name, Number(Number(s.stop_lat).toFixed(5)), Number(Number(s.stop_lon).toFixed(5))]];
    }),
  ),
  lines: lines.map(({ sort: _sort, ...l }) => l),
};
writeFileSync(new URL('../src/data/subway.json', import.meta.url), JSON.stringify(out) + '\n');
console.log(`${Object.keys(out.stations).length} stations, ${out.lines.length} lines, ${out.lines.reduce((n, l) => n + l.patterns.length, 0)} patterns`);
