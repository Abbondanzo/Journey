import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { sameMetro } from '../geo/places';
import { DESTS, HOMES, LEFTOVERS, P, PROBLEMS, show, simulate, worldArb, type Flight, type World } from '../test/travel';
import { homeAt, type SavedLegLike } from './origin';
import { emptyIndex, runImport } from './pipeline';
import type { ExistingIndex, ImportResult } from './types';

/**
 * Flights get cancelled, missed and rebooked, and calendars are left saying all sorts of things about it.
 * These simulate that, so what Journey makes of the calendar can be held against what was really flown.
 * For a longer run: VITE_PROPERTY_RUNS=2000 pnpm test disruptions
 */
const runs = (n: number) => ({ numRuns: Number((import.meta.env as Record<string, string | undefined>).VITE_PROPERTY_RUNS ?? n) });

/** What's on the phone: enough of saving an import to import again on top of it. */
class Phone {
  legs: (SavedLegLike & { fingerprints: string[]; carrier?: string; number?: string })[] = [];
  entries: ExistingIndex['entries'] = [];
  private n = 0;
  /** Saved legs get random ids, so nothing may depend on what they are. */
  constructor(private seed: number) {}
  private id() {
    this.seed = (this.seed * 48271) % 2147483647;
    return `${this.seed.toString(36)}-${++this.n}`;
  }
  save(r: ImportResult) {
    for (const t of r.trails) {
      const trailId = t.existingTrailId ?? this.id();
      const gone = new Set(t.replaces?.map((x) => x.legId));
      this.legs = this.legs.filter((l) => !gone.has(l.id));
      for (const l of t.legs) this.legs.push({ id: this.id(), trailId, fingerprints: [l.fingerprint], mode: l.mode, from: l.from, to: l.to, departDate: l.departDate, arriveDate: l.arriveDate, carrier: l.carrier, number: l.number });
      for (const e of t.entries) this.entries.push({ id: this.id(), kind: e.kind, name: e.name, start: e.start, end: e.end, trailId, fingerprints: [e.fingerprint] });
    }
    return this;
  }
  index(): ExistingIndex {
    return { ...emptyIndex(), fingerprints: new Set([...this.legs, ...this.entries].flatMap((x) => x.fingerprints)), legs: this.legs, entries: this.entries };
  }
  get home() {
    return homeAt(this.legs, [], '2030-01-01')!;
  }
}

const numbers = (xs: { number?: string }[]) => xs.map((x) => Number(x.number)).sort((a, b) => a - b);
const flown = (w: World) => w.flown.map((f) => f.no).sort((a, b) => a - b);
const codesOf = (a: { at: string[]; drive: string[] }) => [...a.at, ...a.drive];

/** Someone who flies from the next city over about as often might as well live there. */
const homeKnowable = (w: World) => {
  const uses = (codes: string[]) => w.flown.filter((f) => codes.includes(f.from) || codes.includes(f.to)).length;
  return uses(w.home.at) > 2 * uses(w.home.drive);
};
/** Hubs you spent a night at, or got no further than. */
const stuckAt = (fs: Flight[]) => fs.flatMap((f, i) => (!fs[i + 1] || fs[i + 1].dep - f.arr >= 18 * 60 ? [f.to] : []));

function checkHome(w: World, home: ReturnType<typeof homeAt>) {
  if (homeKnowable(w)) expect(sameMetro(home!, P(w.home.at[0])), `lives in ${w.home.city}, not ${home!.city}\n${show(w.flown).join('\n')}`).toBe(true);
}
function checkStops(w: World, r: ImportResult) {
  const trails = [...r.trails].reverse();
  expect(trails.map((t) => t.start.slice(0, 10))).toHaveLength(w.trips.length);
  trails.forEach((t, i) => {
    const { dest, out, back } = w.trips[i];
    const been = [...codesOf(dest), ...stuckAt(out), ...stuckAt(back)];
    const cities = t.entries.filter((e) => e.kind === 'city');
    expect(cities.length).toBeGreaterThan(0);
    for (const c of cities) expect(been.some((x) => sameMetro(c, P(x))), `${c.city} on the trip to ${dest.city}`).toBe(true);
  });
}

