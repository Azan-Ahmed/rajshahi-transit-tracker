'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { median, stalenessWeight, trustMultiplier, rejectOutliers, fuseDelay, ReportStore } = require('../src/reports');

const rep = (delayMin, reporterId = 'a', atMs = 0) => ({ delayMin, reporterId, atMs });

test('median and staleness decay', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([1, 2, 3, 4]), 2.5);
  assert.equal(stalenessWeight(0), 1);
  assert.ok(Math.abs(stalenessWeight(20) - 0.5) < 1e-9, 'half-life 20 min');
  assert.ok(Math.abs(stalenessWeight(40) - 0.25) < 1e-9);
  assert.ok(stalenessWeight(120) < 0.02, 'two-hour-old report nearly weightless');
});

test('outlier rejection: one wild report among honest ones is rejected', () => {
  const reports = [rep(10), rep(11), rep(12), rep(120)];
  const { accepted, rejected } = rejectOutliers(reports);
  assert.equal(accepted.length, 3);
  assert.equal(rejected.length, 1);
  assert.equal(rejected[0].report.delayMin, 120);
  // Fused estimate stays near the honest cluster, not dragged toward 120.
  const fused = fuseDelay(5, accepted, 0);
  assert.ok(fused.delayMin > 8 && fused.delayMin < 13, `fused ${fused.delayMin}`);
});

test('outlier gate widens with genuine spread; small samples kept', () => {
  const spread = [rep(0), rep(20), rep(40), rep(60)];
  assert.equal(rejectOutliers(spread).rejected.length, 0);
  assert.equal(rejectOutliers([rep(5), rep(90)]).accepted.length, 2, 'no consensus with <3 reports');
});

test('trust scoring: accepted earns, outlier loses, multiplier bounded', () => {
  const store = new ReportStore();
  const t0 = 1_000_000;
  store.add({ tripId: 'T1', reporterId: 'honest-1', delayMin: 10 }, t0);
  store.add({ tripId: 'T1', reporterId: 'honest-2', delayMin: 11 }, t0 + 1000);
  const wild = store.add({ tripId: 'T1', reporterId: 'troll', delayMin: 150 }, t0 + 2000);
  // median of [10,11,150] = 11, gate max(10, ...) rejects 150
  assert.equal(wild.accepted, false);
  assert.equal(store.reporterStats('troll').points, -3);
  assert.ok(store.reporterStats('honest-1').points > 0);
  assert.equal(trustMultiplier(0), 1);
  assert.ok(trustMultiplier(50) <= 2 && trustMultiplier(-10) >= 0.5);
});

test('stale reports move the fused estimate less than fresh ones', () => {
  const now = 10 * 60 * 60 * 1000;
  const fresh = fuseDelay(0, [rep(30, 'a', now)], now);
  const stale = fuseDelay(0, [rep(30, 'a', now - 2 * 60 * 60 * 1000)], now);
  assert.ok(fresh.effectiveWeight > stale.effectiveWeight * 10);
});

test('rate limiting and validation', () => {
  const store = new ReportStore();
  const t0 = 5_000_000;
  for (let i = 0; i < 5; i++) store.add({ tripId: 'T1', reporterId: 'spammy', delayMin: 5 }, t0 + i * 1000);
  assert.throws(() => store.add({ tripId: 'T1', reporterId: 'spammy', delayMin: 5 }, t0 + 6000),
    (e) => e.status === 429);
  // After the window, allowed again.
  store.add({ tripId: 'T1', reporterId: 'spammy', delayMin: 5 }, t0 + 11 * 60 * 1000);
  assert.throws(() => store.add({ tripId: 'T1', reporterId: 'x', delayMin: 999 }, t0), (e) => e.status === 400);
  assert.throws(() => store.add({ tripId: 'T1', delayMin: 5 }, t0), (e) => e.status === 400);
  assert.throws(() => store.add({ tripId: 'T1', reporterId: 'x', delayMin: 5, lat: 24 }, t0), (e) => e.status === 400);
});

test('estimate() fuses simulation + reports', () => {
  const store = new ReportStore();
  const now = 2_000_000;
  const before = store.estimate('T9', 4, now);
  assert.equal(before.delayMin, 4);
  assert.equal(before.source, 'simulation');
  store.add({ tripId: 'T9', reporterId: 'r1', delayMin: 24 }, now);
  const after = store.estimate('T9', 4, now);
  assert.ok(after.delayMin > 4, 'report pulls ETA later');
  assert.equal(after.source, 'simulation+reports');
});
