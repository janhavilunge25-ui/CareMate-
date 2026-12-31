/* CareMate Web Push: reminders that arrive even when the app is closed.
 * Zero dependencies (Node crypto only). Implements Web Push encryption (RFC 8291 / 8188) and VAPID (RFC 8292).
 * A scheduler checks every 20 seconds which reminders are due in each person's own time zone and sends a push.
 * Needs: HTTPS (Render gives this) and the server awake at reminder time (see backend/README.md > Reminders when the app is closed). */
'use strict';
const crypto = require('crypto');
const https = require('https');
const { URL } = require('url');
const store = require('./db');
const db = store.rawDb;

const b64u = b => Buffer.from(b).toString('base64url');
const unb64u = s => Buffer.from(String(s), 'base64url');

/* ---------- VAPID keys: made once, kept in the database (or taken from VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY) ---------- */
let VAPID = null;
function vapid() {
  if (VAPID) return VAPID;
  let jwk = null;
  if (process.env.VAPID_PRIVATE_KEY && process.env.VAPID_PUBLIC_KEY) {
    const pub = unb64u(process.env.VAPID_PUBLIC_KEY);
    jwk = { kty: 'EC', crv: 'P-256', x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)), d: process.env.VAPID_PRIVATE_KEY };
  } else {
    const row = db.prepare("SELECT value FROM app_kv WHERE key = 'vapid'").get();
    if (row) jwk = JSON.parse(row.value);
    else {
      jwk = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ format: 'jwk' });
      db.prepare("INSERT INTO app_kv (key, value) VALUES ('vapid', ?)").run(JSON.stringify(jwk));
    }
  }
  VAPID = {
    key: crypto.createPrivateKey({ key: jwk, format: 'jwk' }),
    publicKey: b64u(Buffer.concat([Buffer.from([4]), unb64u(jwk.x), unb64u(jwk.y)]))
  };
  return VAPID;
}

function vapidHeader(endpoint) {
  const v = vapid(), aud = new URL(endpoint).origin;
  const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const body = b64u(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: process.env.VAPID_SUBJECT || 'mailto:admin@caremate.app' }));
  const sig = crypto.sign('sha256', Buffer.from(head + '.' + body), { key: v.key, dsaEncoding: 'ieee-p1363' });
  return 'vapid t=' + head + '.' + body + '.' + b64u(sig) + ', k=' + v.publicKey;
}

/* ---------- RFC 8291 message encryption (aes128gcm). `ecdh` and `salt` are only passed by the self-test. ---------- */
function encrypt(payload, p256dh, auth, ecdh, salt) {
  const uaPublic = unb64u(p256dh), authSecret = unb64u(auth);
  const e = ecdh || (() => { const k = crypto.createECDH('prime256v1'); k.generateKeys(); return k; })();
  const asPublic = e.getPublicKey();
  const shared = e.computeSecret(uaPublic);
  salt = salt || crypto.randomBytes(16);
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', shared, authSecret, keyInfo, 32));
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const data = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic, data]);
}

