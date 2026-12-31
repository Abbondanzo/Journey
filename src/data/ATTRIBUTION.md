# Data sources

- `airports.json`: derived from [OurAirports](https://ourairports.com/data/) (public domain). Airports with an IATA code and scheduled service, plus a few closed airports (TXL, SXF) that still appear in old calendars.
- `countries.json`: derived from OurAirports `countries.csv` (public domain).
- `cities.json`: cities with a population of 40,000 or more (plus capitals), derived from the [all-the-cities](https://github.com/zeke/all-the-cities) package (MIT), which is built from [GeoNames](https://www.geonames.org/) data licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- `regions.json`: the state, province or region of each airport in `airports.json`, from [airportsdata](https://github.com/mborsetti/airportsdata) (MIT, see `regions.LICENSE.txt`). Built by `scripts/airport-regions.mjs`.
- `../geo/metros.ts`: which airports serve one city. Starts from IATA's list of multi-airport cities (as included in airportsdata), with additions made by hand.
- `subway.json`: derived from the MTA's static GTFS feed for New York City Transit subway (`gtfs_subway.zip`, https://new.mta.info/developers), under the MTA's data feed terms. Built by `scripts/subway-data.mjs`; the feed version is in the file's `version` field.

Rows are `[name, altName, country, lat, lon, population]` for cities and `[iata, name, municipality, country, lat, lon, rank]` for airports (rank 3 large, 2 medium, 1 small, 0 closed). Subway stations are `id: [name, lat, lon]`; each line has its colour and its stop patterns as station ids in travel order.
