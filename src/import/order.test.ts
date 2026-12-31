import { describe, expect, it } from 'vitest';
import { placeForAirport } from '../geo/places';
import { inTravelOrder } from './order';

const P = (c: string) => placeForAirport(c)!;
const leg = (route: string, id: string, departDate = '2026-05-10', arriveDate = departDate) => {
  const [from, to] = route.split('-');
  return { id, route, from: P(from), to: P(to), departDate, arriveDate };
};
const order = (...legs: ReturnType<typeof leg>[]) => inTravelOrder(legs).map((l) => l.route);

describe('legs saved with only a date', () => {
  it('follows a change of planes whatever the ids are', () => {
    for (const [a, b] of [['a', 'b'], ['b', 'a']]) {
      expect(order(leg('DEN-ORD', a), leg('ORD-JFK', b))).toEqual(['DEN-ORD', 'ORD-JFK']);
      expect(order(leg('JFK-DEN', 'z', '2026-05-01'), leg('DEN-ORD', a), leg('ORD-JFK', b))).toEqual(['JFK-DEN', 'DEN-ORD', 'ORD-JFK']);
      // Drove to another airport for the way back: nothing leads into the first leg.
      expect(order(leg('JFK-DEN', 'z', '2026-05-01'), leg('SLC-ORD', a), leg('ORD-JFK', b))).toEqual(['JFK-DEN', 'SLC-ORD', 'ORD-JFK']);
    }
  });

  it('comes back from a day trip before setting off again', () => {
    expect(order(leg('JFK-LAX', 'a'), leg('BOS-JFK', 'b'), leg('JFK-BOS', 'c'), leg('MIA-JFK', 'z', '2026-05-01'))).toEqual(['MIA-JFK', 'JFK-BOS', 'BOS-JFK', 'JFK-LAX']);
  });

  it('puts an overnight flight after the one that connects to it', () => {
    expect(order(leg('ORD-LHR', 'a', '2026-05-10', '2026-05-11'), leg('DEN-ORD', 'b'))).toEqual(['DEN-ORD', 'ORD-LHR']);
  });
});

/**
 * Every day there could be, rather than examples of them. Of the airports on a day's route, the last is the
 * only one landed at more often than left (unless you ended up where you started), so any order in which
 * each leg leaves from where the one before landed ends in the right place. What's left to check is that
 * such an order is always found, whichever way the legs are stored.
 */
describe('every route through four airports in a day', () => {
  const AIRPORTS = ['JFK', 'DEN', 'ATL', 'SEA'];
  const walks = (n: number): string[][] => (n === 0 ? AIRPORTS.map((a) => [a]) : walks(n - 1).flatMap((w) => AIRPORTS.filter((a) => a !== w[w.length - 1]).map((a) => [...w, a])));
  const permutations = <T,>(xs: T[]): T[][] => (xs.length < 2 ? [xs] : xs.flatMap((x, i) => permutations(xs.filter((_, j) => j !== i)).map((p) => [x, ...p])));

  it.each([1, 2, 3, 4])('ends where you ended up (%i flights)', (n) => {
    for (const stops of walks(n)) {
      const day = stops.slice(1).map((to, i) => `${stops[i]}-${to}`);
      const [start, end] = [stops[0], stops[stops.length - 1]];
      for (const ids of permutations(day.map((_, i) => String(i)))) {
        const legs = day.map((r, i) => leg(r, ids[i]));
        // Back where you started: only what came before says which airport that is. Otherwise nothing
        // before should matter, like landing somewhere weeks ago and the flight on from it missing.
        for (const before of start === end ? [start] : [undefined, ...AIRPORTS]) {
          const earlier = before ? [leg(`LHR-${before}`, 'x', '2026-04-01')] : [];
          const got = inTravelOrder([...legs, ...earlier]).slice(earlier.length);
          const linked = got.every((l, i) => !i || l.from.iata === got[i - 1].to.iata);
          if (!linked || got[got.length - 1].to.iata !== end) expect.fail(`${day} after ${before} became ${got.map((l) => l.route)}`);
        }
      }
    }
  });
});
