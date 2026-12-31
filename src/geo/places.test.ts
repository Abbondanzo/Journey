import { METROS } from './metros';
import { airport, airportCodesIn, cityForAirport, placeForAirport, placeForCity, resolveLocation, sameArea, sameMetro } from './places';
import { haversineKm } from './geo';

describe('airports', () => {
  it('looks up IATA codes, including closed airports', () => {
    expect(airport('LIS')?.country).toBe('PT');
    expect(airport('txl')?.municipality).toBe('Berlin');
    expect(airport('ZZZ')).toBeUndefined();
  });

  it.each([
    ['EWR', 'New York'],
    ['JFK', 'New York'],
    ['LGA', 'New York'],
    ['KIX', 'Osaka'],
    ['NRT', 'Tokyo'],
    ['HND', 'Tokyo'],
    ['LIS', 'Lisbon'],
    ['TXL', 'Berlin'],
    ['BER', 'Berlin'],
    ['CDG', 'Paris'],
    ['LHR', 'London'],
    ['MEX', 'Mexico City'],
    ['SFO', 'San Francisco'],
  ])('%s is in %s', (code, city) => {
    expect(cityForAirport(airport(code)!).name).toBe(city);
  });

  it('only finds real codes as standalone upper-case tokens', () => {
    expect(airportCodesIn('Flight JFK → LIS')).toEqual(['JFK', 'LIS']);
    expect(airportCodesIn('jfk to lis, JFKX, xLIS')).toEqual([]);
  });

  it('measures JFK–LIS at about 5,400 km', () => {
    const km = haversineKm(placeForAirport('JFK')!, placeForAirport('LIS')!);
    expect(km).toBeGreaterThan(5300);
    expect(km).toBeLessThan(5500);
  });
});

describe('which city an airport is for', () => {
  const at = (x: string) => placeForAirport(x) ?? placeForCity(x)!;

  it('lists real airports, each in one metro', () => {
    const codes = METROS.flat();
    expect(codes.filter((c) => !airport(c))).toEqual([]);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it.each([['JFK', 'EWR'], ['LGA', 'EWR'], ['SFO', 'San Jose'], ['STN', 'LGW'], ['DCA', 'BWI'], ['KIX', 'ITM'], ['BOS', 'Boston'], ['LIS', 'Lisbon'], ['BSL', 'Basel']])('%s and %s are one city', (a, b) => {
    expect(sameMetro(at(a), at(b))).toBe(true);
    expect(sameMetro(at(b), at(a))).toBe(true);
    expect(sameArea(at(a), at(b))).toBe(true);
  });

  it.each([['CGN', 'DUS'], ['EDI', 'GLA'], ['MAN', 'LPL'], ['BSL', 'ZRH'], ['SAN', 'TIJ'], ['AUS', 'SAT'], ['EWR', 'PHL'], ['Edinburgh', 'GLA']])('%s and %s are close, but two cities', (a, b) => {
    expect(sameMetro(at(a), at(b))).toBe(false);
    expect(sameMetro(at(b), at(a))).toBe(false);
  });

  it('knows which other cities you’d drive home from: those nearby in the same state', () => {
    for (const [a, b] of [['AUS', 'SAT'], ['EWR', 'ALB'], ['MCO', 'TPA'], ['SFO', 'SMF']]) expect(sameArea(at(a), at(b)), `${a} ${b}`).toBe(true);
    for (const [a, b] of [['SFO', 'LAX'], ['EWR', 'PHL'], ['SAN', 'TIJ'], ['AUS', 'ELP'], ['BOS', 'JFK']]) expect(sameArea(at(a), at(b)), `${a} ${b}`).toBe(false);
  });
});

describe('resolveLocation', () => {
  it.each([
    ['Praça Luís de Camões 2, 1200-243 Lisboa, Portugal', 'Lisbon', 'PT'],
    ['Rua das Flores 103, Lisbon', 'Lisbon', 'PT'],
    ['Kyoto, Japan', 'Kyoto', 'JP'],
    ['3-7-1-2 Nishi Shinjuku, Shinjuku City, Tokyo 163-1055, Japan', 'Tokyo', 'JP'],
    ['20 W 29th St, New York, NY 10001, USA', 'New York', 'US'],
    ['Paris', 'Paris', 'FR'],
    ['Calle de Alcalá 66, 28009 Madrid, Spain', 'Madrid', 'ES'],
    ['Hackescher Markt 1, 10178 Berlin, Deutschland', 'Berlin', 'DE'],
    ['Mexico City, CDMX, Mexico', 'Mexico City', 'MX'],
  ])('%s → %s', (text, city, country) => {
    const p = resolveLocation(text);
    expect(p?.city).toBe(city);
    expect(p?.country).toBe(country);
  });

  it('does not guess the wrong country', () => {
    // Paris, Texas is too small for the city table; it must not become Paris, France.
    expect(resolveLocation('Paris, TX 75460, USA')?.country).not.toBe('FR');
  });

  it('returns undefined for things that are not places', () => {
    expect(resolveLocation('Zoom meeting')).toBeUndefined();
    expect(resolveLocation('https://meet.google.com/abc-defg-hij')).toBeUndefined();
    expect(resolveLocation(undefined)).toBeUndefined();
  });
});

import { searchCities } from './places';
describe('searchCities', () => {
  it('puts the exact name first', () => {
    expect(searchCities('Porto')[0].city).toBe('Porto');
    expect(searchCities('Lisb')[0].city).toBe('Lisbon');
    expect(searchCities('lisboa')[0].city).toBe('Lisbon');
    expect(searchCities('x')).toEqual([]);
  });
});

describe('typed places', () => {
  it('understands English names, "City, Country" and airport codes', async () => {
    const { placeFromText } = await import('./places');
    expect(placeFromText('Cologne, Germany')?.city).toBe('Cologne');
    expect(placeFromText('Köln')?.city).toBe('Cologne');
    expect(placeFromText('Gothenburg')?.country).toBe('SE');
    expect(placeFromText('Paris, France')?.country).toBe('FR');
    expect(placeFromText('ewr')?.iata).toBe('EWR');
    expect(placeFromText('Col')).toBeUndefined();
  });
});
