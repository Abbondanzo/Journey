import fc from 'fast-check';
import { haversineKm } from '../geo/geo';
import { placeForAirport, type Place } from '../geo/places';
import { addDays } from '../import/dates';
import type { CalEvent } from '../import/types';
import { ev } from './events';

/**
 * A traveller whose plans go wrong. Knows what was really flown, and what the calendar was left
 * saying about it, so tests can compare what Journey works out with the truth.
 */

export const P = (iata: string): Place => {
  const p = placeForAirport(iata);
  if (!p) throw new Error(`No airport ${iata}`);
  return p;
};

/** `at`: the airports of that city. `drive`: ones in the same state you might drive to or from instead. */
interface Area {
  city: string;
  at: string[];
  drive: string[];
  hotel: string;
}
export const HOMES: Area[] = [
  { city: 'New York', at: ['JFK', 'LGA', 'EWR'], drive: ['ALB'], hotel: '' },
  { city: 'Austin', at: ['AUS'], drive: ['SAT'], hotel: '' },
  { city: 'San Francisco', at: ['SFO', 'OAK', 'SJC'], drive: ['SMF'], hotel: '' },
  { city: 'Boston', at: ['BOS'], drive: [], hotel: '' },
  { city: 'Orlando', at: ['MCO'], drive: ['TPA'], hotel: '' },
];
export const DESTS: Area[] = [
  { city: 'Austin', at: ['AUS'], drive: ['SAT'], hotel: 'Austin, TX, USA' },
  { city: 'Los Angeles', at: ['LAX', 'BUR', 'SNA'], drive: ['SAN'], hotel: 'Los Angeles, CA, USA' },
  { city: 'Miami', at: ['MIA', 'FLL'], drive: [], hotel: 'Miami, FL, USA' },
  { city: 'Seattle', at: ['SEA'], drive: [], hotel: 'Seattle, WA, USA' },
  { city: 'Tampa', at: ['TPA'], drive: ['MCO'], hotel: 'Tampa, FL, USA' },
  { city: 'Lisbon', at: ['LIS'], drive: [], hotel: 'Lisbon, Portugal' },
  { city: 'London', at: ['LHR', 'LGW'], drive: [], hotel: 'London, United Kingdom' },
];
const HUBS = ['ATL', 'DTW', 'ORD', 'CLT', 'MSP', 'DEN'];

export interface Flight {
  from: string;
  to: string;
  /** Minutes since the epoch. */
  dep: number;
  arr: number;
  no: number;
}

const DAY = 1440;
const minutes = (a: string, b: string) => Math.round((haversineKm(P(a), P(b)) / 800) * 60 + 35);
const at = (date: string, min: number) => Date.parse(`${date}T00:00:00Z`) / 60000 + min;
const iso = (t: number) => new Date(t * 60000).toISOString().slice(0, 16);
export const dayOf = (t: number) => iso(t).slice(0, 10);

export const PROBLEMS = [
  'none',
  /** The whole journey rebooked: later that day, another day, through another hub, from or to another airport. */
  'rebooked',
  /** Missed the connection: the first flight was flown, the rest was rebooked from the hub. */
  'missed-connection',
  /** The rest of the way was done on the ground, so nothing replaces the cancelled flight. */
  'gave-up-at-hub',
] as const;

export interface TripPlan {
  dest: number;
  nights: number;
  gap: number;
  hub?: string;
  hotel: boolean;
  homeAirport: number;
  start: number;
  problem: (typeof PROBLEMS)[number];
  /** Which way it went wrong. */
  outbound: boolean;
  newHub?: string;
  /** How much later (or earlier) the new flights leave, in minutes. */
  shift: number;
  fromDrive: boolean;
  toDrive: boolean;
  toAirport: number;
}

export const LEFTOVERS = [
  /** The calendar replaced the old flights in place, as Google does with flights it found in Gmail. */
  'rewritten',
  /** The old flights are still there, next to the new ones. */
  'left',
  /** The old flights are there, marked cancelled. */
  'cancelled',
] as const;

