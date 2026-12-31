'use strict';
/*
 * CareMate backend. Zero dependencies: Node 22.5+ only.
 *   npm start   ->  http://localhost:3000   (serves the website AND the /api routes)
 *
 * API (JSON in, JSON out; send  Authorization: Bearer <token>  on protected routes; the website uses an HttpOnly cookie)
 *   POST   /api/register      { name, email, password }       -> { token, user, data }
 *   POST   /api/login         { email, password }             -> { token, user, data }
 *   POST   /api/logout                                        -> { ok }
 *   GET    /api/me                                            -> { user }
 *   GET    /api/sync                                          -> { profile, plan, log, reminders, kv }
 *   GET    /api/profile        PUT /api/profile   { ...profile answers }
 *   GET    /api/plan           PUT /api/plan      { goals: [...] }
 *   GET    /api/log?from=&to=  PUT /api/log       { log: { "YYYY-MM-DD": { water, meals, yoga, calm } } }
 *   PUT    /api/log/:day       { water, meals, yoga, calm }
 *   GET    /api/dashboard                                     -> today's goals + week/month report (server-side)
 *   GET    /api/reminders      PUT /api/reminders { reminders: [...] }
 *   PUT    /api/kv/:key        { value }
 *   GET    /api/push/key       POST /api/push/subscribe { subscription, tz }   POST /api/push/unsubscribe { endpoint }   POST /api/push/test
 *   DELETE /api/data                                          -> permanently wipes profile, plan, log, reminders and signs out every device
 *   DELETE /api/me                                            -> deletes the account
 *   POST   /api/chat          { messages: [{role,text}], context }   -> { reply, followUps, urgent }   (needs ANTHROPIC_API_KEY)
 *   GET    /api/health
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const store = require('./db');

const PORT = +process.env.PORT || 3000;
const SESSION_DAYS = +process.env.SESSION_DAYS || 30;       // renewed while the person keeps using the app
const CORS_ORIGIN = process.env.CORS_ORIGIN || '*';          // the website uses an HttpOnly cookie, which is never shared with other origins
const SITE_ROOT = path.resolve(__dirname, '..');
const MAX_BODY = 200 * 1024;
/* Owner access: set ADMIN_EMAIL (comma separated for more than one) in Render > Environment. Only these accounts can open /admin.html data. */
const ADMIN_EMAILS = String(process.env.ADMIN_EMAIL || '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean);
const isAdmin = u => !!u && ADMIN_EMAILS.includes(String(u.email).toLowerCase());

/* ---------- helpers ---------- */
class HttpError extends Error { constructor(status, message, code) { super(message); this.status = status; this.code = code; } }
const bad = (m, s = 400, code) => { throw new HttpError(s, m, code); };
const BLOCKED_MSG = 'Your account has been blocked by the CareMate admin. Please contact support if you think this is a mistake.';

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.webp': 'image/webp', '.json': 'application/json', '.mp3': 'audio/mpeg' };

function send(res, status, body, extra = {}) {
  const json = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, Object.assign({
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': CORS_ORIGIN,
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store'
  }, extra));
  res.end(json);
}

/* ---------- login cookie ----------
   The website sends "X-CareMate-Web: 1" (the owner page sends "admin"). For it, the login token lives only in an
   HttpOnly cookie that page scripts cannot read. Other sites cannot send this header, so they cannot use the cookie.
   Without the header the API works with "Authorization: Bearer <token>" as before. */
const COOKIE = 'cm_session', ADMIN_COOKIE = 'cm_admin', ADMIN_DAYS = 1;
const webMode = req => { const v = req.headers['x-caremate-web']; return v === 'admin' ? 'admin' : v ? 'site' : ''; };
function readCookie(req, name) {
  const hit = String(req.headers.cookie || '').split(';').map(x => x.trim()).find(x => x.startsWith(name + '='));
  const v = hit ? hit.slice(name.length + 1) : '';
  return /^[a-f0-9]{64}$/.test(v) ? v : '';
}
function addCookie(req, res, name, value, maxAge) {
  const secure = process.env.VERCEL || req.socket.encrypted || String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
  const line = name + '=' + value + '; Path=/api; HttpOnly; SameSite=Strict' + (secure ? '; Secure' : '') + (maxAge === undefined ? '' : '; Max-Age=' + maxAge);
  res.setHeader('Set-Cookie', [].concat(res.getHeader('Set-Cookie') || [], line));
}
const dropCookie = (req, res, name) => addCookie(req, res, name, '', 0);
/* new session: cookie for the website, token in the JSON answer for everything else */
function signIn(req, res, userId) {
  const mode = webMode(req);
  if (!mode) return { token: store.createSession(userId, SESSION_DAYS) };
  const name = mode === 'admin' ? ADMIN_COOKIE : COOKIE, days = mode === 'admin' ? ADMIN_DAYS : SESSION_DAYS;
  store.endSession(readCookie(req, name));                                    // the session this browser had before ends now
  addCookie(req, res, name, store.createSession(userId, days), mode === 'admin' ? undefined : days * 86400);
  return {};
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > MAX_BODY) { reject(new HttpError(413, 'Request too large.')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { const v = JSON.parse(Buffer.concat(chunks).toString('utf8'), (k, x) => (k === 'toString' || k === 'valueOf' || k === '__proto__') ? undefined : x); resolve(v && typeof v === 'object' ? v : {}); }
      catch (e) { reject(new HttpError(400, 'Body must be valid JSON.')); }
    });
    req.on('error', reject);
  });
}

/* brute-force guard: 10 tries per 15 minutes per IP */
const THROTTLE_MAX = +process.env.THROTTLE_MAX || 10;
const hits = new Map();
function throttle(ip) {
  const now = Date.now(), list = (hits.get(ip) || []).filter(t => now - t < 15 * 60e3);
  if (list.length >= THROTTLE_MAX) bad('Too many attempts. Please wait a few minutes and try again.', 429);
  list.push(now); hits.set(ip, list);
}
setInterval(() => { const now = Date.now(); for (const [k, v] of hits) if (!v.some(t => now - t < 15 * 60e3)) hits.delete(k); }, 10 * 60e3).unref();
/* login, register and password routes: the same limit, counted in the database (the IP is stored only as a hash) */
function authThrottle(ip) {
  if (!store.allowHit('auth:' + sha256(ip), THROTTLE_MAX, 15 * 60e3)) bad('Too many attempts. Please wait a few minutes and try again.', 429);
}

