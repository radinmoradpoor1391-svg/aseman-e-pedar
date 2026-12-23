/* ============================================================
   آسمان پدر — server/push.js
   Web Push (RFC 8030) for the admin dashboard.

   · VAPID keys (RFC 8292) generated once and stored in DATA_DIR/vapid.json
     (git-ignored, created with 0600). Only the PUBLIC half is ever handed
     to the authenticated admin UI — it is public by design.
   · Payload encryption is AES-128-GCM "aes128gcm" content coding (RFC 8188)
     with the key schedule of RFC 8291, implemented with node:crypto only.
   · Sending is fire-and-forget: a slow push service never delays a response.
   ============================================================ */

import {
  generateKeyPairSync, createPrivateKey, createPublicKey,
  diffieHellman, createHmac, createCipheriv, randomBytes, sign,
} from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { q, one, run } from './db.js';

/* ------------------------------------------------------------------ */
/* VAPID key pair                                                       */
/* ------------------------------------------------------------------ */

const VAPID_FILE = path.join(config.dataDir, 'vapid.json');
const VAPID_TTL_SEC = 12 * 3600; // JWT lifetime (RFC 8292 max 24 h)
const VAPID_SUBJECT = 'mailto:admin@aseman-pedar.local';

function rawPublicKey(keyObject) {
  const jwk = keyObject.export({ format: 'jwk' });
  return Buffer.concat([
    Buffer.from([0x04]),
    Buffer.from(jwk.x, 'base64url'),
    Buffer.from(jwk.y, 'base64url'),
  ]);
}

function loadOrCreateVapid() {
  if (existsSync(VAPID_FILE)) {
    try {
      const rec = JSON.parse(readFileSync(VAPID_FILE, 'utf8'));
      if (rec.publicKey && rec.privateKey) return rec;
    } catch {
      /* corrupted file → regenerate below */
    }
  }
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const rec = {
    publicKey: rawPublicKey(publicKey).toString('base64url'),
    privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    createdAt: Date.now(),
  };
  mkdirSync(path.dirname(VAPID_FILE), { recursive: true });
  writeFileSync(VAPID_FILE, JSON.stringify(rec, null, 2), { mode: 0o600 });
  console.log('[push] generated VAPID key pair → ' + VAPID_FILE);
  return rec;
}

const vapid = loadOrCreateVapid();

/** Public VAPID key (base64url, 65 bytes) — sent to the admin UI only. */
export const VAPID_PUBLIC_KEY = vapid.publicKey;

/** `Authorization: vapid t=…, k=…` for one request (RFC 8292). */
function vapidAuthHeader(endpoint) {
  const aud = new URL(endpoint).origin;
  const head = Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })).toString('base64url');
  const exp = Math.floor(Date.now() / 1000) + VAPID_TTL_SEC;
  const body = Buffer.from(JSON.stringify({ aud, exp, sub: VAPID_SUBJECT })).toString('base64url');
  const data = `${head}.${body}`;
  // ES256 needs the raw R||S (IEEE P1363) form, not DER
  const sig = sign('sha256', Buffer.from(data), {
    key: vapid.privateKey,
    dsaEncoding: 'ieee-p1363',
  }).toString('base64url');
  return `vapid t=${data}.${sig}, k=${vapid.publicKey}`;
}

/* ------------------------------------------------------------------ */
/* Payload encryption — RFC 8291 / RFC 8188                             */
/* ------------------------------------------------------------------ */

function hmac(key, data) {
  return createHmac('sha256', key).update(data).digest();
}

/**
 * Encrypt a JSON payload for one push subscription.
 *
 * @param {string} p256dh base64url, 65-byte uncompressed P-256 point
 * @param {string} auth   base64url, 16-byte authentication secret
 * @param {string} plaintext
 * @param {{salt?: Buffer, senderPrivateJwk?: object}} [opts] test-vector hooks
 * @returns {Buffer} aes128gcm header || ciphertext
 */
export function encryptPayload(p256dh, auth, plaintext, opts = {}) {
  const uaPublic = Buffer.from(String(p256dh), 'base64url');
  const authSecret = Buffer.from(String(auth), 'base64url');
  if (uaPublic.length !== 65 || uaPublic[0] !== 0x04) throw new Error('bad p256dh key');
  if (authSecret.length !== 16) throw new Error('bad auth secret');

  // ephemeral sender key pair (or a fixed one for the RFC test vector)
  let asPrivate, asPublic;
  if (opts.senderPrivateJwk) {
    asPrivate = createPrivateKey({ key: opts.senderPrivateJwk, format: 'jwk' });
    asPublic = rawPublicKey(createPublicKey({ key: opts.senderPrivateJwk, format: 'jwk' }));
  } else {
    const pair = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    asPrivate = pair.privateKey;
    asPublic = rawPublicKey(pair.publicKey);
  }

  // importing validates that the point really is on P-256 (RFC 8291 §7)
  const uaKey = createPublicKey({
    key: {
      kty: 'EC',
      crv: 'P-256',
      x: uaPublic.subarray(1, 33).toString('base64url'),
      y: uaPublic.subarray(33, 65).toString('base64url'),
    },
    format: 'jwk',
  });
  const ecdhSecret = diffieHellman({ privateKey: asPrivate, publicKey: uaKey });

  // combine the ECDH and authentication secrets (RFC 8291 §3.3/3.4)
  const prkKey = hmac(authSecret, ecdhSecret);
  const keyInfo = Buffer.concat([
    Buffer.from('WebPush: info'), Buffer.from([0x00]), uaPublic, asPublic,
  ]);
  const ikm = hmac(prkKey, Buffer.concat([keyInfo, Buffer.from([0x01])]));

  const salt = opts.salt && opts.salt.length === 16 ? opts.salt : randomBytes(16);
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.concat([
    Buffer.from('Content-Encoding: aes128gcm'), Buffer.from([0x00, 0x01]),
  ])).subarray(0, 16);
  const nonce = hmac(prk, Buffer.concat([
    Buffer.from('Content-Encoding: nonce'), Buffer.from([0x00, 0x01]),
  ])).subarray(0, 12);

  // one record only: plaintext || 0x02 padding delimiter (RFC 8188)
  const plain = Buffer.concat([Buffer.from(String(plaintext), 'utf8'), Buffer.from([0x02])]);
  const cipher = createCipheriv('aes-128-gcm', cek, nonce);
  const ct = Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);

  // header: salt(16) || rs(4) || idlen(1) || keyid = as_public(65)
  const rs = Math.max(4096, plain.length + 65 + 16 + 16);
  const header = Buffer.concat([
    salt,
    Buffer.from([(rs >>> 24) & 255, (rs >>> 16) & 255, (rs >>> 8) & 255, rs & 255]),
    Buffer.from([asPublic.length]),
    asPublic,
  ]);
  return Buffer.concat([header, ct]);
}