export const planArb = (problem: fc.Arbitrary<TripPlan['problem']> = fc.constantFrom(...PROBLEMS)): fc.Arbitrary<TripPlan> =>
  fc.record({
    dest: fc.nat(DESTS.length - 1),
    nights: fc.integer({ min: 2, max: 12 }),
    gap: fc.integer({ min: 14, max: 120 }),
    hub: fc.option(fc.constantFrom(...HUBS), { nil: undefined, freq: 3 }),
    hotel: fc.boolean(),
    homeAirport: fc.nat(2),
    start: fc.integer({ min: 5 * 60, max: 19 * 60 }),
    problem,
    outbound: fc.boolean(),
    newHub: fc.option(fc.constantFrom(...HUBS), { nil: undefined, freq: 3 }),
    shift: fc.oneof(fc.integer({ min: 60, max: 600 }), fc.integer({ min: -300, max: -60 }), fc.constantFrom(DAY, 2 * DAY, -DAY, 5 * DAY)),
    fromDrive: fc.boolean(),
    toDrive: fc.boolean(),
    toAirport: fc.nat(2),
  });

export interface World {
  home: Area;
  /** What was flown, in order. */
  flown: Flight[];
  trips: { dest: Area; out: Flight[]; back: Flight[] }[];
  /** The calendar as first booked, and as it was left after everything that happened. */
  booked: CalEvent[];
  calendar: CalEvent[];
}

/** As Google writes flights it finds in Gmail, as you'd type them, or the same without times. */
export type Style = 'gmail' | 'arrow' | 'all-day';

