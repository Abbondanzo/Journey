import { haversineKm, type LatLon } from '../geo/geo';
import { sameArea, within, type Place } from '../geo/places';
import { daysBetween, instant } from './dates';
import type { LegCandidate } from './types';

/**
 * Bookings you can't all have flown.
 *
 * When plans change, calendars keep the old flights next to the new ones as often as not. You were only on
 * one of them, and picking wrong puts you in the wrong city. Two kinds of clash give it away:
 *
 * - the same journey twice: two ways from Austin to New York within a couple of days, by any airports or
 *   connections, without going back to Austin in between;
 * - being in two places at once: one leaves from somewhere you couldn't have reached after the other landed.
 *
 * Only legs in a clash (and the ones they connect with) can be dropped. Among those, the cheapest way to
 * make sense of the days is found exactly: every way of keeping some and dropping the rest is weighed by
 * how well what's kept hangs together, and then by which booking is newer.
 */

const HOUR = 3600_000;
const SAME_JOURNEY_HOURS = 60;
const CONNECTION_HOURS = 18;
// Flighty's times are local to each airport. The zone is guessed from the longitude, give or take this much.
const ZONE_SLACK_HOURS = 3;

// What it costs to say you went from the end of one leg to the start of another.
const OVERLAP = 0.4; // connects, but left before the first landed: a delay the calendar didn't hear of, or a stale booking
const BY_ROAD = 0.2; // landed in Austin, left from San Antonio
const JUMP = 2.5; // turned up somewhere else within a couple of days, with nothing to show for it
const LONG_GAP = 0.5; // the same, but with time for something that wasn't in the calendar
const IMPOSSIBLE = 10;

const isTimed = (l: LegCandidate) => l.depart.length > 10;
const fromFlighty = (l: LegCandidate) => l.sources.some((s) => s.startsWith('flighty/'));
const near = (a: LatLon | undefined, b: LatLon | undefined) => !!a && !!b && within(a, b, 100);
const airTime = (km: number) => (km / 850 + 0.5) * HOUR;
/** The least time it takes to get between two places on your own: by road if they're close, otherwise a flight. */
const least = (a: Place, b: Place) => {
  const km = haversineKm(a, b);
  return km <= 100 ? 0 : km <= 250 ? (km / 80) * HOUR : airTime(km) + HOUR;
};

interface Node {
  leg: LegCandidate;
  dep: number;
  arr: number;
}

function node(leg: LegCandidate): Node {
  const local = fromFlighty(leg);
  const utc = (iso: string, p?: Place) => instant(iso) - (local && iso.length > 10 && p ? (p.lon / 15) * HOUR : 0);
  const dep = utc(leg.depart, leg.from);
  const arr = isTimed(leg) && leg.arrive ? utc(leg.arrive, leg.to) : NaN;
  return { leg, dep, arr: arr >= dep ? arr : dep + (leg.from ? airTime(haversineKm(leg.from, leg.to)) : 0) };
}

/** Hours between `a` landing and `b` leaving, less what's needed to get from one to the other. Undefined without times. */
function spare(a: Node, b: Node): number | undefined {
  if (!isTimed(a.leg) || !isTimed(b.leg)) return undefined;
  const sameClock = near(a.leg.to, b.leg.from) || (!fromFlighty(a.leg) && !fromFlighty(b.leg));
  return (b.dep - a.arr - least(a.leg.to, b.leg.from!)) / HOUR + (sameClock ? 0 : ZONE_SLACK_HOURS);
}

function goingFrom(a: Node, b: Node): number {
  if (!b.leg.from) return 0; // "Flight to Lisbon": from wherever you were
  const time = spare(a, b);
  if (near(a.leg.to, b.leg.from)) return time !== undefined ? (time < 0 ? OVERLAP : 0) : b.leg.departDate < a.leg.arriveDate ? OVERLAP : 0;
  if (time !== undefined ? time < 0 : b.leg.departDate < a.leg.arriveDate) return IMPOSSIBLE;
  if (sameArea(a.leg.to, b.leg.from)) return BY_ROAD;
  return b.dep - a.arr <= SAME_JOURNEY_HOURS * HOUR ? JUMP : LONG_GAP;
}

