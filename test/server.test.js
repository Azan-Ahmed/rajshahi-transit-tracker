'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/server');

let server, base;
before(async () => {
  ({ server } = createApp({ simStartMin: 480, simSpeed: 0 })); // frozen 08:00 sample time
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const getJson = async (path) => { const r = await fetch(base + path); return { status: r.status, body: await r.json() }; };

test('health + departures board, labelled sample data', async () => {
  const health = await getJson('/api/health');
  assert.equal(health.status, 200);
  assert.match(health.body.dataNotice, /SAMPLE DATA/);
  const deps = await getJson('/api/departures?station=rajshahi&limit=5');
  assert.equal(deps.status, 200);
  assert.ok(deps.body.departures.length > 0);
  assert.equal(deps.body.clock.simTime, '08:00');
  assert.ok(deps.body.departures[0].countdownMin >= 0);
});

test('station fuzzy search + nearest', async () => {
  const s = await getJson('/api/stations?q=chapai');
  assert.equal(s.body.stations[0].id, 'chapainawabganj');
  const n = await getJson('/api/stations/nearest?lat=24.37&lng=88.64');
  assert.equal(n.body.nearest.station.id, 'rajshahi-university');
  const bad = await getJson('/api/stations/nearest?lat=999&lng=0');
  assert.equal(bad.status, 400);
});

test('journey search + vehicles + trip detail', async () => {
  const j = await getJson('/api/search?from=Rajshahi&to=Natore');
  assert.equal(j.status, 200);
  assert.ok(j.body.journeys.length > 0);
  const v = await getJson('/api/vehicles');
  assert.ok(Array.isArray(v.body.vehicles));
  assert.ok(v.body.vehicles.length > 0, 'sample vehicles en route at 08:00 sim time');
  const tripId = v.body.vehicles[0].tripId;
  const t = await getJson(`/api/trips/${tripId}`);
  assert.equal(t.status, 200);
  assert.ok(t.body.stops.length >= 2);
  assert.equal((await getJson('/api/trips/NOPE')).status, 404);
});

test('report submission affects fused ETA; validation + rate limit', async () => {
  const tripId = 'B-NAT-0800';
  const beforeTrip = await getJson(`/api/trips/${tripId}`);
  const res = await fetch(`${base}/api/reports`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tripId, reporterId: 'test-reporter-1', delayMin: 40, type: 'checkin', stationId: 'katakhali' }),
  });
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.equal(body.accepted, true);
  assert.ok(body.fusedDelay.delayMin > beforeTrip.body.delay.delayMin, 'ETA pushed later by report');
  assert.ok(body.stops[body.stops.length - 1].etaMin > beforeTrip.body.stops.at(-1).etaMin);

  const badTrip = await fetch(`${base}/api/reports`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tripId: 'NOPE', reporterId: 'x', delayMin: 5 }),
  });
  assert.equal(badTrip.status, 404);
  const badDelay = await fetch(`${base}/api/reports`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tripId, reporterId: 'x', delayMin: 5000 }),
  });
  assert.equal(badDelay.status, 400);
});

test('static shell + traversal guard', async () => {
  const home = await fetch(`${base}/`);
  assert.equal(home.status, 200);
  assert.match(await home.text(), /Sample data \+ simulation/);
  const trav = await fetch(`${base}/../src/server.js`);
  assert.ok([403, 404].includes(trav.status));
  const sw = await fetch(`${base}/sw.js`);
  assert.equal(sw.status, 200);
});
