# Data schema — replacing the sample data with real data

> The files in `src/data/` are **sample/demo data**. Place names are real
> Rajshahi-area places; coordinates are approximate; every route and departure
> time is invented. Nothing here is a real timetable.

## `src/data/stations.json`

```jsonc
{
  "_notice": "…provenance/labelling note, keep an equivalent in real data…",
  "stations": [
    {
      "id": "rajshahi",                 // stable slug, referenced by routes
      "name": "Rajshahi",               // display name
      "aliases": ["Rajshahi Station"],  // fuzzy-search aliases (e.g. "RU", "Chapai")
      "lat": 24.3745, "lng": 88.6042,   // WGS84; currently APPROXIMATE
      "modes": ["train", "bus"],
      "coordNote": "approximate"        // drop/change once surveyed/verified
    }
  ]
}
```

## `src/data/routes.json`

```jsonc
{
  "_notice": "…",
  "routes": [
    {
      "id": "train-rajshahi-ishwardi",
      "name": "Rajshahi → Ishwardi (sample train)",
      "mode": "train",                  // "train" | "bus"
      "stops": [                        // in travel order
        { "stationId": "rajshahi", "offsetMin": 0 },   // minutes from trip start
        { "stationId": "sardah",   "offsetMin": 38 }
      ]
    }
  ],
  "trips": [
    { "id": "T-ISH-0700", "routeId": "train-rajshahi-ishwardi",
      "label": "Sample Train T-ISH-0700", "startMin": 420 }  // 07:00, minutes since midnight
  ]
}
```

A trip's scheduled time at a stop is `startMin + offsetMin`. This is a
deliberately small subset of GTFS (`stops.txt`, `routes.txt`, `trips.txt`,
`stop_times.txt`); a GTFS importer would map `stop_times` rows onto
`offsetMin` per trip, or the model can be extended to per-trip stop times.

## Plugging in real data

1. Obtain a timetable from an authoritative source (below) — do not scrape
   and republish without checking terms.
2. Replace the two JSON files, keeping the shapes above; verify coordinates
   against a map/survey and remove the `approximate` notes only then.
3. Remove the "(sample …)" labels and update the UI banner + `DATA_NOTICE`
   in `src/server.js` in the same commit, so labelling always matches reality.
4. Set `SIM_SPEED=1` and `SIM_START_MIN` to real local time if the demo clock
   should track the wall clock — but positions/delays remain **simulated**
   until a real feed (e.g. GTFS-Realtime vehicle positions) replaces
   `src/simulation.js`.

## Official sources to verify against

- Bangladesh Railway: <https://railway.gov.bd> and the e-ticket portal
  <https://eticket.railway.gov.bd> (train schedules/tickets).
- Local bus operators / Rajshahi City Corporation notices for bus routes —
  there is no single published GTFS feed for Rajshahi buses that this project
  could rely on, which is exactly why the seed data is labelled sample.
- OpenStreetMap for station/stop coordinates (check the ODbL licence terms).


## Sourced dataset (`src/data/sourced-trains.json`, added 2026-12-31)

Research outcome: the official Bangladesh Railway timetable document was not
directly retrievable (`site:railway.gov.bd` search found no timetable;
eticket.railway.gov.bd needs interactive per-date search). Multiple
independent timetable sites agree exactly on the five Rajshahi → Dhaka
intercity departures (Madhumati 756 06:40, Banalata 792 07:00, Silk City 754
07:40, Padma 760 16:00, Dhumketu 770 23:20; off-days in the file) and
attribute them to Time Table No. 54 (effective 10 March 2025). They are kept
in a separate file, labelled **sourced (secondary)**, with source URLs and
access date (2026-12-31) in the file, served at `/api/sourced-trains`, and
never merged into the sample timetable/simulation. Verify officially before
travelling. Station coordinates for Rajshahi, Ishwardi, Chapainawabganj and
Natore are sourced (per-station `coordSource`, Wikipedia station pages,
accessed 2026-12-31); the rest remain approximate. Full evidence:
`docs/VERIFICATION.md`.
