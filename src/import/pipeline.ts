import { sameArea, type Place } from '../geo/places';
import { endsOf, soon } from './conflicts';
import { daysBetween, rangesOverlap } from './dates';
import { dedupe } from './dedupe';
import { extract } from './extract';
import { nameSimilarity } from './text';
import { buildTrips } from './trips';
import type { KnownBase } from './bases';
import type { CalEvent, Candidate, ExistingIndex, ImportResult, LegCandidate, ProposedEntry, ProposedLeg, ProposedTrail, ReplacedLeg, Skipped } from './types';
import { haversineKm, type LatLon } from '../geo/geo';

export interface ImportOptions {
  /** Optional hint only: bases are inferred from the calendar and may change over time. */
  home?: Place;
  existing?: ExistingIndex;
  /** Legs from somewhere other than a calendar (a Flighty export), merged and deduplicated with the rest. */
  legs?: LegCandidate[];
  /** What those sources already left out (cancelled flights, unknown airports). */
  skipped?: Skipped[];
  /** Where the traveller says they lived, and when: fixed points for working out home. */
  known?: KnownBase[];
}

export const emptyIndex = (): ExistingIndex => ({ fingerprints: new Set(), dismissed: new Set(), entries: [], legs: [] });

/** Copies of one event in several calendars share an iCalUID: keep the most recently updated. */
function collapseCopies(events: CalEvent[]): CalEvent[] {
  const byKey = new Map<string, CalEvent>();
  for (const ev of events) {
    const k = ev.iCalUID ? `ical:${ev.iCalUID}:${ev.start}` : `uid:${ev.uid}`;
    const prev = byKey.get(k);
    if (!prev || (ev.updated ?? '') > (prev.updated ?? '') || ((ev.updated ?? '') === (prev.updated ?? '') && ev.uid < prev.uid)) byKey.set(k, ev);
  }
  return [...byKey.values()];
}

function matchExisting(e: ProposedEntry, existing: ExistingIndex) {
  return existing.entries.find(
    (x) =>
      x.kind === e.kind &&
      rangesOverlap(x.start, x.end, e.start, e.end) &&
      (x.name === e.name || nameSimilarity(x.name, e.name) >= 0.6),
  );
}

type SavedLeg = ExistingIndex['legs'][number];

/** The same flight saved earlier from another source (other airline code, other wording), or a hand-pinned estimate of it. */
function sameAsSaved(l: ProposedLeg, x: SavedLeg) {
  const num = (n?: string) => n?.replace(/^0+(?=\d)/, '');
  return (
    !!x.from && !!x.to && x.departDate === l.departDate &&
    haversineKm(x.from, l.from) <= 100 && haversineKm(x.to, l.to) <= 100 &&
    (!x.number || !l.number || num(x.number) === num(l.number))
  );
}

type Known = SavedLeg & Required<Pick<SavedLeg, 'id' | 'from' | 'to' | 'departDate'>>;
const isKnown = (x: SavedLeg): x is Known => !!x.id && !!x.from && !!x.to && !!x.departDate && !x.estimated;

/**
 * Saved legs of a trip that were changed since. Google rewrites a changed flight's event in place, so the
 * flight you saved (AUS → ATL) is just gone from the calendar and another (SAT → ATL) is there instead.
 * A saved leg this import no longer has goes when:
 * - the trip now has another way to make the same journey (Austin to New York, by whichever airports and
 *   connections), without coming back in between: you only made it once;
 * - another leg that day leaves from or lands at the same place (you take one flight to Atlanta a day); or
 * - the calendar says it was cancelled.
 * What it connected with that day goes too, if that's gone from the calendar as well.
 */
