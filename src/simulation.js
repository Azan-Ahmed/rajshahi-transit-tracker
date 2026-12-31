'use strict';
/**
 * Deterministic demo simulation. There is NO live feed: delays and incidents
 * are generated from a seeded PRNG so runs are reproducible, and every API
 * response is labelled simulation. The demo clock starts at SIM_START_MIN
 * (default 08:00 sample-service time) and advances SIM_SPEED x real time
 * (default 60x: one sample minute per real second), wrapping the service day.
 */
const { interpolate, bearingDeg } = require('./geo');
const { tripEndMin } = require('./schedule');

/** mulberry32 seeded PRNG. */
function seededRng(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashString(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

const INCIDENT_KINDS = ['signal wait (simulated)', 'level-crossing hold (simulated)', 'road congestion (simulated)', 'extended dwell (simulated)'];

/**
 * Simulated delay for a trip: deterministic per trip id + seed. Most trips
 * 0-6 min, ~1 in 4 gets an incident adding 8-25 min.
 */
function simulatedDelay(trip, seed = 42) {
  const rng = seededRng(hashString(trip.id) ^ seed);
  const base = Math.floor(rng() * 7);
  const incidentRoll = rng();
  if (incidentRoll < 0.25) {
    const extra = 8 + Math.floor(rng() * 18);
    return { delayMin: base + extra, incident: INCIDENT_KINDS[Math.floor(rng() * INCIDENT_KINDS.length)] };
  }
  return { delayMin: base, incident: null };
}

class DemoClock {
  constructor({ startMin = 480, speed = 60, nowMs = Date.now() } = {}) {
    this.startMin = startMin; this.speed = speed; this.bootMs = nowMs;
  }
  /** Current sample-service minute-of-day (float, wraps at 1440). */
  nowMin(nowMs = Date.now()) {
    const elapsedMin = ((nowMs - this.bootMs) / 60000) * this.speed;
    return (((this.startMin + elapsedMin) % 1440) + 1440) % 1440;
  }
}

/**
 * Vehicle state at nowMin given a delay. Position interpolates linearly
 * between stop coordinates by scheduled segment time (effective time =
 * nowMin - delay). Status: scheduled | en-route | at-stop | completed.
 */
function vehicleState(index, trip, nowMin, delayMin) {
  const stops = trip.route.stops;
  const eff = nowMin - delayMin;
  const start = trip.startMin, end = tripEndMin(trip);
  const coords = stops.map((s) => index.stations.get(s.stationId));
  const base = { tripId: trip.id, label: trip.label, routeId: trip.routeId, mode: trip.route.mode, delayMin };
  if (eff < start) return { ...base, status: 'scheduled', lat: coords[0].lat, lng: coords[0].lng, progress: 0, nextStationId: stops[0].stationId };
  if (eff >= end) { const c = coords[coords.length - 1]; return { ...base, status: 'completed', lat: c.lat, lng: c.lng, progress: 1, nextStationId: null }; }
  for (let i = 0; i < stops.length - 1; i++) {
    const segStart = start + stops[i].offsetMin;
    const segEnd = start + stops[i + 1].offsetMin;
    if (eff >= segStart && eff <= segEnd) {
      const t = segEnd === segStart ? 0 : (eff - segStart) / (segEnd - segStart);
      const pos = interpolate(coords[i], coords[i + 1], t);
      const atStop = t < 0.02 || t > 0.98;
      return {
        ...base, status: atStop ? 'at-stop' : 'en-route',
        lat: pos.lat, lng: pos.lng,
        bearingDeg: Math.round(bearingDeg(coords[i], coords[i + 1])),
        progress: Math.round(((eff - start) / (end - start)) * 1000) / 1000,
        fromStationId: stops[i].stationId, nextStationId: stops[i + 1].stationId,
        segmentT: Math.round(t * 1000) / 1000,
      };
    }
  }
  const c = coords[coords.length - 1];
  return { ...base, status: 'completed', lat: c.lat, lng: c.lng, progress: 1, nextStationId: null };
}

module.exports = { seededRng, hashString, simulatedDelay, DemoClock, vehicleState };
