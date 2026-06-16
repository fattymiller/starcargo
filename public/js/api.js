/* ==========================================================================
   StarCargo API client — a thin wrapper over the bot-friendly REST API.
   The bearer token lives in localStorage so a session survives reloads.
   Bots can reuse this exact surface; nothing here is private to the UI.
   ========================================================================== */
(function () {
  'use strict';

  const TOKEN_KEY = 'starcargo_token';

  function getToken() { return localStorage.getItem(TOKEN_KEY); }
  function setToken(t) { localStorage.setItem(TOKEN_KEY, t); }
  function clearToken() { localStorage.removeItem(TOKEN_KEY); }

  async function request(method, path, body) {
    const headers = { 'Content-Type': 'application/json' };
    const token = getToken();
    if (token) headers['Authorization'] = 'Bearer ' + token;
    const res = await fetch(path, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });
    let data = {};
    try { data = await res.json(); } catch (_) {}
    if (!res.ok || data.ok === false) {
      const err = new Error(data.error || ('HTTP ' + res.status));
      err.status = res.status;
      throw err;
    }
    return data;
  }

  window.API = {
    getToken, setToken, clearToken,
    register: (name) => request('POST', '/api/register', { name }),
    state: () => request('GET', '/api/state'),
    travel: (to, mode) => request('POST', '/api/travel', { to, mode }),
    buy: (good, qty) => request('POST', '/api/buy', { good, qty }),
    sell: (good, qty) => request('POST', '/api/sell', { good, qty }),
    refuel: (qty) => request('POST', '/api/refuel', { qty }),
    water: (qty) => request('POST', '/api/water', { qty }),
    upgrade: (key) => request('POST', '/api/upgrade', { key }),
    ad: (channel) => request('POST', '/api/ad', { channel }),
    loan: (action, amount) => request('POST', '/api/loan', { action, amount }),
    acceptContract: (id) => request('POST', '/api/contract', { action: 'accept', id }),
    refreshContracts: () => request('POST', '/api/contract', { action: 'refresh' }),
    shoreLeave: () => request('POST', '/api/shore-leave'),
  };
})();
