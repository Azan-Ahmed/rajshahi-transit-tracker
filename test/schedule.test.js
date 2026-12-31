'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildIndex, searchStations, resolveStation, nextDepartures, searchJourneys, tripEtas, fmtTime } = require('../src/schedule');
const stations = require('../src/data/stations.json').stations;
const { routes, trips } = require('../src/data/routes.json');
const index = buildIndex({ stations, routes, trips });

test('fuzzy station search', () => {
  assert.equal(searchStations('rajshahi', stations)[0].station.id, 'rajshahi');
  assert.equal(searchStations('chapai', stations)[0].station.id, 'chapainawabganj'); // alias
  assert.equal(searchStations('nat', stations)[0].station.id, 'natore'); // prefix
  assert.equal(searchStations('zzzz', stations).length, 0);
  assert.equal(resolveStation('RU', index), 'rajshahi-university');
  assert.equal(resolveStation('nope', index), null);
});

test('next departures are sorted, in future, with countdown', () => {
  const deps = nextDepartures(index, 'rajshahi', 480, { limit: 5 }); // 08:00
  assert.ok(deps.length > 0 && deps.length <= 5);
  for (const d of deps) assert.ok(d.etaMin >= 479);
  for (let i = 1; i < deps.length; i++) assert.ok(deps[i].etaMin >= deps[i - 1].etaMin);
  assert.equal(deps[0].countdownMin, Math.max(0, Math.round(deps[0].etaMin - 480)));
});

test('departures wrap to next day late at night', () => {
  const deps = nextDepartures(index, 'rajshahi', 1430, { limit: 3 }); // 23:50
  assert.ok(deps.length > 0);
  assert.ok(deps[0].nextDay, 'first departure after 23:50 should be next-day');
  assert.ok(deps[0].scheduledMin > 1440);
});

test('delay shifts ETA and status', () => {
  const deps = nextDepartures(index, 'rajshahi', 480, { limit: 5, delayFor: () => 15 });
  assert.equal(deps[0].status, 'delayed');
  assert.equal(deps[0].etaMin, deps[0].scheduledMin + 15);
});

test('journey search respects stop order', () => {
  const fwd = searchJourneys(index, 'rajshahi', 'natore', 480);
  assert.ok(fwd.length > 0);
  assert.ok(fwd.every((j) => j.durationMin > 0));
  // No sample route runs Natore -> Rajshahi University directly in that order via bus; train ends at Rajshahi
  const none = searchJourneys(index, 'ishwardi', 'chapainawabganj', 480);
  assert.equal(none.length, 0);
});

test('trip ETAs apply delay to every stop', () => {
  const trip = index.trips.find((t) => t.id === 'T-ISH-0700');
  const etas = tripEtas(index, trip, 12);
  assert.equal(etas[0].scheduledTime, '07:00');
  assert.equal(etas[0].etaTime, '07:12');
  assert.equal(etas[etas.length - 1].stationId, 'ishwardi');
  assert.equal(fmtTime(1500), '01:00');
});
