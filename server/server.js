'use strict';

// ---------------------------------------------------------------------------
// Zero-dependency HTTP server: serves the static frontend from /public and a
// JSON REST API under /api. Auth is a bearer token issued at registration.
// Every mutating endpoint replies with the fresh game-state snapshot so the
// client (or a bot) stays in sync with one round-trip.
// ---------------------------------------------------------------------------

const http = require('http');
const fs = require('fs');
const path = require('path');

const store = require('./store');
const W = require('./world');
const G = require('./game');
const D = require('./data');
const { viewState } = require('./view');

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

const state = store.load();
W.initMarket(state);

// --- Static file serving ---------------------------------------------------

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function serveStatic(req, res) {
  let urlPath = decodeURIComponent(req.url.split('?')[0]);
  if (urlPath === '/') urlPath = '/index.html';
  // Prevent path traversal.
  const filePath = path.normalize(path.join(PUBLIC_DIR, urlPath));
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403); res.end('Forbidden'); return;
  }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      // SPA-ish fallback to index for unknown non-API paths.
      if (!path.extname(filePath)) {
        return fs.readFile(path.join(PUBLIC_DIR, 'index.html'), (e2, idx) => {
          if (e2) { res.writeHead(404); return res.end('Not found'); }
          res.writeHead(200, { 'Content-Type': MIME['.html'] }); res.end(idx);
        });
      }
      res.writeHead(404); return res.end('Not found');
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    res.end(data);
  });
}

// --- API helpers -----------------------------------------------------------

function sendJSON(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 1e6) req.destroy(); // basic flood guard
    });
    req.on('end', () => {
      if (!data) return resolve({});
      try { resolve(JSON.parse(data)); } catch (_) { resolve({}); }
    });
  });
}

function authPlayer(req) {
  const h = req.headers['authorization'] || '';
  const m = h.match(/^Bearer\s+(.+)$/i);
  if (!m) return null;
  return G.playerByToken(state, m[1].trim());
}

// Wrap a handler so GameErrors become clean 400s and the response always
// carries a fresh state snapshot for the authenticated player.
function withState(player, result) {
  return { ok: true, result, state: viewState(state, player) };
}

// --- API routing -----------------------------------------------------------

async function handleApi(req, res, urlPath) {
  const method = req.method.toUpperCase();
  if (method === 'OPTIONS') { sendJSON(res, 204, {}); return; }

  // Public, unauthenticated endpoints.
  if (method === 'GET' && urlPath === '/api/info') {
    return sendJSON(res, 200, {
      goods: D.GOODS, planets: D.PLANETS, upgrades: D.UPGRADES,
      adChannels: D.AD_CHANNELS, speedModes: G.SPEED_MODES,
      docs: 'POST /api/register {name} to get a bearer token, then send it as Authorization: Bearer <token>.',
    });
  }
  if (method === 'GET' && urlPath === '/api/market') {
    W.initMarket(state);
    const prices = {};
    for (const g of D.GOODS) prices[g.id] = Math.round(W.globalPrice(state, g.id) * 100) / 100;
    return sendJSON(res, 200, {
      day: state.gameDay, prices,
      events: state.events.map((e) => ({ title: e.title, desc: e.desc, daysLeft: Math.max(0, e.expiresDay - state.gameDay) })),
    });
  }
  if (method === 'GET' && urlPath === '/api/leaderboard') {
    const board = Object.values(state.players)
      .map((p) => ({ name: p.name, netWorth: G.netWorth(state, p), delivered: p.stats.delivered, reputation: Math.round(p.reputation) }))
      .sort((a, b) => b.netWorth - a.netWorth)
      .slice(0, 20);
    return sendJSON(res, 200, { leaderboard: board, recent: state.leaderboardLog.slice(0, 12) });
  }
  if (method === 'POST' && urlPath === '/api/register') {
    const body = await readBody(req);
    const player = G.createPlayer(state, body.name);
    return sendJSON(res, 200, { ok: true, token: player.token, state: viewState(state, player) });
  }

  // Everything below requires a valid bearer token.
  const player = authPlayer(req);
  if (!player) return sendJSON(res, 401, { ok: false, error: 'Missing or invalid bearer token. Register first.' });

  try {
    if (method === 'GET' && urlPath === '/api/state') {
      return sendJSON(res, 200, { ok: true, state: viewState(state, player) });
    }
    const body = method === 'POST' ? await readBody(req) : {};

    switch (urlPath) {
      case '/api/travel':
        return sendJSON(res, 200, withState(player, G.travel(state, player, body.to, body.mode)));
      case '/api/buy':
        return sendJSON(res, 200, withState(player, G.buy(state, player, body.good, body.qty)));
      case '/api/sell':
        return sendJSON(res, 200, withState(player, G.sell(state, player, body.good, body.qty)));
      case '/api/refuel':
        return sendJSON(res, 200, withState(player, G.refuel(state, player, body.qty)));
      case '/api/water':
        return sendJSON(res, 200, withState(player, G.buyWaterForCrew(state, player, body.qty)));
      case '/api/upgrade':
        return sendJSON(res, 200, withState(player, G.upgrade(state, player, body.key)));
      case '/api/ad':
        return sendJSON(res, 200, withState(player, G.runAd(state, player, body.channel)));
      case '/api/loan':
        if (body.action === 'repay') return sendJSON(res, 200, withState(player, G.repayLoan(state, player, body.amount)));
        return sendJSON(res, 200, withState(player, G.takeLoan(state, player, body.amount)));
      case '/api/contract':
        if (body.action === 'refresh') { G.refreshContracts(state, player); store.save(); return sendJSON(res, 200, withState(player, { refreshed: true })); }
        return sendJSON(res, 200, withState(player, G.acceptContract(state, player, body.id)));
      case '/api/shore-leave':
        return sendJSON(res, 200, withState(player, G.takeShoreLeave(state, player)));
      default:
        return sendJSON(res, 404, { ok: false, error: 'Unknown endpoint.' });
    }
  } catch (err) {
    if (err instanceof G.GameError) return sendJSON(res, 400, { ok: false, error: err.message });
    console.error('[api] error:', err);
    return sendJSON(res, 500, { ok: false, error: 'Internal error.' });
  }
}

// --- Server boot -----------------------------------------------------------

const server = http.createServer((req, res) => {
  const urlPath = req.url.split('?')[0];
  if (urlPath.startsWith('/api/')) return handleApi(req, res, urlPath);
  serveStatic(req, res);
});

// The living world: one game day every WORLD_TICK_SECONDS while idle.
setInterval(() => {
  W.worldTick(state);
  store.save();
}, D.WORLD_TICK_SECONDS * 1000);

server.listen(PORT, () => {
  console.log(`\n  🚀 StarCargo running at http://localhost:${PORT}`);
  console.log(`  📡 API base: http://localhost:${PORT}/api  (try GET /api/info)\n`);
});

function shutdown() {
  console.log('\n[server] shutting down, saving universe...');
  store.saveNow();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
