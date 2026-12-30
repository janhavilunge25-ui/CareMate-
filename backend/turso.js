'use strict';
/* Online database (Turso) for hosts that cannot keep a file, such as Vercel.
 * It offers the same exec() / prepare().get|all|run() that the rest of the server already uses, so no other code changes.
 * The request runs in a worker thread while the main thread waits for the answer. No packages needed. */
const { Worker, isMainThread, workerData, MessageChannel, receiveMessageOnPort } = require('node:worker_threads');

if (!isMainThread && workerData && workerData.turso) {
  const { url, token, port, flag } = workerData.turso;
  let baton = null, base = url;
  port.on('message', async ({ sqls, keep }) => {
    let out;
    try {
      const requests = sqls.map(stmt => ({ type: 'execute', stmt }));
      const fresh = !baton;
      if (fresh) requests.unshift({ type: 'execute', stmt: { sql: 'PRAGMA foreign_keys = ON' } });
      if (!keep) requests.push({ type: 'close' });
      const r = await fetch(base + '/v2/pipeline', { method: 'POST', signal: AbortSignal.timeout(15000),
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: JSON.stringify({ baton, requests }) });
      if (!r.ok) throw new Error('Turso ' + r.status + ' ' + (await r.text()).slice(0, 200));
      const data = await r.json();
      baton = keep ? data.baton : null; base = keep && data.base_url ? data.base_url : url;
      const results = data.results.slice(fresh ? 1 : 0, (fresh ? 1 : 0) + sqls.length);
      const bad = results.find(x => x.type !== 'ok');
      if (bad) throw new Error((bad.error && bad.error.message) || 'database error');
      out = { results: results.map(x => x.response.result) };
    } catch (e) { baton = null; base = url; out = { error: e.message }; }
    port.postMessage(out);
    Atomics.store(flag, 0, 1); Atomics.notify(flag, 0);
  });
} else {
  const arg = v => v === null || v === undefined ? { type: 'null' }
    : typeof v === 'number' ? (Number.isInteger(v) ? { type: 'integer', value: String(v) } : { type: 'float', value: v })
    : typeof v === 'bigint' ? { type: 'integer', value: String(v) } : { type: 'text', value: String(v) };
  const val = c => c.type === 'null' ? null : c.type === 'integer' || c.type === 'float' ? Number(c.value) : c.type === 'blob' ? Buffer.from(c.base64, 'base64') : c.value;
  const rows = res => res.rows.map(r => Object.fromEntries(res.cols.map((c, i) => [c.name, val(r[i])])));

  module.exports = class Turso {
    constructor(url, token) {
      const { port1, port2 } = new MessageChannel();
      this.port = port1; this.inTx = false;
      this.flag = new Int32Array(new SharedArrayBuffer(4));
      this.worker = new Worker(__filename, { workerData: { turso: { url: url.replace(/^libsql:/, 'https:').replace(/\/+$/, ''), token, port: port2, flag: this.flag } }, transferList: [port2] });
      this.worker.unref();
    }
    send(sqls) {
      Atomics.store(this.flag, 0, 0);
      this.port.postMessage({ sqls, keep: this.inTx });
      if (Atomics.wait(this.flag, 0, 0, 20000) === 'timed-out') throw new Error('The database did not answer.');
      const out = receiveMessageOnPort(this.port).message;
      if (out.error) { this.inTx = false; throw new Error(out.error); }
      return out.results;
    }
    exec(sql) {
      const word = sql.trim().toUpperCase();
      if (word === 'BEGIN') this.inTx = true;
      if (word === 'COMMIT' || word === 'ROLLBACK') {
        if (!this.inTx) return;                                     // the failed transaction is already gone
        this.inTx = false;
      }
      const list = sql.replace(/--.*$/gm, '').split(';').map(s => s.trim()).filter(Boolean);
      this.send(list.map(s => ({ sql: s })));
    }
    prepare(sql) {
      const run = args => this.send([{ sql, args: args.map(arg) }])[0];
      return {
        get: (...a) => rows(run(a))[0],
        all: (...a) => rows(run(a)),
        run: (...a) => { const r = run(a); return { changes: r.affected_row_count, lastInsertRowid: Number(r.last_insert_rowid || 0) }; }
      };
    }
  };
}
