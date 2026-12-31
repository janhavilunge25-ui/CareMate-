'use strict';
/* Database layer: SQLite through Node's built-in node:sqlite (Node 22.5+). No npm install needed. */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data', 'caremate.db');
const ONLINE = !!process.env.TURSO_DATABASE_URL;                    // Vercel: the data lives in Turso, not in a file
let db;
if (ONLINE) db = new (require('./turso'))(process.env.TURSO_DATABASE_URL, process.env.TURSO_AUTH_TOKEN);
else {
  if (process.env.VERCEL) throw new Error('Set TURSO_DATABASE_URL and TURSO_AUTH_TOKEN in Vercel.');
  if (DB_PATH !== ':memory:') { require('./backup').restoreSync(DB_PATH); fs.mkdirSync(path.dirname(DB_PATH), { recursive: true }); }
  const { DatabaseSync } = require('node:sqlite');
  db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON;');   // secure_delete: deleted rows are overwritten, not just hidden
}
db.exec(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));

/* Upgrade older databases in place (adds the block / trial / subscription columns, existing users get a fresh 3-day trial). */
(function migrate() {
  const cols = db.prepare('PRAGMA table_info(users)').all().map(c => c.name);
  if (!cols.includes('blocked'))   db.exec('ALTER TABLE users ADD COLUMN blocked INTEGER NOT NULL DEFAULT 0');
  if (!cols.includes('trial_start')) { db.exec('ALTER TABLE users ADD COLUMN trial_start INTEGER'); db.prepare('UPDATE users SET trial_start = ? WHERE trial_start IS NULL').run(Date.now()); }
  if (!cols.includes('sub_until')) db.exec('ALTER TABLE users ADD COLUMN sub_until INTEGER NOT NULL DEFAULT 0');
  if (!cols.includes('last_login')) db.exec('ALTER TABLE users ADD COLUMN last_login INTEGER');
})();

const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const tx = fn => { db.exec('BEGIN'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } };

db.exec(`CREATE TABLE IF NOT EXISTS questions (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text TEXT NOT NULL, focus TEXT NOT NULL, created_at INTEGER NOT NULL)`);

