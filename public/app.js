'use strict';
/* Rajshahi Transit Tracker frontend. All data is SAMPLE + SIMULATION (see banner).
   DOM is built with createElement/textContent only — no innerHTML with data. */
const $ = (id) => document.getElementById(id);
const el = (tag, text, cls) => { const n = document.createElement(tag); if (text != null) n.textContent = text; if (cls) n.className = cls; return n; };

const state = {
  stations: [], routes: [], vehicles: [], departures: [],
  selectedTripId: null, followed: new Set(JSON.parse(localStorage.getItem('rtt-followed') || '[]')),
  favourites: new Set(JSON.parse(localStorage.getItem('rtt-favourites') || '[]')),
  alerted: new Set(),
};
let reporterId = localStorage.getItem('rtt-reporter-id');
if (!reporterId) {
  reporterId = 'anon-' + Math.random().toString(36).slice(2, 10);
  localStorage.setItem('rtt-reporter-id', reporterId);
}
$('reporterId').textContent = reporterId;
$('trustPoints').textContent = localStorage.getItem('rtt-trust') || '0';

async function api(path, options) {
  const res = await fetch(path, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `request failed (${res.status})`);
  return data;
}
const stationName = (id) => (state.stations.find((s) => s.id === id) || {}).name || id;

/* ---------- departures board + favourites + follow alerts ---------- */
async function loadDepartures() {
  const stationId = $('stationSelect').value || 'rajshahi';
  try {
    const data = await api(`/api/departures?station=${encodeURIComponent(stationId)}&limit=12`);
    state.departures = data.departures;
    $('simClock').textContent = data.clock.simTime;
    const tbody = $('departureRows');
    tbody.replaceChildren();
    if (!data.departures.length) tbody.append(rowOf(['No sample departures left today.']));
    for (const d of data.departures) {
      const tr = document.createElement('tr');
      tr.append(el('td', d.scheduledTime + (d.nextDay ? ' (+1d)' : '')));
      const svc = el('td'); svc.append(el('strong', d.label), document.createElement('br'), el('span', d.routeName, 'muted'));
      tr.append(svc, el('td', d.destination), el('td', d.etaTime), el('td', `${d.countdownMin} min`));
      const st = el('td', d.delayMin >= 3 ? `${d.status} +${Math.round(d.delayMin)}m` : d.status, `status ${d.status}`);
      tr.append(st);
      const followBtn = el('button', state.followed.has(d.tripId) ? 'Following' : 'Follow');
      followBtn.type = 'button';
      followBtn.setAttribute('aria-pressed', String(state.followed.has(d.tripId)));
      followBtn.addEventListener('click', () => toggleFollow(d));
      const td = el('td'); td.append(followBtn); tr.append(td);
      tr.addEventListener('click', () => selectTrip(d.tripId));
      tbody.append(tr);
      checkAlert(d);
    }
    updateFavButton();
  } catch (e) {
    $('departureRows').replaceChildren(rowOf([`Could not load departures: ${e.message} (offline cache may still show the last board after a reload.)`]));
  }
}
function rowOf(cells) { const tr = document.createElement('tr'); const td = el('td', cells[0]); td.colSpan = 7; tr.append(td); return tr; }

function toggleFollow(d) {
  if (state.followed.has(d.tripId)) state.followed.delete(d.tripId); else state.followed.add(d.tripId);
  localStorage.setItem('rtt-followed', JSON.stringify([...state.followed]));
  loadDepartures();
}
function checkAlert(d) {
  if (!state.followed.has(d.tripId) || d.delayMin < 10 || state.alerted.has(d.tripId)) return;
  state.alerted.add(d.tripId);
  const msg = `${d.label} now estimated +${Math.round(d.delayMin)} min late (ETA ${d.etaTime}). Sample/simulation data.`;
  $('alerts').prepend(el('li', `Alert: ${msg}`));
  if ('Notification' in window && Notification.permission === 'granted') {
    new Notification('Rajshahi Transit Tracker (demo)', { body: msg });
  }
}
function updateFavButton() {
  const id = $('stationSelect').value;
  const fav = state.favourites.has(id);
  $('favBtn').textContent = fav ? '★ Favourite' : '☆ Favourite';
  $('favBtn').setAttribute('aria-pressed', String(fav));
  $('favLine').textContent = state.favourites.size
    ? `Favourite stations: ${[...state.favourites].map(stationName).join(', ')}` : 'No favourite stations yet.';
}
$('favBtn').addEventListener('click', () => {
  const id = $('stationSelect').value;
  if (state.favourites.has(id)) state.favourites.delete(id); else state.favourites.add(id);
  localStorage.setItem('rtt-favourites', JSON.stringify([...state.favourites]));
  updateFavButton();
});
$('stationSelect').addEventListener('change', loadDepartures);

