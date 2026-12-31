'use strict';
/**
 * Service-worker handler tests with stubs. (A headless Chromium shell exists
 * in the build env but --dump-dom hung under memory pressure; see
 * docs/VERIFICATION.md. These tests exercise the real public/sw.js code.)
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadSw() {
  const handlers = {};
  const shown = [];
  const cacheStore = new Map();
  const self = {
    addEventListener: (name, fn) => { handlers[name] = fn; },
    skipWaiting: async () => {},
    clients: { claim: async () => {}, openWindow: async (url) => { shown.push(['openWindow', url]); } },
    registration: { showNotification: async (title, opts) => { shown.push([title, opts]); } },
    location: { origin: 'http://localhost' },
  };
  const caches = {
    open: async () => ({
      addAll: async (urls) => { urls.forEach((u) => cacheStore.set(u, 'shell')); },
      match: async () => undefined,
      put: async () => {},
    }),
    keys: async () => [...cacheStore.keys()],
    delete: async () => true,
    match: async () => undefined,
  };
  const sandbox = { self, caches, clients: self.clients, URL, console, fetch: async () => { throw new Error('offline'); } };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8'), sandbox);
  return { handlers, shown, cacheStore };
}
const waitable = () => { let p; return { event: { waitUntil: (x) => { p = x; } }, done: () => p }; };

test('SW install caches the app shell', async () => {
  const { handlers, cacheStore } = loadSw();
  const { event, done } = waitable();
  handlers.install(event);
  await done();
  assert.ok(cacheStore.has('index.html') && cacheStore.has('app.js'));
});

test('SW push handler shows notification from JSON payload', async () => {
  const { handlers, shown } = loadSw();
  const { event, done } = waitable();
  event.data = { json: () => ({ title: 'Padma Express (sample)', body: '+12 min', url: '/' }) };
  handlers.push(event);
  await done();
  assert.equal(shown[0][0], 'Padma Express (sample)');
  assert.equal(shown[0][1].body, '+12 min');
});

test('SW push handler survives non-JSON payload; click opens url', async () => {
  const { handlers, shown } = loadSw();
  const w1 = waitable();
  w1.event.data = { json: () => { throw new Error('not json'); } };
  handlers.push(w1.event);
  await w1.done();
  assert.match(shown[0][0], /Rajshahi Transit Tracker/);
  const w2 = waitable();
  w2.event.notification = { close: () => {}, data: { url: '/' } };
  handlers.notificationclick(w2.event);
  await w2.done();
  assert.deepEqual(shown[1], ['openWindow', '/']);
});

test('SW fetch handler ignores SSE and non-GET', () => {
  const { handlers } = loadSw();
  let responded = false;
  const mk = (url, method = 'GET') => ({ request: { url, method }, respondWith: () => { responded = true; } });
  handlers.fetch(mk('http://localhost/api/stream'));
  handlers.fetch(mk('http://localhost/api/reports', 'POST'));
  assert.equal(responded, false);
});
