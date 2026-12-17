'use strict';
/* Smoke test: node --no-warnings test.js  (uses an in-memory database) */
process.env.DB_PATH = ':memory:';
process.env.ADMIN_EMAIL = 'owner@example.com'; process.env.THROTTLE_MAX = '200';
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
    console.log('All API checks passed');
  } catch (e) { console.error('FAILED:', e.message); process.exitCode = 1; }
  server.close(); fakeAI.close(); process.exit(process.exitCode || 0);
});
