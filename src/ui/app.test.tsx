import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../App';
import { db } from '../db/db';
import { SampleCalendarSource } from '../google/sample';
import { gmail } from '../test/events';
import type { CalEvent } from '../import/types';
import type { SourceFactory } from './screens/ImportFlow';

const sample: SourceFactory = () => new SampleCalendarSource();

async function go(path: string) {
  window.location.hash = path;
  await new Promise((r) => setTimeout(r, 0));
}

beforeEach(async () => {
  await db.delete();
  await db.open();
  window.location.hash = '/';
});

async function runSampleImport(user: ReturnType<typeof userEvent.setup>) {
  // Land on home first so the import screen starts fresh, even on a slow runner.
  await go('/');
  await screen.findByText(/Distance traveled/i);
  await go('/import');
  await user.click(await screen.findByRole('button', { name: /sample calendar/i }));
  await user.click(await screen.findByRole('button', { name: /find my trips/i }));
  await screen.findByRole('heading', { name: 'Review' });
}

describe('calendar import, end to end', () => {
  it('finds the trips, lets you review them, and saves them on this device', async () => {
    const user = userEvent.setup();
    render(<App sourceFactory={sample} />);
    await runSampleImport(user);

    for (const name of ['Lisbon, Oct ’26', 'Kyoto & Tokyo, Apr ’25', 'Mexico City, Mar ’24', 'Berlin, Jun ’23']) {
      expect(screen.getByRole('region', { name })).toBeInTheDocument();
    }
    // Nobody typed a home airport: it was worked out from the trips.
    expect(within(screen.getByRole('region', { name: 'Where you were based' })).getByText('New York')).toBeInTheDocument();
    expect(screen.queryByLabelText(/home airport/i)).not.toBeInTheDocument();
    // Untick one visit before saving.
    const lisbon = screen.getByRole('region', { name: 'Lisbon, Oct ’26' });
    await user.click(within(lisbon).getByRole('checkbox', { name: /Sintra day trip/ }));

    await user.click(screen.getByRole('button', { name: /save 4 trails/i }));
    await screen.findByText(/Saved 4 new trails/);

    expect(await db.trails.count()).toBe(4);
    const entries = await db.entries.toArray();
    expect(entries.map((e) => e.name)).not.toContain('Sintra day trip');
    expect(entries.filter((e) => e.kind === 'stay').map((e) => e.name).sort()).toEqual(['Ace Hotel Kyoto', 'Condesa DF', 'Hotel Bairro Alto', 'Michelberger Hotel', 'Park Hyatt Tokyo']);
    expect(await db.dismissed.count()).toBe(1);
    expect(await db.settings.get('homeAirport')).toBeUndefined();

    // Home shows the distance and the trails.
    await user.click(screen.getByRole('button', { name: /see your atlas/i }));
    await screen.findByText(/laps of the Earth/);
    const km = (await db.trails.toArray()).reduce((n, t) => n + t.km, 0);
    expect(screen.getByText(km.toLocaleString('en-US'))).toBeInTheDocument();
    expect(screen.getAllByText('Lisbon, Oct ’26').length).toBeGreaterThan(0);
  });

  it('adds nothing when you import the same calendar again', async () => {
    const user = userEvent.setup();
    render(<App sourceFactory={sample} />);
    await runSampleImport(user);
    await user.click(screen.getByRole('button', { name: /save 4 trails/i }));
    await screen.findByText(/Saved 4 new trails/);
    const before = { trails: await db.trails.count(), entries: await db.entries.count(), legs: await db.legs.count() };

    await runSampleImport(user);
    expect(screen.getByText('Nothing new')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /save 0 trails/i })).toBeDisabled();
    expect({ trails: await db.trails.count(), entries: await db.entries.count(), legs: await db.legs.count() }).toEqual(before);
  });

  it('brings back nothing you unticked, but adds what you kept later', async () => {
    const user = userEvent.setup();
    render(<App sourceFactory={sample} />);
    await runSampleImport(user);
    // Keep only Berlin this time, and don't dismiss the rest.
    for (const name of ['Lisbon, Oct ’26', 'Kyoto & Tokyo, Apr ’25', 'Mexico City, Mar ’24']) {
      await user.click(within(screen.getByRole('region', { name })).getByRole('checkbox', { name: `Keep ${name}` }));
    }
    await user.click(screen.getByRole('checkbox', { name: /don’t suggest unticked items again/i }));
    await user.click(screen.getByRole('button', { name: /save 1 trail/i }));
    await screen.findByText(/Saved 1 new trail/);

    await runSampleImport(user);
    expect(screen.queryByRole('region', { name: 'Berlin, Jun ’23' })).toBeNull();
    expect(screen.getByRole('region', { name: 'Lisbon, Oct ’26' })).toBeInTheDocument();
  });

  it('swaps in a rebooked flight home when you import again', async () => {
    const out = gmail.flight('Denver', 'DL', '100', '2026-05-02T07:00-04:00', '2026-05-02T09:20-06:00', 'New York JFK', { id: 'out' });
    let calendar: CalEvent[] = [
      out,
      gmail.flight('Chicago', 'DL', '200', '2026-05-10T17:00-06:00', '2026-05-10T20:20-05:00', 'Denver DEN', { id: 'b1' }),
      gmail.flight('New York', 'DL', '300', '2026-05-10T21:30-05:00', '2026-05-11T00:40-04:00', 'Chicago ORD', { id: 'b2' }),
    ];
    const factory: SourceFactory = () => Object.assign(new SampleCalendarSource(), { events: async () => calendar });
    const user = userEvent.setup();
    render(<App sourceFactory={factory} />);
    await runSampleImport(user);
    await user.click(screen.getByRole('button', { name: /save 1 trail/i }));
    await screen.findByText(/Saved 1 new trail/);

    calendar = [
      out,
      gmail.flight('Chicago', 'DL', '201', '2026-05-10T13:00-06:00', '2026-05-10T16:20-05:00', 'Salt Lake City SLC', { id: 'b1' }),
      gmail.flight('New York', 'DL', '301', '2026-05-10T18:30-05:00', '2026-05-10T21:40-04:00', 'Chicago ORD', { id: 'b2' }),
    ];
    await runSampleImport(user);
    const card = screen.getByRole('region', { name: 'Denver, May ’26' });
    expect(within(card).getByText(/updates a trail you have/)).toBeInTheDocument();
    expect(within(card).getByRole('checkbox', { name: /Remove DEN → ORD · DL 200/ })).toBeChecked();
    expect(within(card).getByRole('checkbox', { name: /Remove ORD → JFK · DL 300/ })).toBeChecked();
    await user.click(screen.getByRole('button', { name: /save 1 trail/i }));
    await screen.findByText(/2 legs added, 2 replaced legs removed/);

    const [trail] = await db.trails.toArray();
    await go(`/trail/${trail.id}`);
    await screen.findByRole('heading', { name: 'Denver, May ’26' });
    expect(screen.getAllByText(/^[A-Z]{3} → [A-Z]{3}$/).map((x) => x.textContent)).toEqual(['JFK → DEN', 'SLC → ORD', 'ORD → JFK']);
  });

  it('shows what was left out and why', async () => {
    const user = userEvent.setup();
    render(<App sourceFactory={sample} />);
    await runSampleImport(user);
    await user.click(screen.getByText(/Left out:/));
    expect(screen.getByText('Cancelled bookings')).toBeInTheDocument();
    expect(screen.getByText(/Not during a trip/)).toBeInTheDocument();
    expect(screen.getByText(/Via Carota/)).toBeInTheDocument();
  });

  it('connects Google Calendar through the account sign-in, with no client ID to set up', async () => {
    render(<App />);
    await go('/import');
    expect(await screen.findByRole('button', { name: /sign in with google to connect/i })).toBeInTheDocument();
    expect(screen.queryByText(/client ID/i)).toBeNull();
    await go('/settings');
    expect(await screen.findByRole('button', { name: /continue with google/i })).toBeInTheDocument();
    expect(screen.queryByText(/OAuth client ID/i)).toBeNull();
  });
});

