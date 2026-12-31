'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const push = require('../src/push');
const { createApp } = require('../src/server');

test('VAPID JWT: sign, verify claims, reject tampering', () => {
  const vapid = push.generateVapidKeys();
  assert.equal(Buffer.from(vapid.publicKey, 'base64url').length, 65);
  const jwt = push.vapidJwt({
    endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
    subject: 'mailto:tafsirulahmedazan@gmail.com',
    publicKey: vapid.publicKey, privateKey: vapid.privateKey,
  });
  const claims = push.verifyVapidJwt(jwt, vapid.publicKey);
  assert.equal(claims.aud, 'https://fcm.googleapis.com');
  assert.equal(claims.sub, 'mailto:tafsirulahmedazan@gmail.com');
  assert.ok(claims.exp > Math.floor(Date.now() / 1000));
  const tampered = jwt.slice(0, -2) + (jwt.endsWith('A') ? 'B' : 'A') + jwt.slice(-1);
  assert.throws(() => push.verifyVapidJwt(tampered, vapid.publicKey));
  assert.throws(() => push.verifyVapidJwt(jwt, push.generateVapidKeys().publicKey));
});

test('aes128gcm payload encrypt/decrypt round-trip', () => {
  const client = push.generateSubscriptionKeys();
  const body = push.encryptPushPayload(
    { keys: { p256dh: client.publicKey, auth: client.auth } },
    JSON.stringify({ title: 'Padma Express (sample)', body: '+12 min' }),
  );
  // RFC 8188 header: salt(16) || rs(4) || idlen(1)=65 || sender key(65)
  assert.equal(body.readUInt32BE(16), 4096);
  assert.equal(body.readUInt8(20), 65);
  const plain = push.decryptPushPayload(body, { privateKey: client.privateKey, auth: client.auth, uaPublic: client.publicKey });
  assert.deepEqual(JSON.parse(plain), { title: 'Padma Express (sample)', body: '+12 min' });
  // Wrong auth secret must fail GCM authentication.
  assert.throws(() => push.decryptPushPayload(body, {
    privateKey: client.privateKey, auth: push.generateSubscriptionKeys().auth, uaPublic: client.publicKey,
  }));
});

/* End-to-end: app server -> subscription endpoint -> send-test -> LOCAL MOCK
   PUSH SERVICE capturing the request; validate VAPID JWT, headers, decrypt. */
let app, appBase, mock, mockBase, captured;
before(async () => {
  mock = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      captured = { method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks) };
      res.writeHead(201); res.end();
    });
  });
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  mockBase = `http://127.0.0.1:${mock.address().port}`;
  app = createApp({ simSpeed: 0 });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  appBase = `http://127.0.0.1:${app.server.address().port}`;
});
after(() => { app.server.close(); mock.close(); });

test('mock push service end-to-end: JWT, headers, decrypted payload', async () => {
  const client = push.generateSubscriptionKeys();
  const subscription = {
    endpoint: `${mockBase}/push/sub-123`,
    keys: { p256dh: client.publicKey, auth: client.auth },
  };
  const keyRes = await (await fetch(`${appBase}/api/push/vapid-public-key`)).json();
  assert.equal(keyRes.publicKey, app.vapid.publicKey);

  const store = await fetch(`${appBase}/api/push/subscriptions`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ subscription }),
  });
  assert.equal(store.status, 201);

  const send = await fetch(`${appBase}/api/push/send-test`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ endpoint: subscription.endpoint, message: 'Mock push proof' }),
  });
  assert.equal(send.status, 200);
  const sendBody = await send.json();
  assert.deepEqual(sendBody.results, [{ endpoint: subscription.endpoint, status: 201 }]);

  // What the (mock) push service received:
  assert.equal(captured.method, 'POST');
  assert.equal(captured.headers['content-encoding'], 'aes128gcm');
  assert.equal(captured.headers['content-type'], 'application/octet-stream');
  assert.equal(captured.headers.ttl, '3600');
  assert.equal(captured.headers.urgency, 'normal');
  const auth = captured.headers.authorization;
  const m = auth.match(/^vapid t=([^,]+), k=(.+)$/);
  assert.ok(m, `Authorization header shape: ${auth.slice(0, 30)}…`);
  assert.equal(m[2], app.vapid.publicKey);
  const claims = push.verifyVapidJwt(m[1], app.vapid.publicKey);
  assert.equal(claims.aud, mockBase);
  assert.equal(claims.sub, 'mailto:tafsirulahmedazan@gmail.com');

  // The browser would decrypt with the subscription private key + auth:
  const plain = push.decryptPushPayload(captured.body, {
    privateKey: client.privateKey, auth: client.auth, uaPublic: client.publicKey,
  });
  assert.deepEqual(JSON.parse(plain), {
    title: 'Rajshahi Transit Tracker (demo)', body: 'Mock push proof', url: '/',
  });
});

test('subscription validation rejects non-https remote endpoints', async () => {
  const client = push.generateSubscriptionKeys();
  const res = await fetch(`${appBase}/api/push/subscriptions`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ subscription: { endpoint: 'http://evil.example.com/push', keys: { p256dh: client.publicKey, auth: client.auth } } }),
  });
  assert.equal(res.status, 400);
});

test('sourced trains endpoint is separate from sample data', async () => {
  const res = await fetch(`${appBase}/api/sourced-trains`);
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.trains.length, 5);
  assert.equal(body.trains.find((t) => t.number === 760).depart, '16:00'); // Padma Express
  assert.match(body._notice, /SOURCED \(SECONDARY\)/);
  assert.ok(body.sources.length >= 4);
});
