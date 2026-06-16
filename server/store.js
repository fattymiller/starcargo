'use strict';

// ---------------------------------------------------------------------------
// Dead-simple persistence: the whole game world is one JSON object that lives
// in memory and is flushed to disk (debounced) whenever it mutates. No DB, no
// dependencies — `node server.js` just works and survives restarts.
// ---------------------------------------------------------------------------

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = path.join(__dirname, '..', 'data');
const STATE_FILE = path.join(DATA_DIR, 'state.json');

let state = null;
let saveTimer = null;

function freshState() {
  return {
    version: 1,
    startedAt: Date.now(),
    gameDay: 0,          // advances with the world tick
    market: {},          // goodId -> { price } (live global prices, shared by all)
    events: [],          // active world events
    players: {},         // playerId -> player object
    tokens: {},          // bearer token -> playerId
    leaderboardLog: [],  // recent notable deliveries, for flavour
  };
}

function load() {
  try {
    if (fs.existsSync(STATE_FILE)) {
      const raw = fs.readFileSync(STATE_FILE, 'utf8');
      state = JSON.parse(raw);
      // tolerate older/partial saves
      const base = freshState();
      state = Object.assign(base, state);
      console.log(`[store] loaded state: ${Object.keys(state.players).length} player(s), day ${state.gameDay}`);
    } else {
      state = freshState();
      console.log('[store] no save found, starting a fresh universe');
    }
  } catch (err) {
    console.error('[store] failed to load state, starting fresh:', err.message);
    state = freshState();
  }
  return state;
}

function get() {
  if (!state) load();
  return state;
}

// Debounced write so a burst of mutations only hits disk once.
function save() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
      const tmp = STATE_FILE + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(state));
      fs.renameSync(tmp, STATE_FILE); // atomic-ish swap
    } catch (err) {
      console.error('[store] save failed:', err.message);
    }
  }, 400);
}

// Flush synchronously (used on shutdown).
function saveNow() {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(STATE_FILE, JSON.stringify(state));
  } catch (err) {
    console.error('[store] final save failed:', err.message);
  }
}

function newToken() {
  return 'sc_' + crypto.randomBytes(24).toString('hex');
}

function newId(prefix) {
  return prefix + '_' + crypto.randomBytes(6).toString('hex');
}

module.exports = { load, get, save, saveNow, newToken, newId, DATA_DIR, STATE_FILE };
