'use strict';
/* Vercel entry point: every /api/... request is handled by the same server that ran on Render. */
const server = require('../backend/server.js');

module.exports = (req, res) => {
  const u = new URL(req.url, 'http://x');
  const p = u.searchParams.get('__p');
  if (p !== null) { u.searchParams.delete('__p'); u.searchParams.delete('path'); req.url = '/api/' + p + u.search; }
  server.emit('request', req, res);
  return new Promise(done => res.on('close', done));
};