function replacedLegs(t: ProposedTrail, trailId: string, existing: ExistingIndex, gone: Known[], cancelled: LegCandidate[]): ReplacedLeg[] {
  const now = t.legs.filter((l) => !existing.dismissed.has(l.fingerprint));
  const saved = existing.legs.filter((x): x is Known => x.trailId === trailId && isKnown(x));
  const old = gone.filter((x) => x.trailId === trailId);
  if (!old.length) return [];
  const near = (a: LatLon, b: LatLon) => haversineKm(a, b) <= 100;
  // Flighty (three-letter airline codes) records what was flown: a calendar on its own doesn't overrule it.
  const flown = (x: Known) => /^[A-Z]{3}$/.test(x.carrier ?? '');
  const mayReplace = (l: ProposedLeg, x: Known) => !flown(x) || l.sources.some((s) => s.startsWith('flighty/'));
  const wasSaved = (l: ProposedLeg) => saved.some((x) => x.fingerprints.includes(l.fingerprint) || sameAsSaved(l, x));
  const sameJourney = (l: ProposedLeg, x: Known) => {
    const [a, b] = [endsOf(l, now), endsOf(x, saved)];
    if (!sameArea(a.to, b.to)) return false;
    // From the start, or from where you were stuck when the connection was missed.
    if (!(sameArea(a.from, b.from) && !sameArea(a.from, a.to)) && !(near(l.from, x.from) && !sameArea(l.from, a.to))) return false;
    // Moved by more than a couple of days: only for a flight that's new, taking the place of one that's gone.
    if (Math.abs(daysBetween(l.departDate, x.departDate)) > 2 && wasSaved(l)) return false;
    // Unless you came back in between, other than on the flight that takes you to the connection.
    const [first, last] = [x.departDate, l.departDate].sort();
    const between = (o: { to: LatLon; departDate: string }) => o.departDate >= first && o.departDate <= last && sameArea(o.to, x.from);
    return !now.some((o) => !a.legs.has(o) && between(o)) && !saved.some((o) => !b.legs.has(o) && !old.includes(o) && !now.some((n) => sameAsSaved(n, o)) && between(o));
  };
  const sameDay = (l: ProposedLeg, x: Known) => l.mode === x.mode && l.departDate === x.departDate && (near(l.from, x.from) || near(l.to, x.to));
  const replaced = new Set(old.filter((x) => now.some((l) => mayReplace(l, x) && (sameDay(l, x) || sameJourney(l, x)))));
  // AUS → DFW → JFK rebooked as SAT → ATL → JFK: AUS → DFW goes with the DFW → JFK it connected to.
  for (let before = -1; before !== replaced.size; ) {
    before = replaced.size;
    for (const x of old) if ([...replaced].some((r) => (near(r.from, x.to) && soon(x, r)) || (near(r.to, x.from) && soon(r, x)))) replaced.add(x);
  }
  const calledOff = (x: Known) =>
    !flown(x) &&
    cancelled.some(
      (c) => c.mode === x.mode && c.departDate === x.departDate && sameArea(c.to, x.to) && (!c.from || sameArea(c.from, x.from)) && (!c.number || !x.number || +c.number === +x.number),
    );
  return old
    .filter((x) => (replaced.has(x) || calledOff(x)) && !existing.dismissed.has(`replaced:${x.id}`))
    .map((x) => ({
      fingerprint: `replaced:${x.id}`, legId: x.id, from: x.from, to: x.to, departDate: x.departDate, carrier: x.carrier, number: x.number,
      ...(replaced.has(x) ? {} : { cancelled: true }),
    }));
}