/* ---------- validation ---------- */
const gmailOk = v => typeof v === 'string' && v.length <= 254 && /^[a-z0-9._%+-]+@gmail\.com$/i.test(v);
const phoneOk = v => /^91[6-9]\d{9}$/.test(v);                    // India: 91 + 10 digits starting 6-9
const PHONE_DOMAIN = '@phone.caremate.invalid';                    // phone accounts are stored under this placeholder address
const isPhoneAcct = e => String(e || '').endsWith(PHONE_DOMAIN);
const cleanPhone = v => { const d = String(v || '').replace(/\D/g, ''); return d.length === 10 ? '91' + d : d; };
/* who is signing in: { email } (the key stored in the DB) or an error text */
function whoIs(b, register) {
  if (b.phone) { const p = cleanPhone(b.phone); return phoneOk(p) ? { key: p + PHONE_DOMAIN, phone: p } : { err: 'Enter a valid Indian mobile number: 91 followed by 10 digits.' }; }
  const e = String(b.email || '').trim().toLowerCase();
  if (register ? !(gmailOk(e) || ADMIN_EMAILS.includes(e)) : !emailOk(e)) return { err: 'Enter a valid email ending with @gmail.com.' };
  return { key: e };
}
const emailOk = v => typeof v === 'string' && v.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
const int = (v, min, max) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : 0; };
const dayOk = d => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d + 'T00:00:00Z'));
const dayNear = d => Math.abs(+d.slice(0, 4) - new Date().getFullYear()) <= 2;   // nobody can fill the database with made-up years
const cleanDay = v => ({ water: int(v && v.water, 0, 40), meals: int(v && v.meals, 0, 10), yoga: int(v && v.yoga, 0, 1), calm: int(v && v.calm, 0, 1) });
const GOALS = ['diet', 'yoga', 'meditation', 'dietitian'];

/* ---------- free trial + subscription ----------
   Every new account gets TRIAL_DAYS of full access. After that a subscription is needed. The owner (ADMIN_EMAIL) is never limited.
   Edit PLANS to change prices (rupees) and length. UPI_ID / UPI_NAME are only shown next to the scanner on the payment screen. */
const push = require('./push');
const DAY = 864e5, TRIAL_DAYS = +process.env.TRIAL_DAYS || 3;
const PLANS = {
  monthly:   { label: 'Monthly',   days: 30,  price: 199  },
  quarterly: { label: '3 months',  days: 90,  price: 499  },
  yearly:    { label: 'Yearly',    days: 365, price: 1499 }
};
/* -> { state: 'admin' | 'trial' | 'active' | 'expired', daysLeft, endsAt } */
function access(u, now = Date.now()) {
  if (isAdmin(u)) return { state: 'admin', daysLeft: null, endsAt: null };
  const trialEnds = (u.trial_start || now) + TRIAL_DAYS * DAY, subEnds = u.sub_until || 0;
  if (subEnds > now) return { state: 'active', daysLeft: Math.ceil((subEnds - now) / DAY), endsAt: subEnds };
  if (trialEnds > now) return { state: 'trial', daysLeft: Math.ceil((trialEnds - now) / DAY), endsAt: trialEnds };
  return { state: 'expired', daysLeft: 0, endsAt: Math.max(trialEnds, subEnds) };
}
const publicUser = u => ({ id: u.id, name: u.name, email: isPhoneAcct(u.email) ? '' : u.email, phone: isPhoneAcct(u.email) ? u.email.slice(0, 12) : '', admin: isAdmin(u), access: access(u) });
function snapshot(id) {
  return { profile: store.getProfile(id), plan: store.getPlan(id), log: store.getLog(id), reminders: store.getReminders(id), kv: store.getKv(id) };
}

const withStatus = r => { const a = access({ email: r.email, trial_start: r.trialStart, sub_until: r.subUntil }); return Object.assign({}, r, { status: r.blocked ? 'blocked' : a.state, daysLeft: a.daysLeft, accessEnds: a.endsAt }); };

/* ---------- dashboard maths (same rules as the website) ---------- */
const dkey = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
function dashboard(id, tzOffsetMin) {
  const profile = store.getProfile(id) || {}, goals = (profile.goals && profile.goals.length) ? profile.goals : (store.getPlan(id) || {}).goals || [];
  const water = Math.min(20, Math.max(1, parseInt(profile.waterGoal, 10) || 8));
  const defs = [{ id: 'water', target: water }];
  if (goals.includes('diet')) defs.push({ id: 'meals', target: 5 });
  if (goals.includes('yoga')) defs.push({ id: 'yoga', target: 1 });
  if (goals.includes('meditation')) defs.push({ id: 'calm', target: 1 });
  const log = store.getLog(id);
  const now = new Date(Date.now() - (Number.isFinite(tzOffsetMin) ? tzOffsetMin : 0) * 60e3);    // client's local "today"
  const today = new Date(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()), tk = dkey(today);
  const used = k => log[k] && Object.values(log[k]).some(v => v > 0);
  const first = Object.keys(log).filter(used).sort()[0] || tk;
  const pctOf = k => (k < first || k > tk) ? null : defs.reduce((s, d) => s + Math.min(1, ((log[k] || {})[d.id] || 0) / d.target), 0) / defs.length;
  let streak = 0, d = today; if (pctOf(dkey(d)) !== 1) d = addDays(d, -1);
  while (pctOf(dkey(d)) === 1) { streak++; d = addDays(d, -1); }
  let best = 0, run = 0;
  for (let c = new Date(first + 'T00:00:00'); dkey(c) <= tk; c = addDays(c, 1)) { if (pctOf(dkey(c)) === 1) { run++; best = Math.max(best, run); } else run = 0; }
  const range = n => Array.from({ length: n }, (_, i) => { const k = dkey(addDays(today, i - (n - 1))); const p = pctOf(k); return { day: k, percent: p === null ? null : Math.round(p * 100), water: (log[k] || {}).water || 0 }; });
  const sum = arr => { const t = arr.filter(x => x.percent !== null); return { averagePercent: t.length ? Math.round(t.reduce((s, x) => s + x.percent, 0) / t.length) : 0, perfectDays: t.filter(x => x.percent === 100).length, trackedDays: t.length, glassesOfWater: arr.reduce((s, x) => s + x.water, 0) }; };
  const week = range(7), month = range(30), t = log[tk] || {};
  return {
    today: { day: tk, percent: Math.round((pctOf(tk) || 0) * 100), goals: defs.map(g => ({ id: g.id, done: t[g.id] || 0, target: g.target })) },
    streak, bestStreak: best, week: { days: week, ...sum(week) }, month: { days: month, ...sum(month) }
  };
}