$('notifyBtn').addEventListener('click', async () => {
  if (!('Notification' in window)) { $('notifyState').textContent = 'This browser has no Notification API.'; return; }
  const perm = await Notification.requestPermission();
  $('notifyState').textContent = perm === 'granted'
    ? 'Notifications allowed. Alerts fire while this page is open; true background Web Push needs VAPID keys + a push server (see README).'
    : `Permission: ${perm}. In-app alerts still work.`;
});

/* ---------- journey search ---------- */
$('swapBtn').addEventListener('click', () => {
  const a = $('fromInput').value; $('fromInput').value = $('toInput').value; $('toInput').value = a;
});
$('searchForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const box = $('journeyResults'); box.replaceChildren(el('p', 'Searching sample journeys…', 'muted'));
  try {
    const data = await api(`/api/search?from=${encodeURIComponent($('fromInput').value)}&to=${encodeURIComponent($('toInput').value)}`);
    box.replaceChildren();
    if (!data.journeys.length) { box.append(el('p', 'No direct sample journey found. Try Rajshahi → Natore, or Rajshahi University → Puthia.')); return; }
    for (const j of data.journeys) {
      const card = el('button', null, 'card'); card.type = 'button';
      card.append(
        el('strong', `${j.departTime} → ${j.arriveTime}`),
        el('span', `  ${j.label} · ${j.mode} · ${j.durationMin} min · ${j.stopsBetween} intermediate stop(s)`),
        document.createElement('br'),
        el('span', j.delayMin >= 3 ? `Estimated +${Math.round(j.delayMin)} min late (simulation/reports)` : 'Estimated on time (simulation)', 'muted'),
      );
      card.addEventListener('click', () => selectTrip(j.tripId));
      box.append(card);
    }
  } catch (err) { box.replaceChildren(el('p', err.message)); }
});

/* ---------- nearest station ---------- */
$('nearestBtn').addEventListener('click', () => {
  const out = $('nearestOut');
  if (!navigator.geolocation) { out.textContent = 'Geolocation unavailable — pick a station manually above.'; return; }
  out.textContent = 'Locating…';
  navigator.geolocation.getCurrentPosition(async (pos) => {
    try {
      const d = await api(`/api/stations/nearest?lat=${pos.coords.latitude}&lng=${pos.coords.longitude}`);
      out.textContent = `Nearest: ${d.nearest.station.name} (~${d.nearest.distanceKm} km, approximate coordinates).`;
      $('stationSelect').value = d.nearest.station.id;
      loadDepartures();
    } catch (e) { out.textContent = e.message; }
  }, () => { out.textContent = 'Location denied/unavailable — pick a station manually above.'; }, { timeout: 8000 });
});