/** Drop anything already stored or dismissed; point proposals at the trail they extend. */
function filterExisting(trails: ProposedTrail[], existing: ExistingIndex, skipped: Skipped[], cancelled: LegCandidate[]): ProposedTrail[] {
  const out: ProposedTrail[] = [];
  // Real bookings saved earlier that aren't among this import's flights any more.
  const imported = trails.flatMap((t) => t.legs);
  const prints = new Set(imported.map((l) => l.fingerprint));
  const gone = existing.legs.filter(isKnown).filter((x) => !x.fingerprints.some((f) => prints.has(f)) && !imported.some((l) => sameAsSaved(l, x)));
  for (const t of trails) {
    const trailVotes = new Map<string, number>();
    const vote = (id?: string) => id && trailVotes.set(id, (trailVotes.get(id) ?? 0) + 1);
    const legs = t.legs.filter((l) => {
      if (existing.dismissed.has(l.fingerprint)) return false;
      if (existing.fingerprints.has(l.fingerprint)) {
        vote(existing.legs.find((x) => x.fingerprints.includes(l.fingerprint))?.trailId);
        return false;
      }
      const same = existing.legs.find((x) => sameAsSaved(l, x));
      if (same?.estimated) {
        vote(same.trailId); // a hand-pinned guess for this trip: the real leg joins that trail and replaces it
        return true;
      }
      if (same) {
        vote(same.trailId);
        skipped.push({ summary: `${l.from.iata ?? l.from.city} → ${l.to.iata ?? l.to.city}`, date: l.departDate, reason: 'already-logged', sources: l.sources });
        return false;
      }
      return true;
    });
    const redated: NonNullable<ProposedTrail['redated']> = [];
    const entries = t.entries.filter((e) => {
      if (existing.dismissed.has(e.fingerprint)) return false;
      const byPrint = existing.entries.find((x) => x.fingerprints.includes(e.fingerprint));
      const saved = byPrint ?? matchExisting(e, existing);
      if (saved && e.kind === 'city' && (saved.start !== e.start || saved.end !== e.end)) redated.push({ entryId: saved.id, start: e.start, end: e.end });
      if (byPrint || existing.fingerprints.has(e.fingerprint)) {
        vote(byPrint?.trailId);
        return false;
      }
      const fuzzy = matchExisting(e, existing);
      if (fuzzy) {
        vote(fuzzy.trailId);
        if (e.kind !== 'city') skipped.push({ summary: e.name, date: e.start, reason: 'already-logged', sources: e.sources });
        return false;
      }
      return true;
    });
    const existingTrailId = [...trailVotes.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0];
    const replaces = existingTrailId ? replacedLegs(t, existingTrailId, existing, gone, cancelled) : [];
    if (!legs.length && !replaces.length && !entries.some((e) => e.kind !== 'city') && !(entries.length && !trailVotes.size)) continue;
    out.push({ ...t, legs, entries, existingTrailId, ...(replaces.length ? { replaces, redated } : {}) });
  }
  return out;
}

export function runImport(events: CalEvent[], opts: ImportOptions = {}): ImportResult {
  const skipped: Skipped[] = [...(opts.skipped ?? [])];
  const candidates: Candidate[] = [...(opts.legs ?? [])];
  const unique = collapseCopies(events);
  for (const ev of unique) {
    const r = extract(ev);
    if (!r) continue;
    if ('skip' in r) {
      if (r.skip !== 'reminder') skipped.push({ summary: ev.summary, date: ev.startDate, reason: r.skip, sources: [ev.uid] });
      continue;
    }
    candidates.push(r.candidate);
  }
  const deduped = dedupe(candidates, skipped);
  const { trails, home, homes } = buildTrips(deduped, opts.home, skipped, opts.known);
  const existing = opts.existing ?? emptyIndex();
  const filtered = filterExisting(trails, existing, skipped, deduped.cancelled ?? []).sort((a, b) => b.start.localeCompare(a.start));
  skipped.sort((a, b) => a.date.localeCompare(b.date) || a.summary.localeCompare(b.summary) || a.reason.localeCompare(b.reason));
  return {
    trails: filtered,
    skipped,
    home,
    homes,
    stats: {
      events: events.length + (opts.legs?.length ?? 0),
      travelEvents: candidates.length,
      legs: deduped.legs.length,
      stays: deduped.stays.length,
      visits: deduped.visits.length,
    },
  };
}