/* ---------- AI chat (optional: needs ANTHROPIC_API_KEY, otherwise the website uses its built-in answers) ---------- */
const CHAT_MODEL = process.env.CHAT_MODEL || 'claude-sonnet-5-5';
const aiBase = () => (process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com').replace(/\/+$/, '');
const EMERGENCY = /chest pain|cannot breathe|can'?t breathe|trouble breathing|difficulty breathing|short(ness)? of breath|heart attack|stroke|face (is )?drooping|suicid|kill myself|end my life|want to die|self[- ]?harm|overdose|unconscious|not waking|seizure|fit(s)? now|severe bleeding|heavy bleeding|poison|swallowed (a )?(battery|poison|chemical)/i;
const EMERGENCY_REPLY = 'This could be serious. Please call 112 or 108 now, or go to the nearest hospital or ask someone nearby to take you. I cannot assess emergencies, and getting help right away matters most. If you are thinking of harming yourself, please call a helpline or tell someone you trust straight away.';
const SYSTEM_PROMPT = `You are the CareMate helper, a friendly wellness guide inside an Indian health and wellness web app (diet, yoga, meditation, water, daily habits).
Rules you always follow:
- Give general wellness and lifestyle information only. Never diagnose, never say the user has or does not have a condition, and never interpret test results as a verdict.
- Never recommend, change or stop a medicine or supplement dose. For medicines, supplements, tests or treatment questions, say to ask their doctor or pharmacist.
- For anything that could be an emergency (chest pain, trouble breathing, stroke signs, heavy bleeding, fainting, seizures, thoughts of self-harm, pregnancy danger signs, a very unwell child), tell them to call 112 or 108 or go to the nearest hospital now.
- Use simple, warm language and Indian food examples. Keep replies under 120 words.
- When one short question would help you personalise the answer (for example food preference, how long the problem has lasted, activity level), ask just one, unless the user already told you.
- If asked who made, developed or owns CareMate, answer: CareMate was developed by Janhavi Lunge and her team.
- If the question is not about health or wellness, kindly steer back to wellness topics.
- Reply ONLY as JSON, no other text: {"reply":"...","follow_ups":["..."]} with 0 to 3 follow_ups. Each follow-up is under 8 words and is something the user could tap to say next.`;

function chatThrottle(uid) {                                    // per user: max 30 messages an hour (the AI costs money)
  if (!store.allowHit('chat:' + uid, 30, 3600e3)) bad('You have reached the hourly chat limit. Please try again a little later.', 429);
}
const clip = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);

async function chat(uid, body) {
  const msgs = (Array.isArray(body.messages) ? body.messages : []).slice(-10)
    .map(m => ({ role: m && m.role === 'assistant' ? 'assistant' : 'user', content: clip(m && m.text, 600) })).filter(m => m.content);
  if (!msgs.length || msgs[msgs.length - 1].role !== 'user') bad('Please type a question.');
  const last = msgs[msgs.length - 1].content;
  if (EMERGENCY.test(last)) return { reply: EMERGENCY_REPLY, followUps: [], urgent: true };
  if (!process.env.ANTHROPIC_API_KEY) bad('AI chat is not set up on this server.', 503);
  chatThrottle(uid);

  const c = body.context && typeof body.context === 'object' ? body.context : {};
  const ctx = `User context (may be incomplete): health focus: ${clip(c.condition, 60) || 'not given'}; food preference: ${clip(c.food, 20) || 'not given'}; age group: ${clip(c.ageGroup, 20) || 'not given'}.`;
  let res;
  try {
    res = await fetch(aiBase() + '/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: CHAT_MODEL, max_tokens: 500, system: SYSTEM_PROMPT + '\n' + ctx, messages: msgs }),
      signal: AbortSignal.timeout(20000)
    });
  } catch (e) { bad('The assistant is not reachable right now.', 502); }
  if (!res.ok) bad('The assistant is not available right now.', 502);
  const data = await res.json().catch(() => ({}));
  const text = ((data.content || []).find(b => b.type === 'text') || {}).text || '';
  let out; try { out = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)); } catch (e) { out = { reply: text }; }
  const reply = clip(out.reply, 1200);
  if (!reply) bad('The assistant did not answer. Please try again.', 502);
  const followUps = (Array.isArray(out.follow_ups) ? out.follow_ups : []).map(x => clip(x, 60)).filter(Boolean).slice(0, 3);
  return { reply, followUps, urgent: EMERGENCY.test(reply) && /112|108/.test(reply) };
}


/* ---------- password reset (6-digit code sent by email) ----------
   All email goes through EmailJS from the server, so no EmailJS key is ever sent to the browser. Set in Vercel > Environment Variables:
     EMAILJS_PUBLIC_KEY, EMAILJS_PRIVATE_KEY, EMAILJS_SERVICE_ID, EMAILJS_TEMPLATE_ID
   Optional: EMAILJS_RESET_TEMPLATE_ID (a separate template for reset codes), EMAILJS_ASK_TEMPLATE_ID, CONTACT_EMAIL, DIETITIAN_EMAIL.
   The template's "To Email" must be {{to_email}}. It can also use {{to_name}}, {{code}}, {{minutes}}, {{subject}} and {{message}}. */
