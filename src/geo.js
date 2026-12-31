'use strict';
/** Geospatial helpers shared by server and tests (also mirrored in public/app.js for the offline map). */
const EARTH_R_KM = 6371.0088;
const toRad = (d) => (d * Math.PI) / 180;

function assertCoord(p, name = 'point') {
  if (!p || !Number.isFinite(p.lat) || !Number.isFinite(p.lng) || p.lat < -90 || p.lat > 90 || p.lng < -180 || p.lng > 180) {
    throw new TypeError(`${name} must have finite lat in [-90,90] and lng in [-180,180]`);
  }
}

/** Great-circle distance in km (haversine). */
function haversineKm(a, b) {
  assertCoord(a, 'a'); assertCoord(b, 'b');
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_R_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Initial bearing from a to b, degrees clockwise from north, [0,360). */
function bearingDeg(a, b) {
  assertCoord(a, 'a'); assertCoord(b, 'b');
  const y = Math.sin(toRad(b.lng - a.lng)) * Math.cos(toRad(b.lat));
  const x = Math.cos(toRad(a.lat)) * Math.sin(toRad(b.lat)) -
    Math.sin(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.cos(toRad(b.lng - a.lng));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/** Linear interpolation between two coords; t clamped to [0,1]. Fine at district scale. */
function interpolate(a, b, t) {
  assertCoord(a, 'a'); assertCoord(b, 'b');
  const k = Math.max(0, Math.min(1, Number(t) || 0));
  return { lat: a.lat + (b.lat - a.lat) * k, lng: a.lng + (b.lng - a.lng) * k };
}

/** Nearest station to a point. Returns {station, distanceKm} or null for empty input. */
function nearestStation(point, stations) {
  assertCoord(point);
  let best = null;
  for (const s of stations || []) {
    const d = haversineKm(point, s);
    if (!best || d < best.distanceKm) best = { station: s, distanceKm: d };
  }
  return best;
}

/** All stations sorted by distance from point (nearest first). */
function stationsByDistance(point, stations) {
  assertCoord(point);
  return (stations || []).map((s) => ({ station: s, distanceKm: haversineKm(point, s) }))
    .sort((x, y) => x.distanceKm - y.distanceKm);
}

/**
 * Position at fraction f (0..1) of total polyline length, walking segment by
 * segment using haversine lengths. Returns {lat,lng,segmentIndex,segmentT}.
 */
function pointAlongPolyline(points, f) {
  if (!Array.isArray(points) || points.length === 0) throw new TypeError('points must be a non-empty array');
  points.forEach((p, i) => assertCoord(p, `points[${i}]`));
  if (points.length === 1) return { ...points[0], segmentIndex: 0, segmentT: 0 };
  const lengths = [];
  let total = 0;
  for (let i = 0; i < points.length - 1; i++) { const l = haversineKm(points[i], points[i + 1]); lengths.push(l); total += l; }
  if (total === 0) return { lat: points[0].lat, lng: points[0].lng, segmentIndex: 0, segmentT: 0 };
  let target = Math.max(0, Math.min(1, Number(f) || 0)) * total;
  for (let i = 0; i < lengths.length; i++) {
    if (target <= lengths[i] || i === lengths.length - 1) {
      const t = lengths[i] === 0 ? 0 : target / lengths[i];
      const p = interpolate(points[i], points[i + 1], t);
      return { ...p, segmentIndex: i, segmentT: Math.max(0, Math.min(1, t)) };
    }
    target -= lengths[i];
  }
  const last = points[points.length - 1];
  return { lat: last.lat, lng: last.lng, segmentIndex: lengths.length - 1, segmentT: 1 };
}

module.exports = { haversineKm, bearingDeg, interpolate, nearestStation, stationsByDistance, pointAlongPolyline, EARTH_R_KM };
