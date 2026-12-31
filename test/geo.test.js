'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { haversineKm, bearingDeg, interpolate, nearestStation, pointAlongPolyline } = require('../src/geo');
const stations = require('../src/data/stations.json').stations;
const byId = (id) => stations.find((s) => s.id === id);

test('haversine: known distances', () => {
  // 1 degree of latitude ~ 111.19 km
  assert.ok(Math.abs(haversineKm({ lat: 24, lng: 88 }, { lat: 25, lng: 88 }) - 111.19) < 0.5);
  assert.equal(haversineKm({ lat: 24, lng: 88 }, { lat: 24, lng: 88 }), 0);
  // Rajshahi -> Natore (approx coords) is roughly 40-50 km straight-line
  const d = haversineKm(byId('rajshahi'), byId('natore'));
  assert.ok(d > 35 && d < 55, `rajshahi-natore ${d}`);
  assert.throws(() => haversineKm({ lat: 999, lng: 0 }, { lat: 0, lng: 0 }), TypeError);
});

test('bearing: east is 90, north is 0', () => {
  assert.ok(Math.abs(bearingDeg({ lat: 24, lng: 88 }, { lat: 24, lng: 89 }) - 90) < 2);
  assert.ok(Math.abs(bearingDeg({ lat: 24, lng: 88 }, { lat: 25, lng: 88 })) < 1);
});

test('nearest station lookup', () => {
  const near = nearestStation({ lat: 24.37, lng: 88.64 }, stations);
  assert.equal(near.station.id, 'rajshahi-university');
  assert.ok(near.distanceKm < 2);
  assert.equal(nearestStation({ lat: 24, lng: 88 }, []), null);
});

test('interpolate and pointAlongPolyline', () => {
  const mid = interpolate({ lat: 24, lng: 88 }, { lat: 25, lng: 89 }, 0.5);
  assert.deepEqual(mid, { lat: 24.5, lng: 88.5 });
  const pts = [{ lat: 24, lng: 88 }, { lat: 24, lng: 89 }, { lat: 25, lng: 89 }];
  const start = pointAlongPolyline(pts, 0);
  assert.equal(start.lat, 24); assert.equal(start.lng, 88);
  const end = pointAlongPolyline(pts, 1);
  assert.equal(end.lat, 25); assert.equal(end.lng, 89);
  const half = pointAlongPolyline(pts, 0.5);
  assert.ok(half.lat >= 24 && half.lat <= 25);
});