function post(endpoint, body) {
  return new Promise(resolve => {
    const u = new URL(endpoint);
    const req = https.request({ method: 'POST', hostname: u.hostname, port: u.port || 443, path: u.pathname + u.search, timeout: 15000,
      headers: { Authorization: vapidHeader(endpoint), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', 'Content-Length': body.length, TTL: '600', Urgency: 'high' } },
      res => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
    req.on('timeout', () => { req.destroy(); resolve(0); });
    req.on('error', () => resolve(0));
    req.end(body);
  });
}

async function sendTo(sub, message) {
  try {
    const status = await post(sub.endpoint, encrypt(JSON.stringify(message), sub.p256dh, sub.auth));
    if (status === 404 || status === 410) db.prepare('DELETE FROM push_subs WHERE endpoint = ?').run(sub.endpoint);   // the phone removed it
    return status;
  } catch (e) { return 0; }
}

/* ---------- storing subscriptions ---------- */
/* only real browser push services: the server must never be made to call some other address */
const PUSH_HOSTS = ['googleapis.com', 'google.com', 'push.services.mozilla.com', 'push.apple.com', 'notify.windows.com'];
function pushHost(endpoint) { const u = new URL(endpoint); return !u.port && PUSH_HOSTS.some(h => u.hostname === h || u.hostname.endsWith('.' + h)); }
function validSub(s) {
  try { return s && typeof s.endpoint === 'string' && /^https:\/\//.test(s.endpoint) && s.endpoint.length < 1000 && pushHost(s.endpoint) && typeof s.keys.p256dh === 'string' && typeof s.keys.auth === 'string' && unb64u(s.keys.p256dh).length === 65 && unb64u(s.keys.auth).length >= 16; } catch (e) { return false; }
}
function save(uid, sub, tz) {
  tz = Math.max(-840, Math.min(840, Math.round(+tz) || 0));
  db.prepare(`INSERT INTO push_subs (endpoint, user_id, p256dh, auth, tz) VALUES (?, ?, ?, ?, ?)
              ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, tz = excluded.tz`)
    .run(sub.endpoint, uid, sub.keys.p256dh, sub.keys.auth, tz);
}
const remove = (uid, endpoint) => db.prepare('DELETE FROM push_subs WHERE endpoint = ? AND user_id = ?').run(endpoint, uid);
const subsOf = uid => db.prepare('SELECT * FROM push_subs WHERE user_id = ?').all(uid);

/* ---------- what to say ---------- */
const hm = t => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(t || '')); return m ? (+m[1]) * 60 + (+m[2]) : null; };
function textFor(r) {
  if (r.med) return 'Time to take your ' + (r.med.color ? String(r.med.color).toLowerCase() + ' ' : '') + 'tablet' + (r.med.name ? ' (' + r.med.name + ')' : '');
  return 'Reminder: ' + String(r.label || 'CareMate').slice(0, 60);
}
/* everything due at this minute for one person (pure function, used by the scheduler and the tests) */
function dueNow(reminders, water, nowMin) {
  const out = [];
  (Array.isArray(reminders) ? reminders : []).forEach(r => { if (r && r.on && hm(r.time) === nowMin) out.push({ id: r.time + '|' + r.label, body: textFor(r) }); });
  const w = Object.assign({ on: true, every: 1, from: '08:00', to: '21:00' }, water || {});
  const a = hm(w.from), b = hm(w.to), step = Math.max(1, +w.every || 1) * 60;
  if (w.on && a != null && b != null && b >= a) {
    for (let t = a; t <= b; t += step) {
      if (t !== nowMin) continue;
      const listed = (Array.isArray(reminders) ? reminders : []).some(r => r && r.on && /water/i.test(r.label || '') && hm(r.time) === t);
      if (!listed) out.push({ id: 'water|' + t, body: 'Time to drink a glass of water' });
    }
  }
  return out;
}

/* ---------- scheduler ---------- */
const fired = new Map();           // endpoint|day|id -> true (cleared every day)
let running = false;
async function tick(isActive) {
  if (running) return; running = true;
  try {
    const subs = db.prepare('SELECT * FROM push_subs').all();
    const cache = new Map(), sending = [];
    for (const s of subs) {
      const local = new Date(Date.now() + s.tz * 60000);
      const nowMin = local.getUTCHours() * 60 + local.getUTCMinutes(), day = local.toISOString().slice(0, 10);
      if (!cache.has(s.user_id)) {
        let water = null; try { water = JSON.parse(store.getKv(s.user_id).water || 'null'); } catch (e) {}
        cache.set(s.user_id, { rem: store.getReminders(s.user_id) || [], water, ok: isActive ? isActive(s.user_id) : true });
      }
      const u = cache.get(s.user_id); if (!u.ok) continue;
      for (const d of dueNow(u.rem, u.water, nowMin)) {
        const key = s.endpoint + '|' + day + '|' + d.id;
        if (fired.has(key)) continue; fired.set(key, day);
        sending.push(sendTo(s, { title: 'CareMate', body: d.body, tag: 'caremate-' + d.body, url: 'profile.html' }));
      }
    }
    await Promise.all(sending);
    if (fired.size > 5000) fired.clear();          // dedupe keys include the day, so clearing only risks one repeat
  } catch (e) { console.error('[CareMate push]', e.message); }
  running = false;
}
function start(isActive) { const t = setInterval(() => tick(isActive), 20000); if (t.unref) t.unref(); return t; }

module.exports = { vapid, validSub, save, remove, subsOf, sendTo, encrypt, dueNow, textFor, start, tick };