/** `b` is the flight you'd change to after `a`. A little overlap is allowed for: `a` may have been running late. */
function connects(a: Node, b: Node) {
  if (!near(a.leg.to, b.leg.from) || near(a.leg.from, b.leg.to)) return false;
  if (!isTimed(a.leg) || !isTimed(b.leg)) return a.leg.arriveDate === b.leg.departDate;
  const wait = (b.dep - a.arr) / HOUR;
  return b.dep > a.dep && wait >= -6 && wait <= CONNECTION_HOURS;
}

/** The whole journey a leg is part of: itself, and what it connects from and to. */
function journeyOf(n: Node, around: Node[]): Node[] {
  const chain = [n];
  const closest = (xs: Node[], wait: (x: Node) => number) => xs.sort((a, b) => Math.abs(wait(a)) - Math.abs(wait(b)))[0];
  for (let next: Node | undefined; chain.length < 6; chain.push(next)) {
    const last = chain[chain.length - 1];
    next = closest(around.filter((x) => !chain.includes(x) && connects(last, x)), (x) => x.dep - last.arr);
    if (!next) break;
  }
  for (let prev: Node | undefined; chain.length < 6; chain.unshift(prev)) {
    const first = chain[0];
    prev = closest(around.filter((x) => !chain.includes(x) && connects(x, first)), (x) => first.dep - x.arr);
    if (!prev) break;
  }
  return chain;
}

