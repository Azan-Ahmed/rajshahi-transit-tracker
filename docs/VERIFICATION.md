# Alternative verification (2026-12-31)

Things that cannot be tested against the real external service from this
environment were verified against local stand-ins and independent
implementations instead. This file records exactly what was proven and what
was not.

## 1. Web Push — proven locally, end to end

Implementation: `src/push.js`, zero dependencies (`node:crypto` only) —
VAPID ES256 JWT (RFC 8292) and aes128gcm payload encryption (RFC 8291 /
RFC 8188: ECDH P-256, HKDF-SHA256, AES-128-GCM). Server endpoints:
`GET /api/push/vapid-public-key`, `POST /api/push/subscriptions`,
`POST /api/push/send-test` (stored subscriptions only — no arbitrary-URL
sending). Frontend subscribes via `PushManager` with the server VAPID key;
the service worker handles `push` / `notificationclick`.

Verified (`test/push.test.js`, part of `npm test`):
- VAPID JWT signs/verifies; claims `aud`/`exp`/`sub` correct; tampered or
  wrong-key signatures rejected.
- Encrypt → decrypt round-trip with the subscription private key + auth
  secret; wrong auth secret fails GCM authentication.
- **Mock push service**: a local HTTP endpoint captured the real request from
  the app server — `Authorization: vapid t=<jwt>, k=<pubkey>` (signature and
  claims validated), `TTL: 3600`, `Urgency: normal`,
  `Content-Encoding: aes128gcm`, `Content-Type: application/octet-stream` —
  and the captured ciphertext decrypted to the exact JSON payload.

Cross-verified against independent implementations (throwaway harness in
`/tmp`, `web-push` + its `http_ece` dependency — **not** a repo dependency):
- Our ciphertext → `http_ece.decrypt` → `"hello rajshahi"` ✔
- `web-push` `generateRequestDetails` ciphertext → our
  `decryptPushPayload` → exact JSON ✔; our `verifyVapidJwt` accepted
  web-push's JWT ✔

Not proven / what a real push service adds: delivery through FCM/Mozilla/
Apple push services, browser subscription against a real push endpoint
(headless Chromium shell exists in the build env but `--dump-dom` hung under
memory pressure, so SW registration in a real browser is unverified — SW
handlers are unit-tested with stubs in `test/sw.test.js` instead), TTL/
urgency handling by the service, and 404/410 subscription pruning against a
live service (code handles it; only the mock returned 201).

## 2. Real data — sourced where possible, blockers documented

Searched 2026-12-31. Findings:
- `site:railway.gov.bd timetable` returned **no official timetable document**;
  the official e-ticket site requires interactive per-date search. The
  official Time Table No. 54 PDF was not directly retrievable.
- Multiple independent timetable sites **agree exactly** on the five
  Rajshahi → Dhaka intercity departures and attribute them to Bangladesh
  Railway Time Table No. 54 (effective 10 March 2025). Those are stored
  separately in `src/data/sourced-trains.json`, labelled
  "sourced (secondary)", served at `/api/sourced-trains`, and shown in a
  distinct UI section — never merged into the sample timetable or the
  simulation. Sources + access date are in the file and
  `docs/DATA_SCHEMA.md`. One disagreement outside the dataset (Silk City
  Dhaka departure 14:30 vs 14:45) is noted in the file as a reason to verify
  officially.
- Station coordinates for Rajshahi, Ishwardi, Chapainawabganj and Natore were
  replaced with sourced station coordinates (Wikipedia station pages,
  accessed 2026-12-31; per-station `coordSource` in
  `src/data/stations.json`). OSM node-level coordinates were not directly
  retrieved; remaining stations stay labelled approximate. No times were
  invented or presented as real beyond the cited dataset.

## 3. Postgres — real server ran; PostGIS gap proven

`embedded-postgres` + `pg` in a throwaway harness (not repo dependencies):
- **PostgreSQL 19.0** initialised and ran locally (after working around
  root-user restrictions: harness executed as the `postgres` user from a
  world-traversable directory).
- Applied the stations schema, inserted all 14 stations, ran haversine in
  SQL and a nearest-station query: nearest to (24.37, 88.64) =
  `rajshahi-university 0.38km, rajshahi 3.61km, katakhali 5.33km`;
  Rajshahi → Natore = **36.86 km** — identical to the JS implementation
  (`src/geo.js`: 36.86 km, nearest 0.376 km).
- `CREATE EXTENSION postgis` → **`extension "postgis" is not available`** in
  the embedded binaries. So the PostGIS path (`docker-compose.yml`,
  `ST_DWithin`/KNN) remains documented-but-unrun; plain-Postgres storage and
  SQL haversine are proven. Server shut down cleanly; harness deleted.

## Test totals

`npm test`: **35 tests, all passing** (geo, schedule, reports, simulation,
server, push, service worker).