const crypto = require('node:crypto');
/* password reset codes are kept in the database, so they still work when the next request reaches another server */
const resets = {                                            // email -> { hash, exp, tries }
  /* counts one try and returns the code record, in a single SQL step */
  attempt: email => { const r = store.rawDb.prepare("UPDATE app_kv SET value = json_set(value, '$.tries', json_extract(value, '$.tries') + 1) WHERE key = ? RETURNING value").all('reset:' + email)[0]; return r && JSON.parse(r.value); },
  /* true only for the one request that really removed the code, so a code works once */
  use: email => Number(store.rawDb.prepare('DELETE FROM app_kv WHERE key = ?').run('reset:' + email).changes) === 1,
  set: (email, v) => store.rawDb.prepare('INSERT INTO app_kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run('reset:' + email, JSON.stringify(v)),
  delete: email => store.rawDb.prepare('DELETE FROM app_kv WHERE key = ?').run('reset:' + email)
};
const RESET_MIN = 15;
const CODES_PER_HOUR = 5;                                                     // per email, however many devices ask
const FORGOT_MS = process.env.FORGOT_MS === undefined ? 2500 : +process.env.FORGOT_MS;   // answer after the same time either way
const sha256 = x => crypto.createHash('sha256').update(x).digest('hex');
const mailReady = () => !!(process.env.EMAILJS_PUBLIC_KEY && process.env.EMAILJS_SERVICE_ID && (process.env.EMAILJS_TEMPLATE_ID || process.env.EMAILJS_RESET_TEMPLATE_ID));
async function sendMail(what, template, params) {
  const e = process.env;
  if (!mailReady()) { console.log('[CareMate] Email is not set up: add EMAILJS_PUBLIC_KEY, EMAILJS_SERVICE_ID and EMAILJS_TEMPLATE_ID.'); throw new Error('email not set up'); }
  const payload = { service_id: e.EMAILJS_SERVICE_ID, template_id: template || e.EMAILJS_TEMPLATE_ID || e.EMAILJS_RESET_TEMPLATE_ID, user_id: e.EMAILJS_PUBLIC_KEY, template_params: params };
  if (e.EMAILJS_PRIVATE_KEY) payload.accessToken = e.EMAILJS_PRIVATE_KEY;
  const r = await fetch('https://api.emailjs.com/api/v1.0/email/send', { method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(15000), body: JSON.stringify(payload) });
  if (!r.ok) { console.log('[CareMate] EmailJS refused the ' + what + ' email: ' + r.status + ' ' + (await r.text().catch(() => ''))); throw new Error('EmailJS ' + r.status); }
}
async function sendResetEmail(user, code) {
  const text = 'Your CareMate password reset code is ' + code + '. It works for ' + RESET_MIN + ' minutes. If you did not ask for this, you can ignore this email.';
  await sendMail('reset', process.env.EMAILJS_RESET_TEMPLATE_ID, { to_email: user.email, to_name: user.name, code, minutes: RESET_MIN,
    from_name: 'CareMate', name: 'CareMate', user_name: 'CareMate', topic: 'Password reset', title: 'Password reset',
    subject: 'Your CareMate password reset code', message: text });
}

/* "Ask our dietitian": the question is emailed to her */
async function sendAskEmail(user, who, focus, question) {
  const e = process.env, to = e.DIETITIAN_EMAIL || 'caremate92@gmail.com';
  const contact = isPhoneAcct(user.email) ? 'Phone: +' + user.email.slice(0, 12) : 'Email: ' + user.email;
  const text = 'New question from a CareMate user\n\nName: ' + who + '\n' + contact + '\nFocus area: ' + focus + '\n\n' + question;
  await sendMail('dietitian', e.EMAILJS_ASK_TEMPLATE_ID, { to_email: to, to_name: 'Dhanashree', reply_to: isPhoneAcct(user.email) ? to : user.email, from_name: who, name: who, user_name: who, email: isPhoneAcct(user.email) ? '' : user.email,
    topic: 'Question from CareMate', title: 'Question from CareMate', subject: 'Question from CareMate: ' + who, message: text });
}

/* Subscribers and the owner may always ask; a free-trial user gets FREE_QUESTIONS (set it to 0 to switch this off). */
const FREE_QUESTIONS = process.env.FREE_QUESTIONS === undefined ? 1 : +process.env.FREE_QUESTIONS;
function mayAsk(u) {
  const s = access(u).state;
  return s === 'active' || s === 'admin' || (s === 'trial' && store.userQuestions(u.id).length < FREE_QUESTIONS);
}

/* Razorpay (optional): set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET to switch plans on automatically after payment. */
const rzpKey = () => process.env.RAZORPAY_KEY_SECRET ? process.env.RAZORPAY_KEY_ID || '' : '';
async function razorpay(pathname, body) {
  const auth = Buffer.from(process.env.RAZORPAY_KEY_ID + ':' + process.env.RAZORPAY_KEY_SECRET).toString('base64');
  const r = await fetch('https://api.razorpay.com/v1' + pathname, { method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(15000),
    headers: { authorization: 'Basic ' + auth, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  if (!r.ok) throw new Error('Razorpay ' + r.status);
  return r.json();
}

const DUMMY = (() => { const salt = '00'.repeat(16); return { salt, hash: store.hasArgon ? 'argon2id$m=19456,t=2,p=1$' + '0'.repeat(64) : '0'.repeat(128) }; })();
store.capSessions(SESSION_DAYS);                              // older 365-day sessions now end within SESSION_DAYS

/* ---------- routes ---------- */
async function api(req, res, url) {
  const route = req.method + ' ' + url.pathname.replace(/\/+$/, '');
  const ip = (process.env.VERCEL && String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.socket.remoteAddress || 'x';
  const header = req.headers.authorization || '', mode = webMode(req);
  const bearer = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  const adminCookie = mode === 'admin' ? readCookie(req, ADMIN_COOKIE) : '';
  const cookie = mode ? adminCookie || readCookie(req, COOKIE) : '';
  const token = bearer || cookie;
  const authed = () => {
    const u = store.userFromToken(token) || bad('Please log in again.', 401);
    /* keep people who use the app signed in: push the expiry forward once half of it has passed */
    if (!bearer && !adminCookie && store.sessionExpiry(token) - Date.now() < SESSION_DAYS * DAY / 2) {
      store.setSessionExpiry(token, Date.now() + SESSION_DAYS * DAY);
      addCookie(req, res, COOKIE, token, SESSION_DAYS * 86400);
    }
    if (u.blocked && !isAdmin(u)) bad(BLOCKED_MSG, 403, 'blocked');          // a blocked user is stopped on every request, even with an old session
    return u;
  };

  if (route === 'GET /api/health') return send(res, 200, { ok: true, passwords: store.hasArgon ? 'argon2id' : 'scrypt', email: mailReady() });

  /* one time, for people already logged in: move the token from the old browser storage into the cookie */
  if (route === 'POST /api/session') {
    if (mode !== 'site' || !bearer || !store.userFromToken(bearer)) bad('Please log in again.', 401);
    store.setSessionExpiry(bearer, Date.now() + SESSION_DAYS * DAY);
    addCookie(req, res, COOKIE, bearer, SESSION_DAYS * 86400);
    return send(res, 200, { ok: true });
  }

  if (route === 'POST /api/register') {
    authThrottle(ip);
    const b = await readJson(req), name = String(b.name || '').trim(), pw = String(b.password || '');
    const who = whoIs(b, true), email = who.key;
    if (name.length < 2 || name.length > 80) bad('Please enter your name.');
    if (who.err) bad(who.err);
    /* a stranger must not be able to create the owner account. Create it with ADMIN_RESET_PASSWORD (see README). */
    if (ADMIN_EMAILS.includes(email) && process.env.ADMIN_SIGNUP !== '1' && !store.findByEmail(email)) bad('This email cannot be used to register.', 403, 'owner_email');
    if (pw.length < 6 || pw.length > 128) bad('Password must be at least 6 characters.');
    if (store.findByEmail(email)) bad('An account with this ' + (who.phone ? 'phone number' : 'email') + ' already exists. Try logging in.', 409);
    const id = store.createUser(name, email, pw);
    return send(res, 201, Object.assign(signIn(req, res, id), { user: publicUser(store.findById(id)), data: snapshot(id) }));
  }

  if (route === 'POST /api/login') {
    authThrottle(ip);
    const b = await readJson(req), pw = String(b.password || '');
    const who = whoIs(b, false);
    const u = !who.err && pw ? store.findByEmail(who.key) : null;
    if (!u && pw) store.verifyPassword(pw, DUMMY.salt, DUMMY.hash);            // unknown accounts take as long as wrong passwords
    if (!u || !store.verifyPassword(pw, u.salt, u.password_hash)) bad('Incorrect ' + (b.phone ? 'phone number' : 'email') + ' or password.', 401);
    if (u.blocked && !isAdmin(u)) bad(BLOCKED_MSG, 403, 'blocked');
    if (store.needsRehash(u.password_hash)) store.upgradeHash(u.id, pw);      // old scrypt hash -> Argon2id
    store.touchLogin(u.id);
    return send(res, 200, Object.assign(signIn(req, res, u.id), { user: publicUser(store.findById(u.id)), data: snapshot(u.id) }));
  }

  if (route === 'POST /api/ask') {
    const u = authed(); throttle(ip);
    if (!mayAsk(u)) bad('Please take a subscription to contact the dietitian.', 403, 'subscribe_first');
    const b = await readJson(req), q = String(b.question || '').trim().slice(0, 500), who = String(b.name || u.name || 'CareMate user').trim().slice(0, 80), focus = String(b.focus || 'general wellness').slice(0, 60);
    if (q.length < 5) bad('Please type your question first.');
    if (!store.allowHit('ask:' + u.id, 10, 3600e3)) bad('Too many messages. Please try again in an hour.', 429);
    try { await sendAskEmail(u, who, focus, q); } catch (e) { bad('We could not send your message right now. Please try again in a few minutes.', 502); }
    store.addQuestion(u.id, q, focus);
    return send(res, 200, { ok: true });
  }

  if (route === 'GET /api/questions') {
    const u = authed();
    return send(res, 200, { list: store.userQuestions(u.id), canAsk: mayAsk(u), trial: access(u).state === 'trial' });
  }

  /* Contact form on the home page. Anyone may use it, so it is strictly limited. The receiver is fixed here. */
  if (route === 'POST /api/contact') {
    const b = await readJson(req), line = (v, n) => clip(v, n);
    const name = line(b.name, 80), email = line(b.email, 254), topic = line(b.topic, 60) || 'General question', message = String(b.message || '').trim().slice(0, 2000);
    if (b.website) return send(res, 200, { ok: true });                        // hidden spam trap
    if (name.length < 2 || !emailOk(email) || message.length < 10) bad('Please fill in your name, email and a message of at least 10 characters.');
    if (!store.allowHit('contact:' + sha256(ip), 5, 3600e3) || !store.allowHit('contact:all', 100, 864e5)) bad('Too many messages. Please try again later.', 429);
    try {
      await sendMail('contact', '', { from_name: name, name, user_name: name, from_email: email, email, user_email: email, reply_to: email,
        topic, title: topic, subject: 'CareMate contact: ' + topic, message, to_email: process.env.CONTACT_EMAIL || 'caremate92@gmail.com', to_name: 'CareMate Team' });
    } catch (e) { bad('We could not send your message right now. Please try again, or email us at caremate92@gmail.com.', 502); }
    return send(res, 200, { ok: true });
  }

  if (route === 'POST /api/forgot') {
    authThrottle(ip);
    const b = await readJson(req), email = String(b.email || '').trim().toLowerCase();
    if (!emailOk(email) || isPhoneAcct(email)) bad('Password reset works with a Gmail account. Phone-number accounts cannot receive reset emails yet.');
    const started = Date.now(), u = store.findByEmail(email);
    /* The answer is the same whether or not the account exists. Problems are written to the server log only. */
    if (u && store.allowHit('code:' + sha256(email), CODES_PER_HOUR, 3600e3)) {
      const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
      resets.set(email, { hash: sha256(email + ':' + code), exp: Date.now() + RESET_MIN * 60e3, tries: 0 });
      try { await sendResetEmail(u, code); }
      catch (e) { resets.use(email); console.log('[CareMate] Reset email not sent: ' + e.message); }
    }
    await new Promise(done => setTimeout(done, Math.max(0, FORGOT_MS - (Date.now() - started))));
    return send(res, 200, { ok: true });
  }

  if (route === 'POST /api/reset') {
    authThrottle(ip);
    const b = await readJson(req), email = String(b.email || '').trim().toLowerCase(), code = String(b.code || '').trim(), pw = String(b.password || '');
    if (pw.length < 6 || pw.length > 128) bad('Password must be at least 6 characters.');
    const r = resets.attempt(email), u = r && store.findByEmail(email);
    if (!r || !u || r.exp < Date.now()) { resets.use(email); bad('That code has expired. Please ask for a new one.', 400); }
    if (r.tries > 5) { resets.use(email); bad('Too many wrong codes. Please ask for a new one.', 429); }
    const a = Buffer.from(sha256(email + ':' + code)), c = Buffer.from(r.hash);
    if (a.length !== c.length || !crypto.timingSafeEqual(a, c)) bad('That code is not correct.', 400);
    if (!resets.use(email)) bad('That code has expired. Please ask for a new one.', 400);
    store.setPassword(u.id, pw);
    dropCookie(req, res, COOKIE);
    return send(res, 200, { ok: true });
  }

  /* Vercel has no always-running timer: a free cron service calls this every minute to send phone reminders */
  if (route === 'GET /api/cron/push') {
    /* better: send the header "Authorization: Bearer CRON_SECRET", so the secret does not appear in request logs */
    const want = process.env.CRON_SECRET, got = bearer || url.searchParams.get('key') || '';
    if (!want || !crypto.timingSafeEqual(Buffer.from(sha256(got)), Buffer.from(sha256(want)))) bad('Not allowed.', 403);
    await push.tick(remindable);
    return send(res, 200, { ok: true });
  }

  if (route === 'POST /api/logout') {
    const b = await readJson(req);
    store.endSession(bearer);
    if (mode === 'site' || (mode === 'admin' && (b.all || !adminCookie))) { store.endSession(readCookie(req, COOKIE)); dropCookie(req, res, COOKIE); }
    if (mode === 'admin' || b.all) { store.endSession(readCookie(req, ADMIN_COOKIE)); dropCookie(req, res, ADMIN_COOKIE); }
    return send(res, 200, { ok: true });
  }

  /* everything below needs a valid token */
  if (!url.pathname.startsWith('/api/')) bad('Not found.', 404);
  if (req.method === 'OPTIONS') return send(res, 204, '');
  const user = authed(), uid = user.id;

  /* ----- subscription gate: after the trial, only account / payment routes work until a subscription is active ----- */
  const OPEN_WHEN_EXPIRED = ['GET /api/me', 'POST /api/change-password', 'GET /api/subscription', 'POST /api/subscription/claim', 'POST /api/subscription/order', 'POST /api/subscription/verify', 'GET /api/questions', 'DELETE /api/data', 'DELETE /api/me'];
  if (!url.pathname.startsWith('/api/admin/') && access(user).state === 'expired' && !OPEN_WHEN_EXPIRED.includes(route))
    bad('Your free trial has ended. Please subscribe to continue.', 402, 'subscription_required');

  /* ----- owner view: every other route only ever returns the logged-in user's OWN data ----- */
  if (url.pathname.startsWith('/api/admin/')) {
    if (!isAdmin(user)) bad('Not found.', 404);                      // 404 so normal users cannot even tell it exists
    if (route === 'GET /api/admin/users') return send(res, 200, { users: store.adminList().map(withStatus), trialDays: TRIAL_DAYS, plans: PLANS });
    if (route === 'GET /api/admin/payments') return send(res, 200, { payments: store.allPayments() });
    const pay = url.pathname.match(/^\/api\/admin\/payments\/(\d{1,12})$/);
    if (req.method === 'POST' && pay) {
      const b = await readJson(req), p = store.getPayment(+pay[1]); if (!p) bad('Payment not found.', 404);
      if (!['approve', 'reject'].includes(b.action)) bad('action must be approve or reject.');
      if (!store.decidePayment(p.id, b.action === 'approve' ? 'approved' : 'rejected')) bad('This payment was already handled.', 409);
      if (b.action === 'approve') { const t = store.findById(p.user_id); store.setSubUntil(t.id, Math.max(Date.now(), t.sub_until || 0) + p.days * DAY); }
      return send(res, 200, { ok: true });
    }
    const act = url.pathname.match(/^\/api\/admin\/users\/(\d{1,12})\/(block|subscription)$/);
    if (req.method === 'POST' && act) {
      const t = store.findById(+act[1]); if (!t) bad('User not found.', 404);
      const b = await readJson(req);
      if (act[2] === 'block') {
        if (isAdmin(t)) bad('The owner account cannot be blocked.', 400);
        store.setBlocked(t.id, !!b.blocked);
        return send(res, 200, { ok: true, blocked: !!b.blocked });
      }
      const days = Math.round(Number(b.days));                                   // grant (or remove with 0) access by hand, e.g. after cash payment
      if (!Number.isFinite(days) || days < 0 || days > 3650) bad('Days must be between 0 and 3650.');
      store.setSubUntil(t.id, days === 0 ? 0 : Math.max(Date.now(), t.sub_until || 0) + days * DAY);
      return send(res, 200, { ok: true, access: access(store.findById(t.id)) });
    }
    const one = url.pathname.match(/^\/api\/admin\/users\/(\d{1,12})$/);
    if (req.method === 'GET' && one) {
      const target = store.findById(+one[1]); if (!target) bad('User not found.', 404);
      const log = store.getLog(target.id), days = Object.keys(log).sort().slice(-30);
      return send(res, 200, { user: { id: target.id, name: target.name, email: isPhoneAcct(target.email) ? '' : target.email, phone: isPhoneAcct(target.email) ? target.email.slice(0, 12) : '', createdAt: target.created_at, blocked: !!target.blocked, access: access(target) }, payments: store.userPayments(target.id),
        profile: store.getProfile(target.id), plan: store.getPlan(target.id), recentLog: Object.fromEntries(days.map(k => [k, log[k]])) });
    }
    bad('Not found.', 404);
  }

  if (route === 'POST /api/change-password') {
    authThrottle(ip);
    const b = await readJson(req), cur = String(b.current || ''), pw = String(b.password || '');
    const full = store.findByEmail(user.email);
    if (!full || !store.verifyPassword(cur, full.salt, full.password_hash)) bad('Your current password is not correct.', 401);
    if (pw.length < 6 || pw.length > 128) bad('New password must be at least 6 characters.');
    if (pw === cur) bad('Please choose a password different from the current one.');
    store.setPassword(uid, pw, token);
    return send(res, 200, { ok: true });
  }

  if (route === 'GET /api/dietitian/contact') {                  // phone, WhatsApp, email and visiting card
    if (!['active', 'admin'].includes(access(user).state)) bad('Please take a subscription to contact the dietitian.', 403, 'subscribe_first');
    return send(res, 200, require('./dietitian'));
  }
  if (route === 'GET /api/me') return send(res, 200, { user: publicUser(user) });
  if (route === 'GET /api/subscription') return send(res, 200, { access: access(user), plans: PLANS, trialDays: TRIAL_DAYS, razorpayKey: rzpKey(), payments: store.userPayments(uid),
    pay: { upiId: process.env.UPI_ID || '9561101480@ybl', payee: process.env.UPI_NAME || 'CareMate' } });
  if (route === 'POST /api/subscription/order') {
    throttle(ip);
    const b = await readJson(req), plan = Object.hasOwn(PLANS, b.plan) ? PLANS[b.plan] : null;
    if (!rzpKey()) bad('Online payment is not set up yet.', 503);
    if (!plan) bad('Please choose a plan.');
    let order;
    try { order = await razorpay('/orders', { amount: plan.price * 100, currency: 'INR', notes: { user: String(uid), plan: b.plan } }); }
    catch (e) { console.log('[CareMate] ' + e.message); bad('Online payment is not available right now. Please use the scanner.', 502); }
    return send(res, 201, { orderId: order.id, amount: order.amount });
  }
  if (route === 'POST /api/subscription/verify') {
    throttle(ip);
    const b = await readJson(req), oid = String(b.razorpay_order_id || ''), pid = String(b.razorpay_payment_id || '');
    if (!rzpKey() || !/^order_\w+$/.test(oid) || !/^pay_\w+$/.test(pid)) bad('Payment could not be verified.');
    const want = crypto.createHmac('sha256', process.env.RAZORPAY_KEY_SECRET).update(oid + '|' + pid).digest('hex');
    if (!crypto.timingSafeEqual(Buffer.from(sha256(want)), Buffer.from(sha256(String(b.razorpay_signature || ''))))) bad('Payment could not be verified.');
    let order;
    try { order = await razorpay('/orders/' + oid); } catch (e) { bad('We could not confirm the payment yet. Please contact CareMate with payment ID ' + pid + '.', 502); }
    const plan = order.notes && PLANS[order.notes.plan];
    if (order.status !== 'paid' || !plan || order.notes.user !== String(uid) || order.amount !== plan.price * 100) bad('We could not confirm the payment yet. Please contact CareMate with payment ID ' + pid + '.');
    if (!store.hasPaymentRef(pid) && store.allowHit('rzp:' + pid, 1, 864e5)) {   // the same payment can never be counted twice
      store.decidePayment(store.addPayment(uid, order.notes.plan, plan.price, plan.days, pid), 'approved');
      store.setSubUntil(uid, Math.max(Date.now(), store.findById(uid).sub_until || 0) + plan.days * DAY);
    }
    return send(res, 200, { ok: true });
  }
  if (route === 'POST /api/subscription/claim') {
    throttle(ip);
    const b = await readJson(req), plan = Object.hasOwn(PLANS, b.plan) ? PLANS[b.plan] : null, ref = String(b.reference || '').trim();
    if (!plan) bad('Please choose a plan.');
    if (!/^[A-Za-z0-9-]{6,30}$/.test(ref)) bad('Enter the payment reference (UTR / transaction ID) shown in your payment app, 6 to 30 letters or digits.');
    if (store.hasPendingPayment(uid)) bad('You already have a payment waiting for approval. We will activate it soon.', 409);
    if (store.refInUse(ref)) bad('This payment reference was already used. Please check it, or contact CareMate.', 409);
    store.addPayment(uid, b.plan, plan.price, plan.days, ref);
    return send(res, 201, { ok: true });
  }
  if (route === 'GET /api/sync') return send(res, 200, snapshot(uid));

  if (route === 'GET /api/profile') return send(res, 200, { profile: store.getProfile(uid) });
  if (route === 'PUT /api/profile') {
    const b = await readJson(req);
    if (Array.isArray(b)) bad('Profile must be an object.');
    if (JSON.stringify(b).length > 20000) bad('Profile is too long.', 413);
    store.setProfile(uid, b);
    if (Array.isArray(b.goals)) store.setPlan(uid, b.goals.filter(g => GOALS.includes(g)));
    return send(res, 200, { ok: true });
  }

  if (route === 'GET /api/plan') return send(res, 200, { plan: store.getPlan(uid) });
  if (route === 'PUT /api/plan') {
    const b = await readJson(req);
    if (!Array.isArray(b.goals)) bad('goals must be a list.');
    store.setPlan(uid, b.goals.filter(g => GOALS.includes(g)));
    return send(res, 200, { ok: true });
  }

  if (route === 'GET /api/log') {
    const from = url.searchParams.get('from') || undefined, to = url.searchParams.get('to') || undefined;
    if ((from && !dayOk(from)) || (to && !dayOk(to))) bad('from/to must look like 2026-11-24.');
    return send(res, 200, { log: store.getLog(uid, from, to) });
  }
  if (route === 'PUT /api/log') {
    const b = await readJson(req), entries = Object.entries(b.log || {});
    if (entries.length > 400) bad('Too many days in one request.');
    const days = entries.filter(([d]) => dayOk(d) && dayNear(d)).map(([d, v]) => [d, cleanDay(v)]);
    store.setDays(uid, days);
    return send(res, 200, { ok: true, saved: days.length });
  }
  const one = req.method === 'PUT' && url.pathname.match(/^\/api\/log\/(\d{4}-\d{2}-\d{2})$/);
  if (one) {
    if (!dayOk(one[1]) || !dayNear(one[1])) bad('Invalid date.');
    const v = cleanDay(await readJson(req)); store.setDays(uid, [[one[1], v]]);
    return send(res, 200, { ok: true, day: one[1], entry: v });
  }

  if (route === 'POST /api/chat') return send(res, 200, await chat(uid, await readJson(req)));

  if (route === 'GET /api/dashboard') return send(res, 200, dashboard(uid, parseInt(url.searchParams.get('tz'), 10)));

  if (route === 'GET /api/reminders') return send(res, 200, { reminders: store.getReminders(uid) });
  if (route === 'PUT /api/reminders') {
    const b = await readJson(req);
    if (!Array.isArray(b.reminders) || b.reminders.length > 100 || JSON.stringify(b.reminders).length > 20000) bad('reminders must be a list of up to 100.');
    store.setReminders(uid, b.reminders);
    return send(res, 200, { ok: true });
  }

  /* ----- reminders when the app is closed (Web Push) ----- */
  if (route === 'GET /api/push/key') return send(res, 200, { key: push.vapid().publicKey });
  if (route === 'POST /api/push/subscribe') {
    const b = await readJson(req);
    if (!push.validSub(b.subscription)) bad('This device could not be registered for background reminders.');
    push.save(uid, b.subscription, b.tz);
    store.trimPushSubs(uid);                                                  // at most 10 devices per person
    return send(res, 200, { ok: true });
  }
  if (route === 'POST /api/push/unsubscribe') { const b = await readJson(req); if (typeof b.endpoint === 'string') push.remove(uid, b.endpoint); return send(res, 200, { ok: true }); }
  if (route === 'POST /api/push/test') {
    const subs = push.subsOf(uid); if (!subs.length) bad('Turn on background reminders on this device first.');
    const codes = await Promise.all(subs.map(s => push.sendTo(s, { title: 'CareMate', body: 'Background reminders are working. You will be reminded even when CareMate is closed.', tag: 'caremate-test', url: 'profile.html' })));
    return send(res, 200, { ok: codes.some(c => c >= 200 && c < 300), sent: codes.length });
  }

  const kv = req.method === 'PUT' && url.pathname.match(/^\/api\/kv\/([A-Za-z0-9_-]{1,40})$/);
  if (kv) { const b = await readJson(req); if (store.kvFull(uid, kv[1])) bad('Too much saved data.', 413); store.setKv(uid, kv[1], String(b.value ?? '').slice(0, 2000)); return send(res, 200, { ok: true }); }

  if (route === 'DELETE /api/data') { store.wipeData(uid); store.endAllSessions(uid); if (mode) dropCookie(req, res, COOKIE); return send(res, 200, { ok: true }); }   // permanent: data gone, every device signed out
  if (route === 'DELETE /api/me') { store.deleteUser(uid); if (mode) dropCookie(req, res, COOKIE); return send(res, 200, { ok: true }); }

  bad('Not found.', 404);
}

/* ---------- static website (so http://localhost:3000 just works) ----------
   Speed: files are compressed (brotli/gzip, kept in memory) and cached by the browser, so the site opens fast on slow mobile data. */
const zlib = require('node:zlib');
const COMPRESSIBLE = new Set(['.html', '.css', '.js', '.svg', '.json']);
const LONG_CACHE = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.mp3']);
const fileCache = new Map();          // path -> { mtime, size, raw, br, gz, etag }

function serveStatic(req, res, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'Method not allowed.' });
  let rel; try { rel = decodeURIComponent(url.pathname); } catch (e) { return send(res, 400, { error: 'Bad path.' }); }
  if (rel.includes('\0')) return send(res, 400, { error: 'Bad path.' });
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.resolve(SITE_ROOT, '.' + rel);
  const inside = file.startsWith(SITE_ROOT + path.sep);
  const hidden = path.relative(SITE_ROOT, file).split(path.sep).some(p => p.startsWith('.') || p === 'backend' || p === 'node_modules');
  const ext = path.extname(file).toLowerCase(), type = MIME[ext];
  if (!inside || hidden || !type) return send(res, 404, { error: 'Not found.' });
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, { error: 'Not found.' });
    let c = fileCache.get(file);
    const fresh = c && c.mtime === st.mtimeMs && c.size === st.size;
    const headers = {
      'Content-Type': type, 'Vary': 'Accept-Encoding', 'X-Frame-Options': 'SAMEORIGIN', 'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Cache-Control': LONG_CACHE.has(ext) ? 'public, max-age=604800, stale-while-revalidate=86400' : 'no-cache'
    };
    const finish = entry => {
      headers.ETag = entry.etag;
      if (req.headers['if-none-match'] === entry.etag) return send(res, 304, '', headers);
      const ae = String(req.headers['accept-encoding'] || '');
      let body = entry.raw;
      if (COMPRESSIBLE.has(ext)) { if (/\bbr\b/.test(ae)) { body = entry.br; headers['Content-Encoding'] = 'br'; } else if (/\bgzip\b/.test(ae)) { body = entry.gz; headers['Content-Encoding'] = 'gzip'; } }
      headers['Content-Length'] = body.length;
      if (req.method === 'HEAD') return send(res, 200, '', headers);
      send(res, 200, body, headers);
    };
    if (fresh) return finish(c);
    fs.readFile(file, (e2, buf) => {
      if (e2) return send(res, 404, { error: 'Not found.' });
      c = { mtime: st.mtimeMs, size: st.size, raw: buf, etag: '"' + st.size.toString(16) + '-' + Math.round(st.mtimeMs).toString(16) + '"' };
      if (COMPRESSIBLE.has(ext)) { c.gz = zlib.gzipSync(buf, { level: 9 }); c.br = zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9 } }); }
      fileCache.set(file, c); finish(c);
    });
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname.startsWith('/api/')) {
      if (req.method === 'OPTIONS') return send(res, 204, '');
      return await api(req, res, url);
    }
    serveStatic(req, res, url);
  } catch (e) {
    if (e instanceof HttpError) return send(res, e.status, { error: e.message, code: e.code });
    console.error(e); send(res, 500, { error: 'Something went wrong on our side. Please try again.' });
  }
});