describe('pinning a place by hand', () => {
  it('searches cities and saves a visit to a new list', async () => {
    const user = userEvent.setup();
    render(<App />);
    await go('/pin');
    await user.type(await screen.findByLabelText('City'), 'Lisb');
    await user.click(await screen.findByRole('option', { name: /Lisbon/ }));
    await user.click(screen.getByRole('radio', { name: /Visit/ }));
    await user.type(screen.getByLabelText(/What it was/), 'Taberna da Rua das Flores');
    await user.type(screen.getByLabelText('New list name'), 'Lisbon food');
    await user.click(screen.getByRole('button', { name: /pin it/i }));

    await waitFor(async () => expect(await db.entries.count()).toBe(1));
    const [e] = await db.entries.toArray();
    expect([e.kind, e.name, e.city, e.country]).toEqual(['visit', 'Taberna da Rua das Flores', 'Lisbon', 'PT']);
    const [t] = await db.trails.toArray();
    expect([t.name, t.kind]).toEqual(['Lisbon food', 'list']);
    expect(e.trailIds).toEqual([t.id]);
  });
});

describe('pinning with distance', () => {
  it('takes a typed "City, Country" and counts the trip from where you set off', async () => {
    const user = userEvent.setup();
    render(<App />);
    await go('/pin');
    await user.type(await screen.findByLabelText('City'), 'Cologne, Germany');
    expect(screen.getByRole('button', { name: /pin it/i })).toBeEnabled();
    await user.type(screen.getByLabelText(/Where you stayed/), 'Mercure');

    // Nothing saved yet, so it asks where you came from; an airport code works.
    const getting = screen.getByRole('region', { name: 'Getting there' });
    await user.type(within(getting).getByLabelText('Travelled from'), 'EWR');
    expect(within(getting).getByRole('button', { name: 'Plane' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(getting).getByLabelText(/Round trip, back to New York/)).toBeChecked();
    await user.click(screen.getByRole('button', { name: /pin it/i }));

    await waitFor(async () => expect(await db.entries.count()).toBe(1));
    const [e] = await db.entries.toArray();
    expect([e.kind, e.name, e.city]).toEqual(['stay', 'Mercure', 'Cologne']);
    const [trip] = await db.trails.toArray();
    expect(trip.kind).toBe('trip');
    expect(trip.name).toMatch(/^Cologne, /);
    expect(e.trailIds).toEqual([trip.id]);
    const legs = await db.legs.toArray();
    expect(legs.map((l) => `${l.from.iata ?? l.from.city}-${l.to.city}`).sort()).toEqual(['Cologne-New York', 'EWR-Cologne'].sort());
    expect(trip.km).toBe(legs.reduce((n, l) => n + l.km, 0));
    expect(trip.km).toBeGreaterThan(12_000);
    expect(trip.kmEstimated).toBe(true);
  });
});

describe('desktop layout', () => {
  const realMatchMedia = window.matchMedia;
  beforeEach(() => {
    window.matchMedia = ((query: string) => ({ matches: query.includes('min-width: 1024px'), media: query, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia;
  });
  afterEach(() => {
    window.matchMedia = realMatchMedia;
  });

  it('puts the app in a sidebar shell that follows the route and shows where you are based', async () => {
    const user = userEvent.setup();
    render(<App sourceFactory={sample} />);
    await runSampleImport(user);
    const side = screen.getByRole('complementary');
    expect(within(side).getByRole('link', { name: 'Import' })).toHaveAttribute('aria-current', 'page');

    await user.click(screen.getByRole('button', { name: /save 4 trails/i }));
    await user.click(await screen.findByRole('button', { name: /see your atlas/i }));
    await screen.findByRole('heading', { name: 'Atlas' });
    expect(within(side).getByRole('link', { name: 'Atlas' })).toHaveAttribute('aria-current', 'page');
    expect(within(side).getByRole('link', { name: /pin a place/i })).toHaveAttribute('href', '#/pin');
    expect(await within(side).findByText('New York')).toBeInTheDocument();
  });
});

describe('the subway tab', () => {
  it('logs a ride by where you got on and off, and checks off the stations along the way', async () => {
    const user = userEvent.setup();
    render(<App />);
    await go('/subway');
    expect(await screen.findByRole('heading', { name: /^0 of \d+ stations/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Subway' })).toHaveAttribute('aria-current', 'page');

    await user.click(screen.getByRole('button', { name: /^4 train: 0 of/ }));
    const strip = screen.getByRole('region', { name: '4 train stations' });
    await user.click(within(strip).getByRole('button', { name: /^86 St/ }));
    expect(screen.getByText(/Now tap where you got off/)).toBeInTheDocument();
    await user.click(within(strip).getByRole('button', { name: /^Brooklyn Bridge-City Hall/ }));

    const bar = screen.getByRole('region', { name: 'New ride' });
    expect(within(bar).getByText(/86 St to Brooklyn Bridge-City Hall/)).toBeInTheDocument();
    expect(within(bar).getByText('5 stops, 10 passed through')).toBeInTheDocument();
    await user.click(within(bar).getByRole('button', { name: /save ride/i }));

    await waitFor(async () => expect(await db.rides.count()).toBe(1));
    const [ride] = await db.rides.toArray();
    expect([ride.line, ride.from, ride.to, ride.stopped.length, ride.path.length]).toEqual(['4', '626', '640', 5, 15]);
    expect(await screen.findByRole('heading', { name: /^15 of \d+ stations/ })).toBeInTheDocument();
    expect(screen.getByText(/5 stopped at · 10 passed through · 1 ride/)).toBeInTheDocument();

    const list = screen.getByRole('region', { name: 'Your rides' });
    await user.click(within(list).getByRole('button', { name: /delete ride/i }));
    await waitFor(async () => expect(await db.rides.count()).toBe(0));
  });

  it('says so when no train on the line runs between the two stations', async () => {
    const user = userEvent.setup();
    render(<App />);
    await go('/subway');
    await screen.findByRole('heading', { name: /stations/ });
    const strip = screen.getByRole('region', { name: 'A train stations' });
    await user.click(within(strip).getByRole('button', { name: /^Ozone Park-Lefferts Blvd/ }));
    await user.click(within(strip).getByRole('button', { name: /^Far Rockaway-Mott Av/ }));
    expect(screen.getByText(/No A train runs between those two/)).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'New ride' })).toBeNull();
  });
});