/** Splits legs into the ones that make sense together and the ones that must have been changed or never flown. */
export function resolveConflicts(legs: LegCandidate[]): { kept: LegCandidate[]; dropped: LegCandidate[] } {
  const all = legs.map(node).sort((a, b) => a.dep - b.dep || a.leg.sources[0].localeCompare(b.leg.sources[0]));
  const WINDOW = (SAME_JOURNEY_HOURS + 2 * CONNECTION_HOURS) * HOUR;
  const around = (i: number) => {
    let lo = i;
    let hi = i;
    while (lo > 0 && all[i].dep - all[lo - 1].dep <= WINDOW) lo--;
    while (hi < all.length - 1 && all[hi + 1].dep - all[i].dep <= WINDOW) hi++;
    return all.slice(lo, hi + 1);
  };
  const journeys = new Map<Node, Node[]>();
  const journey = (i: number) => {
    const n = all[i];
    if (!journeys.has(n)) journeys.set(n, journeyOf(n, around(i)));
    return journeys.get(n)!;
  };
  // Two ways to the same city: from the same start, or from where you were stuck when the connection was missed.
  const sameJourney = (a: Node, ja: Node[], b: Node, jb: Node[]) => {
    const [to, to2] = [ja[ja.length - 1].leg.to, jb[jb.length - 1].leg.to];
    if (!sameArea(to, to2)) return false;
    const twice = (x: Node, y: Node) =>
      !!x.leg.from && !!y.leg.from && sameArea(x.leg.from, y.leg.from) && !sameArea(x.leg.from, to) &&
      Math.abs(y.dep - x.dep) <= SAME_JOURNEY_HOURS * HOUR &&
      // Unless you came back in between, and set off again.
      !all.some((z) => z !== x && z.dep >= x.dep && z.arr <= y.dep && sameArea(z.leg.to, x.leg.from!));
    return twice(ja[0], jb[0]) || twice(a, b);
  };
  const rivals = new Map<Node, Set<Node>>();
  const clash = (a: Node, b: Node) => {
    for (const [x, y] of [[a, b], [b, a]]) rivals.set(x, (rivals.get(x) ?? new Set()).add(y));
  };
  for (let i = 0; i < all.length; i++) {
    for (let j = i + 1; j < all.length && all[j].dep - all[i].dep <= WINDOW; j++) {
      const [a, b] = [all[i], all[j]];
      if (!a.leg.from || !b.leg.from) continue;
      const [ja, jb] = [journey(i), journey(j)];
      if (ja.includes(b) || jb.includes(a)) continue; // one journey
      const time = spare(a, b);
      const tooFar = time !== undefined && !near(a.leg.to, b.leg.from) && (b.dep < a.arr ? time < 0 : time < -1);
      if (tooFar || sameJourney(a, ja, b, jb)) clash(a, b);
    }
  }
  if (!rivals.size) return { kept: legs, dropped: [] };

  // Dropping a leg may mean dropping what it connected with too.
  const inDoubt = new Map<Node, Node[]>();
  all.forEach((n, i) => {
    if (rivals.has(n)) for (const x of journey(i)) if (!inDoubt.has(x)) inDoubt.set(x, journey(all.indexOf(x)));
  });
  /** What it costs to say a leg wasn't flown. A journey counts the same however many flights it takes. */
  const dropping = (n: Node, i: number) => {
    const journeyLegs = inDoubt.get(n);
    if (!journeyLegs) return Infinity;
    let belief = 1;
    for (const r of rivals.get(n) ?? []) {
      if (fromFlighty(n.leg) !== fromFlighty(r.leg)) belief = Math.max(belief, fromFlighty(n.leg) ? 2 : 1); // it logs what was flown
      else if (n.leg.updated && r.leg.updated && n.leg.updated !== r.leg.updated) belief = Math.max(n.leg.updated > r.leg.updated ? 1.5 : 0.5, belief === 1 ? 0 : belief);
      // Yours, rather than one you only followed. On one day the first booking tends to keep the record locator, so it doesn't count.
      if (n.leg.booked && !r.leg.booked && n.leg.departDate !== r.leg.departDate) belief += 0.5;
    }
    return belief / journeyLegs.length + i * 1e-6; // all else equal, you took the later one
  };

  // The cheapest way through, in order of departure. best[i]: the cost up to leg i, if that one was flown.
  const cost = all.map(dropping);
  const best: number[] = [];
  const back: number[] = [];
  for (let j = 0; j <= all.length; j++) {
    best[j] = Infinity;
    let skipped = 0;
    for (let i = j - 1; i >= -1; i--) {
      const c = (i < 0 ? 0 : best[i]) + skipped + (i < 0 || j === all.length ? 0 : goingFrom(all[i], all[j]));
      if (c < best[j]) [best[j], back[j]] = [c, i];
      if (i < 0 || cost[i] === Infinity) break;
      skipped += cost[i];
    }
  }
  const flown = new Set<LegCandidate>();
  for (let i = back[all.length]; i >= 0; i = back[i]) flown.add(all[i].leg);
  return { kept: legs.filter((l) => flown.has(l)), dropped: legs.filter((l) => !flown.has(l)) };
}

type Point = LatLon & { iata?: string; country?: string };

/** Where the journey a leg is part of started and ended, going by dates: AUS → ATL → JFK is Austin to New York. */
export function endsOf<T extends { from: Point; to: Point; departDate: string }>(leg: T, pool: T[]): { from: Point; to: Point; legs: Set<T> } {
  const used = new Set([leg]);
  let [first, last] = [leg, leg];
  const follow = (ok: (x: T) => boolean) => pool.find((x) => !used.has(x) && ok(x));
  for (let x: T | undefined; (x = follow((o) => near(last.to, o.from) && !near(o.to, first.from) && soon(last, o))); last = x) used.add(x);
  for (let x: T | undefined; (x = follow((o) => near(o.to, first.from) && !near(o.from, last.to) && soon(o, first))); first = x) used.add(x);
  return { from: first.from, to: last.to, legs: used };
}
/** `b` leaves the day `a` does, or the next. */
export const soon = (a: { departDate: string }, b: { departDate: string }) => {
  const d = daysBetween(a.departDate, b.departDate);
  return d >= 0 && d <= 1;
};
