import { beforeEach, describe, expect, it } from 'vitest';
import { db } from './db';
import { addManualEntry, existingIndex, saveImport } from './repo';
import { placeForAirport, placeForCity } from '../geo/places';
import { runImport } from '../import/pipeline';
import { parseFlightyCsv } from '../import/flighty';
import type { CalEvent, ImportResult } from '../import/types';
import { gmail } from '../test/events';

beforeEach(async () => {
  await db.delete();
  await db.open();
});

const EWR = placeForAirport('EWR')!;
const city = (c: string) => placeForCity(c)!;

describe('hand-pinned distance', () => {
  it('counts there and back on a new trip, then moves the trip home when you pin the next stop', async () => {
    await addManualEntry({ kind: 'stay', name: 'Hotel Berlin', place: city('Berlin'), start: '2025-09-10', end: '2025-09-14', trailIds: [], travel: { from: EWR, mode: 'flight', returnTo: EWR } });
    let [trip] = await db.trails.toArray();
    expect(trip.name).toBe('Berlin, Sep ’25');
    const firstKm = trip.km;
    expect((await db.legs.toArray()).map((l) => `${l.from.city}-${l.to.city}${l.auto ? ' (return)' : ''}`).sort()).toEqual(['Berlin-New York (return)', 'New York-Berlin']);

    await addManualEntry({ kind: 'stay', name: 'Mercure', place: city('Cologne'), start: '2025-09-14', end: '2025-09-17', trailIds: [], travel: { from: city('Berlin'), mode: 'train', returnTo: EWR, trailId: trip.id } });
    expect(await db.trails.count()).toBe(1);
    [trip] = await db.trails.toArray();
    expect(trip.name).toBe('Berlin & Cologne, Sep ’25');
    const legs = await db.legs.toArray();
    expect(legs.map((l) => `${l.from.city}-${l.to.city}${l.auto ? ' (return)' : ''}`).sort()).toEqual(['Berlin-Cologne', 'Cologne-New York (return)', 'New York-Berlin']);
    expect(trip.km).toBe(legs.reduce((n, l) => n + l.km, 0));
    expect(trip.km).toBeGreaterThan(firstKm);
    expect((await db.entries.toArray()).every((e) => e.trailIds.includes(trip.id))).toBe(true);
  });

  it('lets real flights replace the estimate when they are imported later', async () => {
    await addManualEntry({ kind: 'stay', name: 'Michelberger Hotel', place: city('Berlin'), start: '2025-06-02', end: '2025-06-08', trailIds: [], travel: { from: EWR, mode: 'flight', returnTo: EWR } });
    const csv = 'Date,Airline,Flight,From,To,Take off (Scheduled),Landing (Scheduled),Flight Flighty ID\n2025-06-01,UAL,962,EWR,BER,2025-06-01T17:30,2025-06-02T07:45,a1\n2025-06-08,UAL,963,BER,EWR,2025-06-08T10:00,2025-06-08T13:00,a2';
    const r = runImport([], { legs: parseFlightyCsv(csv).legs, existing: await existingIndex() });
    expect(r.trails).toHaveLength(1);
    const [manual] = await db.trails.toArray();
    expect(r.trails[0].existingTrailId).toBe(manual.id);
    await saveImport(r.trails.map((trail) => ({ trail, keep: new Set([...trail.legs, ...trail.entries].map((x) => x.fingerprint)) })), false);
    const legs = await db.legs.toArray();
    expect(legs.every((l) => !l.estimated)).toBe(true);
    expect(legs.map((l) => l.number).sort()).toEqual(['962', '963']);
    const [trip] = await db.trails.toArray();
    expect(trip.km).toBe(legs.reduce((n, l) => n + l.km, 0));
    expect(trip.kmEstimated).toBe(false);
  });
});

