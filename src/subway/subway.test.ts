import raw from '../data/subway.json';
import { lineById, lineStrip, passedBetween, progress, ridePath, station, type SubwayData } from './subway';

const data = raw as unknown as SubwayData;
const names = (ids: string[]) => ids.map((id) => station(data, id).name);

describe('subway data', () => {
  it('has every station the MTA runs trains to, without Staten Island', () => {
    const n = Object.keys(data.stations).length;
    expect(n).toBeGreaterThan(460);
    expect(n).toBeLessThan(500);
    expect(data.lines.map((l) => l.id)).toEqual(expect.arrayContaining(['A', 'C', 'E', 'G', 'L', '1', '7', 'GS']));
    expect(data.lines.find((l) => l.id === 'SI')).toBeUndefined();
    // Every stop a line makes is a known station.
    for (const l of data.lines) for (const p of l.patterns) for (const id of p) expect(data.stations[id]).toBeDefined();
  });
});

describe('a ride', () => {
  it('marks the stops an express made and the local stations it ran through', () => {
    // 4 train, 86 St to Brooklyn Bridge-City Hall.
    const r = ridePath(data, '4', '626', '640')!;
    expect(names(r.stopped)).toEqual(['86 St', '59 St', 'Grand Central-42 St', '14 St-Union Sq', 'Brooklyn Bridge-City Hall']);
    const passed = r.path.filter((id) => !r.stopped.includes(id));
    expect(names(passed)).toEqual(['77 St', '68 St-Hunter College', '51 St', '33 St', '28 St', '23 St-Baruch College', 'Astor Pl', 'Bleecker St', 'Spring St', 'Canal St']);
    // In order, from where you got on to where you got off.
    expect(r.path[0]).toBe('626');
    expect(r.path.at(-1)).toBe('640');
  });

  it('works in either direction', () => {
    const down = ridePath(data, '4', '626', '640')!;
    const up = ridePath(data, '4', '640', '626')!;
    expect(up.stopped).toEqual([...down.stopped].reverse());
    expect(new Set(up.path)).toEqual(new Set(down.path));
  });

  it('counts a local ride as all stops and nothing passed', () => {
    const r = ridePath(data, 'L', 'L01', 'L08')!;
    expect(r.stopped).toHaveLength(6);
    expect(r.path).toEqual(r.stopped);
  });

  it('finds the Q skipping the Broadway local stations', () => {
    const r = ridePath(data, 'Q', 'Q04', 'Q01')!;
    const passed = names(r.path.filter((id) => !r.stopped.includes(id)));
    expect(passed).toEqual(expect.arrayContaining(['49 St', '28 St', '23 St', '8 St-NYU', 'Prince St']));
  });

  it('has the A run past the C local stations', () => {
    const r = ridePath(data, 'A', 'A15', 'A41')!;
    expect(r.path.length).toBeGreaterThan(r.stopped.length);
    expect(passedBetween(data, 'A24', 'A27')).toEqual(['A25']); // 59 St to 42 St runs past 50 St
  });

  it('refuses two stations no single train on the line runs between', () => {
    // The A's Far Rockaway and Lefferts Blvd branches.
    const a = lineById(data, 'A')!;
    const ends = a.patterns.map((p) => p.at(-1)!);
    const [far, lefferts] = [ends.find((id) => /Far Rockaway/.test(station(data, id).name)), ends.find((id) => /Lefferts/.test(station(data, id).name))];
    expect(far && lefferts).toBeTruthy();
    expect(ridePath(data, 'A', far!, lefferts!)).toBeUndefined();
    expect(ridePath(data, 'A', far!, far!)).toBeUndefined();
  });
});

describe('a line as a strip', () => {
  it('lists every station the line stops at once', () => {
    for (const l of data.lines) {
      const all = lineStrip(l).flatMap((s) => s.stops);
      expect(new Set(all).size).toBe(all.length);
      expect(new Set(all)).toEqual(new Set(l.patterns.flat()));
    }
  });

  it('puts the A branches after the trunk, each starting from where it splits', () => {
    const segs = lineStrip(lineById(data, 'A')!);
    expect(segs.length).toBeGreaterThan(1);
    for (const s of segs.slice(1)) if (s.from) expect(segs.some((t) => t !== s && t.stops.includes(s.from!))).toBe(true);
  });
});

describe('progress', () => {
  it('counts stopped stations once and passed stations only when never stopped at', () => {
    const express = ridePath(data, '4', '626', '640')!;
    const local = ridePath(data, '6', '626', '631')!; // 86 St to Grand Central on the 6
    const p = progress(data, [
      { line: '4', ...express },
      { line: '6', ...local },
    ]);
    expect(p.states.get('627')).toBe('stopped'); // 77 St: passed on the 4, stopped on the 6
    expect(p.states.get('636')).toBe('passed'); // Astor Pl
    expect(p.reached).toBe(new Set([...express.path, ...local.path]).size);
    expect(p.stoppedAt).toBe(new Set([...express.stopped, ...local.stopped]).size);
    expect(p.total).toBe(Object.keys(data.stations).length);
    expect(p.byLine.get('6')!.reached).toBeGreaterThan(5);
  });
});