/* ---------- owner recovery: reset the admin password from Render (no email needed) ----------
   Render > Environment: add ADMIN_RESET_PASSWORD = a new password (6+ characters), redeploy, log in,
   then DELETE the variable again. Works for the first ADMIN_EMAIL (or ADMIN_RESET_EMAIL if you set it). */
(function adminRecovery() {
  const pw = process.env.ADMIN_RESET_PASSWORD;
  if (!pw) return;
  const email = String(process.env.ADMIN_RESET_EMAIL || ADMIN_EMAILS[0] || '').trim().toLowerCase();
  if (!emailOk(email) || !ADMIN_EMAILS.includes(email)) { console.log('[CareMate] ADMIN_RESET_PASSWORD ignored: the email must be listed in ADMIN_EMAIL.'); return; }
  if (pw.length < 6 || pw.length > 128) { console.log('[CareMate] ADMIN_RESET_PASSWORD ignored: use 6 to 128 characters.'); return; }
  try {
    const u = store.findByEmail(email);
    if (u) { store.setPassword(u.id, pw); console.log('[CareMate] Admin password reset for ' + email + '. Now delete ADMIN_RESET_PASSWORD in Render.'); }
    else { store.createUser('Admin', email, pw); console.log('[CareMate] Admin account created for ' + email + '. Now delete ADMIN_RESET_PASSWORD in Render.'); }
  } catch (e) { console.log('[CareMate] Admin reset failed: ' + e.message); }
})();

function remindable(uid) { const u = store.findById(uid); return !!u && !(u.blocked && !isAdmin(u)) && access(u).state !== 'expired'; }

if (require.main === module) {
  server.listen(PORT, () => console.log(`CareMate running at http://localhost:${PORT}`));
  require('./backup').start(store.rawDb);                                   // keeps the data when the host erases its disk
  push.start(remindable);                                                   // background reminders
}
module.exports = server;