/* ---------- schematic canvas map (offline, no tiles/CDN) ---------- */
const canvas = $('map'); const ctx = canvas.getContext('2d');
function project(lat, lng) {
  const lats = state.stations.map((s) => s.lat), lngs = state.stations.map((s) => s.lng);
  const pad = 46, w = canvas.width, h = canvas.height;
  const minLat = Math.min(...lats) - 0.04, maxLat = Math.max(...lats) + 0.04;
  const minLng = Math.min(...lngs) - 0.05, maxLng = Math.max(...lngs) + 0.05;
  return {
    x: pad + ((lng - minLng) / (maxLng - minLng)) * (w - pad * 2),
    y: h - pad - ((lat - minLat) / (maxLat - minLat)) * (h - pad * 2),
  };
}
function drawMap() {
  if (!state.stations.length) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#fdf8ea'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (const route of state.routes) {
    ctx.beginPath();
    route.stops.forEach((stop, i) => {
      const s = state.stations.find((x) => x.id === stop.stationId);
      if (!s) return;
      const p = project(s.lat, s.lng);
      if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
    });
    ctx.strokeStyle = route.mode === 'train' ? '#0b5345' : '#b7791f';
    ctx.lineWidth = route.mode === 'train' ? 4 : 3;
    ctx.setLineDash(route.mode === 'train' ? [] : [8, 6]);
    ctx.stroke(); ctx.setLineDash([]);
  }
  ctx.font = '600 13px system-ui, sans-serif';
  // Label offsets for the tight Rajshahi cluster, where right-hand labels
  // would otherwise overlap each other; [dx, dy, textAlign].
  const labelOffsets = {
    rajshahi: [-8, 24, 'right'],
    'rajshahi-university': [2, -14, 'center'],
    katakhali: [4, 22, 'center'],
    sardah: [0, 22, 'center'],
    godagari: [-4, 22, 'center'],
  };
  for (const s of state.stations) {
    const p = project(s.lat, s.lng);
    ctx.beginPath(); ctx.arc(p.x, p.y, 6, 0, Math.PI * 2);
    ctx.fillStyle = '#fff'; ctx.fill(); ctx.lineWidth = 3; ctx.strokeStyle = '#17231d'; ctx.stroke();
    const [dx, dy, align] = labelOffsets[s.id] || [10, 4, 'left'];
    ctx.textAlign = align;
    // Halo so route lines don't strike through label text.
    ctx.lineWidth = 3; ctx.strokeStyle = '#fdf8ea';
    ctx.strokeText(s.name, p.x + dx, p.y + dy);
    ctx.fillStyle = '#17231d'; ctx.fillText(s.name, p.x + dx, p.y + dy);
    ctx.textAlign = 'left';
  }
  for (const v of state.vehicles) {
    const p = project(v.lat, v.lng);
    ctx.beginPath(); ctx.arc(p.x, p.y, v.tripId === state.selectedTripId ? 13 : 10, 0, Math.PI * 2);
    ctx.fillStyle = v.mode === 'train' ? '#d35400' : '#b7791f'; ctx.fill();
    ctx.lineWidth = 3; ctx.strokeStyle = '#17231d'; ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.font = '800 11px system-ui, sans-serif';
    ctx.fillText(v.mode === 'train' ? 'T' : 'B', p.x - 3.5, p.y + 4);
    ctx.font = '600 13px system-ui, sans-serif';
  }
  ctx.fillStyle = '#5c665f';
  ctx.fillText('SCHEMATIC — sample routes, simulated positions, approximate coordinates', 14, canvas.height - 14);
}
canvas.addEventListener('click', (e) => {
  const rect = canvas.getBoundingClientRect();
  const x = ((e.clientX - rect.left) / rect.width) * canvas.width;
  const y = ((e.clientY - rect.top) / rect.height) * canvas.height;
  let best = null;
  for (const v of state.vehicles) {
    const p = project(v.lat, v.lng);
    const d = Math.hypot(p.x - x, p.y - y);
    if (d < 26 && (!best || d < best.d)) best = { d, tripId: v.tripId };
  }
  if (best) { selectTrip(best.tripId); return; }
  let bestStation = null;
  for (const s of state.stations) {
    const p = project(s.lat, s.lng);
    const d = Math.hypot(p.x - x, p.y - y);
    if (d < 22 && (!bestStation || d < bestStation.d)) bestStation = { d, id: s.id };
  }
  if (bestStation) { $('stationSelect').value = bestStation.id; loadDepartures(); }
});

/* ---------- trip / route detail ---------- */
async function selectTrip(tripId) {
  state.selectedTripId = tripId;
  drawMap();
  const box = $('vehicleDetail');
  try {
    const d = await api(`/api/trips/${encodeURIComponent(tripId)}`);
    box.replaceChildren(
      el('strong', d.trip.label),
      el('div', `${d.trip.routeName} · status ${d.vehicle.status} · delay estimate +${Math.round(d.delay.delayMin)} min (${d.delay.source}` +
        `${d.delay.reportCount ? `, ${d.delay.reportCount} accepted report(s)` : ''}` +
        `${d.delay.rejectedCount ? `, ${d.delay.rejectedCount} outlier(s) rejected` : ''})` +
        `${d.incident ? ` · incident: ${d.incident}` : ''}`),
    );
    const ul = el('ul', null, 'timeline');
    for (const s of d.stops) ul.append(el('li', `${s.stationName} — sample ${s.scheduledTime} · ETA ${s.etaTime}`));
    box.append(ul);
    $('reportTrip').value = tripId;
  } catch (e) { box.replaceChildren(el('p', e.message)); }
}

async function loadRoutes() {
  const data = await api('/api/routes');
  state.routes = data.routes;
  const box = $('routeList'); box.replaceChildren();
  const tripSelect = $('reportTrip'); tripSelect.replaceChildren();
  for (const r of data.routes) {
    const card = el('button', null, 'card'); card.type = 'button';
    card.append(el('strong', r.name), el('span', ` · ${r.stops.map((s) => s.stationName).join(' → ')}`, 'muted'));
    card.addEventListener('click', () => showRoute(r));
    box.append(card);
    for (const t of r.trips) {
      const opt = el('option', `${t.label} (${t.startTime})`); opt.value = t.id; tripSelect.append(opt);
    }
  }
}
function showRoute(route) {
  const box = $('routeDetail');
  box.replaceChildren(el('strong', route.name));
  const ul = el('ul', null, 'timeline');
  for (const s of route.stops) ul.append(el('li', `${s.stationName} — +${s.offsetMin} min from origin (sample)`));
  box.append(ul, el('p', `Sample departures: ${route.trips.map((t) => t.startTime).join(', ')}`, 'muted'));
}

