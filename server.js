// North star — zero-dependency server: static page + JSON state API
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.PORT) || 8080;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const KEY = process.env.PASSPHRASE || '';
const ROOT = __dirname;

const STATE_FILE = path.join(DATA_DIR, 'state.json');
const CONTENT_FILE = path.join(DATA_DIR, 'content.json');
const SEED_FILE = path.join(ROOT, 'content.json');

fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(CONTENT_FILE)) fs.copyFileSync(SEED_FILE, CONTENT_FILE);

const readJson = (file, fallback) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { return fallback; }
};
const writeJson = (file, obj) => {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
  fs.renameSync(tmp, file);
};

const DEFAULT_STATE = { days: {}, pipe: {} };
const send = (res, code, obj) => {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(typeof obj === 'string' ? obj : JSON.stringify(obj));
};

const server = http.createServer((req, res) => {
  const p = (req.url || '/').split('?')[0];

  if (req.method === 'GET' && (p === '/' || p === '/index.html')) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(fs.readFileSync(path.join(ROOT, 'index.html')));
    return;
  }
  if (req.method === 'GET' && p === '/api/state') return send(res, 200, readJson(STATE_FILE, DEFAULT_STATE));

  // Merged with the seed so volumes written by older versions gain new
  // top-level sections without losing any stored edits.
  if (req.method === 'GET' && p === '/api/content') {
    const seed = readJson(SEED_FILE, {});
    return send(res, 200, { ...seed, ...readJson(CONTENT_FILE, seed) });
  }

  let body = '';
  req.on('data', c => { body += c; if (body.length > 1e6) req.destroy(); });
  req.on('end', () => {
    const authorized = !KEY || req.headers['x-key'] === KEY;
    if (!authorized) return send(res, 401, { error: 'Wrong or missing sync key' });

    let data;
    try { data = JSON.parse(body || '{}'); } catch { return send(res, 400, { error: 'Invalid JSON' }); }

    if (req.method === 'PUT' && p.startsWith('/api/days/')) {
      const key = decodeURIComponent(p.slice('/api/days/'.length));
      if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return send(res, 400, { error: 'Bad date' });
      if (!Array.isArray(data) || data.length !== 3 || !data.every(v => typeof v === 'boolean')) {
        return send(res, 400, { error: 'Expected three booleans' });
      }
      const st = readJson(STATE_FILE, DEFAULT_STATE);
      st.days = st.days || {};
      st.days[key] = data;
      writeJson(STATE_FILE, st);
      return send(res, 200, { ok: true });
    }

    if (req.method === 'PUT' && p === '/api/pipe') {
      if (typeof data !== 'object' || data === null || Array.isArray(data)) {
        return send(res, 400, { error: 'Expected an object' });
      }
      const allowed = ['waiting', 'active', 'done'];
      for (const [id, status] of Object.entries(data)) {
        if (typeof id !== 'string' || !allowed.includes(status)) return send(res, 400, { error: 'Bad pipe entry' });
      }
      const st = readJson(STATE_FILE, DEFAULT_STATE);
      st.pipe = data;
      writeJson(STATE_FILE, st);
      return send(res, 200, { ok: true });
    }

    if (req.method === 'PUT' && p === '/api/content') {
      const validShape =
        typeof data === 'object' && data !== null &&
        typeof data.details === 'object' && data.details !== null &&
        Array.isArray(data.nodes) && data.nodes.every(n => n && typeof n.id === 'string' && typeof n.name === 'string' && [1,2,3].includes(Number(n.ring))) &&
        Array.isArray(data.pipe) && data.pipe.every(x => x && typeof x.id === 'string' && typeof x.name === 'string') &&
        Array.isArray(data.toggles) && data.toggles.every(t => t && typeof t.name === 'string') &&
        data.identity && typeof data.identity === 'object' &&
        data.page && typeof data.page === 'object';
      if (!validShape) {
        return send(res, 400, { error: 'Expected details, nodes, pipe, toggles, identity and page' });
      }
      writeJson(CONTENT_FILE, data);
      return send(res, 200, { ok: true });
    }

    send(res, 404, { error: 'Not found' });
  });
});

server.listen(PORT, () => console.log('north-star listening on port ' + PORT));
