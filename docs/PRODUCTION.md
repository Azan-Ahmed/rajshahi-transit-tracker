# Production path (documented, not run here)

The demo is intentionally zero-dependency Node so it runs anywhere with
`node src/server.js`. A production version would change the following —
none of this is implemented or faked in the demo:

## Storage: Postgres + PostGIS (`docker-compose.yml`)

- `docker-compose.yml` in the repo root starts `postgis/postgis` — Docker
  itself was not run, but **PostgreSQL 19 was run** via embedded-postgres
  (schema + SQL haversine + nearest-station verified; PostGIS extension
  absent from embedded binaries — see `docs/VERIFICATION.md`).
- Stations become `geography(Point,4326)`; nearest-station becomes an indexed
  `ST_DWithin` / `<->` KNN query instead of the in-memory haversine scan.
- Routes become `geometry(LineString)` polylines for map-matching crowd
  check-ins; reports/trust/subscriptions become tables instead of the
  in-memory `ReportStore` (which resets on restart in the demo).
- Supabase (hosted Postgres + PostGIS + auth + realtime) is a reasonable
  managed equivalent; the schema above ports directly.

## Mobile: PWA now, Flutter later

The frontend is an installable PWA (manifest + service worker: cache-first
shell, stale-while-revalidate API). A Flutter client would consume the same
JSON/SSE API; nothing in the API is web-specific except SSE (swap for
WebSockets if needed).

## Map: schematic now, Leaflet/OSM later

The canvas map is offline and tile-free by design. Leaflet + OpenStreetMap
tiles (with attribution, and respecting tile-usage policy) can replace the
projection in `public/app.js` — vehicles/stations already carry lat/lng.

## Push notifications: implemented, locally proven

Web Push is implemented in zero-dependency `src/push.js` (VAPID JWT +
aes128gcm encryption) with subscription endpoints and a service-worker
`push` handler, and proven against a local mock push service plus
cross-verified against `web-push`/`http_ece` (see `docs/VERIFICATION.md`).
Production still needs: persistent VAPID keys + subscription storage,
delivery through a real push service, and consent UX polish.

## Live data

Replace `src/simulation.js` with a GTFS-Realtime (or operator API) ingester
feeding the same `vehicleState` shape; keep the crowd-report fusion layer —
it is designed to correct a feed, not only a simulation.
