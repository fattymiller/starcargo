'use strict';

// ---------------------------------------------------------------------------
// The living, shared world: the global stock market and world events. Prices
// here are common to every player, so one captain dumping water on a drought
// planet nudges the price for everyone — the multiplayer hook.
// ---------------------------------------------------------------------------

const D = require('./data');

function rand(min, max) { return min + Math.random() * (max - min); }
function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

// Seed market prices at each good's base price if missing.
function initMarket(state) {
  for (const g of D.GOODS) {
    if (!state.market[g.id]) state.market[g.id] = { price: g.basePrice };
  }
}

// Product of all active event multipliers for a given good's global price.
function eventGoodMultiplier(state, goodId) {
  let m = 1;
  for (const ev of state.events) {
    if (ev.goodEffects && ev.goodEffects[goodId]) m *= ev.goodEffects[goodId];
  }
  return m;
}

// Extra demand multiplier for a good at a specific planet (event-driven).
function eventPlanetDemand(state, planetId, goodId) {
  let m = 1;
  for (const ev of state.events) {
    const pd = ev.planetDemand && ev.planetDemand[planetId];
    if (pd && pd[goodId]) m *= pd[goodId];
  }
  return m;
}

function upgradeCostMultiplier(state) {
  let m = 1;
  for (const ev of state.events) if (ev.upgradeCostMult) m *= ev.upgradeCostMult;
  return m;
}

function travelFuelMultiplier(state) {
  let m = 1;
  for (const ev of state.events) if (ev.travelFuelMult) m *= ev.travelFuelMult;
  return m;
}

function fuelPriceMultiplier(state) {
  let m = 1;
  for (const ev of state.events) if (ev.fuelPriceMult) m *= ev.fuelPriceMult;
  return m;
}

// Live global price for a good (shared across all players).
function globalPrice(state, goodId) {
  initMarket(state);
  return state.market[goodId].price;
}

// What this planet charges (buy) / pays (sell) for a good right now.
// Buy and sell are the same mid-price here; a small spread is applied in game.js.
function planetPrice(state, planetId, goodId) {
  const planet = D.planetById(planetId);
  const base = globalPrice(state, goodId);
  let mult = 1;
  if (planet.produces.includes(goodId)) mult *= D.PRODUCE_MULTIPLIER;
  if (planet.demands.includes(goodId)) mult *= D.DEMAND_MULTIPLIER;
  mult *= eventPlanetDemand(state, planetId, goodId);
  return Math.max(1, Math.round(base * mult));
}

// A trade nudges the shared global price: buying pushes up, selling pushes down.
// `qty` positive = bought (demand), negative = sold (supply).
function applyTradePressure(state, goodId, qty) {
  initMarket(state);
  const good = D.goodById(goodId);
  const m = state.market[goodId];
  // Scale impact so a starter-hold trade moves the price a couple of percent.
  const impact = clamp(qty / 400, -0.08, 0.08);
  m.price = clamp(m.price * (1 + impact), good.basePrice * 0.25, good.basePrice * 4);
}

// Advance the single shared clock by one day: drift prices, roll events,
// charge interest. Called both by the idle world tick and by travel, so the
// universe evolves whether players are active or not.
function advanceOneDay(state) {
  initMarket(state);
  state.gameDay += 1;

  // Mean-reverting random walk toward an event-adjusted target.
  for (const g of D.GOODS) {
    const m = state.market[g.id];
    const target = g.basePrice * eventGoodMultiplier(state, g.id);
    const noise = rand(-g.volatility, g.volatility);
    const pull = (target - m.price) * 0.12; // gentle reversion
    m.price = clamp(m.price + pull + m.price * noise, g.basePrice * 0.25, g.basePrice * 4);
    m.price = Math.round(m.price * 100) / 100;
  }

  // Expire finished events.
  state.events = state.events.filter((ev) => ev.expiresDay > state.gameDay);

  // Maybe spawn a new event (avoid duplicates of the same template).
  if (Math.random() < D.EVENT_SPAWN_CHANCE) {
    const active = new Set(state.events.map((e) => e.templateId));
    const choices = D.EVENT_TEMPLATES.filter((t) => !active.has(t.id));
    if (choices.length) {
      const t = choices[Math.floor(Math.random() * choices.length)];
      state.events.push({
        templateId: t.id,
        title: t.title,
        icon: t.icon,
        desc: t.desc,
        startedDay: state.gameDay,
        expiresDay: state.gameDay + t.durationDays,
        goodEffects: t.goodEffects || null,
        planetDemand: t.planetDemand || null,
        upgradeCostMult: t.upgradeCostMult || null,
        travelFuelMult: t.travelFuelMult || null,
        fuelPriceMult: t.fuelPriceMult || null,
      });
    }
  }

  // Daily upkeep for every player.
  for (const id of Object.keys(state.players)) {
    const p = state.players[id];
    // Loan interest compounds daily on the outstanding balance.
    if (p.loan && p.loan.balance > 0) {
      p.loan.balance = Math.round(p.loan.balance * (1 + D.LOAN.dailyInterest) * 100) / 100;
    }
    // Brand reputation slowly drifts back toward neutral (50).
    if (typeof p.reputation === 'number') {
      p.reputation += (50 - p.reputation) * 0.02;
      p.reputation = clamp(Math.round(p.reputation * 10) / 10, 0, 100);
    }
    // Hype cools off over time if you stop advertising.
    if (p.hype > 0) p.hype = Math.max(0, Math.round((p.hype - 4) * 10) / 10);
  }
}

// Advance the clock by n days (travel uses this; idle tick passes 1).
function advanceDays(state, n) {
  for (let i = 0; i < Math.max(1, Math.round(n)); i++) advanceOneDay(state);
}

// The real-time idle heartbeat: one day per tick.
function worldTick(state) {
  advanceOneDay(state);
}

module.exports = {
  initMarket,
  globalPrice,
  planetPrice,
  applyTradePressure,
  advanceDays,
  worldTick,
  eventPlanetDemand,
  upgradeCostMultiplier,
  travelFuelMultiplier,
  fuelPriceMultiplier,
};
