'use strict';
/**
 * Schedule logic over the SAMPLE seed data. Times are "minutes since midnight"
 * in a single service day; departures wrap to the next day (+1440) so a board
 * late at night still shows tomorrow's first services. All times are sample
 * data — see the _notice in src/data/routes.json.
 */

function fmtTime(min) {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

function buildIndex(data) {
  const stations = new Map(data.stations.map((s) => [s.id, s]));
  const routes = new Map(data.routes.map((r) => [r.id, r]));
  const trips = data.trips.map((t) => ({ ...t, route: routes.get(t.routeId) }));
  return { stations, routes, trips, stationList: data.stations, routeList: data.routes };
}

/** Fuzzy station match: exact > prefix > substring > alias > subsequence. Returns scored list. */
function searchStations(query, stationList, limit = 10) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return stationList.slice(0, limit).map((s) => ({ station: s, score: 0 }));
  const subseq = (needle, hay) => { let i = 0; for (const c of hay) if (c === needle[i]) i++; return i === needle.length; };
  const scored = [];
  for (const s of stationList) {
    const names = [s.name, ...(s.aliases || [])].map((n) => n.toLowerCase());
    let score = -1;
    for (const n of names) {
      if (n === q) score = Math.max(score, 100);
      else if (n.startsWith(q)) score = Math.max(score, 80);
      else if (n.includes(q)) score = Math.max(score, 60);
      else if (subseq(q.replace(/\s/g, ''), n.replace(/\s/g, ''))) score = Math.max(score, 30);
    }
    if (score >= 0) scored.push({ station: s, score });
  }
  return scored.sort((a, b) => b.score - a.score || a.station.name.localeCompare(b.station.name)).slice(0, limit);
}

/** Resolve a free-text station reference to a station id, or null. */
function resolveStation(ref, index) {
  if (!ref) return null;
  if (index.stations.has(ref)) return ref;
  const hits = searchStations(ref, index.stationList, 1);
  return hits.length ? hits[0].station.id : null;
}

/** Scheduled minute at a stop of a trip, or null if the trip does not stop there. */
function stopMinute(trip, stationId) {
  const stop = trip.route.stops.find((s) => s.stationId === stationId);
  return stop ? trip.startMin + stop.offsetMin : null;
}

function tripEndMin(trip) {
  const stops = trip.route.stops;
  return trip.startMin + stops[stops.length - 1].offsetMin;
}

/**
 * Next departures from a station at/after nowMin. Each entry carries the
 * scheduled minute (may exceed 1440 for next-day), countdown and destination.
 * delayFor(trip) optionally supplies a live/simulated delay in minutes.
 */
function nextDepartures(index, stationId, nowMin, { limit = 10, delayFor = () => 0 } = {}) {
  const out = [];
  for (const trip of index.trips) {
    const sched = stopMinute(trip, stationId);
    if (sched === null) continue;
    // A departure is still listed while its delayed time is in the future.
    for (const dayOffset of [0, 1440]) {
      const scheduledMin = sched + dayOffset;
      const delayMin = delayFor(trip) || 0;
      const etaMin = scheduledMin + delayMin;
      if (etaMin >= nowMin - 1) {
        const dest = index.stations.get(trip.route.stops[trip.route.stops.length - 1].stationId);
        out.push({
          tripId: trip.id, label: trip.label, routeId: trip.routeId, routeName: trip.route.name,
          mode: trip.route.mode, stationId, destination: dest ? dest.name : null,
          scheduledMin, scheduledTime: fmtTime(scheduledMin), delayMin,
          etaMin, etaTime: fmtTime(etaMin), countdownMin: Math.max(0, Math.round(etaMin - nowMin)),
          nextDay: dayOffset > 0,
          status: delayMin >= 10 ? 'delayed' : delayMin >= 3 ? 'slight-delay' : 'on-time',
        });
        break;
      }
    }
  }
  return out.sort((a, b) => a.etaMin - b.etaMin).slice(0, limit);
}

/** Direct trips from `fromId` to `toId` (from must precede to), next first. */
function searchJourneys(index, fromId, toId, nowMin, { limit = 10, delayFor = () => 0 } = {}) {
  const out = [];
  for (const trip of index.trips) {
    const stops = trip.route.stops;
    const i = stops.findIndex((s) => s.stationId === fromId);
    const j = stops.findIndex((s) => s.stationId === toId);
    if (i < 0 || j < 0 || i >= j) continue;
    const delayMin = delayFor(trip) || 0;
    for (const dayOffset of [0, 1440]) {
      const departMin = trip.startMin + stops[i].offsetMin + dayOffset;
      const arriveMin = trip.startMin + stops[j].offsetMin + dayOffset;
      if (departMin + delayMin >= nowMin - 1) {
        out.push({
          tripId: trip.id, label: trip.label, routeId: trip.routeId, routeName: trip.route.name,
          mode: trip.route.mode, fromId, toId,
          departMin, departTime: fmtTime(departMin), arriveMin, arriveTime: fmtTime(arriveMin),
          etaDepartMin: departMin + delayMin, etaArriveMin: arriveMin + delayMin,
          delayMin, durationMin: arriveMin - departMin, stopsBetween: j - i - 1, nextDay: dayOffset > 0,
        });
        break;
      }
    }
  }
  return out.sort((a, b) => a.etaDepartMin - b.etaDepartMin).slice(0, limit);
}

/** Per-stop ETA table for a trip given a delay. */
function tripEtas(index, trip, delayMin = 0) {
  return trip.route.stops.map((stop) => {
    const scheduledMin = trip.startMin + stop.offsetMin;
    const st = index.stations.get(stop.stationId);
    return {
      stationId: stop.stationId, stationName: st ? st.name : stop.stationId,
      scheduledMin, scheduledTime: fmtTime(scheduledMin),
      etaMin: scheduledMin + delayMin, etaTime: fmtTime(scheduledMin + delayMin),
    };
  });
}

module.exports = { fmtTime, buildIndex, searchStations, resolveStation, stopMinute, tripEndMin, nextDepartures, searchJourneys, tripEtas };
