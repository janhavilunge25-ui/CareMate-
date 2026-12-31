'use strict';
/* Smoke test: node --no-warnings test.js  (uses an in-memory database) */
process.env.DB_PATH = ':memory:';
process.env.ADMIN_EMAIL = 'owner@example.com'; process.env.THROTTLE_MAX = '200'; process.env.FORGOT_MS = '0'; process.env.CRON_SECRET = 'cron-test'; process.env.ADMIN_SIGNUP = '1';
Object.assign(process.env, { EMAILJS_PUBLIC_KEY: 'pk', EMAILJS_PRIVATE_KEY: 'sk', EMAILJS_SERVICE_ID: 'svc', EMAILJS_TEMPLATE_ID: 'tpl' });
const http = require('node:http');
const fakeAI = http.createServer((req, res) => { let b = ''; req.on('data', c => b += c); req.on('end', () => { const j = JSON.parse(b); res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ content: [{ type: 'text', text: JSON.stringify({ reply: 'Try dal and curd. (' + j.messages.length + ' msgs; ' + (j.system.includes('Never recommend') ? 'rules sent' : 'NO RULES') + ')', follow_ups: ['Do you eat eggs?'] }) }] })); }); });
const assert = require('node:assert');
const server = require('./server');

fakeAI.listen(0, () => { process.env.ANTHROPIC_BASE_URL = 'http://127.0.0.1:' + fakeAI.address().port; });
server.listen(0, async () => {
  const base = 'http://127.0.0.1:' + server.address().port;
  const call = async (method, p, body, token) => {
    const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  const day = o => { const d = new Date(Date.now() - o * 864e5); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  try {
    assert.equal((await call('POST', '/api/register', { name: 'A', email: 'x', password: '1' })).status, 400);
    const reg = await call('POST', '/api/register', { name: 'Asha Patil', email: 'Asha@Gmail.com', password: 'secret1' });
    assert.equal(reg.status, 201); let t = reg.body.token;
    assert.equal((await call('POST', '/api/register', { name: 'Zed', email: 'zed@yahoo.com', password: 'secret1' })).status, 400);   // gmail only
    const ph = await call('POST', '/api/register', { name: 'Ravi', phone: '9876543210', password: 'secret1' });
    assert.equal(ph.status, 201); assert.equal(ph.body.user.phone, '919876543210');
    assert.equal((await call('POST', '/api/register', { name: 'Ravi', phone: '919876543210', password: 'secret1' })).status, 409);
    assert.equal((await call('POST', '/api/register', { name: 'Bad', phone: '12345', password: 'secret1' })).status, 400);
    assert.equal((await call('POST', '/api/login', { phone: '919876543210', password: 'secret1' })).status, 200);
    assert.equal((await call('POST', '/api/login', { phone: '919876543210', password: 'nope123' })).status, 401);
    assert.equal((await call('POST', '/api/register', { name: 'Asha', email: 'asha@gmail.com', password: 'secret1' })).status, 409);
    assert.equal((await call('POST', '/api/login', { email: 'asha@gmail.com', password: 'wrong!!' })).status, 401);
    const login = await call('POST', '/api/login', { email: 'asha@gmail.com', password: 'secret1' });
    assert.equal(login.status, 200); assert.equal(login.body.user.name, 'Asha Patil');
    assert.equal((await call('GET', '/api/me')).status, 401);

    assert.equal((await call('PUT', '/api/profile', { fullName: 'Asha Patil', waterGoal: '8', goals: ['diet', 'yoga', 'bogus'] }, t)).status, 200);
    assert.deepEqual((await call('GET', '/api/plan', null, t)).body.plan.goals, ['diet', 'yoga']);

    await call('PUT', '/api/log', { log: { [day(1)]: { water: 8, meals: 5, yoga: 1 }, [day(0)]: { water: 99, meals: 2, yoga: 0 }, 'nope': { water: 1 } } }, t);
    const log = (await call('GET', '/api/log', null, t)).body.log;
    assert.equal(Object.keys(log).length, 2); assert.equal(log[day(0)].water, 40);            // clamped
    const dash = (await call('GET', '/api/dashboard?tz=' + new Date().getTimezoneOffset(), null, t)).body;
    assert.equal(dash.streak, 1); assert.equal(dash.week.days.length, 7);

    await call('PUT', '/api/reminders', { reminders: [{ label: 'Walk', time: '07:00' }] }, t);
    const sync = (await call('GET', '/api/sync', null, t)).body;
    assert.equal(sync.reminders[0].label, 'Walk'); assert.equal(sync.profile.fullName, 'Asha Patil');

    assert.equal((await call('GET', '/backend/db.js')).status, 404);                          // source is not served
    assert.equal((await call('GET', '/index.html')).status, 200);
    // chat: no key -> 503 (site falls back to built-in answers); emergency -> never goes to the model; key set -> JSON reply
    const ask = text => call('POST', '/api/chat', { messages: [{ role: 'user', text }], context: { condition: 'Diabetes', food: 'veg' } }, t);
    assert.equal((await ask('what should I eat')).status, 503);
    assert.equal((await call('POST', '/api/chat', { messages: [{ role: 'user', text: 'hi' }] })).status, 401);
    process.env.ANTHROPIC_API_KEY = 'test-key';
    const em = await ask('I have chest pain and cannot breathe'); assert.equal(em.body.urgent, true);
    const ok = await ask('what should I eat'); assert.equal(ok.status, 200); assert.match(ok.body.reply, /rules sent/); assert.deepEqual(ok.body.followUps, ['Do you eat eggs?']);
    // privacy: a normal user can never read the owner view; the owner can, and never sees passwords or tokens
    assert.equal((await call('GET', '/api/admin/users')).status, 401);
    assert.equal((await call('GET', '/api/admin/users', null, t)).status, 404);
    assert.equal((await call('GET', '/api/admin/users/1', null, t)).status, 404);
    assert.equal(login.body.user.admin, false);
    const own = await call('POST', '/api/register', { name: 'Owner', email: 'owner@example.com', password: 'secret2' });
    assert.equal(own.body.user.admin, true);
    const list = await call('GET', '/api/admin/users', null, own.body.token);
    assert.equal(list.status, 200); assert.equal(list.body.users.length, 3);
    assert.ok(!JSON.stringify(list.body).match(/password|salt|token/i));
    const det = await call('GET', '/api/admin/users/' + reg.body.user.id, null, own.body.token);
    assert.equal(det.status, 200); assert.equal(det.body.user.email, 'asha@gmail.com'); assert.equal(det.body.profile.fullName, 'Asha Patil');
    assert.equal((await call('GET', '/api/admin/users/999', null, own.body.token)).status, 404);

    // ---- block / unblock (owner only) ----
    const ownTok = own.body.token;
    assert.equal((await call('POST', '/api/admin/users/' + reg.body.user.id + '/block', { blocked: true }, t)).status, 404);          // normal user cannot block anyone
    assert.equal((await call('POST', '/api/admin/users/' + own.body.user.id + '/block', { blocked: true }, ownTok)).status, 400);     // owner cannot block self
    const t2 = (await call('POST', '/api/login', { email: 'asha@gmail.com', password: 'secret1' })).body.token;
    assert.equal((await call('POST', '/api/admin/users/' + reg.body.user.id + '/block', { blocked: true }, ownTok)).status, 200);
    const blk = await call('GET', '/api/me', null, t2); assert.equal(blk.status, 403); assert.equal(blk.body.code, 'blocked');      // existing session stops at once
    const blk2 = await call('POST', '/api/login', { email: 'asha@gmail.com', password: 'secret1' }); assert.equal(blk2.status, 403); assert.equal(blk2.body.code, 'blocked');
    assert.equal((await call('GET', '/api/admin/users', null, ownTok)).body.users.find(u => u.email === 'asha@gmail.com').status, 'blocked');
    assert.equal((await call('POST', '/api/admin/users/' + reg.body.user.id + '/block', { blocked: false }, ownTok)).status, 200);
    assert.equal((await call('GET', '/api/me', null, t2)).status, 200);                                                              // other emails / unblocked users work normally

    // ---- 3-day trial, then subscription ----
    const me = (await call('GET', '/api/me', null, t2)).body.user; assert.equal(me.access.state, 'trial'); assert.equal(me.access.daysLeft, 3);
    assert.equal(own.body.user.access.state, 'admin');
    const store = require('./db'); const uid = reg.body.user.id;
    store.db.prepare('UPDATE users SET trial_start = ? WHERE id = ?').run(Date.now() - 4 * 864e5, uid);                             // pretend the trial ended
    assert.equal((await call('GET', '/api/me', null, t2)).body.user.access.state, 'expired');
    const gate = await call('GET', '/api/sync', null, t2); assert.equal(gate.status, 402); assert.equal(gate.body.code, 'subscription_required');
    assert.equal((await call('PUT', '/api/log', { log: {} }, t2)).status, 402);
    assert.equal((await call('GET', '/api/subscription', null, t2)).status, 200);                                                    // payment screen still works
    assert.equal((await call('POST', '/api/subscription/claim', { plan: 'monthly', reference: '12' }, t2)).status, 400);
    assert.equal((await call('POST', '/api/subscription/claim', { plan: 'nope', reference: '123456789012' }, t2)).status, 400);
    assert.equal((await call('POST', '/api/subscription/claim', { plan: 'monthly', reference: '412345678901' }, t2)).status, 201);
    assert.equal((await call('POST', '/api/subscription/claim', { plan: 'monthly', reference: '412345678902' }, t2)).status, 409);   // one pending at a time
    assert.equal((await call('GET', '/api/admin/payments', null, t2)).status, 404);
    const pays = (await call('GET', '/api/admin/payments', null, ownTok)).body.payments; assert.equal(pays[0].status, 'pending');
    assert.equal((await call('POST', '/api/admin/payments/' + pays[0].id, { action: 'approve' }, ownTok)).status, 200);
    assert.equal((await call('POST', '/api/admin/payments/' + pays[0].id, { action: 'approve' }, ownTok)).status, 409);             // cannot approve twice
    const sub = (await call('GET', '/api/me', null, t2)).body.user.access; assert.equal(sub.state, 'active'); assert.equal(sub.daysLeft, 30);
    assert.equal((await call('GET', '/api/sync', null, t2)).status, 200);
    assert.equal((await call('POST', '/api/admin/users/' + uid + '/subscription', { days: 0 }, ownTok)).body.access.state, 'expired');   // owner can switch it off
    assert.equal((await call('POST', '/api/admin/users/' + uid + '/subscription', { days: 10 }, ownTok)).body.access.state, 'active');
    // ---- logout keeps the data, delete-all removes it for good ----
    const keep = await call('PUT', '/api/profile', { fullName: 'Asha', condition: 'diabetes', goals: ['diet'] }, t2);
    assert.equal(keep.status, 200);
    await call('POST', '/api/logout', null, t2);
    assert.equal((await call('GET', '/api/me', null, t2)).status, 401);                                                              // logged out
    const again = await call('POST', '/api/login', { email: 'asha@gmail.com', password: 'secret1' });
    assert.equal(again.body.data.profile.condition, 'diabetes');                                                                     // same email + password: data is back
    const phone = (await call('POST', '/api/login', { email: 'asha@gmail.com', password: 'secret1' })).body.token;                // a second device
    assert.equal((await call('DELETE', '/api/data', null, again.body.token)).status, 200);
    assert.equal((await call('GET', '/api/me', null, phone)).status, 401);                                                           // every device is signed out
    const gone = await call('POST', '/api/login', { email: 'asha@gmail.com', password: 'secret1' });
    assert.ok(!gone.body.data.profile);                                                                                              // permanently gone
    const t2b = gone.body.token; t = t2b;

    // a user's own sync only ever holds their own data
    assert.equal((await call('GET', '/api/sync', null, own.body.token)).body.profile, null);
    // static files are compressed and cached
    const gz = await fetch(base + '/script.js', { headers: { 'Accept-Encoding': 'gzip' } });
    assert.equal(gz.headers.get('content-encoding'), 'gzip');
    assert.equal((await fetch(base + '/script.js', { headers: { 'If-None-Match': gz.headers.get('etag') } })).status, 304);
    assert.equal((await fetch(base + '/backend/db.js')).status, 404);
    await call('DELETE', '/api/data', null, t);
    assert.equal((await call('GET', '/api/sync', null, t)).status, 401);                                                              // delete-all also signs the user out
    assert.equal((await call('POST', '/api/login', { email: 'asha@gmail.com', password: 'secret1' })).status, 200);                    // the account itself can still log in, with empty data
    // ---- security: cookie login, password hashing, reset codes, sessions ----
    const web = async (method, p, body, jar, extra = { 'X-CareMate-Web': '1' }) => {
      const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', ...(jar ? { Cookie: jar } : {}), ...extra }, body: body ? JSON.stringify(body) : undefined });
      return { status: r.status, body: await r.json().catch(() => ({})), cookies: r.headers.getSetCookie() };
    };
    const creds = { email: 'asha@gmail.com', password: 'secret1' };
    const w = await web('POST', '/api/login', creds, '', { 'X-CareMate-Web': '1', 'X-Forwarded-Proto': 'https' });
    assert.equal(w.status, 200); assert.equal(w.body.token, undefined);                                   // token is never given to page scripts
    assert.match(w.cookies[0], /^cm_session=[a-f0-9]{64}; Path=\/api; HttpOnly; SameSite=Strict; Secure; Max-Age=2592000$/);
    const jar = w.cookies[0].split(';')[0];
    assert.equal((await web('GET', '/api/me', null, jar)).status, 200);
    assert.equal((await web('GET', '/api/me', null, jar, {})).status, 401);                               // cookie without the website header is ignored
    const w2 = (await web('POST', '/api/login', creds)).cookies[0].split(';')[0];
    const out = await web('POST', '/api/logout', null, jar); assert.match(out.cookies[0], /cm_session=;.*Max-Age=0/);
    assert.equal((await web('GET', '/api/me', null, jar)).status, 401);                                   // ended on the server
    // old stored token -> cookie
    const legacy = (await call('POST', '/api/login', creds)).body.token;
    const moved = await web('POST', '/api/session', null, '', { 'X-CareMate-Web': '1', Authorization: 'Bearer ' + legacy });
    assert.equal(moved.status, 200); assert.equal((await web('GET', '/api/me', null, moved.cookies[0].split(';')[0])).status, 200);
    // sessions are renewed while used
    store.setSessionExpiry(legacy, Date.now() + 864e5);
    assert.match((await web('GET', '/api/me', null, 'cm_session=' + legacy)).cookies[0], /Max-Age=2592000/);
    // owner page has its own cookie and does not replace the site login
    const adm = await web('POST', '/api/login', { email: 'owner@example.com', password: 'secret2' }, w2, { 'X-CareMate-Web': 'admin' });
    assert.match(adm.cookies[0], /^cm_admin=/); assert.ok(!/Max-Age/.test(adm.cookies[0]));
    const both = w2 + '; ' + adm.cookies[0].split(';')[0];
    assert.equal((await web('GET', '/api/admin/users', null, both, { 'X-CareMate-Web': 'admin' })).status, 200);
    assert.equal((await web('GET', '/api/admin/users', null, both)).status, 404);                          // the site itself stays the normal user
    await web('POST', '/api/logout', { all: true }, both, { 'X-CareMate-Web': 'admin' });
    assert.equal((await web('GET', '/api/me', null, w2)).status, 401);

    // passwords: Argon2id, and an old scrypt hash is upgraded at login
    const crypto = require('node:crypto');
    const row = () => store.db.prepare('SELECT password_hash, salt FROM users WHERE email = ?').get('asha@gmail.com');
    const salt = 'ab'.repeat(16);
    store.db.prepare('UPDATE users SET password_hash = ?, salt = ? WHERE email = ?').run(crypto.scryptSync('secret1', salt, 64).toString('hex'), salt, 'asha@gmail.com');
    assert.equal((await call('POST', '/api/login', creds)).status, 200);
    if (store.hasArgon) assert.match(row().password_hash, /^argon2id\$m=19456,t=2,p=1\$[a-f0-9]{64}$/);
    assert.equal((await call('POST', '/api/login', creds)).status, 200);
    assert.equal((await call('POST', '/api/login', { ...creds, password: 'wrong!!' })).status, 401);

    // change password ends the other sessions only
    const s1 = (await call('POST', '/api/login', creds)).body.token, s2 = (await call('POST', '/api/login', creds)).body.token;
    assert.equal((await call('POST', '/api/change-password', { current: 'secret1', password: 'secret9' }, s1)).status, 200);
    assert.equal((await call('GET', '/api/me', null, s1)).status, 200); assert.equal((await call('GET', '/api/me', null, s2)).status, 401);

    // reset codes: same answer for unknown emails, wrong tries lock, code works once, all sessions end
    let mailed = '', mails = 0;
    const realFetch = global.fetch;
    global.fetch = (u, o) => String(u).startsWith('https://api.emailjs.com') ? (mails++, mailed = JSON.parse(o.body).template_params.code, Promise.resolve(new Response('OK'))) : realFetch(u, o);
    const known = await call('POST', '/api/forgot', { email: 'asha@gmail.com' }), unknown = await call('POST', '/api/forgot', { email: 'nobody@gmail.com' });
    assert.deepEqual(known, unknown); assert.equal(mails, 1);
    const wrong = mailed === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) assert.equal((await call('POST', '/api/reset', { email: 'asha@gmail.com', code: wrong, password: 'secret7' })).status, 400);
    assert.equal((await call('POST', '/api/reset', { email: 'asha@gmail.com', code: mailed, password: 'secret7' })).status, 429);   // locked
    await call('POST', '/api/forgot', { email: 'asha@gmail.com' });
    const two = await Promise.all([1, 2].map(() => call('POST', '/api/reset', { email: 'asha@gmail.com', code: mailed, password: 'secret7' })));
    assert.deepEqual(two.map(x => x.status).sort(), [200, 400]);                                           // once only
    assert.equal((await call('GET', '/api/me', null, s1)).status, 401);
    for (let i = 0; i < 8; i++) await call('POST', '/api/forgot', { email: 'asha@gmail.com' });
    assert.equal(mails, 5);                                                                                // at most 5 codes an hour
    global.fetch = realFetch;

    assert.equal((await call('GET', '/api/cron/push')).status, 403);
    assert.equal((await call('GET', '/api/cron/push?key=cron-test')).status, 200);
    assert.equal((await call('GET', '/api/cron/push', null, 'cron-test')).status, 200);
    // ---- attack checks ----
    process.env.ADMIN_SIGNUP = '';
    store.db.prepare("DELETE FROM users WHERE email = 'owner@example.com'").run();
    assert.equal((await call('POST', '/api/register', { name: 'Evil', email: 'owner@example.com', password: 'secret1' })).status, 403);   // cannot take the owner account
    const at = (await call('POST', '/api/register', { name: 'Atk', email: 'atk@gmail.com', password: 'secret1' })).body.token;
    for (const j of [{ phone: { toString: 1 }, password: 'secret1' }, { email: { valueOf: 1, toString: 1 }, password: 'x' }]) assert.ok((await call('POST', '/api/login', j)).status < 500);
    assert.equal((await call('POST', '/api/subscription/claim', { plan: '__proto__', reference: '123456789' }, at)).status, 400);
    assert.equal((await call('POST', '/api/subscription/claim', { plan: 'monthly', reference: '412345678901' }, at)).status, 409);   // someone else's payment
    assert.equal((await call('PUT', '/api/profile', { notes: 'x'.repeat(30000) }, at)).status, 413);
    assert.equal((await call('PUT', '/api/log', { log: { '1000-01-01': { water: 1 } } }, at)).body.saved, 0);
    const keys = { p256dh: Buffer.alloc(65, 4).toString('base64url'), auth: Buffer.alloc(16).toString('base64url') };
    assert.equal((await call('POST', '/api/push/subscribe', { subscription: { endpoint: 'https://169.254.169.254/x', keys } }, at)).status, 400);
    for (let i = 0; i < 12; i++) assert.equal((await call('POST', '/api/push/subscribe', { subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/' + i, keys } }, at)).status, 200);
    assert.equal(store.db.prepare("SELECT COUNT(*) AS n FROM push_subs").get().n, 10);
    assert.equal((await fetch(base + '/index.html%00.js')).status, 400);
    // ---- contact form: sent by the server, limited ----
    let sent = []; const rf = global.fetch;
    global.fetch = (u, o) => String(u).startsWith('https://api.emailjs.com') ? (sent.push(JSON.parse(o.body)), Promise.resolve(new Response('OK'))) : rf(u, o);
    const msg = { name: 'Meena', email: 'meena@gmail.com', topic: 'Feedback', message: 'This is a test message', to_email: 'victim@x.com' };
    assert.equal((await call('POST', '/api/contact', { ...msg, message: 'hi' })).status, 400);
    for (let i = 0; i < 5; i++) assert.equal((await call('POST', '/api/contact', msg)).status, 200);
    assert.equal((await call('POST', '/api/contact', msg)).status, 429);
    assert.equal(sent.length, 5); assert.equal(sent[0].template_params.to_email, 'caremate92@gmail.com'); assert.equal(sent[0].accessToken, 'sk');
    delete process.env.EMAILJS_PUBLIC_KEY; assert.equal((await call('GET', '/api/health')).body.email, false);
    global.fetch = rf;
    // ---- dietitian's number and card: subscribers and owner only ----
    const who = (await call('POST', '/api/register', { name: 'Trial', email: 'trial@gmail.com', password: 'secret1' })).body;
    assert.equal((await call('GET', '/api/dietitian/contact')).status, 401);
    assert.equal((await call('GET', '/api/dietitian/contact', null, who.token)).status, 403);
    store.setSubUntil(who.user.id, Date.now() + 864e5);
    const care = (await call('GET', '/api/dietitian/contact', null, who.token)).body; assert.match(care.card, /^data:image\/jpeg;base64,/); assert.ok(care.phone);
    console.log('All API checks passed');
  } catch (e) { console.error('FAILED:', e.message); process.exitCode = 1; }
  server.close(); fakeAI.close(); process.exit(process.exitCode || 0);
});
