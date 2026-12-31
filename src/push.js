'use strict';
/**
 * Web Push, implemented with node:crypto only (zero dependencies):
 *  - VAPID (RFC 8292): ES256 JWT, `Authorization: vapid t=<jwt>, k=<pubkey>`
 *  - Payload encryption (RFC 8291 + RFC 8188 aes128gcm): ECDH P-256,
 *    HKDF-SHA256 key derivation, AES-128-GCM.
 * decryptPushPayload is the receiver side, exported for tests/verification
 * (a real browser does this internally; the mock push service in tests uses
 * it to prove the ciphertext round-trips).
 */
const crypto = require('node:crypto');

const b64url = (buf) => Buffer.from(buf).toString('base64url');
const fromB64url = (s) => Buffer.from(String(s), 'base64url');

/** Generate a VAPID key pair. Keys are base64url; public is the 65-byte uncompressed point. */
function generateVapidKeys() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const pubJwk = publicKey.export({ format: 'jwk' });
  const privJwk = privateKey.export({ format: 'jwk' });
  const point = Buffer.concat([Buffer.from([0x04]), fromB64url(pubJwk.x), fromB64url(pubJwk.y)]);
  return { publicKey: b64url(point), privateKey: privJwk.d };
}

function vapidPrivateKeyObject(privateKeyB64url, publicKeyB64url) {
  const point = fromB64url(publicKeyB64url);
  return crypto.createPrivateKey({
    format: 'jwk',
    key: {
      kty: 'EC', crv: 'P-256',
      x: b64url(point.subarray(1, 33)), y: b64url(point.subarray(33, 65)),
      d: privateKeyB64url,
    },
  });
}
function ecPublicKeyObject(pointBuf) {
  return crypto.createPublicKey({
    format: 'jwk',
    key: { kty: 'EC', crv: 'P-256', x: b64url(pointBuf.subarray(1, 33)), y: b64url(pointBuf.subarray(33, 65)) },
  });
}

