'use strict';
/* Keeps CareMate's data when the host erases its disk (for example Render's free plan, which wipes files on every restart or sleep).
 * A copy of the database is saved to a PRIVATE GitHub repository file and restored automatically when the server starts.
 * Turn it on by setting these environment variables (see README):
 *   BACKUP_GITHUB_REPO   owner/name of a private repo, e.g.  myname/caremate-data
 *   BACKUP_GITHUB_TOKEN  a fine-grained token with "Contents: read and write" on that repo only
 *   BACKUP_GITHUB_PATH   (optional) file name inside the repo, default caremate-backup.db
 * No packages needed: it uses Node's built-in fetch. */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const E = process.env;
const REPO = E.BACKUP_GITHUB_REPO, TOKEN = E.BACKUP_GITHUB_TOKEN;
const FILE = (E.BACKUP_GITHUB_PATH || 'caremate-backup.db').replace(/^\/+/, '');
const BRANCH = E.BACKUP_GITHUB_BRANCH || '';
const API = (E.BACKUP_API_BASE || 'https://api.github.com').replace(/\/+$/, '');
const enabled = !!(REPO && TOKEN);

const hdr = extra => Object.assign({ Authorization: 'Bearer ' + TOKEN, 'User-Agent': 'caremate-backup', 'X-GitHub-Api-Version': '2022-11-28' }, extra);
const q = BRANCH ? '?ref=' + encodeURIComponent(BRANCH) : '';
const url = p => API + '/repos/' + REPO + '/contents/' + p.split('/').map(encodeURIComponent).join('/');

/* ---------- restore (runs once, before the database is opened) ---------- */
async function download(dest) {
  const r = await fetch(url(FILE) + q, { headers: hdr({ Accept: 'application/vnd.github.raw+json' }), signal: AbortSignal.timeout(45000) });
  if (r.status === 404) { console.log('[CareMate] backup: no saved copy yet, starting fresh.'); return; }
  if (!r.ok) throw new Error('GitHub ' + r.status);
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length < 100 || buf.slice(0, 15).toString() !== 'SQLite format 3') throw new Error('the saved copy is not a database');
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  for (const x of ['', '-wal', '-shm']) fs.rmSync(dest + x, { force: true });
  fs.writeFileSync(dest, buf);
  console.log('[CareMate] backup: restored ' + buf.length + ' bytes from GitHub.');
}
function restoreSync(dest) {
  if (!enabled || dest === ':memory:') return;
  try { if (fs.existsSync(dest) && fs.statSync(dest).size > 0) return; } catch (e) {}      // a disk that kept its data is the newest copy
  try { execFileSync(process.execPath, [__filename, '--restore', dest], { stdio: 'inherit', timeout: 60000, env: process.env }); }
  catch (e) { console.log('[CareMate] backup: could not restore (' + (e.message || e).toString().split('\n')[0] + '). Starting without it.'); }
}
if (require.main === module && process.argv[2] === '--restore') {
  download(process.argv[3]).catch(e => { console.log('[CareMate] backup restore failed: ' + e.message); process.exit(1); });
}

/* ---------- save (every few seconds, only when something changed) ---------- */
let sha = null, lastChanges = -1, busy = false, again = false;
async function findSha() {
  const dir = path.posix.dirname(FILE), name = path.posix.basename(FILE);
  const r = await fetch(API + '/repos/' + REPO + '/contents/' + (dir === '.' ? '' : dir.split('/').map(encodeURIComponent).join('/')) + q, { headers: hdr({ Accept: 'application/vnd.github+json' }), signal: AbortSignal.timeout(30000) });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error('GitHub ' + r.status);
  const list = await r.json();
  const f = Array.isArray(list) && list.find(x => x.name === name);
  return f ? f.sha : null;
}
async function upload(db) {
  const tmp = path.join(os.tmpdir(), 'caremate-snap-' + process.pid + '.db');
  fs.rmSync(tmp, { force: true });
  db.exec("VACUUM INTO '" + tmp.replace(/'/g, "''") + "'");                  // a consistent copy, even while people are using the app
  const content = fs.readFileSync(tmp).toString('base64');
  fs.rmSync(tmp, { force: true });
  for (let attempt = 0; attempt < 2; attempt++) {
    if (sha === null) sha = await findSha();
    const body = { message: 'CareMate backup ' + new Date().toISOString(), content };
    if (sha) body.sha = sha;
    if (BRANCH) body.branch = BRANCH;
    const r = await fetch(url(FILE), { method: 'PUT', headers: hdr({ Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' }), body: JSON.stringify(body), signal: AbortSignal.timeout(60000) });
    if (r.ok) { sha = (await r.json()).content.sha; return; }
    if (r.status === 409 || r.status === 422) { sha = null; continue; }        // the file changed elsewhere: look up its id again
    throw new Error('GitHub ' + r.status + ' ' + (await r.text().catch(() => '')).slice(0, 120));
  }
  throw new Error('GitHub kept refusing the save');
}
async function save(db, force) {
  const c = db.prepare('SELECT total_changes() AS c').get().c;
  if (!force && c === lastChanges) return;
  if (busy) { again = true; return; }
  busy = true;
  try { await upload(db); lastChanges = c; }
  catch (e) { console.log('[CareMate] backup: save failed, will retry (' + e.message + ')'); }
  busy = false;
  if (again) { again = false; setTimeout(() => save(db).catch(() => {}), 1000); }
}
function start(db) {
  if (!enabled) { console.log('[CareMate] backup: off (set BACKUP_GITHUB_REPO and BACKUP_GITHUB_TOKEN to keep data when the host restarts).'); return; }
  lastChanges = db.prepare('SELECT total_changes() AS c').get().c;
  const every = +E.BACKUP_EVERY_SECONDS || 15;
  setInterval(() => save(db).catch(() => {}), every * 1000).unref();
  let bye = false;
  const stop = () => { if (bye) return; bye = true; Promise.race([save(db, true), new Promise(r => setTimeout(r, 9000))]).then(() => process.exit(0), () => process.exit(0)); };
  process.on('SIGTERM', stop); process.on('SIGINT', stop);
  console.log('[CareMate] backup: on, saving to ' + REPO + '/' + FILE + ' every ' + every + 's when something changes.');
}
module.exports = { restoreSync, start, enabled };
