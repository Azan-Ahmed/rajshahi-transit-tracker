'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildIndex } = require('../src/schedule');
const { simulatedDelay, DemoClock, vehicleState, seededRng } = require('../src/simulation');
const stations = require('../src/data/stations.json').stations;
const { routes, trips } = require('../src/data/routes.json');
const index = buildIndex({ stations, routes, trips });
const trip = index.trips.find((t) => t.id === 'T-ISH-0700'); // 07:00 Rajshahi -> 08:48 Ishwardi sample

test('seeded RNG and simulated delay are deterministic', () => {
  const a = seededRng(42), b = seededRng(42);
  assert.deepEqual([a(), a(), a()], [b(), b(), b()]);
  assert.deepEqual(simulatedDelay(trip, 42), simulatedDelay(trip, 42));
  for (const t of index.trips) {
    const d = simulatedDelay(t, 42);
    assert.ok(d.delayMin >= 0 && d.delayMin <= 40);
  }
});

test('demo clock advances at speed and wraps', () => {
  const clock = new DemoClock({ startMin: 480, speed: 60, nowMs: 0 });
  assert.equal(clock.nowMin(0), 480);
  assert.equal(clock.nowMin(60 * 1000), 540); // 1 real min at 60x = 60 sample min
  const late = new DemoClock({ startMin: 1430, speed: 60, nowMs: 0 });
  assert.equal(late.nowMin(60 * 1000), 50); // wraps past midnight
});

test('vehicle position interpolates along the route', () => {
  const before = vehicleState(index, trip, 400, 0);
  assert.equal(before.status, 'scheduled');
  const mid = vehicleState(index, trip, 420 + 54, 0); // halfway in time
  assert.equal(mid.status, 'en-route');
  assert.ok(mid.progress > 0.4 && mid.progress < 0.6);
  const raj = stations.find((s) => s.id === 'rajshahi');
  const ish = stations.find((s) => s.id === 'ishwardi');
  assert.ok(mid.lat < raj.lat && mid.lat > ish.lat, 'between origin and destination latitude');
  const done = vehicleState(index, trip, 600, 0);
  assert.equal(done.status, 'completed');
  assert.equal(done.progress, 1);
});

test('delay holds the vehicle back along the route', () => {
  const onTime = vehicleState(index, trip, 474, 0);
  const delayed = vehicleState(index, trip, 474, 30);
  assert.ok(delayed.progress < onTime.progress);
});
