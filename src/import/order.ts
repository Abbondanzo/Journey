import { haversineKm, type LatLon } from '../geo/geo';

interface DatedLeg {
  id: string;
  from: LatLon;
  to: LatLon;
  departDate: string;
  arriveDate: string;
}

const near = (a: LatLon, b: LatLon) => haversineKm(a, b) <= 100;

/**
 * Saved legs in the order they were travelled. They only carry dates, so two on one day (AUS → ATL,
 * ATL → JFK) are put in order by following the route: each leaves from where the one before it landed.
 */
export function inTravelOrder<T extends DatedLeg>(legs: T[]): T[] {
  const left = [...legs].sort((a, b) => a.departDate.localeCompare(b.departDate) || a.arriveDate.localeCompare(b.arriveDate) || a.id.localeCompare(b.id));
  const out: T[] = [];
  while (left.length) {
    const day = left.filter((l) => l.departDate === left[0].departDate);
    const at = out[out.length - 1]?.to;
    const others = (l: T) => day.filter((o) => o !== l);
    const goesOn = (l: T) => others(l).some((o) => near(l.to, o.from));
    const starts = (l: T) => !others(l).some((o) => near(o.to, l.from));
    const next =
      // From where you are, a leg the day's others carry on from goes first (EWR → BOS → EWR before EWR → LAX).
      day.find((l) => at && near(at, l.from) && goesOn(l)) ??
      day.find((l) => at && near(at, l.from)) ??
      // Otherwise (the way there wasn't tracked) the day begins where no other leg of it arrives.
      day.find((l) => starts(l) && goesOn(l)) ??
      day.find(starts) ??
      day[0];
    out.push(next);
    left.splice(left.indexOf(next), 1);
  }
  return out;
}
