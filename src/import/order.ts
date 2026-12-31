import { haversineKm, type LatLon } from '../geo/geo';
import { instant } from './dates';

interface DatedLeg {
  id: string;
  from?: LatLon;
  to: LatLon;
  departDate: string;
  arriveDate: string;
  /** When it left, if that's known: legs that have one stay in that order. */
  time?: number;
}

const near = (a?: LatLon, b?: LatLon) => !!a && !!b && haversineKm(a, b) <= 100;
/** `b` can leave from where, and on or after the day, `a` landed. */
const leadsTo = (a: DatedLeg, b: DatedLeg) => near(a.to, b.from) && b.departDate >= a.arriveDate;

// Every order of a day's legs is tried: 5,040 of them for seven. Nobody takes more.
const MAX_A_DAY = 7;

/**
 * The order of one day's legs that hangs together best. Changing planes that day counts for more than
 * leaving from where you were (that may be weeks ago, with a leg missing since), or than ending up where
 * you next leave from. `day` comes sorted, and the first of equally good orders wins, so the result
 * doesn't depend on the order the legs were given in.
 */
function bestOrder<T extends DatedLeg>(day: T[], before: T | undefined, after: T[]): T[] {
  let best = day;
  let bestScore = -1;
  const walk = (done: T[], left: T[], score: number) => {
    if (!left.length) {
      const total = score + (after.some((l) => leadsTo(done[done.length - 1], l)) ? 1 : 0);
      if (total > bestScore) [best, bestScore] = [done, total];
      return;
    }
    const at = done[done.length - 1];
    for (const l of left) {
      if (l.time !== undefined && left.some((o) => o.time !== undefined && o.time < l.time!)) continue;
      const link = at ? (leadsTo(at, l) ? 10 : 0) : before && leadsTo(before, l) ? 1 : 0;
      walk([...done, l], left.filter((o) => o !== l), score + link);
    }
  };
  walk([], day, 0);
  return best;
}

/**
 * Legs in the order they were travelled. Saved ones only carry dates, so two on one day (AUS → ATL,
 * ATL → JFK) are put in order by following the route: each leaves from where the one before it landed.
 */
export function inTravelOrder<T extends DatedLeg>(legs: T[]): T[] {
  const sorted = [...legs].sort(
    (a, b) => a.departDate.localeCompare(b.departDate) || (a.time ?? 0) - (b.time ?? 0) || a.arriveDate.localeCompare(b.arriveDate) || a.id.localeCompare(b.id),
  );
  const days: T[][] = [];
  for (const l of sorted) {
    const day = days[days.length - 1];
    if (day && day[0].departDate === l.departDate) day.push(l);
    else days.push([l]);
  }
  const out: T[] = [];
  days.forEach((day, i) => {
    const settled = day.length === 1 || day.length > MAX_A_DAY || day.every((l) => l.time !== undefined);
    out.push(...(settled ? day : bestOrder(day, out[out.length - 1], days[i + 1] ?? [])));
  });
  return out;
}

/** Imported legs in the order they were travelled: by the time they left, or following the route on days without times. */
export function byDeparture<T extends { from?: LatLon; to: LatLon; depart: string; departDate: string; arriveDate: string; sources: string[] }>(legs: T[]): T[] {
  const sorted = [...legs].sort((a, b) => instant(a.depart) - instant(b.depart) || a.sources[0].localeCompare(b.sources[0]));
  if (sorted.every((l) => l.depart.length > 10)) return sorted;
  return inTravelOrder(
    sorted.map((l) => ({ leg: l, id: l.sources[0], from: l.from, to: l.to, departDate: l.departDate, arriveDate: l.arriveDate, time: l.depart.length > 10 ? instant(l.depart) : undefined })),
  ).map((x) => x.leg);
}