/* ------------------------------------------------------------------ */
/* Subscription storage                                                 */
/* ------------------------------------------------------------------ */

export function saveSubscription({ endpoint, p256dh, auth }) {
  const now = Date.now();
  run(
    `INSERT INTO push_subscriptions (endpoint, p256dh, auth, created_at, last_seen_at)
          VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(endpoint) DO UPDATE SET
          p256dh = excluded.p256dh,
          auth = excluded.auth,
          last_seen_at = excluded.last_seen_at`,
    endpoint, p256dh, auth, now, now
  );
}

export function removeSubscription(endpoint) {
  return run('DELETE FROM push_subscriptions WHERE endpoint = ?', endpoint).changes;
}

export function subscriptionCount() {
  return one('SELECT COUNT(*) AS c FROM push_subscriptions').c;
}

/** Shape check for a PushSubscription JSON object. */
export function validateSubscription(body) {
  const bad = (error) => ({ ok: false, error });
  if (!body || typeof body !== 'object') return bad('درخواست نامعتبر است.');

  const endpoint = typeof body.endpoint === 'string' ? body.endpoint : '';
  const keys = body.keys && typeof body.keys === 'object' ? body.keys : {};
  const p256dh = typeof keys.p256dh === 'string' ? keys.p256dh : '';
  const auth = typeof keys.auth === 'string' ? keys.auth : '';

  if (!endpoint || endpoint.length > 1024) return bad('درخواست نامعتبر است.');
  let url;
  try {
    url = new URL(endpoint);
  } catch {
    return bad('آدرس اشتراک نامعتبر است.');
  }
  const localHost = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && localHost)) {
    return bad('آدرس اشتراک باید امن باشد.');
  }

  const pub = Buffer.from(p256dh, 'base64url');
  const sec = Buffer.from(auth, 'base64url');
  if (pub.length !== 65 || pub[0] !== 0x04) return bad('کلید اشتراک نامعتبر است.');
  if (sec.length !== 16) return bad('رمز اشتراک نامعتبر است.');

  return { ok: true, value: { endpoint, p256dh, auth } };
}

/* ------------------------------------------------------------------ */
/* Sending                                                              */
/* ------------------------------------------------------------------ */

async function sendToSubscription(sub, payload, ttl) {
  const body = encryptPayload(sub.p256dh, sub.auth, JSON.stringify(payload));
  const res = await fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      Authorization: vapidAuthHeader(sub.endpoint),
      'Content-Type': 'application/octet-stream',
      'Content-Encoding': 'aes128gcm',
      TTL: String(ttl),
      Urgency: 'normal',
      Topic: 'aseman', // collapses duplicates, keeps the newest notification
    },
    body,
    signal: AbortSignal.timeout(8000),
  });
  return res.status;
}

/**
 * Notify the admin about a new message. Fire-and-forget: never throws into
 * the caller, never delays the HTTP response, no polling anywhere.
 *
 * @returns {Promise<{sent:number, removed:number}>}
 */
export async function notifyNewMessage({ id, message, nickname, createdAt }) {
  const subs = q('SELECT id, endpoint, p256dh, auth FROM push_subscriptions');
  if (!subs.length) return { sent: 0, removed: 0 };

  const text = String(message || '').replace(/\s+/g, ' ').trim();
  const chars = [...text];
  const preview = chars.length > 90 ? chars.slice(0, 90).join('') + '…' : text;
  let time = '';
  try {
    time = new Date(createdAt).toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' });
  } catch {
    time = '';
  }

  const payload = {
    title: 'پیام جدید در آسمان پدر',
    body: `${nickname ? nickname + ' — ' : ''}${preview}${time ? ' · ' + time : ''}`,
    tag: 'aseman-new',
    url: '/admin#messages',
    id,
    ts: createdAt,
  };

  const results = await Promise.allSettled(
    subs.map((s) => sendToSubscription(s, payload, 86400))
  );

  let sent = 0;
  let removed = 0;
  results.forEach((r, i) => {
    if (r.status === 'rejected') {
      console.warn('[push] send failed:', r.reason && r.reason.message);
      return;
    }
    const status = r.value;
    if (status >= 200 && status < 300) {
      sent++;
    } else if (status === 404 || status === 410) {
      // subscription is gone — drop it so we stop wasting requests
      removed += removeSubscription(subs[i].endpoint);
      console.log(`[push] removed expired subscription (${status})`);
    } else {
      console.warn(`[push] push service replied ${status}`);
    }
  });

  return { sent, removed };
}