const rebooked = fc.constantFrom<(typeof PROBLEMS)[number]>('none', 'rebooked', 'missed-connection');

describe('plans that change (simulated)', () => {
  it('keeps the flights that were flown and no others, whatever the calendar was left saying', () => {
    fc.assert(
      fc.property(worldArb(rebooked), ({ world: w }) => {
        const r = runImport(w.calendar);
        expect(numbers(r.trails.flatMap((t) => t.legs))).toEqual(flown(w));
        checkStops(w, r);
        checkHome(w, r.home);
      }),
      runs(80),
    );
  });

  it('knows where you live once they’re saved', () => {
    fc.assert(
      fc.property(worldArb(), fc.integer({ min: 1, max: 1e6 }), ({ world: w }, seed) => {
        checkHome(w, new Phone(seed).save(runImport(w.calendar)).home);
      }),
      runs(80),
    );
  });

  it('puts a saved trip right when it’s imported again after the change, then has nothing to add', () => {
    fc.assert(
      fc.property(worldArb(rebooked), fc.integer({ min: 1, max: 1e6 }), ({ world: w }, seed) => {
        const phone = new Phone(seed).save(runImport(w.booked));
        phone.save(runImport(w.calendar, { existing: phone.index() }));
        expect(numbers(phone.legs)).toEqual(flown(w));
        checkHome(w, phone.home);
        const again = runImport(w.calendar, { existing: phone.index() });
        expect(again.trails.flatMap((t) => [...t.legs, ...(t.replaces ?? [])])).toEqual([]);
      }),
      runs(60),
    );
  });

  // Only when it's marked cancelled. If the event is just gone, or still there, nothing says it wasn't flown.
  it('takes out a saved flight that was cancelled, with nothing in its place', () => {
    fc.assert(
      fc.property(worldArb(fc.constant('gave-up-at-hub'), fc.constant('cancelled')), fc.integer({ min: 1, max: 1e6 }), ({ world: w }, seed) => {
        const phone = new Phone(seed).save(runImport(w.booked));
        phone.save(runImport(w.calendar, { existing: phone.index() }));
        expect(numbers(phone.legs)).toEqual(flown(w));
        checkHome(w, phone.home);
      }),
      runs(40),
    );
  });

  // Without times there's no telling which of two flights on one day came first, so not with the old ones still there.
  it('follows flights written down without times', () => {
    fc.assert(
      fc.property(worldArb(rebooked, fc.constantFrom('rewritten', 'cancelled'), ['all-day']), fc.integer({ min: 1, max: 1e6 }), ({ world: w }, seed) => {
        const r = runImport(w.calendar);
        expect(numbers(r.trails.flatMap((t) => t.legs))).toEqual(flown(w));
        checkHome(w, r.home);
        checkHome(w, new Phone(seed).save(r).home);
      }),
      runs(60),
    );
  });

  it('gets every kind of rebooked flight home to New York right', () => {
    const [NYC, AUS] = [HOMES.findIndex((h) => h.city === 'New York'), DESTS.findIndex((d) => d.city === 'Austin')];
    const base = { dest: AUS, nights: 6, gap: 20, hotel: false, homeAirport: 0, start: 8 * 60, outbound: false };
    for (const leftover of LEFTOVERS)
      for (const problem of ['rebooked', 'missed-connection'] as const)
        for (const hub of [undefined, 'ATL'])
          for (const newHub of [undefined, 'ATL', 'DTW'])
            for (const fromDrive of [false, true])
              for (const toAirport of [0, 1, 2])
                for (const shift of [-180, 180, 1440]) {
                  const w = simulate(NYC, [{ ...base, problem, hub, newHub, fromDrive, toDrive: false, toAirport, shift }], leftover, 'gmail');
                  const what = `${problem}, ${leftover}: ${show(w.flown).join(', ')}`;
                  const r = runImport(w.calendar);
                  expect(numbers(r.trails.flatMap((t) => t.legs)), what).toEqual(flown(w));
                  expect(sameMetro(new Phone(7).save(r).home, P('JFK')), what).toBe(true);
                }
  });
});
