# Rajshahi Transit Tracker

[![CI](https://github.com/Azan-Ahmed/rajshahi-transit-tracker/actions/workflows/ci.yml/badge.svg)](https://github.com/Azan-Ahmed/rajshahi-transit-tracker/actions/workflows/ci.yml)

**Live demo:** https://rajshahi-transit-tracker.onrender.com _(free tier — first load may take ~50s to wake)_

A commuter transit tracker for the Rajshahi area (Rajshahi, Rajshahi
University, Katakhali, Puthia, Natore, Ishwardi, Chapainawabganj, Naogaon…):
departures board, journey search, a live schematic map, and crowdsourced
delay reports fused into ETA estimates.

> **⚠️ Sample data + simulation.** There is no live transit feed behind this
> demo. Every timetable, vehicle position and delay is **invented demo data**,
> labelled as such in the UI, in every API response (`dataNotice`), and in the
> seed files themselves. Station coordinates are approximate. Do not plan a
> real journey with it — verify real services with
> [Bangladesh Railway](https://railway.gov.bd) /
> [eticket.railway.gov.bd](https://eticket.railway.gov.bd) and local operators.
> See [Data honesty](#data-honesty) for how real data would replace the seed.

Built by **Tafsirul Ahmed Azan** (RUET CSE) as a portfolio project.

![Transit Tracker: sample-data banner, Rajshahi to Natore sample journey results, and the departures board](docs/screenshot.png)

## Why

Rajshahi commuters have no single live view of trains and buses, and no
published GTFS feed to build one from. This project builds the whole
machinery such a tracker needs — schedule search, position estimation,
crowd-report fusion with outlier rejection — on clearly-labelled sample
data, structured so a real timetable/feed can drop in.

## Features

- **Departures board** — next sample departures from any station with
  countdown, ETA and delay status; wraps to next day late at night.
- **Journey search** — from/to with fuzzy station matching (aliases like
  "RU", "Chapai"), direct trips in stop order.
- **Live simulation engine** — seeded, deterministic delays/incidents;
  vehicles move along routes on a demo clock (starts 08:00 sample time,
  60× speed) and stream to clients over **SSE**.
- **Schematic map** — offline canvas map (no tiles, no CDN) plotting
  stations/routes by approximate lat/lng with moving vehicles; tap to select.
- **Crowdsourced reports** — "I'm on this service" check-in (optional
  geolocation, manual station fallback), anonymous reporter id + trust
  points in localStorage, **median/MAD outlier rejection**, staleness decay
  (20-min half-life), per-reporter rate limiting, and ETA recalculation per
  remaining stop from the fused estimate.
- **Nearest station** — haversine lookup from geolocation or lat/lng.
- **Offline PWA** — installable manifest; service worker with cache-first
  app shell and stale-while-revalidate API (last departures visible offline);
  favourites/followed trips in localStorage.
- **Alerts** — follow a departure; in-app alert (+ browser Notification if
  permitted) when its delay estimate crosses 10 minutes.
- **Web Push (implemented + locally proven)** — VAPID ES256 JWT (RFC 8292)
  and aes128gcm payload encryption (RFC 8291) in zero-dependency
  `src/push.js`; subscription endpoints + service-worker `push` handler.
  Verified end-to-end against a local mock push service (JWT/headers
  validated, payload decrypted) and cross-checked against the `web-push` /
  `http_ece` libraries. See `docs/VERIFICATION.md` for proven vs unproven.
- **Sourced trains (separate from sample)** — five Rajshahi → Dhaka intercity
  departures cross-checked across multiple timetable sites attributing them
  to Bangladesh Railway Time Table No. 54, in `src/data/sourced-trains.json`
  (`/api/sourced-trains`), labelled secondary-sourced with citations.
- **Geospatial core** — haversine, bearing, polyline interpolation, nearest
  station (`src/geo.js`, shared by server and tests).
- Accessible, responsive, mobile-first, transit-poster styling; XSS-safe DOM
  building (no `innerHTML` with data), CSP + security headers, input
  validation, body-size limits, path-traversal guard.

## Architecture

```mermaid
flowchart LR
  subgraph Browser["Browser (PWA)"]
    UI["Departures · search · canvas map · report form"]
    SW["Service worker<br/>cache-first shell, SWR API"]
    LS["localStorage<br/>reporter id, favourites, follows"]
  end
  subgraph Server["Node.js (zero dependencies)"]
    API["HTTP API + SSE stream"]
    SIM["Simulation engine<br/>seeded delays, demo clock"]
    FUSE["Report fusion<br/>median/MAD, trust, decay"]
    GEO["Geo core<br/>haversine, interpolation"]
    SEED[("Sample seed JSON<br/>stations · routes · trips")]
  end
  UI -->|fetch /api/*| API
  API -->|SSE /api/stream| UI
  UI --> SW
  UI --> LS
  API --> SIM
  API --> FUSE
  SIM --> GEO
  FUSE --> GEO
  API --> SEED
  SIM -. "production: GTFS-Realtime feed" .-> FEED["Real feed (future)"]
  FUSE -. "production: Postgres+PostGIS" .-> DB[("PostGIS (docker-compose, not run here)")]
```

### Stack note (documented substitution)

The original sketch was Flutter + Supabase/PostGIS. This build environment
has no Docker/Postgres, so the app is **zero-dependency Node.js**
(built-in `http`, `node:test`) + vanilla HTML/CSS/JS PWA — it runs and tests
with plain `node`, no install step. The production path (Postgres+PostGIS
via `docker-compose.yml`, Flutter client, Leaflet/OSM map, Web Push with
VAPID) is documented in [`docs/PRODUCTION.md`](docs/PRODUCTION.md); the
compose file is provided but was **not run** here.

## Quickstart

Requires Node ≥ 20. No dependencies to install.

```bash
node src/server.js          # or: npm start
# → http://localhost:3000   (demo clock 08:00 sample time, 60× speed)

npm test                    # 35 tests: geo, schedule, reports, simulation, HTTP API, push, SW
```

Configuration via environment (see `.env.example`): `PORT`, `SIM_START_MIN`
(demo-clock start, minutes since midnight), `SIM_SPEED` (1 = real time),
`SIM_SEED`.

Deploy: `render.yaml` describes a Render free web service
(`node src/server.js`, health check `/api/health`, `PORT` injected by
Render; demo-clock defaults set, optional VAPID keys `sync: false` and
unset by default). Reports, trust, push subscriptions and the demo clock
are in-memory, so they reset when a free instance sleeps or restarts.

Try the API:

```bash
curl 'http://localhost:3000/api/departures?station=rajshahi&limit=5'
curl 'http://localhost:3000/api/search?from=Rajshahi&to=Natore'
curl 'http://localhost:3000/api/stations/nearest?lat=24.37&lng=88.64'
curl -X POST http://localhost:3000/api/reports -H 'Content-Type: application/json' \
  -d '{"tripId":"B-NAT-0800","reporterId":"demo-1","delayMin":25,"type":"checkin","stationId":"katakhali"}'
```

## How the delay fusion works

1. The simulation supplies a baseline delay per trip (seeded PRNG, so runs
   are reproducible; ~1 in 4 trips gets a simulated incident).
2. Crowd reports for a trip are screened by a **median/MAD gate**: with ≥3
   reports, anything deviating from the median by more than
   `max(10 min, 3 × 1.4826 × MAD)` is rejected as an outlier.
3. Accepted reports are weighted by **staleness** (half-life 20 min) and
   **reporter trust** (points earned/lost by agreement with consensus,
   scaling weight 0.5×–2×), then blended with the baseline — a lone report
   can move the estimate at most ~45% of the way.
4. ETAs for every remaining stop, the departures board and the map position
   all recompute from the fused delay. Rate limit: 5 reports/reporter/10 min.

## Data honesty

- Seed files (`src/data/stations.json`, `src/data/routes.json`) carry
  `_notice` fields: real place names, **approximate coordinates, invented
  routes and times**. The UI banner and every API payload repeat the warning.
- The schema is documented in [`docs/DATA_SCHEMA.md`](docs/DATA_SCHEMA.md),
  including the exact steps to drop in a verified timetable and remove the
  sample labels in the same change.
- Official sources to verify real data against: Bangladesh Railway
  (<https://railway.gov.bd>, <https://eticket.railway.gov.bd>), local bus
  operators / city corporation notices, OpenStreetMap for coordinates
  (ODbL terms). No timetable data was copied from anywhere for this demo.

## Honest limitations

- **Not a live feed.** Positions/delays are a seeded simulation on a demo
  clock; the "live" feel is SSE-streamed simulation, labelled everywhere.
- Coordinates are town-level approximations; the map is schematic, not to
  scale, and routes are straight segments between stops (no road/rail
  geometry).
- Reports/trust live in server memory and reset on restart; reporter
  identity is an anonymous localStorage id (spoofable — fine for a demo,
  not for production).
- **Web Push is implemented and proven against a local mock push service**
  (plus cross-verified vs `web-push`/`http_ece`), but not against a real
  push service (FCM/Mozilla/Apple) or a real browser subscription — see
  `docs/VERIFICATION.md`. VAPID keys are ephemeral per boot unless
  `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY` are set; subscriptions are in-memory.
- No transfers/multi-leg routing, fares, or accessibility info for stations.
- `docker-compose.yml` (PostGIS) is a documented production path. Plain
  **PostgreSQL 19 was actually run** via embedded-postgres (schema + SQL
  haversine + nearest-station, matching the JS results exactly), but the
  embedded binaries have **no PostGIS extension** (`extension "postgis" is
  not available`) — see `docs/VERIFICATION.md`.

## Roadmap

- GTFS importer + a verified Rajshahi timetable (with permission/provenance).
- Postgres+PostGIS persistence for reports/trust; accounts for reporters.
- GTFS-Realtime ingestion replacing the simulation engine.
- Leaflet/OSM map layer; route polylines from OSM geometry.
- Web Push with VAPID; multi-leg journey planning; Bangla UI.

## Project layout

```
src/server.js        HTTP API, SSE, static PWA hosting
src/schedule.js      fuzzy search, departures, journeys, ETAs
src/simulation.js    seeded delays/incidents, demo clock, vehicle positions
src/reports.js       trust, staleness decay, median/MAD rejection, fusion
src/geo.js           haversine, bearing, interpolation, nearest station
src/push.js          Web Push: VAPID JWT + aes128gcm encryption (RFC 8291/8292)
src/data/            SAMPLE seed JSON (see _notice in each file)
public/              PWA frontend (index.html, app.js, styles.css, sw.js, manifest)
test/                node:test suites (geo/schedule/reports/simulation/server)
docs/                DATA_SCHEMA.md · PRODUCTION.md · RESEARCH.md · VERIFICATION.md
docker-compose.yml   PostGIS production path (not run in this environment)
```

## Licence

MIT.