export function simulate(homeIx: number, plans: TripPlan[], leftover: (typeof LEFTOVERS)[number], style: Style): World {
  const home = HOMES[homeIx];
  const pick = (xs: string[], i: number) => xs[i % xs.length];
  let no = 100;
  let eventId = 0;
  const booked: CalEvent[] = [];
  const calendar: CalEvent[] = [];
  const flown: Flight[] = [];
  const trips: World['trips'] = [];

  const route = (stops: string[], leave: number): Flight[] => {
    let t = leave;
    return stops.slice(1).map((to, i) => {
      const f = { from: stops[i], to, dep: t, arr: t + minutes(stops[i], to), no: no++ };
      t = f.arr + 75;
      return f;
    });
  };
  const via = (a: string, hub: string | undefined, b: string) =>
    !hub || haversineKm(P(hub), P(a)) < 400 || haversineKm(P(hub), P(b)) < 400 ? [a, b] : [a, hub, b];
  const event = (f: Flight, id: string, updated: string, cancelled = false): CalEvent => {
    const pre = cancelled ? 'Canceled: ' : '';
    const extra = { id, updated };
    return style === 'gmail'
      ? ev(`${pre}Flight to ${P(f.to).city} (DL ${f.no})`, iso(f.dep), iso(f.arr), { ...extra, eventType: 'fromGmail', location: `${P(f.from).city} ${f.from}` })
      : style === 'arrow'
        ? ev(`${pre}✈️ ${f.from} → ${f.to} DL ${f.no}`, iso(f.dep), iso(f.arr), extra)
        : // The order events come in says nothing about the order they were flown in.
          ev(`${pre}✈️ ${f.from} → ${f.to} DL ${f.no}`, dayOf(f.dep), addDays(dayOf(f.arr), 1), { ...extra, id: `${(f.no * 7919) % 1009}-${id}` });
  };
  /** Books a journey, then has it changed to `now` (if given). `kept` flights were flown as booked. */
  const book = (was: Flight[], now?: Flight[]) => {
    const real = now ?? was;
    const ids = was.map(() => `f${++eventId}`);
    was.forEach((f, i) => booked.push(event(f, ids[i], '2020-01-01T00:00:00Z')));
    flown.push(...real);
    const stale = was.filter((f) => !real.includes(f));
    was.forEach((f, i) => {
      if (real.includes(f)) calendar.push(event(f, ids[i], '2020-01-01T00:00:00Z'));
      else if (leftover === 'left') calendar.push(event(f, ids[i], '2020-01-01T00:00:00Z'));
      else if (leftover === 'cancelled') calendar.push(event(f, ids[i], '2020-01-02T00:00:00Z', true));
    });
    const fresh = real.filter((f) => !was.includes(f));
    const freed = stale.map((f) => ids[was.indexOf(f)]);
    fresh.forEach((f, i) => calendar.push(event(f, leftover === 'rewritten' && freed[i] ? freed[i] : `f${++eventId}`, '2020-01-03T00:00:00Z')));
  };
  const change = (p: TripPlan, was: Flight[], earliest: number): Flight[] | undefined => {
    const a = was[0].from;
    const b = was[was.length - 1].to;
    const [fromArea, toArea] = p.outbound ? [home, DESTS[p.dest]] : [DESTS[p.dest], home];
    if (p.problem === 'missed-connection' && was.length === 2) {
      // Later the same day, or the next one after a night at the hub.
      return [was[0], ...route([was[0].to, pick(toArea.at, p.toAirport)], was[1].dep + Math.min(Math.abs(p.shift), DAY))];
    }
    if (p.problem === 'gave-up-at-hub' && was.length === 2 && !p.outbound) return [was[0]];
    if (p.problem !== 'rebooked') return undefined;
    const from = p.fromDrive && fromArea.drive.length ? pick(fromArea.drive, p.toAirport) : a;
    const to = p.toDrive && toArea.drive.length ? pick(toArea.drive, p.toAirport) : pick(toArea.at, p.toAirport);
    // With both left in the calendar, a flight five days later looks like another trip: nothing could tell.
    const shift = leftover === 'left' ? Math.min(p.shift, 2 * DAY) : p.shift;
    const leave = Math.max(earliest, was[0].dep + shift);
    const now = route(via(from, p.newHub, to), leave);
    // Exactly the old route again within minutes is the same flight, not a change.
    return from === a && to === b && Math.abs(leave - was[0].dep) < 45 ? undefined : now;
  };

  let day = '2021-01-05';
  for (const p of plans) {
    const dest = DESTS[p.dest];
    day = addDays(day, p.gap);
    const h = pick(home.at, p.homeAirport);
    const d = pick(dest.at, p.homeAirport);
    const out = route(via(h, p.hub, d), at(day, p.start));
    const outNow = p.outbound ? change(p, out, at(day, 0) - 2 * DAY) : undefined;
    const landed = (outNow ?? out).at(-1)!.arr;
    const last = addDays(day, p.nights);
    const back = route(via(d, p.hub, h), Math.max(at(last, p.start), landed + 2 * DAY));
    const backNow = p.outbound ? undefined : change(p, back, landed + 12 * 60);
    book(out, outNow);
    book(back, backNow);
    if (p.hotel) {
      const stay = ev(`Stay at Hotel ${dest.city}`, `${dayOf(landed)}T15:00`, `${dayOf((backNow ?? back)[0].dep)}T11:00`, { id: `s${++eventId}`, location: dest.hotel, updated: '2020-01-01T00:00:00Z' });
      booked.push(stay);
      calendar.push(stay);
    }
    trips.push({ dest, out: outNow ?? out, back: backNow ?? back });
    day = dayOf((backNow ?? back).at(-1)!.arr);
  }
  return { home, flown, trips, booked, calendar };
}

/** A home and a history of trips somewhere else. */
export const worldArb = (problem?: fc.Arbitrary<TripPlan['problem']>, leftover: fc.Arbitrary<(typeof LEFTOVERS)[number]> = fc.constantFrom(...LEFTOVERS), styles: Style[] = ['gmail', 'arrow']) =>
  fc
    .record({
      home: fc.nat(HOMES.length - 1),
      plans: fc.array(planArb(problem), { minLength: 1, maxLength: 5 }),
      leftover,
      style: fc.constantFrom(...styles),
    })
    .map(({ home, plans, leftover, style }) => {
      const near = (p: TripPlan) => {
        const codes = new Set([...HOMES[home].at, ...HOMES[home].drive]);
        return [...DESTS[p.dest].at, ...DESTS[p.dest].drive].some((c) => codes.has(c));
      };
      // Nobody flies to the city they live in: go to London instead.
      const away = plans.map((p) => (near(p) ? { ...p, dest: DESTS.length - 1 } : p));
      return { world: simulate(home, away, leftover, style), plans: away, leftover, style };
    });

export const show = (fs: Flight[]) => fs.map((f) => `${iso(f.dep)} ${f.from}→${f.to} ${f.no}`);