describe('a flight home that was rebooked after it was saved', () => {
  const out = gmail.flight('Denver', 'DL', '100', '2026-05-02T07:00-04:00', '2026-05-02T09:20-06:00', 'New York JFK', { id: 'out' });
  // Google rewrites the same two events when the airline sends a new itinerary.
  const booked = [
    gmail.flight('Chicago', 'DL', '200', '2026-05-10T17:00-06:00', '2026-05-10T20:20-05:00', 'Denver DEN', { id: 'b1' }),
    gmail.flight('New York', 'DL', '300', '2026-05-10T21:30-05:00', '2026-05-11T00:40-04:00', 'Chicago ORD', { id: 'b2' }),
  ];
  const rebooked = [
    gmail.flight('Chicago', 'DL', '201', '2026-05-10T13:00-06:00', '2026-05-10T16:20-05:00', 'Salt Lake City SLC', { id: 'b1' }),
    gmail.flight('New York', 'DL', '301', '2026-05-10T18:30-05:00', '2026-05-10T21:40-04:00', 'Chicago ORD', { id: 'b2' }),
  ];
  const scan = async (...events: CalEvent[]) => runImport(events, { existing: await existingIndex() });
  const save = (r: ImportResult, not: (fingerprint: string) => boolean = () => false) =>
    saveImport(
      r.trails.map((trail) => ({ trail, keep: new Set([...trail.legs, ...trail.entries, ...(trail.replaces ?? [])].map((x) => x.fingerprint).filter((f) => !not(f))) })),
      true,
    );
  const routes = async () => (await db.legs.toArray()).map((l) => `${l.from.iata}-${l.to.iata} ${l.number}`).sort();

  it('takes the place of the old one', async () => {
    await save(await scan(out, ...booked));
    expect(await routes()).toEqual(['DEN-ORD 200', 'JFK-DEN 100', 'ORD-JFK 300']);

    const r = await scan(out, ...rebooked);
    expect(r.trails).toHaveLength(1);
    expect(r.trails[0].legs.map((l) => l.number)).toEqual(['201', '301']);
    expect(r.trails[0].replaces?.map((l) => l.number).sort()).toEqual(['200', '300']);
    expect(await save(r)).toMatchObject({ trails: 0, legs: 2, replaced: 2 });

    expect(await routes()).toEqual(['JFK-DEN 100', 'ORD-JFK 301', 'SLC-ORD 201']);
    const [trip] = await db.trails.toArray();
    expect(trip.km).toBe((await db.legs.toArray()).reduce((n, l) => n + l.km, 0));
    expect((await scan(out, ...rebooked)).trails).toEqual([]);
  });

  it('cleans up a trail that already has both', async () => {
    await save(await scan(out, ...booked));
    const r = await scan(out, ...rebooked);
    await save({ ...r, trails: r.trails.map((t) => ({ ...t, replaces: undefined })) }); // as versions before this did
    expect(await routes()).toHaveLength(5);

    const again = await scan(out, ...rebooked);
    expect(again.trails.map((t) => [t.legs.length, t.replaces?.length])).toEqual([[0, 2]]);
    await save(again);
    expect(await routes()).toEqual(['JFK-DEN 100', 'ORD-JFK 301', 'SLC-ORD 201']);
  });

  it('keeps the old one if you untick its removal, and doesn’t ask again', async () => {
    await save(await scan(out, ...booked));
    await save(await scan(out, ...rebooked), (f) => f.startsWith('replaced:'));
    expect(await routes()).toHaveLength(5);
    expect((await scan(out, ...rebooked)).trails).toEqual([]);
  });

  it('replaces a flight moved to the next day', async () => {
    await save(await scan(out, booked[0], booked[1]));
    const later = [
      gmail.flight('Chicago', 'DL', '200', '2026-05-11T17:00-06:00', '2026-05-11T20:20-05:00', 'Denver DEN', { id: 'b1' }),
      gmail.flight('New York', 'DL', '300', '2026-05-11T21:30-05:00', '2026-05-12T00:40-04:00', 'Chicago ORD', { id: 'b2' }),
    ];
    await save(await scan(out, ...later));
    expect((await db.legs.toArray()).map((l) => l.departDate).sort()).toEqual(['2026-05-02', '2026-05-11', '2026-05-11']);
  });

  it('moves the dates of the trip along with a flight home some days earlier, by another route', async () => {
    await save(await scan(out, ...booked));
    await save(await scan(out, gmail.flight('Newark', 'UA', '7', '2026-05-06T13:00-06:00', '2026-05-06T18:40-04:00', 'Colorado Springs COS', { id: 'b1' })));
    expect(await routes()).toEqual(['COS-EWR 7', 'JFK-DEN 100']);
    expect((await db.trails.toArray()).map((t) => [t.start, t.end])).toEqual([['2026-05-02', '2026-05-06']]);
    expect((await db.entries.toArray()).map((e) => [e.city, e.start, e.end])).toEqual([['Denver', '2026-05-02', '2026-05-06']]);
  });

  it('takes out a connection that was cancelled, and leaves the flight before it', async () => {
    await save(await scan(out, ...booked));
    const r = await scan(out, booked[0], { ...booked[1], summary: `Canceled: ${booked[1].summary}`, updated: '2026-05-10T00:00:00Z' });
    expect(r.trails.flatMap((t) => t.replaces ?? [])).toMatchObject([{ number: '300', cancelled: true }]);
    await save(r);
    expect(await routes()).toEqual(['DEN-ORD 200', 'JFK-DEN 100']);
  });

  it('leaves saved legs alone when the import just doesn’t include them', async () => {
    await save(await scan(out, ...booked));
    expect((await scan(out)).trails.flatMap((t) => t.replaces ?? [])).toEqual([]);
    expect((await scan(out, booked[1])).trails.flatMap((t) => t.replaces ?? [])).toEqual([]);
  });

  it('doesn’t let the calendar’s old booking overrule what Flighty says was flown', async () => {
    const csv = 'Date,Airline,Flight,From,To,Take off (Actual),Landing (Actual),Seat,Flight Flighty ID\n2026-05-02,DAL,100,JFK,DEN,2026-05-02T07:00,2026-05-02T09:20,1A,a1\n2026-05-10,DAL,201,SLC,ORD,2026-05-10T13:00,2026-05-10T16:20,1A,a2\n2026-05-10,DAL,301,ORD,JFK,2026-05-10T18:30,2026-05-10T21:40,1A,a3';
    await save(runImport([], { legs: parseFlightyCsv(csv).legs }));
    expect((await scan(out, ...booked)).trails.flatMap((t) => t.replaces ?? [])).toEqual([]);
  });
});