/** RFC 8292 VAPID JWT: aud = push-service origin, exp <= 24h, sub = contact. */
function vapidJwt({ endpoint, subject, publicKey, privateKey, expiresInSec = 12 * 3600, nowSec = Math.floor(Date.now() / 1000) }) {
  const aud = new URL(endpoint).origin;
  const header = b64url(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const payload = b64url(JSON.stringify({ aud, exp: nowSec + expiresInSec, sub: subject }));
  const signingInput = `${header}.${payload}`;
  const signer = crypto.createSign('SHA256');
  signer.update(signingInput);
  const signature = signer.sign({ key: vapidPrivateKeyObject(privateKey, publicKey), dsaEncoding: 'ieee-p1363' });
  return `${signingInput}.${b64url(signature)}`;
}

/** Verify a VAPID JWT against a base64url public key. Returns claims or throws. */
function verifyVapidJwt(jwt, publicKeyB64url, nowSec = Math.floor(Date.now() / 1000)) {
  const [header, payload, signature] = String(jwt).split('.');
  if (!header || !payload || !signature) throw new Error('malformed JWT');
  const verifier = crypto.createVerify('SHA256');
  verifier.update(`${header}.${payload}`);
  const ok = verifier.verify(
    { key: ecPublicKeyObject(fromB64url(publicKeyB64url)), dsaEncoding: 'ieee-p1363' },
    fromB64url(signature),
  );
  if (!ok) throw new Error('invalid VAPID signature');
  const claims = JSON.parse(fromB64url(payload).toString('utf8'));
  if (claims.exp <= nowSec) throw new Error('VAPID JWT expired');
  return claims;
}

const hkdfExtract = (salt, ikm) => crypto.createHmac('sha256', salt).update(ikm).digest();
function hkdfExpand(prk, info, length) {
  const out = [];
  let t = Buffer.alloc(0);
  for (let i = 1; Buffer.concat(out).length < length; i++) {
    t = crypto.createHmac('sha256', prk).update(Buffer.concat([t, info, Buffer.from([i])])).digest();
    out.push(t);
  }
  return Buffer.concat(out).subarray(0, length);
}

/** Derive CEK + nonce per RFC 8291 §3.3 / RFC 8188. */
function deriveKeys({ ecdhSecret, authSecret, uaPublic, asPublic, salt }) {
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0', 'utf8'), uaPublic, asPublic]);
  const ikm = hkdfExpand(hkdfExtract(authSecret, ecdhSecret), keyInfo, 32);
  const prk = hkdfExtract(salt, ikm);
  const cek = hkdfExpand(prk, Buffer.from('Content-Encoding: aes128gcm\0', 'utf8'), 16);
  const nonce = hkdfExpand(prk, Buffer.from('Content-Encoding: nonce\0', 'utf8'), 12);
  return { cek, nonce };
}

/**
 * Encrypt a payload for a subscription {keys:{p256dh, auth}} (base64url).
 * Returns the full aes128gcm body: salt || rs || idlen || sender public || ciphertext.
 */
function encryptPushPayload(subscription, plaintext, { salt = crypto.randomBytes(16), recordSize = 4096 } = {}) {
  const uaPublic = fromB64url(subscription.keys.p256dh);
  const authSecret = fromB64url(subscription.keys.auth);
  if (uaPublic.length !== 65 || uaPublic[0] !== 0x04) throw new Error('subscription p256dh must be a 65-byte uncompressed P-256 point');
  if (authSecret.length < 16) throw new Error('subscription auth secret must be at least 16 bytes');
  const ecdh = crypto.createECDH('prime256v1');
  const asPublic = ecdh.generateKeys(); // 65-byte uncompressed point
  const ecdhSecret = ecdh.computeSecret(uaPublic);
  const { cek, nonce } = deriveKeys({ ecdhSecret, authSecret, uaPublic, asPublic, salt });
  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  // Single record: plaintext || 0x02 (final-record delimiter, RFC 8188)
  const ciphertext = Buffer.concat([
    cipher.update(Buffer.concat([Buffer.from(plaintext, 'utf8'), Buffer.from([0x02])])),
    cipher.final(), cipher.getAuthTag(),
  ]);
  const header = Buffer.alloc(16 + 4 + 1);
  salt.copy(header, 0);
  header.writeUInt32BE(recordSize, 16);
  header.writeUInt8(asPublic.length, 20);
  return Buffer.concat([header, asPublic, ciphertext]);
}

/**
 * Receiver-side decrypt (for tests / mock push verification).
 * privateKeyB64url: subscription private scalar; authSecretB64url; uaPublicB64url.
 */
function decryptPushPayload(body, { privateKey, auth, uaPublic }) {
  const salt = body.subarray(0, 16);
  const idlen = body.readUInt8(20);
  const asPublic = body.subarray(21, 21 + idlen);
  const ciphertext = body.subarray(21 + idlen);
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.setPrivateKey(fromB64url(privateKey));
  const ecdhSecret = ecdh.computeSecret(asPublic);
  const { cek, nonce } = deriveKeys({
    ecdhSecret, authSecret: fromB64url(auth),
    uaPublic: fromB64url(uaPublic), asPublic, salt,
  });
  const decipher = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
  decipher.setAuthTag(ciphertext.subarray(ciphertext.length - 16));
  const padded = Buffer.concat([decipher.update(ciphertext.subarray(0, ciphertext.length - 16)), decipher.final()]);
  // Strip padding: last non-zero byte is the 0x02 delimiter.
  let end = padded.length - 1;
  while (end >= 0 && padded[end] === 0) end--;
  if (padded[end] !== 0x02) throw new Error('invalid aes128gcm padding delimiter');
  return padded.subarray(0, end).toString('utf8');
}

/** Generate a browser-style subscription keypair (for tests / mock clients). */
function generateSubscriptionKeys() {
  const ecdh = crypto.createECDH('prime256v1');
  const publicPoint = ecdh.generateKeys();
  return {
    publicKey: b64url(publicPoint),
    privateKey: b64url(ecdh.getPrivateKey()),
    auth: b64url(crypto.randomBytes(16)),
  };
}

function validateSubscription(sub) {
  if (!sub || typeof sub.endpoint !== 'string' || !sub.keys) throw Object.assign(new Error('subscription with endpoint and keys is required'), { status: 400 });
  let url;
  try { url = new URL(sub.endpoint); } catch { throw Object.assign(new Error('subscription endpoint is not a valid URL'), { status: 400 }); }
  const isLocal = ['localhost', '127.0.0.1', '::1'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(isLocal && url.protocol === 'http:')) {
    throw Object.assign(new Error('push endpoint must be https (http allowed only for localhost mock)'), { status: 400 });
  }
  if (fromB64url(sub.keys.p256dh || '').length !== 65) throw Object.assign(new Error('keys.p256dh must be a 65-byte P-256 point (base64url)'), { status: 400 });
  if (fromB64url(sub.keys.auth || '').length < 16) throw Object.assign(new Error('keys.auth must be >=16 bytes (base64url)'), { status: 400 });
  return sub;
}

/**
 * Send one push message. Adapter pattern: `fetchImpl` injectable for tests;
 * defaults to global fetch. Returns {status} from the push service.
 */
async function sendPush(subscription, payload, { vapid, subject = 'mailto:tafsirulahmedazan@gmail.com', ttl = 3600, urgency = 'normal', fetchImpl = fetch } = {}) {
  validateSubscription(subscription);
  if (!vapid || !vapid.publicKey || !vapid.privateKey) throw new Error('VAPID keys are required to send push');
  const jwt = vapidJwt({ endpoint: subscription.endpoint, subject, publicKey: vapid.publicKey, privateKey: vapid.privateKey });
  const body = encryptPushPayload(subscription, typeof payload === 'string' ? payload : JSON.stringify(payload));
  const res = await fetchImpl(subscription.endpoint, {
    method: 'POST',
    headers: {
      Authorization: `vapid t=${jwt}, k=${vapid.publicKey}`,
      TTL: String(ttl),
      Urgency: urgency,
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(body.length),
    },
    body,
  });
  return { status: res.status };
}

module.exports = {
  generateVapidKeys, vapidJwt, verifyVapidJwt,
  encryptPushPayload, decryptPushPayload, generateSubscriptionKeys,
  validateSubscription, sendPush,
};
