/**
 * The New York City subway as Journey sees it: stations, lines, the order each
 * line's trains stop in, and what a ride covers.
 *
 * The data comes from the MTA's static GTFS feed (scripts/subway-data.mjs). A
 * "station" is a GTFS parent stop, so a transfer complex like Times Sq counts once
 * per platform group, as the MTA counts its stations.
 */

export interface SubwayData {
  source: string;
  version: string;
  /** id → [name, lat, lon] */
  stations: Record<string, [string, number, number]>;
  lines: SubwayLine[];
}

export interface SubwayLine {
  id: string;
  name: string;
  color: string;
  text: string;
  /** The stop patterns this line's trains run, in one direction, most common first. */
  patterns: string[][];
}

export interface Station {
  id: string;
  name: string;
  lat: number;
  lon: number;
}

/** A line's stations in order: the trunk first, then any branches. */
export interface StripSegment {
  /** For a branch: the station it leaves the rest of the line from. */
  from?: string;
  stops: string[];
}

export interface RidePath {
  /** Every station the train went through, in travel order. */
  path: string[];
  /** The ones it stopped at, the stations you got on and off at included. */
  stopped: string[];
}

export type StationState = 'stopped' | 'passed';

export function station(data: SubwayData, id: string): Station {
  const [name, lat, lon] = data.stations[id];
  return { id, name, lat, lon };
}

export const lineById = (data: SubwayData, id: string) => data.lines.find((l) => l.id === id);

/** Every line that stops at a station. */
export function linesAt(data: SubwayData, id: string): SubwayLine[] {
  return data.lines.filter((l) => l.patterns.some((p) => p.includes(id)));
}

/** Every station a line ever stops at. */
export function lineStations(line: SubwayLine): Set<string> {
  return new Set(line.patterns.flat());
}

/**
 * A line's stations as a strip map: the longest pattern is the trunk, stations only
 * some trains stop at go in between their neighbours, and branches that run off to
 * another terminal are listed after the trunk.
 */
export function lineStrip(line: SubwayLine): StripSegment[] {
  const trunk = [...line.patterns].sort((a, b) => b.length - a.length)[0];
  const segments: StripSegment[] = [{ stops: [...trunk] }];
  const placed = new Set(trunk);
  const where = (id: string) => {
    for (const s of segments) {
      const i = s.stops.indexOf(id);
      if (i >= 0) return { s, i };
    }
    return undefined;
  };
  for (let changed = true; changed; ) {
    changed = false;
    for (const p of line.patterns) {
      for (let i = 0; i < p.length; i++) {
        if (placed.has(p[i])) continue;
        let j = i;
        while (j < p.length && !placed.has(p[j])) j++;
        const run = p.slice(i, j);
        const before = i > 0 ? where(p[i - 1]) : undefined;
        const after = j < p.length ? where(p[j]) : undefined;
        if (before && after && before.s === after.s) {
          // Stops only some trains make, between two the strip already has.
          if (before.i < after.i) before.s.stops.splice(before.i + 1, 0, ...run);
          else after.s.stops.splice(after.i + 1, 0, ...[...run].reverse());
        } else if (before) {
          segments.push({ from: p[i - 1], stops: run });
        } else if (after) {
          segments.push({ from: p[j], stops: [...run].reverse() });
        } else {
          segments.push({ stops: run });
        }
        run.forEach((id) => placed.add(id));
        changed = true;
        i = j - 1;
      }
    }
  }
  return segments;
}

/** All patterns of all lines, built once per data set. */
const allPatterns = new WeakMap<SubwayData, string[][]>();
function patternsOf(data: SubwayData) {
  let all = allPatterns.get(data);
  if (!all) allPatterns.set(data, (all = data.lines.flatMap((l) => l.patterns)));
  return all;
}

/**
 * The stations a train runs through without stopping between two consecutive stops:
 * the shortest run of stations any line stops at between the same two stations.
 * An express between 86 St and 59 St on Lexington runs past 77 St and 68 St.
 */
export function passedBetween(data: SubwayData, a: string, b: string): string[] {
  let best: string[] | undefined;
  for (const p of patternsOf(data)) {
    const i = p.indexOf(a);
    if (i < 0) continue;
    const j = p.indexOf(b);
    if (j < 0 || Math.abs(i - j) < 2) continue;
    const mid = i < j ? p.slice(i + 1, j) : p.slice(j + 1, i).reverse();
    if (!best || mid.length < best.length) best = mid;
  }
  return best ?? [];
}

/**
 * What a ride covers: the stops the line's most common train between the two stations
 * makes, and the stations it runs through on the way. Undefined when no train on the
 * line runs between them (two different branches, say).
 */
export function ridePath(data: SubwayData, lineId: string, from: string, to: string): RidePath | undefined {
  const line = lineById(data, lineId);
  if (!line || from === to) return undefined;
  const p = line.patterns.find((x) => x.includes(from) && x.includes(to));
  if (!p) return undefined;
  const i = p.indexOf(from);
  const j = p.indexOf(to);
  const stopped = i < j ? p.slice(i, j + 1) : p.slice(j, i + 1).reverse();
  const path: string[] = [stopped[0]];
  for (let k = 1; k < stopped.length; k++) {
    for (const m of passedBetween(data, stopped[k - 1], stopped[k])) if (!path.includes(m) && !stopped.includes(m)) path.push(m);
    path.push(stopped[k]);
  }
  return { path, stopped };
}

export interface RideLike {
  line: string;
  path: string[];
  stopped: string[];
}

export interface SubwayProgress {
  /** Stations you've stopped at or passed through. */
  states: Map<string, StationState>;
  total: number;
  reached: number;
  stoppedAt: number;
  /** Per line: stations reached out of the line's own stations. */
  byLine: Map<string, { reached: number; total: number }>;
}

export function progress(data: SubwayData, rides: RideLike[]): SubwayProgress {
  const states = new Map<string, StationState>();
  for (const r of rides) for (const id of r.stopped) states.set(id, 'stopped');
  for (const r of rides) for (const id of r.path) if (!states.has(id)) states.set(id, 'passed');
  // Only stations still in the current data count (a closed station drops out).
  for (const id of [...states.keys()]) if (!data.stations[id]) states.delete(id);
  const byLine = new Map<string, { reached: number; total: number }>();
  for (const l of data.lines) {
    const all = lineStations(l);
    byLine.set(l.id, { reached: [...all].filter((id) => states.has(id)).length, total: all.size });
  }
  return {
    states,
    total: Object.keys(data.stations).length,
    reached: states.size,
    stoppedAt: [...states.values()].filter((s) => s === 'stopped').length,
    byLine,
  };
}

/** Lazily loaded: the data is about 40 KB and only this tab needs it. */
let loading: Promise<SubwayData> | undefined;
export function loadSubway(): Promise<SubwayData> {
  loading ??= import('../data/subway.json').then((m) => m.default as unknown as SubwayData);
  return loading;
}