/* One time only: copy the accounts from the GitHub backup (made on Render) into the online database. */
if (ONLINE && require('./backup').enabled && !db.prepare("SELECT value FROM app_kv WHERE key = 'moved'").get()) {
  const old = '/tmp/caremate-old.db';
  require('./backup').restoreSync(old);
  if (fs.existsSync(old)) {
    const { DatabaseSync } = require('node:sqlite');
    const from = new DatabaseSync(old);
    for (const t of ['users', 'sessions', 'profiles', 'plans', 'daily_log', 'reminders', 'user_kv', 'payments', 'push_subs', 'app_kv', 'questions']) {
      if (!from.prepare("SELECT 1 FROM sqlite_master WHERE name = ?").get(t)) continue;
      for (const row of from.prepare('SELECT * FROM ' + t).all()) {
        const cols = Object.keys(row);
        db.prepare(`INSERT OR IGNORE INTO ${t} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...cols.map(c => row[c]));
      }
    }
    from.close();
    db.prepare("INSERT OR IGNORE INTO app_kv (key, value) VALUES ('moved', ?)").run(new Date().toISOString());
    console.log('[CareMate] Accounts copied from the GitHub backup to Turso.');
  }
}

/* ---------- passwords ---------- */
/* New passwords use Argon2id (19 MiB, 2 passes, 1 lane). It needs Node 24.7 or newer (see package.json).
   Old scrypt hashes still work and are changed to Argon2id at the person's next login. */
const ARGON = { memory: 19456, passes: 2, parallelism: 1, tagLength: 32 };
const ARGON_TAG = 'argon2id$m=19456,t=2,p=1$';
const HAS_ARGON = typeof crypto.argon2Sync === 'function';
if (!HAS_ARGON) console.log('[CareMate] This Node version has no Argon2id (needs 24.7+). Passwords are hashed with scrypt until you upgrade.');
const argon = (password, salt) => ARGON_TAG + crypto.argon2Sync('argon2id', Object.assign({ message: password, nonce: Buffer.from(salt, 'hex') }, ARGON)).toString('hex');
const scrypt = (password, salt) => crypto.scryptSync(password, salt, 64).toString('hex');
function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  return { salt, hash: HAS_ARGON ? argon(password, salt) : scrypt(password, salt) };
}
function verifyPassword(password, salt, hash) {
  const isArgon = String(hash).startsWith('argon2id$');
  if (isArgon && !HAS_ARGON) return false;
  const a = Buffer.from(isArgon ? argon(password, salt) : scrypt(password, salt));
  const b = Buffer.from(hash);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
const needsRehash = hash => HAS_ARGON && !String(hash).startsWith(ARGON_TAG);

/* try limits are kept in the database, so they also work when requests reach different servers (Vercel) */
db.exec('CREATE TABLE IF NOT EXISTS rate_hits (key TEXT NOT NULL, at INTEGER NOT NULL)');
db.exec('CREATE INDEX IF NOT EXISTS rate_hits_key ON rate_hits (key, at)');

/* ---------- users + sessions ---------- */
const q = {
  userByEmail: db.prepare('SELECT * FROM users WHERE email = ?'),
  userById:    db.prepare('SELECT id, name, email, created_at, blocked, trial_start, sub_until FROM users WHERE id = ?'),
  addUser:     db.prepare('INSERT INTO users (name, email, password_hash, salt, trial_start) VALUES (?, ?, ?, ?, ?)'),
  addSession:  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)'),
  session:     db.prepare('SELECT user_id, expires_at FROM sessions WHERE token_hash = ?'),
  delSession:  db.prepare('DELETE FROM sessions WHERE token_hash = ?'),
  purge:       db.prepare('DELETE FROM sessions WHERE expires_at < ?'),
  delUser:     db.prepare('DELETE FROM users WHERE id = ?'),
  setPw:       db.prepare('UPDATE users SET password_hash = ?, salt = ? WHERE id = ?'),
  delUserSess: db.prepare('DELETE FROM sessions WHERE user_id = ?'),
  setBlocked:  db.prepare('UPDATE users SET blocked = ? WHERE id = ?'),
  setSub:      db.prepare('UPDATE users SET sub_until = ? WHERE id = ?'),
  touchLogin:  db.prepare('UPDATE users SET last_login = ? WHERE id = ?'),
  addPayment:  db.prepare('INSERT INTO payments (user_id, plan, amount, days, reference) VALUES (?, ?, ?, ?, ?)'),
  payById:     db.prepare('SELECT * FROM payments WHERE id = ?'),
  payUser:     db.prepare('SELECT id, plan, amount, days, reference, status, created_at AS createdAt FROM payments WHERE user_id = ? ORDER BY id DESC LIMIT 10'),
  payPending:  db.prepare("SELECT id FROM payments WHERE user_id = ? AND status = 'pending'"),
  payDecide:   db.prepare("UPDATE payments SET status = ?, decided_at = datetime('now') WHERE id = ? AND status = 'pending'"),
  payAll:      db.prepare(`SELECT p.id, p.user_id AS userId, u.name, u.email, p.plan, p.amount, p.days, p.reference, p.status, p.created_at AS createdAt
                           FROM payments p JOIN users u ON u.id = p.user_id
                           ORDER BY (p.status = 'pending') DESC, p.id DESC LIMIT 200`),
  delOtherSess:db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?'),

  getProfile:  db.prepare('SELECT data FROM profiles WHERE user_id = ?'),
  setProfile:  db.prepare(`INSERT INTO profiles (user_id, data) VALUES (?, ?)
                           ON CONFLICT(user_id) DO UPDATE SET data = excluded.data, updated_at = datetime('now')`),
  getPlan:     db.prepare('SELECT goals, saved_at FROM plans WHERE user_id = ?'),
  setPlan:     db.prepare(`INSERT INTO plans (user_id, goals) VALUES (?, ?)
                           ON CONFLICT(user_id) DO UPDATE SET goals = excluded.goals, saved_at = datetime('now')`),
  getLog:      db.prepare('SELECT day, water, meals, yoga, calm FROM daily_log WHERE user_id = ? AND day >= ? AND day <= ? ORDER BY day'),
  setDay:      db.prepare(`INSERT INTO daily_log (user_id, day, water, meals, yoga, calm) VALUES (?, ?, ?, ?, ?, ?)
                           ON CONFLICT(user_id, day) DO UPDATE SET water = excluded.water, meals = excluded.meals,
                           yoga = excluded.yoga, calm = excluded.calm, updated_at = datetime('now')`),
  getRem:      db.prepare('SELECT data FROM reminders WHERE user_id = ?'),
  setRem:      db.prepare(`INSERT INTO reminders (user_id, data) VALUES (?, ?)
                           ON CONFLICT(user_id) DO UPDATE SET data = excluded.data, updated_at = datetime('now')`),
  getKv:       db.prepare('SELECT key, value FROM user_kv WHERE user_id = ?'),
  setKv:       db.prepare(`INSERT INTO user_kv (user_id, key, value) VALUES (?, ?, ?)
                           ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value`),
  adminUsers:  db.prepare(`SELECT u.id, u.name, u.email, u.created_at AS createdAt, u.blocked, u.trial_start AS trialStart, u.sub_until AS subUntil, u.last_login AS lastLogin,
                             p.data AS profile, p.updated_at AS profileUpdated, pl.goals AS goals,
                             (SELECT MAX(updated_at) FROM daily_log WHERE user_id = u.id) AS lastLog
                           FROM users u LEFT JOIN profiles p ON p.user_id = u.id LEFT JOIN plans pl ON pl.user_id = u.id
                           ORDER BY u.id DESC`),
  wipe: ['profiles', 'plans', 'daily_log', 'reminders', 'user_kv', 'push_subs', 'questions'].map(t => db.prepare(`DELETE FROM ${t} WHERE user_id = ?`))
};

const parse = (s, fallback) => { try { return JSON.parse(s); } catch (e) { return fallback; } };

module.exports = {
  rawDb: db,
  db, tx,
  createUser(name, email, password) {
    const { salt, hash } = hashPassword(password);
    const r = q.addUser.run(name, email, hash, salt, Date.now());
    return Number(r.lastInsertRowid);
  },
  findByEmail: email => q.userByEmail.get(email),
  findById: id => q.userById.get(id),
  verifyPassword, needsRehash, hasArgon: HAS_ARGON,
  /* same password, stronger hash (used right after a successful login) */
  upgradeHash(id, password) { const { salt, hash } = hashPassword(password); q.setPw.run(hash, salt, id); },
  /* true = allowed (and counted), false = too many. One SQL statement, so parallel requests cannot slip past the limit. */
  allowHit(key, max, windowMs) {
    const now = Date.now(), from = now - windowMs;
    db.prepare('DELETE FROM rate_hits WHERE at < ?').run(now - 864e5);
    return Number(db.prepare('INSERT INTO rate_hits (key, at) SELECT ?, ? WHERE (SELECT COUNT(*) FROM rate_hits WHERE key = ? AND at > ?) < ?').run(key, now, key, from, max).changes) === 1;
  },
  sessionExpiry: token => { const s = token && q.session.get(sha(token)); return s ? s.expires_at : 0; },
  setSessionExpiry: (token, ms) => db.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?').run(ms, sha(token)),
  capSessions: days => db.prepare('UPDATE sessions SET expires_at = ? WHERE expires_at > ?').run(Date.now() + days * 864e5, Date.now() + days * 864e5),

  createSession(userId, days) {
    q.purge.run(Date.now());
    const token = crypto.randomBytes(32).toString('hex');
    q.addSession.run(sha(token), userId, Date.now() + days * 864e5);
    return token;
  },
  userFromToken(token) {
    if (!token) return null;
    const s = q.session.get(sha(token));
    if (!s || s.expires_at < Date.now()) return null;
    return q.userById.get(s.user_id) || null;
  },
  endAllSessions: id => q.delUserSess.run(id),
  endSession: token => { if (token) q.delSession.run(sha(token)); },
  deleteUser: id => q.delUser.run(id),
  /* change / reset password: new hash, and other devices are signed out */
  setPassword(id, password, keepToken) {
    const { salt, hash } = hashPassword(password);
    q.setPw.run(hash, salt, id);
    if (keepToken) q.delOtherSess.run(id, sha(keepToken)); else q.delUserSess.run(id);
  },

  getProfile: id => { const r = q.getProfile.get(id); return r ? parse(r.data, null) : null; },
  setProfile: (id, obj) => q.setProfile.run(id, JSON.stringify(obj)),
  getPlan: id => { const r = q.getPlan.get(id); return r ? { goals: parse(r.goals, []), savedAt: r.saved_at } : null; },
  setPlan: (id, goals) => q.setPlan.run(id, JSON.stringify(goals)),

  /* log is returned in the same shape the website already uses: { "2026-11-24": { water, meals, yoga, calm } } */
  getLog(id, from = '0000-01-01', to = '9999-12-31') {
    const out = {};
    for (const r of q.getLog.all(id, from, to)) out[r.day] = { water: r.water, meals: r.meals, yoga: r.yoga, calm: r.calm };
    return out;
  },
  setDays: (id, days) => tx(() => { for (const [d, v] of days) q.setDay.run(id, d, v.water, v.meals, v.yoga, v.calm); }),

  getReminders: id => { const r = q.getRem.get(id); return r ? parse(r.data, null) : null; },
  setReminders: (id, arr) => q.setRem.run(id, JSON.stringify(arr)),
  getKv: id => Object.fromEntries(q.getKv.all(id).map(r => [r.key, r.value])),
  setKv: (id, key, value) => q.setKv.run(id, key, String(value)),

  /* Admin only (the route checks ADMIN_EMAIL). Never returns password hashes or session tokens. */
  adminList: () => q.adminUsers.all().map(r => {
    const p = parse(r.profile, null) || {}, g = parse(r.goals, null) || p.goals || [];
    return { id: r.id, name: r.name, email: String(r.email).endsWith('@phone.caremate.invalid') ? '+' + String(r.email).slice(0, 12) : r.email, createdAt: r.createdAt, age: p.age || '', gender: p.gender || '', condition: p.condition || '',
             foodPref: p.foodPref || '', goals: g, hasProfile: !!r.profile, lastActive: r.lastLog || r.profileUpdated || r.createdAt,
             blocked: !!r.blocked, trialStart: r.trialStart, subUntil: r.subUntil, lastLogin: r.lastLogin };
  }),

  setBlocked: (id, on) => q.setBlocked.run(on ? 1 : 0, id),
  setSubUntil: (id, ms) => q.setSub.run(ms, id),
  touchLogin: id => q.touchLogin.run(Date.now(), id),
  addPayment: (uid, plan, amount, days, ref) => Number(q.addPayment.run(uid, plan, amount, days, ref).lastInsertRowid),
  hasPendingPayment: uid => !!q.payPending.get(uid),
  userPayments: uid => q.payUser.all(uid),
  allPayments: () => q.payAll.all(),
  getPayment: id => q.payById.get(id),
  decidePayment: (id, status) => Number(q.payDecide.run(status, id).changes),

  addQuestion: (uid, text, focus) => db.prepare('INSERT INTO questions (user_id, text, focus, created_at) VALUES (?, ?, ?, ?)').run(uid, text, focus, Date.now()),
  userQuestions: uid => db.prepare('SELECT text, created_at AS createdAt FROM questions WHERE user_id = ? ORDER BY id DESC LIMIT 5').all(uid),
  refInUse: ref => !!db.prepare("SELECT 1 FROM payments WHERE lower(reference) = lower(?) AND status <> 'rejected'").get(ref),
  kvFull: (id, key) => !db.prepare('SELECT 1 FROM user_kv WHERE user_id = ? AND key = ?').get(id, key) && db.prepare('SELECT COUNT(*) AS n FROM user_kv WHERE user_id = ?').get(id).n >= 3000,
  trimPushSubs: id => db.prepare('DELETE FROM push_subs WHERE user_id = ? AND endpoint NOT IN (SELECT endpoint FROM push_subs WHERE user_id = ? ORDER BY rowid DESC LIMIT 10)').run(id, id),
  hasPaymentRef: ref => !!db.prepare('SELECT 1 FROM payments WHERE reference = ?').get(ref),

  wipeData: id => tx(() => q.wipe.forEach(s => s.run(id)))
};
