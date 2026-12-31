import { describe, expect, it } from 'vitest';
import { ev, gmail } from '../test/events';
import { parseFlightyCsv } from './flighty';
import { runImport } from './pipeline';
import type { ImportResult } from './types';

const fly = (route: string, depart: string, arrive: string, updated = '2026-01-01T00:00:00Z') => ev(`✈️ ${route.replace('-', ' → ')}`, depart, arrive, { updated });
const routes = (r: ImportResult) => [...r.trails].reverse().map((t) => t.legs.map((l) => `${l.from.iata}-${l.to.iata}`).join(' '));
const cities = (r: ImportResult) => [...r.trails].reverse().map((t) => t.entries.filter((e) => e.kind === 'city').map((e) => e.city).join('+'));
const out = fly('JFK-DEN', '2026-05-02T09:00', '2026-05-02T13:00');

describe('old flights left in the calendar after a change', () => {
  it('goes by the newer booking, even when it leaves earlier', () => {
    const later = [fly('DEN-ORD', '2026-05-10T15:00', '2026-05-10T17:30'), fly('ORD-JFK', '2026-05-10T19:00', '2026-05-10T21:15')];
    const earlier = fly('SLC-LGA', '2026-05-10T09:00', '2026-05-10T13:30', '2026-05-09T00:00:00Z');
    const r = runImport([out, ...later, earlier]);
    expect(routes(r)).toEqual(['JFK-DEN SLC-LGA']);
    expect(r.skipped.filter((s) => s.reason === 'rescheduled')).toHaveLength(2);
    expect(r.homes.map((h) => h.place.city)).toEqual(['New York']);
  });

  it('takes the later one when nothing says which is newer', () => {
    const r = runImport([out, fly('DEN-JFK', '2026-05-10T09:00', '2026-05-10T13:00'), fly('DEN-EWR', '2026-05-10T18:00', '2026-05-10T22:00')]);
    expect(routes(r)).toEqual(['JFK-DEN DEN-EWR']);
  });

  it('keeps the flight you made when the connection was missed', () => {
    const r = runImport([
      out,
      fly('DEN-ORD', '2026-05-10T15:00', '2026-05-10T19:30'), // two hours late
      fly('ORD-JFK', '2026-05-10T19:00', '2026-05-10T21:15'),
      fly('ORD-LGA', '2026-05-11T07:00', '2026-05-11T09:15', '2026-05-10T20:00:00Z'),
    ]);
    expect(routes(r)).toEqual(['JFK-DEN DEN-ORD ORD-LGA']);
    expect(r.trails[0].legs[2].departDate).toBe('2026-05-11');
  });

  it('believes Flighty about what was flown', () => {
    const { legs } = parseFlightyCsv('Date,Airline,Flight,From,To,Take off (Actual),Landing (Actual),Flight Flighty ID\n2026-05-10,DAL,9,DEN,JFK,2026-05-10T08:00,2026-05-10T13:40,f1');
    const r = runImport([out, fly('DEN-ORD', '2026-05-10T15:00', '2026-05-10T17:30'), fly('ORD-JFK', '2026-05-10T19:00', '2026-05-10T21:15')], { legs });
    expect(routes(r)).toEqual(['JFK-DEN DEN-JFK']);
  });

  it('can’t have you in the air twice at once', () => {
    // A flight someone else is on, in a shared calendar: the one that fits with the rest is yours.
    const r = runImport([out, fly('MIA-SEA', '2026-05-02T10:00', '2026-05-02T16:30'), fly('DEN-JFK', '2026-05-10T09:00', '2026-05-10T13:00')]);
    expect(routes(r)).toEqual(['JFK-DEN DEN-JFK']);
  });
});

describe('flights that only look alike', () => {
  it('keeps two trips to one place in a week, and day trips on consecutive days', () => {
    const there = (d: string) => [fly('JFK-ORD', `${d}T07:00`, `${d}T09:30`), fly('ORD-JFK', `${d}T18:00`, `${d}T20:15`)];
    expect(routes(runImport([...there('2026-05-04'), ...there('2026-05-05'), ...there('2026-05-07')]))).toEqual(Array(3).fill('JFK-ORD ORD-JFK'));
  });

  it('keeps flights with others missing between them', () => {
    const r = runImport([fly('JFK-ORD', '2026-05-04T07:00', '2026-05-04T09:30'), fly('BOS-MIA', '2026-05-05T12:00', '2026-05-05T15:30'), fly('SEA-JFK', '2026-05-07T12:00', '2026-05-07T17:30')]);
    expect(routes(r).join(' ')).toBe('JFK-ORD BOS-MIA SEA-JFK');
  });

  it('keeps a tight connection, and one whose times overlap', () => {
    const r = runImport([fly('JFK-ORD', '2026-05-04T07:00', '2026-05-04T09:30'), fly('ORD-SEA', '2026-05-04T09:20', '2026-05-04T13:50')]);
    expect(routes(r)).toEqual(['JFK-ORD ORD-SEA']);
  });
});

describe('landing in the next city over from home', () => {
  // Lives in Austin.
  const before = [fly('AUS-SEA', '2026-02-01T09:00', '2026-02-01T13:00'), fly('SEA-AUS', '2026-02-05T09:00', '2026-02-05T13:00')];
  const away = [...before, fly('AUS-DEN', '2026-05-02T09:00', '2026-05-02T11:15')];

  it('is the way home, not a stop', () => {
    const r = runImport([...away, fly('DEN-SAT', '2026-05-08T09:00', '2026-05-08T11:15')]);
    expect(cities(r)).toEqual(['Seattle', 'Denver']);
    expect(r.homes.map((h) => h.place.city)).toEqual(['Austin']);
  });

  it('is a stop if you had a hotel there, or flew home from it', () => {
    const hotel = gmail.stay('Hotel Emma', '2026-05-08T15:00', '2026-05-10T11:00', 'San Antonio, TX, USA');
    expect(cities(runImport([...away, fly('DEN-SAT', '2026-05-08T09:00', '2026-05-08T11:15'), hotel]))).toEqual(['Seattle', 'Denver+San Antonio']);
    expect(cities(runImport([...away, fly('DEN-IAH', '2026-05-08T09:00', '2026-05-08T11:15'), fly('IAH-AUS', '2026-05-10T09:00', '2026-05-10T10:00')]))).toEqual(['Seattle', 'Denver+Houston']);
  });

  it('is a stop on the way from home', () => {
    expect(cities(runImport([...before, fly('AUS-IAH', '2026-05-02T09:00', '2026-05-02T10:00'), fly('IAH-AUS', '2026-05-06T09:00', '2026-05-06T10:00')]))).toEqual(['Seattle', 'Houston']);
  });
});
