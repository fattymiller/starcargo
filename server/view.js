'use strict';

// ---------------------------------------------------------------------------
// Builds the single JSON snapshot the client (or a bot) reads each refresh.
// Everything the UI needs in one GET /api/state call. Never leaks tokens.
// ---------------------------------------------------------------------------

const D = require('./data');
const W = require('./world');
const G = require('./game');

function viewState(state, player) {
  const here = player.location;

  // Per-planet price matrix: buy/sell for every good at every planet, so the
  // player can scout trade routes from the control panel.
  const priceMatrix = {};
  for (const p of D.PLANETS) {
    priceMatrix[p.id] = {};
    for (const g of D.GOODS) {
      const mid = W.planetPrice(state, p.id, g.id);
      priceMatrix[p.id][g.id] = {
        buy: Math.round(mid * G.BUY_SPREAD),
        sell: Math.round(mid * G.SELL_SPREAD),
      };
    }
  }

  const planets = D.PLANETS.map((p) => ({
    id: p.id, name: p.name, theme: p.theme, color: p.color, blurb: p.blurb,
    pos: p.pos, produces: p.produces, demands: p.demands, pleasure: !!p.pleasure,
    distance: G.distanceBetween(here, p.id),
    here: p.id === here,
  }));

  const upgrades = Object.entries(D.UPGRADES).map(([key, u]) => ({
    key, name: u.name, icon: u.icon, desc: u.desc, stat: u.stat, step: u.step,
    level: player.upgradeLevels[key], maxLevel: u.maxLevel,
    maxed: player.upgradeLevels[key] >= u.maxLevel,
    cost: player.upgradeLevels[key] >= u.maxLevel ? null : G.upgradeCost(state, player, key),
  }));

  const adChannels = Object.entries(D.AD_CHANNELS).map(([key, c]) => ({
    key, name: c.name, icon: c.icon, cost: c.cost, reach: c.reach,
  }));

  // Quote a cruise-mode trip to each other planet, plus all three speed modes
  // to the most relevant. We give per-mode quotes for every destination so the
  // travel screen can show the trade-off.
  const tripQuotes = {};
  for (const p of D.PLANETS) {
    if (p.id === here) continue;
    tripQuotes[p.id] = {};
    for (const mode of Object.keys(G.SPEED_MODES)) {
      try { tripQuotes[p.id][mode] = G.quoteTrip(state, player, p.id, mode); }
      catch (_) { /* same planet etc. */ }
    }
  }

  return {
    day: state.gameDay,
    player: {
      id: player.id,
      name: player.name,
      money: Math.floor(player.money),
      location: here,
      ship: player.ship,
      fuel: Math.floor(player.fuel),
      water: Math.floor(player.water),
      cargo: player.cargo,
      cargoUsed: G.cargoUsed(player),
      cargoCap: player.ship.cargo,
      crew: player.crew,
      passengers: player.passengers,
      crewHappiness: Math.round(player.crewHappiness),
      reputation: Math.round(player.reputation),
      hype: Math.round(player.hype),
      loan: { balance: Math.ceil(player.loan.balance || 0), cap: G.loanCap(state, player) },
      contracts: player.contracts,
      stats: player.stats,
      netWorth: G.netWorth(state, player),
      lastHolidayDay: player.lastHolidayDay,
    },
    goods: D.GOODS,
    planets,
    currentPlanet: planets.find((p) => p.here),
    prices: priceMatrix,
    fuelPrice: Math.round(W.globalPrice(state, 'fuel') * W.fuelPriceMultiplier(state) * G.BUY_SPREAD),
    events: state.events.map((e) => ({
      title: e.title, icon: e.icon, desc: e.desc,
      daysLeft: Math.max(0, e.expiresDay - state.gameDay),
    })),
    upgrades,
    adChannels,
    speedModes: G.SPEED_MODES,
    tripQuotes,
    leaderboard: state.leaderboardLog.slice(0, 12),
  };
}

module.exports = { viewState };
