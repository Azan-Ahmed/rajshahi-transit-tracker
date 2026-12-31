'use strict';
/**
 * Rajshahi Transit Tracker — zero-dependency Node server.
 * SAMPLE DATA + SIMULATION ONLY: no live transit feed exists for this demo;
 * every API payload carries `dataNotice` saying so.
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const stationsData = require('./data/stations.json');
const routesData = require('./data/routes.json');
const sourcedTrains = require('./data/sourced-trains.json');
const push = require('./push');
const { buildIndex, searchStations, resolveStation, nextDepartures, searchJourneys, tripEtas, fmtTime } = require('./schedule');
const { simulatedDelay, DemoClock, vehicleState } = require('./simulation');
const { ReportStore } = require('./reports');
const { nearestStation, stationsByDistance } = require('./geo');

const DATA_NOTICE = 'SAMPLE DATA + SIMULATION: invented demo timetable, approximate coordinates, simulated positions/delays. Not a real timetable or live feed. Verify real services with Bangladesh Railway and local operators.';
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };

function createApp(options = {}) {
  const index = buildIndex({ stations: stationsData.stations, routes: routesData.routes, trips: routesData.trips });
  const reports = new ReportStore();
  const clock = new DemoClock({
    startMin: Number(options.simStartMin ?? process.env.SIM_START_MIN ?? 480),
    speed: Number(options.simSpeed ?? process.env.SIM_SPEED ?? 60),
  });
  const seed = Number(options.seed ?? process.env.SIM_SEED ?? 42);
  // Web Push (RFC 8291/8292, src/push.js). VAPID keys from env, else ephemeral
  // per-boot keys (subscriptions die on restart — set env keys for real use).
  const vapid = (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY)
    ? { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY }
    : push.generateVapidKeys();
  const vapidSubject = process.env.VAPID_SUBJECT || 'mailto:tafsirulahmedazan@gmail.com';
  const pushSubscriptions = new Map(); // endpoint -> subscription
  const sseClients = new Set();

  const simDelay = (trip) => simulatedDelay(trip, seed);
  /** Fused delay (simulation + accepted crowd reports) for a trip. */
  const fusedDelay = (trip, nowMs = Date.now()) => reports.estimate(trip.id, simDelay(trip).delayMin, nowMs);
  const delayFor = (trip) => fusedDelay(trip).delayMin;

  function vehicles(nowMin = clock.nowMin()) {
    return index.trips
      .map((trip) => {
        const est = fusedDelay(trip);
        const state = vehicleState(index, trip, nowMin, est.delayMin);
        return { ...state, incident: simDelay(trip).incident, delaySource: est.source, reportCount: est.reportCount };
      })
      .filter((v) => v.status === 'en-route' || v.status === 'at-stop');
  }

  function sendJson(res, status, obj) {
    const body = JSON.stringify(obj);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.end(body);
  }
  const fail = (res, status, message) => sendJson(res, status, { error: message, dataNotice: DATA_NOTICE });

  function readBody(req) {
    return new Promise((resolve, reject) => {
      let size = 0; const chunks = [];
      req.on('data', (c) => { size += c.length; if (size > 16384) { reject(Object.assign(new Error('body too large (16KB max)'), { status: 413 })); req.destroy(); } else chunks.push(c); });
      req.on('end', () => {
        try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); }
        catch { reject(Object.assign(new Error('invalid JSON body'), { status: 400 })); }
      });
      req.on('error', reject);
    });
  }

  async function handleApi(req, res, url) {
    const nowMin = clock.nowMin();
    const clockInfo = { simTime: fmtTime(nowMin), simNowMin: Math.round(nowMin * 10) / 10, simSpeed: clock.speed, note: 'demo simulation clock, not real time' };

    if (req.method === 'GET' && url.pathname === '/api/health') {
      return sendJson(res, 200, { ok: true, service: 'rajshahi-transit-tracker', clock: clockInfo, dataNotice: DATA_NOTICE });
    }
    if (req.method === 'GET' && url.pathname === '/api/stations') {
      const q = url.searchParams.get('q') || '';
      const hits = searchStations(q, index.stationList, 20);
      return sendJson(res, 200, { stations: hits.map((h) => ({ ...h.station, matchScore: h.score })), clock: clockInfo, dataNotice: DATA_NOTICE });
    }
    if (req.method === 'GET' && url.pathname === '/api/stations/nearest') {
      const lat = Number(url.searchParams.get('lat')), lng = Number(url.searchParams.get('lng'));
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
        return fail(res, 400, 'lat and lng query params are required and must be in range');
      }
      const ranked = stationsByDistance({ lat, lng }, index.stationList).slice(0, 5)
        .map((r) => ({ station: r.station, distanceKm: Math.round(r.distanceKm * 100) / 100 }));
      return sendJson(res, 200, { nearest: ranked[0], ranked, dataNotice: DATA_NOTICE });
    }
    if (req.method === 'GET' && url.pathname === '/api/routes') {
      const routes = index.routeList.map((r) => ({
        ...r,
        stops: r.stops.map((s) => ({ ...s, stationName: index.stations.get(s.stationId)?.name || s.stationId })),
        trips: index.trips.filter((t) => t.routeId === r.id).map((t) => ({ id: t.id, label: t.label, startTime: fmtTime(t.startMin) })),
      }));
      return sendJson(res, 200, { routes, clock: clockInfo, dataNotice: DATA_NOTICE });
    }
    const routeMatch = url.pathname.match(/^\/api\/routes\/([\w-]+)$/);
    if (req.method === 'GET' && routeMatch) {
      const route = index.routes.get(routeMatch[1]);
      if (!route) return fail(res, 404, 'route not found');
      return sendJson(res, 200, {
        route: { ...route, stops: route.stops.map((s) => ({ ...s, station: index.stations.get(s.stationId) })) },
        trips: index.trips.filter((t) => t.routeId === route.id).map((t) => ({ id: t.id, label: t.label, startTime: fmtTime(t.startMin), delay: fusedDelay(t) })),
        clock: clockInfo, dataNotice: DATA_NOTICE,
      });
    }
    if (req.method === 'GET' && url.pathname === '/api/departures') {
      const stationId = resolveStation(url.searchParams.get('station') || 'rajshahi', index);
      if (!stationId) return fail(res, 404, 'station not found; try /api/stations?q=');
      const limit = Math.min(30, Math.max(1, Number(url.searchParams.get('limit')) || 10));
      return sendJson(res, 200, {
        station: index.stations.get(stationId),
        departures: nextDepartures(index, stationId, nowMin, { limit, delayFor }),
        clock: clockInfo, dataNotice: DATA_NOTICE,
      });
    }
    if (req.method === 'GET' && url.pathname === '/api/search') {
      const fromId = resolveStation(url.searchParams.get('from') || '', index);
      const toId = resolveStation(url.searchParams.get('to') || '', index);
      if (!fromId || !toId) return fail(res, 400, 'from and to must match known stations (ids or fuzzy names)');
      if (fromId === toId) return fail(res, 400, 'from and to must differ');
      return sendJson(res, 200, {
        from: index.stations.get(fromId), to: index.stations.get(toId),
        journeys: searchJourneys(index, fromId, toId, nowMin, { delayFor }),
        clock: clockInfo, dataNotice: DATA_NOTICE,
      });
    }
    if (req.method === 'GET' && url.pathname === '/api/vehicles') {
      return sendJson(res, 200, { vehicles: vehicles(nowMin), clock: clockInfo, dataNotice: DATA_NOTICE });
    }
    const tripMatch = url.pathname.match(/^\/api\/trips\/([\w-]+)$/);
    if (req.method === 'GET' && tripMatch) {
      const trip = index.trips.find((t) => t.id === tripMatch[1]);
      if (!trip) return fail(res, 404, 'trip not found');
      const est = fusedDelay(trip);
      return sendJson(res, 200, {
        trip: { id: trip.id, label: trip.label, routeId: trip.routeId, routeName: trip.route.name, mode: trip.route.mode },
        delay: est, simulatedDelayMin: simDelay(trip).delayMin, incident: simDelay(trip).incident,
        vehicle: vehicleState(index, trip, nowMin, est.delayMin),
        stops: tripEtas(index, trip, est.delayMin),
        reports: reports.forTrip(trip.id).slice(-20),
        clock: clockInfo, dataNotice: DATA_NOTICE,
      });
    }
    if (req.method === 'POST' && url.pathname === '/api/reports') {
      const body = await readBody(req);
      if (body.tripId && !index.trips.some((t) => t.id === body.tripId)) return fail(res, 404, 'tripId not found');
      if (body.stationId && !index.stations.has(body.stationId)) return fail(res, 400, 'stationId not found');
      try {
        const { report, accepted, trust } = reports.add(body, Date.now());
        const trip = index.trips.find((t) => t.id === report.tripId);
        const est = fusedDelay(trip);
        broadcast();
        return sendJson(res, 201, {
          report, accepted, trust,
          fusedDelay: est,
          stops: tripEtas(index, trip, est.delayMin),
          note: accepted ? 'report accepted into the fused estimate' : 'report flagged as outlier by median/MAD gate; not fused',
          dataNotice: DATA_NOTICE,
        });
      } catch (e) {
        return fail(res, e.status || 400, e.message);
      }
    }
    if (req.method === 'GET' && url.pathname === '/api/reports') {
      const tripId = url.searchParams.get('tripId');
      const list = tripId ? reports.forTrip(tripId) : reports.reports.slice(-50);
      return sendJson(res, 200, { reports: list, dataNotice: DATA_NOTICE });
    }
    if (req.method === 'GET' && url.pathname === '/api/sourced-trains') {
      return sendJson(res, 200, { ...sourcedTrains, labelling: 'sourced (secondary) — distinct from sample timetable and simulated positions' });
    }
    if (req.method === 'GET' && url.pathname === '/api/push/vapid-public-key') {
      return sendJson(res, 200, { publicKey: vapid.publicKey, note: 'VAPID application server key (RFC 8292). Ephemeral unless VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY env set.' });
    }
    if (req.method === 'POST' && url.pathname === '/api/push/subscriptions') {
      const body = await readBody(req);
      try {
        push.validateSubscription(body.subscription || body);
        const sub = body.subscription || body;
        pushSubscriptions.set(sub.endpoint, sub);
        return sendJson(res, 201, { stored: true, subscriptionCount: pushSubscriptions.size });
      } catch (e) { return fail(res, e.status || 400, e.message); }
    }
    if (req.method === 'POST' && url.pathname === '/api/push/send-test') {
      // Sends only to previously stored subscriptions (no arbitrary-URL SSRF).
      const body = await readBody(req).catch(() => ({}));
      const targets = body.endpoint
        ? [pushSubscriptions.get(body.endpoint)].filter(Boolean)
        : [...pushSubscriptions.values()];
      if (!targets.length) return fail(res, 404, 'no stored push subscriptions; POST /api/push/subscriptions first');
      const payload = { title: 'Rajshahi Transit Tracker (demo)', body: body.message || 'Test push — sample/simulation data only.', url: '/' };
      const results = [];
      for (const sub of targets) {
        try {
          const r = await push.sendPush(sub, payload, { vapid, subject: vapidSubject, ttl: 3600, urgency: 'normal' });
          if (r.status === 404 || r.status === 410) pushSubscriptions.delete(sub.endpoint);
          results.push({ endpoint: sub.endpoint, status: r.status });
        } catch (e) { results.push({ endpoint: sub.endpoint, error: e.message }); }
      }
      return sendJson(res, 200, { results, dataNotice: DATA_NOTICE });
    }
    if (req.method === 'GET' && url.pathname === '/api/stream') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Content-Type-Options': 'nosniff' });
      sseClients.add(res);
      const push = () => { try { res.write(`data: ${JSON.stringify({ vehicles: vehicles(), clock: { simTime: fmtTime(clock.nowMin()), simSpeed: clock.speed }, dataNotice: DATA_NOTICE })}\n\n`); } catch { /* client gone */ } };
      push();
      const timer = setInterval(push, 2000);
      req.on('close', () => { clearInterval(timer); sseClients.delete(res); });
      return;
    }
    return fail(res, 404, 'unknown API route');
  }

  function broadcast() {
    const payload = `data: ${JSON.stringify({ vehicles: vehicles(), clock: { simTime: fmtTime(clock.nowMin()), simSpeed: clock.speed }, dataNotice: DATA_NOTICE })}\n\n`;
    for (const res of sseClients) { try { res.write(payload); } catch { sseClients.delete(res); } }
  }

  function serveStatic(req, res, url) {
    let rel = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    try { rel = decodeURIComponent(rel); } catch { return fail(res, 400, 'bad path'); }
    const filePath = path.normalize(path.join(PUBLIC_DIR, rel));
    if (!filePath.startsWith(PUBLIC_DIR + path.sep) && filePath !== path.join(PUBLIC_DIR, 'index.html')) {
      return fail(res, 403, 'forbidden');
    }
    fs.readFile(filePath, (err, buf) => {
      if (err) return fail(res, 404, 'not found');
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'",
        'Cache-Control': rel === 'sw.js' ? 'no-cache' : 'public, max-age=300',
      });
      res.end(buf);
    });
  }

  const server = http.createServer((req, res) => {
    let url;
    try { url = new URL(req.url, 'http://localhost'); } catch { return fail(res, 400, 'bad URL'); }
    if (url.pathname.startsWith('/api/')) {
      handleApi(req, res, url).catch((e) => { if (!res.headersSent) fail(res, e.status || 500, e.message || 'server error'); });
    } else if (req.method === 'GET') serveStatic(req, res, url);
    else fail(res, 405, 'method not allowed');
  });

  return { server, index, reports, clock, vehicles, fusedDelay, vapid, pushSubscriptions };
}

if (require.main === module) {
  const port = Number(process.env.PORT || 3000);
  const { server } = createApp();
  server.listen(port, () => {
    console.log(`Rajshahi Transit Tracker (SAMPLE DATA + SIMULATION) at http://localhost:${port}`);
    console.log('Demo clock: starts 08:00 sample time, 60x speed (SIM_START_MIN / SIM_SPEED to change).');
  });
}

module.exports = { createApp, DATA_NOTICE };