/* ---------- crowd report ---------- */
$('reportForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const out = $('reportOut');
  const payload = {
    tripId: $('reportTrip').value,
    reporterId,
    delayMin: Number($('reportDelay').value),
    type: 'checkin',
    stationId: $('reportStation').value || null,
  };
  const send = async () => {
    try {
      const d = await api('/api/reports', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      localStorage.setItem('rtt-trust', String(d.trust.points));
      $('trustPoints').textContent = d.trust.points;
      out.textContent = d.accepted
        ? `Accepted. Fused delay estimate now +${d.fusedDelay.delayMin} min (${d.fusedDelay.source}). Trust points: ${d.trust.points}.`
        : `Flagged as an outlier by the median/MAD gate and not fused. Trust points: ${d.trust.points}.`;
      selectTrip(payload.tripId); loadDepartures();
    } catch (err) { out.textContent = err.message; }
  };
  if ($('reportGeo').checked && navigator.geolocation) {
    navigator.geolocation.getCurrentPosition(
      (pos) => { payload.lat = pos.coords.latitude; payload.lng = pos.coords.longitude; send(); },
      () => { out.textContent = 'Location unavailable — sending report without it.'; send(); },
      { timeout: 6000 },
    );
  } else send();
});

/* ---------- live updates (SSE with polling fallback) ---------- */
function applyVehicles(data) {
  state.vehicles = data.vehicles || [];
  if (data.clock) $('simClock').textContent = data.clock.simTime;
  drawMap();
}
function startLive() {
  if ('EventSource' in window) {
    const es = new EventSource('/api/stream');
    es.onmessage = (msg) => { try { applyVehicles(JSON.parse(msg.data)); } catch { /* ignore */ } };
    es.onerror = () => { /* browser auto-reconnects; polling below is the safety net */ };
  }
  setInterval(async () => { try { applyVehicles(await api('/api/vehicles')); } catch { /* offline */ } }, 15000);
  setInterval(loadDepartures, 20000);
}

/* ---------- boot ---------- */
(async function boot() {
  try {
    const data = await api('/api/stations');
    state.stations = data.stations;
    const list = $('stationList');
    for (const s of state.stations) { const o = el('option'); o.value = s.name; list.append(o); }
    for (const select of [$('stationSelect'), $('reportStation')]) {
      select.replaceChildren();
      if (select.id === 'reportStation') { const o = el('option', '(none)'); o.value = ''; select.append(o); }
      for (const s of state.stations) { const o = el('option', s.name); o.value = s.id; select.append(o); }
    }
    $('stationSelect').value = 'rajshahi';
    $('fromInput').value = 'Rajshahi';
    $('toInput').value = 'Natore';
    await loadRoutes();
    await loadDepartures();
    applyVehicles(await api('/api/vehicles'));
    startLive();
  } catch (e) {
    $('departureRows').replaceChildren(rowOf([`Failed to load: ${e.message}`]));
  }
  loadSourcedTrains();
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js')
      .then((reg) => { document.body.dataset.swStatus = reg.active || reg.installing || reg.waiting ? 'registered' : 'registered-pending'; })
      .catch((e) => { document.body.dataset.swStatus = 'failed:' + e.message; });
  } else document.body.dataset.swStatus = 'unsupported';
})();


/* ---------- sourced trains (secondary-sourced, separate from sample/sim) ---------- */
async function loadSourcedTrains() {
  const tbody = $('sourcedRows');
  if (!tbody) return;
  try {
    const d = await api('/api/sourced-trains');
    tbody.replaceChildren();
    for (const t of d.trains) {
      const tr = document.createElement('tr');
      tr.append(el('td', `${t.name} (${t.number})`), el('td', t.depart), el('td', t.arrive), el('td', t.offDay));
      tbody.append(tr);
    }
  } catch (e) { tbody.replaceChildren(rowOf([e.message])); }
}

/* ---------- Web Push subscription (RFC 8291/8292; server in src/push.js) ---------- */
function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}
$('pushBtn').addEventListener('click', async () => {
  const out = $('notifyState');
  try {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
      out.textContent = 'Web Push not supported in this browser/context (needs HTTPS or localhost + PushManager).';
      return;
    }
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') { out.textContent = `Notification permission: ${perm}.`; return; }
    const reg = await navigator.serviceWorker.ready;
    const { publicKey } = await api('/api/push/vapid-public-key');
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(publicKey) });
    await api('/api/push/subscriptions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ subscription: sub.toJSON() }) });
    const sent = await api('/api/push/send-test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint: sub.endpoint }) });
    out.textContent = `Push subscription stored; test push result: ${JSON.stringify(sent.results)}`;
  } catch (e) { out.textContent = `Push subscribe failed: ${e.message}`; }
});
