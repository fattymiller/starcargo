/* ==========================================================================
   StarCargo — UI controller. Renders the control panel from a single state
   snapshot, handles all player actions through window.API, and plays the
   left-to-right travel animation on a canvas starfield.
   ========================================================================== */
(function () {
  'use strict';

  let GAME = null;          // latest /api/state snapshot
  let currentTab = 'bridge';
  let traveling = false;

  // ---- tiny helpers -------------------------------------------------------
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const fmt = (n) => Math.round(n).toLocaleString('en-US');
  const goodMap = () => Object.fromEntries(GAME.goods.map((g) => [g.id, g]));
  const planetMap = () => Object.fromEntries(GAME.planets.map((p) => [p.id, p]));

  function toast(msg, bad) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.toggle('bad', !!bad);
    t.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => t.classList.remove('show'), 2600);
  }

  function gauge(val, max, label, icon) {
    const pct = max > 0 ? Math.max(0, Math.min(100, (val / max) * 100)) : 0;
    const cls = pct < 20 ? 'crit' : pct < 45 ? 'warn' : '';
    return `<span class="chip" title="${label}">${icon}
      <span class="bar gauge"><span class="bar-fill ${cls}" style="width:${pct}%"></span></span>
      <span>${fmt(val)}/${fmt(max)}</span></span>`;
  }

  // ---- login --------------------------------------------------------------
  async function start() {
    if (API.getToken()) {
      try { applyState((await API.state()).state); return enterGame(); }
      catch (_) { API.clearToken(); /* stale token, show login */ }
    }
    $('#login').classList.remove('hidden');
  }

  $('#startBtn').addEventListener('click', register);
  $('#captainName').addEventListener('keydown', (e) => { if (e.key === 'Enter') register(); });

  async function register() {
    const name = $('#captainName').value.trim();
    $('#loginErr').textContent = '';
    try {
      const res = await API.register(name || 'Captain');
      API.setToken(res.token);
      applyState(res.state);
      enterGame();
    } catch (err) {
      $('#loginErr').textContent = err.message;
    }
  }

  function enterGame() {
    $('#login').classList.add('hidden');
    $('#game').classList.remove('hidden');
    $('#tokenPeek').textContent = (API.getToken() || '').slice(0, 10) + '…';
    render();
  }

  // ---- state plumbing -----------------------------------------------------
  function applyState(state) { GAME = state; }

  function render() {
    if (!GAME) return;
    renderTopbar();
    renderTicker();
    renderPanel(currentTab);
  }

  // refresh the world periodically so the market & events stay alive
  setInterval(async () => {
    if (!GAME || traveling) return;
    // don't yank the rug while the player is typing into an input
    if (document.activeElement && document.activeElement.tagName === 'INPUT') {
      try { applyState((await API.state()).state); renderTopbar(); renderTicker(); } catch (_) {}
      return;
    }
    try { applyState((await API.state()).state); render(); } catch (_) {}
  }, 4500);

  // ---- top status bar -----------------------------------------------------
  function renderTopbar() {
    const p = GAME.player;
    const planet = planetMap()[p.location];
    const chips = [
      `<span class="chip"><span class="planet-dot" style="background:${planet.color}"></span> ${planet.name}</span>`,
      `<span class="chip">📅 Day ${GAME.day}</span>`,
      `<span class="chip">💰 ${fmt(p.money)}c</span>`,
      `<span class="chip">💼 Net ${fmt(p.netWorth)}c</span>`,
      gauge(p.fuel, p.ship.fuelCap, 'Fuel', '⛽'),
      gauge(p.water, p.ship.lifeSupport, 'Crew water', '💧'),
      gauge(p.crewHappiness, 100, 'Crew happiness', '😀'),
      gauge(p.reputation, 100, 'Brand reputation', '⭐'),
      `<span class="chip" title="Cargo">📦 ${p.cargoUsed}/${p.cargoCap}</span>`,
      `<span class="chip" title="Crew / passengers">👥 ${p.crew}+${p.passengers}</span>`,
      `<span class="chip" title="Advertising hype">📣 ${p.hype}</span>`,
    ];
    $('#statChips').innerHTML = chips.join('');
  }

  function renderTicker() {
    const evs = GAME.events;
    let text = '📡 ';
    if (!evs.length) text += 'All quiet across the Tycho system. Good trading, Captain!';
    else text += evs.map((e) => `${e.icon} ${e.title} (${e.daysLeft}d) — ${e.desc}`).join('     ✦     ');
    $('#tickerText').textContent = text;
  }

  // ---- tab switching ------------------------------------------------------
  $$('#tabs .tab').forEach((btn) => btn.addEventListener('click', () => {
    currentTab = btn.dataset.tab;
    $$('#tabs .tab').forEach((b) => b.classList.toggle('active', b === btn));
    $$('.tab-panel').forEach((pnl) => pnl.classList.toggle('hidden', pnl.dataset.panel !== currentTab));
    renderPanel(currentTab);
  }));

  function panelEl(name) { return $(`.tab-panel[data-panel="${name}"]`); }

  function renderPanel(name) {
    const fn = PANELS[name];
    if (fn) panelEl(name).innerHTML = fn();
  }

  // ========================================================================
  //  PANEL RENDERERS
  // ========================================================================
  const PANELS = {
    bridge: renderBridge,
    market: renderMarket,
    travel: renderTravel,
    shipyard: renderShipyard,
    contracts: renderContracts,
    marketing: renderMarketing,
    bank: renderBank,
    board: renderBoard,
  };

  function tagList(arr, cls) { return arr.map((g) => `<span class="tag ${cls}">${goodMap()[g].icon} ${goodMap()[g].name}</span>`).join(''); }

  function renderBridge() {
    const p = GAME.player;
    const planet = planetMap()[p.location];
    const cargoRows = Object.keys(p.cargo).length
      ? Object.entries(p.cargo).map(([g, q]) => `<li>${goodMap()[g].icon} ${goodMap()[g].name} <b>×${q}</b></li>`).join('')
      : '<li class="muted">Hold is empty — accept a contract or buy low!</li>';
    const events = GAME.events.length
      ? GAME.events.map((e) => `<li><b>${e.icon} ${e.title}</b> <span class="pill">${e.daysLeft}d left</span><br><span class="small">${e.desc}</span></li>`).join('')
      : '<li class="muted">No active world events right now.</li>';

    const shore = planet.pleasure
      ? `<div class="card" style="background:#ffe9f6">
           <h3>🎡 Pleasure World Perk</h3>
           <p>Your crew is itching for shore leave on ${planet.name}!</p>
           <button class="btn btn-pink" data-action="shore">🏖️ Grant Shore Leave (+25 happiness)</button>
         </div>` : '';

    return `<div class="grid cols-2">
      <div class="card" style="border-color:${planet.color}">
        <h3><span class="planet-dot" style="background:${planet.color}"></span> ${planet.name} — ${planet.theme}</h3>
        <p>${planet.blurb}</p>
        <p><b>Produces (buy cheap):</b><br>${tagList(planet.produces, 'make')}</p>
        <p><b>Wants (sell high):</b><br>${tagList(planet.demands, 'want')}</p>
      </div>
      <div class="card">
        <h3>🚀 Ship Status</h3>
        <ul class="clean">
          <li>Speed <b>${p.ship.speed.toFixed(2)}</b> · Efficiency <b>${p.ship.efficiency.toFixed(2)}</b></li>
          <li>Cargo <b>${p.cargoUsed}/${p.cargoCap}</b> · Fuel <b>${p.fuel}/${p.ship.fuelCap}</b></li>
          <li>Water <b>${p.water}/${p.ship.lifeSupport}</b> · Passengers <b>${p.passengers}/${p.ship.passengers}</b></li>
          <li>Crew <b>${p.crew}</b> · Happiness <b>${p.crewHappiness}</b> · Brand <b>${p.reputation}</b></li>
          <li>Delivered <b>${p.stats.delivered}</b> · Failed <b>${p.stats.failed}</b> · Trips <b>${p.stats.trips}</b></li>
        </ul>
      </div>
      <div class="card">
        <h3>📦 Cargo Manifest</h3>
        <ul class="clean">${cargoRows}</ul>
      </div>
      <div class="card">
        <h3>🌐 World Events</h3>
        <ul class="clean">${events}</ul>
      </div>
      ${shore}
    </div>`;
  }

  function priceClass(price, base) {
    if (price < base * 0.85) return 'cheap';
    if (price > base * 1.15) return 'dear';
    return '';
  }

  function renderMarket() {
    const p = GAME.player;
    const here = p.location;
    const prices = GAME.prices[here];
    const rows = GAME.goods.map((g) => {
      const pr = prices[g.id];
      const have = p.cargo[g.id] || 0;
      return `<tr>
        <td>${g.icon} ${g.name}</td>
        <td class="num">${have}</td>
        <td class="num ${priceClass(pr.buy, g.basePrice)}">${fmt(pr.buy)}c</td>
        <td class="num ${priceClass(pr.sell, g.basePrice)}">${fmt(pr.sell)}c</td>
        <td><input type="number" min="1" value="1" id="qty-${g.id}" style="width:64px"></td>
        <td>
          <button class="btn btn-sm btn-green" data-action="buy" data-good="${g.id}">Buy</button>
          <button class="btn btn-sm btn-blue" data-action="sell" data-good="${g.id}">Sell</button>
        </td>
      </tr>`;
    }).join('');

    // scouting matrix: sell price for each good at each planet
    const head = '<th>Good</th>' + GAME.planets.map((pl) => `<th title="${pl.name}">${pl.name.slice(0, 4)}</th>`).join('');
    const matrix = GAME.goods.map((g) => {
      const cells = GAME.planets.map((pl) => {
        const sp = GAME.prices[pl.id][g.id].sell;
        const cls = priceClass(sp, g.basePrice);
        const cur = pl.id === here ? 'style="outline:3px solid #000"' : '';
        return `<td class="num ${cls}" ${cur}>${fmt(sp)}</td>`;
      }).join('');
      return `<tr><td>${g.icon} ${g.name}</td>${cells}</tr>`;
    }).join('');

    return `<div class="grid cols-2">
      <div class="card">
        <h3>🛒 Trading at ${planetMap()[here].name}</h3>
        <table>
          <tr><th>Commodity</th><th>Hold</th><th>Buy</th><th>Sell</th><th>Qty</th><th></th></tr>
          ${rows}
        </table>
        <p class="small">Buy where it's <span class="cheap">cheap (green)</span>, sell where it's <span class="dear">dear (red)</span>.</p>
      </div>
      <div class="card">
        <h3>⛽ Ship Supplies</h3>
        <p>Propulsion fuel: <b>${p.fuel}/${p.ship.fuelCap}</b> · ${fmt(GAME.fuelPrice)}c each</p>
        <div class="row">
          <input type="number" min="1" value="20" id="qty-fuel-buy">
          <button class="btn btn-sm btn-green" data-action="refuel">Refuel</button>
        </div>
        <hr>
        <p>Crew water: <b>${p.water}/${p.ship.lifeSupport}</b> · ${fmt(prices.water.buy)}c each</p>
        <div class="row">
          <input type="number" min="1" value="20" id="qty-water-crew">
          <button class="btn btn-sm btn-blue" data-action="water">Load Water</button>
        </div>
        <p class="small">Crew + passengers drink 1 litre each per travel-day. Don't run dry!</p>
      </div>
      <div class="card" style="grid-column:1/-1">
        <h3>📈 Galactic Stock Market — sell prices by planet</h3>
        <table><tr>${head}</tr>${matrix}</table>
        <p class="small">Prices are shared across every captain in the universe and shift as people trade & events strike.</p>
      </div>
    </div>`;
  }

  function renderTravel() {
    const p = GAME.player;
    const here = p.location;
    // map
    const maxPos = Math.max(...GAME.planets.map((pl) => pl.pos));
    const minPos = Math.min(...GAME.planets.map((pl) => pl.pos));
    const dots = GAME.planets.map((pl) => {
      const left = 6 + ((pl.pos - minPos) / (maxPos - minPos)) * 88;
      return `<div class="planet ${pl.id === here ? 'cur' : ''}" style="left:${left}%; background:${pl.color}">
        ${pl.id === here ? '🚀' : ''}<span class="lbl">${pl.name}</span></div>`;
    }).join('');
    const stars = Array.from({ length: 40 }, () => `<span class="star" style="left:${Math.random() * 100}%;top:${Math.random() * 100}%"></span>`).join('');

    const dests = GAME.planets.filter((pl) => pl.id !== here).map((pl) => {
      const q = GAME.tripQuotes[pl.id] || {};
      const modeBtns = ['eco', 'cruise', 'burn'].map((m) => {
        const qq = q[m];
        if (!qq) return '';
        const can = p.fuel >= qq.fuelNeeded;
        return `<button class="btn btn-sm ${m === 'burn' ? 'btn-red' : m === 'eco' ? 'btn-green' : 'btn-blue'}"
          data-action="travel" data-to="${pl.id}" data-mode="${m}" ${can ? '' : 'disabled'}
          title="${qq.tripDays} days · ${qq.fuelNeeded} fuel · ${qq.waterNeeded} water">
          ${GAME.speedModes[m].label}: ${qq.tripDays}d / ⛽${qq.fuelNeeded}</button>`;
      }).join(' ');
      return `<tr>
        <td><span class="planet-dot" style="background:${pl.color}"></span> <b>${pl.name}</b><br><span class="small">${pl.theme} · ${pl.distance} ls</span></td>
        <td>${tagList(pl.produces, 'make')}${tagList(pl.demands, 'want')}</td>
        <td>${modeBtns}</td>
      </tr>`;
    }).join('');

    return `<div class="map">${stars}${dots}</div>
      <div class="card">
        <h3>🚀 Plot a Course from ${planetMap()[here].name}</h3>
        <p class="small">Pick a speed: <b>Eco</b> saves fuel but is slow · <b>Cruise</b> is balanced · <b>Burn</b> is fast but thirsty. Longer trips drink more crew water.</p>
        <table>
          <tr><th>Destination</th><th>Trade</th><th>Engage (days / fuel)</th></tr>
          ${dests}
        </table>
      </div>`;
  }

  function renderShipyard() {
    const p = GAME.player;
    const cards = GAME.upgrades.map((u) => {
      const lvl = `Lv ${u.level}/${u.maxLevel}`;
      const btn = u.maxed
        ? `<button class="btn btn-sm" disabled>MAXED ⭐</button>`
        : `<button class="btn btn-sm btn-green" data-action="upgrade" data-key="${u.key}" ${p.money >= u.cost ? '' : 'disabled'}>Buy · ${fmt(u.cost)}c</button>`;
      const cur = p.ship[u.stat];
      return `<div class="card">
        <h3>${u.icon} ${u.name} <span class="pill">${lvl}</span></h3>
        <p>${u.desc}</p>
        <p>Current <b>${u.stat}</b>: <span class="big-num">${typeof cur === 'number' ? cur.toFixed(2).replace(/\.00$/, '') : cur}</span></p>
        ${btn}
      </div>`;
    }).join('');
    return `<p>Forgeheim's shipwrights will fit upgrades to your <b>Starter</b> hull. Each level costs more — and world events can spike prices!</p>
      <div class="grid cols-3">${cards}</div>`;
  }

  function renderContracts() {
    const p = GAME.player;
    const here = p.location;
    const offers = p.contracts.filter((c) => !c.accepted && c.from === here);
    const carrying = p.contracts.filter((c) => c.accepted);

    const offerRows = offers.length ? offers.map((c) => `<tr>
        <td>${c.type === 'passenger' ? '🧳' : '📦'} ${c.title}</td>
        <td class="num">${fmt(c.reward)}c</td>
        <td class="num">day ${c.deadlineDay}</td>
        <td><button class="btn btn-sm btn-green" data-action="accept" data-id="${c.id}">Accept</button></td>
      </tr>`).join('') : '<tr><td colspan="4" class="muted">No jobs here right now. Run an ad or refresh.</td></tr>';

    const carryRows = carrying.length ? carrying.map((c) => {
      const overdue = GAME.day > c.deadlineDay;
      return `<tr>
        <td>${c.type === 'passenger' ? '🧳' : '📦'} ${c.title}</td>
        <td>→ ${planetMap()[c.to].name}</td>
        <td class="num">${fmt(c.reward)}c</td>
        <td class="num ${overdue ? 'dear' : ''}">day ${c.deadlineDay}${overdue ? ' ⚠️' : ''}</td>
      </tr>`;
    }).join('') : '<tr><td colspan="4" class="muted">Not carrying any contracted jobs.</td></tr>';

    return `<div class="grid cols-2">
      <div class="card">
        <h3>📦 Jobs at ${planetMap()[here].name}</h3>
        <table><tr><th>Job</th><th>Pays</th><th>Deadline</th><th></th></tr>${offerRows}</table>
        <br><button class="btn btn-sm" data-action="refresh-contracts">🔄 Refresh Offers</button>
        <p class="small">Accepting a cargo job loads goods into your hold; passenger jobs fill berths. Deliver before the deadline (current day ${GAME.day}) or your brand suffers!</p>
      </div>
      <div class="card">
        <h3>🚚 In Progress</h3>
        <table><tr><th>Job</th><th>To</th><th>Pays</th><th>Deadline</th></tr>${carryRows}</table>
      </div>
    </div>`;
  }

  function renderMarketing() {
    const p = GAME.player;
    const cards = GAME.adChannels.map((c) => `<div class="card">
      <h3>${c.icon} ${c.name}</h3>
      <p>Reach <b>${c.reach}</b> · Cost <b>${fmt(c.cost)}c</b></p>
      <button class="btn btn-sm btn-pink" data-action="ad" data-channel="${c.key}" ${p.money >= c.cost ? '' : 'disabled'}>Run Campaign</button>
    </div>`).join('');
    return `<div class="card" style="background:#fff3fb">
        <h3>📣 Marketing Department</h3>
        <p>Brand reputation: <b>${p.reputation}/100</b> · Current hype: <b>${p.hype}</b></p>
        <p class="small">Ads convert to <b>hype</b>, which spins up more & richer contract offers. A stronger brand makes every ad work harder. But miss a delivery deadline and your reputation — and future ad payoff — takes a hit!</p>
      </div>
      <div class="grid cols-2">${cards}</div>`;
  }

  function renderBank() {
    const p = GAME.player;
    const owed = p.loan.balance;
    return `<div class="grid cols-2">
      <div class="card">
        <h3>🏦 Tycho Mutual Bank</h3>
        <p>Outstanding loan: <span class="big-num ${owed > 0 ? 'dear' : 'cheap'}">${fmt(owed)}c</span></p>
        <p>Credit limit: <b>${fmt(p.loan.cap)}c</b> · Daily interest: <b>1.2%</b></p>
        <p class="small">Interest compounds every game-day on what you owe. Borrow to grow faster — just don't drown in it.</p>
      </div>
      <div class="card">
        <h3>💸 Transact</h3>
        <div class="row"><input type="number" min="1" value="1000" id="loanAmt"></div>
        <div class="row" style="margin-top:10px">
          <button class="btn btn-sm btn-green" data-action="loan-take">Borrow</button>
          <button class="btn btn-sm btn-red" data-action="loan-repay">Repay</button>
        </div>
      </div>
    </div>`;
  }

  function renderBoard() {
    const recent = GAME.leaderboard.length
      ? GAME.leaderboard.map((r) => `<li><b>${r.name}</b> delivered ${r.text} for ${fmt(r.reward)}c <span class="small">(day ${r.day})</span></li>`).join('')
      : '<li class="muted">No deliveries logged yet — be the first!</li>';
    return `<div class="grid cols-2">
      <div class="card">
        <h3>🏆 Recent Deliveries (all captains)</h3>
        <ul class="clean">${recent}</ul>
        <p class="small">Every captain shares one universe. Their trades move the prices you see.</p>
      </div>
      <div class="card">
        <h3>🤖 Build a Bot</h3>
        <p>The whole game is one authenticated API. Point a script at it and compete!</p>
        <ul class="clean">
          <li><code>POST /api/register</code> → bearer token</li>
          <li><code>GET /api/state</code> with <code>Authorization: Bearer …</code></li>
          <li><code>POST /api/buy /sell /travel /upgrade …</code></li>
        </ul>
        <p><a href="/api/info" target="_blank">📖 Full endpoint reference</a></p>
      </div>
    </div>`;
  }

  // ========================================================================
  //  ACTION HANDLING (event delegation)
  // ========================================================================
  document.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn || traveling) return;
    const a = btn.dataset.action;
    const qtyOf = (id, def) => Math.max(1, parseInt(($('#' + id) || {}).value, 10) || def || 1);

    try {
      let res;
      switch (a) {
        case 'buy':   res = await API.buy(btn.dataset.good, qtyOf('qty-' + btn.dataset.good)); afterAction(res, `Bought ${res.result.bought} ${goodMap()[btn.dataset.good].name} for ${fmt(res.result.cost)}c`); break;
        case 'sell':  res = await API.sell(btn.dataset.good, qtyOf('qty-' + btn.dataset.good)); afterAction(res, `Sold ${res.result.sold} ${goodMap()[btn.dataset.good].name} for ${fmt(res.result.revenue)}c`); break;
        case 'refuel': res = await API.refuel(qtyOf('qty-fuel-buy', 20)); afterAction(res, `Refuelled ${res.result.refuelled} for ${fmt(res.result.cost)}c`); break;
        case 'water': res = await API.water(qtyOf('qty-water-crew', 20)); afterAction(res, `Loaded ${res.result.loaded}L water for ${fmt(res.result.cost)}c`); break;
        case 'upgrade': res = await API.upgrade(btn.dataset.key); afterAction(res, `Upgraded! Lv ${res.result.level}`); break;
        case 'ad':    res = await API.ad(btn.dataset.channel); afterAction(res, `Campaign live! +${res.result.hypeGained} hype`); break;
        case 'accept': res = await API.acceptContract(btn.dataset.id); afterAction(res, `Job accepted — cargo loaded`); break;
        case 'refresh-contracts': res = await API.refreshContracts(); afterAction(res, 'New offers posted'); break;
        case 'loan-take': res = await API.loan('take', qtyOf('loanAmt', 1000)); afterAction(res, `Borrowed ${fmt(res.result.borrowed)}c`); break;
        case 'loan-repay': res = await API.loan('repay', qtyOf('loanAmt', 1000)); afterAction(res, `Repaid ${fmt(res.result.repaid)}c`); break;
        case 'shore': res = await API.shoreLeave(); afterAction(res, `Shore leave granted! Crew happiness ${res.result.crewHappiness}`); break;
        case 'travel': await doTravel(btn.dataset.to, btn.dataset.mode); break;
      }
    } catch (err) {
      toast(err.message, true);
    }
  });

  function afterAction(res, msg) {
    applyState(res.state);
    render();
    if (msg) toast(msg);
  }

  // ========================================================================
  //  TRAVEL ANIMATION
  // ========================================================================
  async function doTravel(to, mode) {
    traveling = true;
    let res;
    try {
      res = await API.travel(to, mode);
    } catch (err) {
      traveling = false;
      toast(err.message, true);
      return;
    }
    await playTravel(res, to);
    applyState(res.state);
    traveling = false;
    currentTab = 'bridge';
    $$('#tabs .tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === 'bridge'));
    $$('.tab-panel').forEach((pnl) => pnl.classList.toggle('hidden', pnl.dataset.panel !== 'bridge'));
    render();
  }

  function playTravel(res, toId) {
    return new Promise((resolve) => {
      const screen = $('#travelScreen');
      const planet = planetMap()[toId];
      const trip = res.result.trip;
      const duration = Math.max(1400, Math.min(5200, trip.tripDays * 360));

      $('#travelTitle').textContent = `🚀 ${trip.mode} to ${planet.name}`;
      $('#travelSub').textContent = `${trip.dist} light-seconds · ${trip.tripDays} days · ⛽${trip.fuelNeeded} fuel · 💧${trip.waterNeeded} water`;
      $('#travelProgress').style.width = '0%';
      $('#travelLog').classList.add('hidden');
      screen.classList.remove('hidden');

      // canvas starfield
      const canvas = $('#starfield');
      const ctx = canvas.getContext('2d');
      canvas.width = window.innerWidth; canvas.height = window.innerHeight;
      const stars = Array.from({ length: 140 }, () => ({
        x: Math.random() * canvas.width, y: Math.random() * canvas.height,
        len: 4 + Math.random() * 26, sp: 3 + Math.random() * 11,
      }));

      const startT = performance.now();
      let raf;
      function frame(now) {
        const t = Math.min(1, (now - startT) / duration);
        $('#travelProgress').style.width = (t * 100).toFixed(1) + '%';

        ctx.fillStyle = '#06081c'; ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.strokeStyle = 'rgba(255,255,255,.8)'; ctx.lineWidth = 2;
        for (const s of stars) {
          ctx.beginPath(); ctx.moveTo(s.x, s.y); ctx.lineTo(s.x + s.len, s.y); ctx.stroke();
          s.x -= s.sp; if (s.x < -s.len) { s.x = canvas.width + Math.random() * 60; s.y = Math.random() * canvas.height; }
        }
        // destination planet swelling on the right
        const pr = 8 + t * 70;
        ctx.beginPath(); ctx.arc(canvas.width - 120, canvas.height / 2, pr, 0, Math.PI * 2);
        ctx.fillStyle = planet.color; ctx.fill(); ctx.lineWidth = 3; ctx.strokeStyle = '#000'; ctx.stroke();
        // our ship gliding left→right
        const shipX = canvas.width * (0.08 + t * 0.72);
        ctx.font = '46px serif'; ctx.textBaseline = 'middle';
        ctx.fillText('🚀', shipX, canvas.height / 2);

        if (t < 1) { raf = requestAnimationFrame(frame); }
        else { cancelAnimationFrame(raf); showArrival(); }
      }
      raf = requestAnimationFrame(frame);

      function showArrival() {
        const log = res.result.log || [];
        const lines = log.length
          ? log.map((l) => `<div class="line ${l.kind}">${l.text}</div>`).join('')
          : '<div class="line muted">Smooth, uneventful flight.</div>';
        const box = $('#travelLog');
        box.innerHTML = `<h3>📍 Arrived at ${planet.name} (day ${res.state.day})</h3>${lines}
          <div style="text-align:center;margin-top:12px"><button class="btn btn-green" id="contBtn">Continue ▶</button></div>`;
        box.classList.remove('hidden');
        $('#contBtn').addEventListener('click', () => {
          screen.classList.add('hidden');
          resolve();
        }, { once: true });
      }
    });
  }

  // go!
  start();
})();
