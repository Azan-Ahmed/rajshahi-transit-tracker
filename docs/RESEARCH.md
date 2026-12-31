# Research notes & sources

Design references consulted for this build (standards/docs, not data sources —
no timetable data was taken from anywhere; the seed data is invented and
labelled sample):

- **GTFS / GTFS-Realtime** — the transit data standard the seed schema is a
  small subset of, and the format a real feed would use:
  <https://gtfs.org> and <https://gtfs.org/documentation/realtime/reference/>
- **PostGIS** — spatial types/functions (`ST_DWithin`, KNN `<->`) for the
  production nearest-station path: <https://postgis.net/documentation/>
- **Web Push / Notifications** — why background push needs VAPID keys and a
  push service, vs. the page-open Notification API used here:
  <https://developer.mozilla.org/en-US/docs/Web/API/Push_API> and
  <https://developer.mozilla.org/en-US/docs/Web/API/Notifications_API>
- **Service workers / PWA caching strategies** (cache-first shell,
  stale-while-revalidate): <https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API>
  and <https://web.dev/learn/pwa/caching>
- **Server-Sent Events** for the live vehicle stream:
  <https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events>
- **Haversine formula** for great-circle distance:
  <https://en.wikipedia.org/wiki/Haversine_formula>
- **Median absolute deviation (MAD)** for robust outlier rejection:
  <https://en.wikipedia.org/wiki/Median_absolute_deviation>
- **Bangladesh Railway** (official source to verify any real timetable
  against): <https://railway.gov.bd>, e-tickets <https://eticket.railway.gov.bd>
