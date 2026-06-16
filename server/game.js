'use strict';

// ---------------------------------------------------------------------------
// All player actions live here. Every function takes the shared `state` and a
// `player`, mutates them, and returns a small result object. Validation throws
// GameError, which the API layer turns into a 400 with a friendly message.
// ---------------------------------------------------------------------------

const D = require('./data');
const W = require('./world');
const store = require('./store');

class GameError extends Error {}
function fail(msg) { throw new GameError(msg); }
function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function round2(v) { return Math.round(v * 100) / 100; }

// Buy/sell spread: you buy a hair above and sell a hair below mid-price.
const BUY_SPREAD = 1.06;
const SELL_SPREAD = 0.94;

// Travel speed/fuel trade-offs the captain can pick per trip.
const SPEED_MODES = {
  eco:    { label: 'Eco',    speedFactor: 0.7, fuelFactor: 0.65 },
  cruise: { label: 'Cruise', speedFactor: 1.0, fuelFactor: 1.0 },
  burn:   { label: 'Burn',   speedFactor: 1.6, fuelFactor: 1.9 },
};

// --- Player lifecycle ------------------------------------------------------

function createPlayer(state, name) {
  name = String(name || '').trim().slice(0, 24) || 'Captain';
  const token = store.newToken();
  const id = store.newId('p');
  const ship = Object.assign({}, D.STARTER_SHIP);
  const player = {
    id,
    name,
    token,
    money: D.STARTING_MONEY,
    location: D.PLANETS[0].id,
    ship,
    upgradeLevels: Object.fromEntries(Object.keys(D.UPGRADES).map((k) => [k, 0])),
    fuel: ship.fuelCap,
    water: ship.lifeSupport,
    cargo: {},                 // goodId -> qty
    crew: D.STARTING_CREW,
    passengers: 0,
    crewHappiness: 75,
    reputation: 50,            // brand strength, 0-100
    hype: 0,                   // advertising hype pool, fuels demand
    loan: { balance: 0 },
    contracts: [],             // offered + accepted jobs
    transit: null,
    stats: { delivered: 0, failed: 0, earned: 0, trips: 0 },
    createdAt: Date.now(),
    lastHolidayDay: -999,
  };
  state.players[id] = player;
  state.tokens[token] = id;
  refreshContracts(state, player); // give them some starting jobs
  store.save();
  return player;
}

function playerByToken(state, token) {
  const id = state.tokens[token];
  return id ? state.players[id] : null;
}

// --- Helpers ---------------------------------------------------------------

function cargoUsed(player) {
  return Object.values(player.cargo).reduce((a, b) => a + b, 0);
}

function netWorth(state, player) {
  let goods = 0;
  for (const [g, q] of Object.entries(player.cargo)) {
    goods += W.globalPrice(state, g) * q;
  }
  // Rough resale value of fitted upgrades.
  let shipVal = 2000;
  for (const [key, lvl] of Object.entries(player.upgradeLevels)) {
    const u = D.UPGRADES[key];
    for (let i = 0; i < lvl; i++) shipVal += u.baseCost * Math.pow(u.costGrowth, i) * 0.5;
  }
  return Math.round(player.money + goods + shipVal - (player.loan.balance || 0));
}

function distanceBetween(a, b) {
  return Math.abs(D.planetById(a).pos - D.planetById(b).pos);
}

// --- Travel ----------------------------------------------------------------

function quoteTrip(state, player, toId, mode) {
  const m = SPEED_MODES[mode] || SPEED_MODES.cruise;
  if (!D.planetById(toId)) fail('Unknown destination.');
  if (toId === player.location) fail('You are already there.');
  const dist = distanceBetween(player.location, toId);
  const tripDays = Math.max(1, Math.ceil(dist / (player.ship.speed * m.speedFactor)));
  const fuelNeeded = Math.ceil(
    dist * player.ship.efficiency * m.fuelFactor * W.travelFuelMultiplier(state)
  );
  const people = player.crew + player.passengers;
  const waterNeeded = round2(tripDays * people * D.WATER_PER_PERSON_PER_DAY);
  return { toId, mode: m.label, dist, tripDays, fuelNeeded, waterNeeded, people };
}

function travel(state, player, toId, mode) {
  const q = quoteTrip(state, player, toId, mode);
  if (player.fuel < q.fuelNeeded) {
    fail(`Not enough fuel. Need ${q.fuelNeeded}, have ${Math.floor(player.fuel)}. Refuel first.`);
  }

  const log = [];
  player.fuel = round2(player.fuel - q.fuelNeeded);

  // Life support: ration if water runs short on the way.
  if (player.water < q.waterNeeded) {
    const shortfall = q.waterNeeded - player.water;
    player.water = 0;
    const hit = clamp(Math.round(shortfall * 6), 5, 60);
    player.crewHappiness = clamp(player.crewHappiness - hit, 0, 100);
    player.reputation = clamp(player.reputation - 4, 0, 100);
    log.push({ kind: 'warn', text: `💀 Water ran out mid-flight! Crew happiness -${hit}. Get bigger life support.` });
    // Angry passengers may bail (refunded contracts count as failed).
    if (player.passengers > 0 && Math.random() < 0.4) {
      log.push({ kind: 'warn', text: `😡 Some passengers demanded a refund over the dehydration.` });
    }
  } else {
    player.water = round2(player.water - q.waterNeeded);
  }

  // Advance the shared clock; the universe moves while you fly.
  W.advanceDays(state, q.tripDays);
  player.location = toId;
  player.transit = null;
  player.stats.trips += 1;

  // Resolve any deliveries that land here, and fail anything now overdue.
  resolveContractsOnArrival(state, player, log);

  // A fresh planet means fresh job offers.
  refreshContracts(state, player);

  store.save();
  return { trip: q, log, day: state.gameDay };
}

// --- Trading ---------------------------------------------------------------

function buy(state, player, goodId, qty) {
  if (!D.goodById(goodId)) fail('Unknown commodity.');
  qty = Math.floor(Number(qty));
  if (!(qty > 0)) fail('Quantity must be a positive whole number.');
  if (cargoUsed(player) + qty > player.ship.cargo) {
    fail(`Hold full. Free space: ${player.ship.cargo - cargoUsed(player)} units.`);
  }
  const unit = Math.round(W.planetPrice(state, player.location, goodId) * BUY_SPREAD);
  const cost = unit * qty;
  if (player.money < cost) fail(`Can't afford it. Cost ${cost}, you have ${Math.floor(player.money)}.`);
  player.money = round2(player.money - cost);
  player.cargo[goodId] = (player.cargo[goodId] || 0) + qty;
  W.applyTradePressure(state, goodId, qty); // shared price nudges up
  store.save();
  return { bought: qty, unit, cost, money: player.money };
}

function sell(state, player, goodId, qty) {
  if (!D.goodById(goodId)) fail('Unknown commodity.');
  qty = Math.floor(Number(qty));
  if (!(qty > 0)) fail('Quantity must be a positive whole number.');
  const have = player.cargo[goodId] || 0;
  if (have < qty) fail(`You only have ${have} of that aboard.`);
  const unit = Math.round(W.planetPrice(state, player.location, goodId) * SELL_SPREAD);
  const revenue = unit * qty;
  player.cargo[goodId] = have - qty;
  if (player.cargo[goodId] === 0) delete player.cargo[goodId];
  player.money = round2(player.money + revenue);
  player.stats.earned = round2(player.stats.earned + revenue);
  W.applyTradePressure(state, goodId, -qty); // shared price nudges down
  store.save();
  return { sold: qty, unit, revenue, money: player.money };
}

// --- Fuel & upgrades -------------------------------------------------------

function refuel(state, player, qty) {
  qty = Math.floor(Number(qty));
  if (!(qty > 0)) fail('Enter how much fuel to buy.');
  const space = player.ship.fuelCap - player.fuel;
  if (space <= 0) fail('Fuel tank is already full.');
  qty = Math.min(qty, Math.floor(space));
  const unit = Math.round(W.globalPrice(state, 'fuel') * W.fuelPriceMultiplier(state) * BUY_SPREAD);
  const cost = unit * qty;
  if (player.money < cost) fail(`Not enough money. ${qty} fuel costs ${cost}.`);
  player.money = round2(player.money - cost);
  player.fuel = round2(player.fuel + qty);
  store.save();
  return { refuelled: qty, unit, cost, fuel: player.fuel };
}

function upgradeCost(state, player, key) {
  const u = D.UPGRADES[key];
  const lvl = player.upgradeLevels[key];
  return Math.round(u.baseCost * Math.pow(u.costGrowth, lvl) * W.upgradeCostMultiplier(state));
}

function upgrade(state, player, key) {
  const u = D.UPGRADES[key];
  if (!u) fail('Unknown upgrade.');
  const lvl = player.upgradeLevels[key];
  if (lvl >= u.maxLevel) fail(`${u.name} is already maxed out.`);
  const cost = upgradeCost(state, player, key);
  if (player.money < cost) fail(`Need ${cost} for the ${u.name}. You have ${Math.floor(player.money)}.`);
  player.money = round2(player.money - cost);
  player.upgradeLevels[key] = lvl + 1;
  player.ship[u.stat] = round2(player.ship[u.stat] + u.step);
  // Topping up capacity-style upgrades feels good — fill the new headroom a bit.
  if (u.stat === 'fuelCap') player.fuel = Math.min(player.ship.fuelCap, player.fuel + u.step);
  if (u.stat === 'lifeSupport') player.water = Math.min(player.ship.lifeSupport, player.water + u.step);
  store.save();
  return { upgrade: key, level: lvl + 1, cost, ship: player.ship };
}

// --- Water for the crew (life support refill) ------------------------------

function buyWaterForCrew(state, player, qty) {
  qty = Math.floor(Number(qty));
  if (!(qty > 0)) fail('Enter how much water to load.');
  const space = player.ship.lifeSupport - player.water;
  if (space <= 0) fail('Water reserves are already full.');
  qty = Math.min(qty, Math.floor(space));
  const unit = Math.round(W.planetPrice(state, player.location, 'water') * BUY_SPREAD);
  const cost = unit * qty;
  if (player.money < cost) fail(`Not enough money. ${qty} litres costs ${cost}.`);
  player.money = round2(player.money - cost);
  player.water = round2(player.water + qty);
  store.save();
  return { loaded: qty, unit, cost, water: player.water };
}

// --- Advertising -----------------------------------------------------------

function runAd(state, player, channelKey) {
  const ch = D.AD_CHANNELS[channelKey];
  if (!ch) fail('Unknown ad channel.');
  if (player.money < ch.cost) fail(`The ${ch.name} costs ${ch.cost}. You have ${Math.floor(player.money)}.`);
  player.money = round2(player.money - ch.cost);
  // Reputation scales how much of the reach converts to usable hype (0.5x–1.5x).
  const repFactor = 0.5 + player.reputation / 100;
  const gained = Math.round(ch.reach * repFactor);
  player.hype += gained;
  // A good campaign also buffs the brand a touch.
  player.reputation = clamp(player.reputation + 1.5, 0, 100);
  // Hype spins up extra, juicier contract offers at the current planet.
  refreshContracts(state, player, true);
  store.save();
  return { channel: ch.name, cost: ch.cost, hypeGained: gained, hype: player.hype };
}

// --- Bank loans ------------------------------------------------------------

function loanCap(state, player) {
  return Math.max(D.LOAN.minCap, Math.round(netWorth(state, player) * D.LOAN.maxMultiplier));
}

function takeLoan(state, player, amount) {
  amount = Math.floor(Number(amount));
  if (!(amount > 0)) fail('Enter an amount to borrow.');
  const cap = loanCap(state, player);
  const headroom = cap - (player.loan.balance || 0);
  if (amount > headroom) fail(`The bank will only extend ${Math.max(0, headroom)} more credits right now.`);
  player.loan.balance = round2((player.loan.balance || 0) + amount);
  player.money = round2(player.money + amount);
  store.save();
  return { borrowed: amount, balance: player.loan.balance, money: player.money };
}

function repayLoan(state, player, amount) {
  amount = Math.floor(Number(amount));
  if (!(amount > 0)) fail('Enter an amount to repay.');
  const owed = player.loan.balance || 0;
  if (owed <= 0) fail('You have no loan to repay.');
  amount = Math.min(amount, Math.ceil(owed));
  if (player.money < amount) fail(`You only have ${Math.floor(player.money)} credits.`);
  player.money = round2(player.money - amount);
  player.loan.balance = round2(Math.max(0, owed - amount));
  store.save();
  return { repaid: amount, balance: player.loan.balance, money: player.money };
}

// --- Contracts (cargo + passengers) ----------------------------------------

// Build a set of job offers originating at the player's current planet. Hype
// from advertising makes offers more numerous and more lucrative.
function refreshContracts(state, player, fromAd = false) {
  // Keep already-accepted jobs; only the *unaccepted* offers get refreshed.
  const accepted = player.contracts.filter((c) => c.accepted);
  const here = player.location;
  const planet = D.planetById(here);
  const offers = [];

  const hypeBonus = clamp(player.hype / 100, 0, 1.2);
  const baseCount = 3 + Math.round(hypeBonus * 3) + (fromAd ? 2 : 0);
  const others = D.PLANET_IDS.filter((id) => id !== here);

  for (let i = 0; i < baseCount; i++) {
    const to = others[Math.floor(Math.random() * others.length)];
    const dist = distanceBetween(here, to);
    const isPassenger = Math.random() < 0.4 && player.ship.passengers > 0;

    if (isPassenger) {
      const seats = 1 + Math.floor(Math.random() * Math.min(4, player.ship.passengers));
      const reward = Math.round((40 + dist * 18) * seats * (1 + hypeBonus * 0.6));
      offers.push({
        id: store.newId('c'), type: 'passenger', from: here, to,
        qty: seats, reward,
        deadlineDay: state.gameDay + Math.max(4, Math.ceil(dist / player.ship.speed) + 3),
        accepted: false,
        title: `${seats} tourist${seats > 1 ? 's' : ''} → ${D.planetById(to).name}`,
      });
    } else {
      // Cargo job: planet tends to ship out what it produces.
      const goodId = planet.produces[Math.floor(Math.random() * planet.produces.length)]
        || D.GOOD_IDS[Math.floor(Math.random() * D.GOOD_IDS.length)];
      const qty = 4 + Math.floor(Math.random() * 12);
      const good = D.goodById(goodId);
      const reward = Math.round((good.basePrice * 0.5 + dist * good.basePrice * 0.08) * qty * (1 + hypeBonus * 0.6));
      offers.push({
        id: store.newId('c'), type: 'cargo', from: here, to,
        good: goodId, qty, reward,
        deadlineDay: state.gameDay + Math.max(4, Math.ceil(dist / player.ship.speed) + 3),
        accepted: false,
        title: `${qty} ${good.name} → ${D.planetById(to).name}`,
      });
    }
  }
  player.contracts = accepted.concat(offers);
}

function acceptContract(state, player, contractId) {
  const c = player.contracts.find((x) => x.id === contractId);
  if (!c) fail('That job is no longer available.');
  if (c.accepted) fail('You already took that job.');
  if (c.from !== player.location) fail('You can only pick up a job at its origin planet.');

  if (c.type === 'cargo') {
    if (cargoUsed(player) + c.qty > player.ship.cargo) {
      fail(`Not enough hold space for ${c.qty} units.`);
    }
    player.cargo[c.good] = (player.cargo[c.good] || 0) + c.qty;
  } else { // passenger
    if (player.passengers + c.qty > player.ship.passengers) {
      fail(`Not enough passenger berths. Free: ${player.ship.passengers - player.passengers}.`);
    }
    player.passengers += c.qty;
  }
  c.accepted = true;
  store.save();
  return { accepted: c };
}

// On arrival: pay out delivered jobs, penalise overdue ones.
function resolveContractsOnArrival(state, player, log) {
  const remaining = [];
  for (const c of player.contracts) {
    if (!c.accepted) {
      // Drop stale offers that belonged to the planet we just left.
      if (c.from !== player.location) continue;
      remaining.push(c);
      continue;
    }
    const overdue = state.gameDay > c.deadlineDay;
    const atDest = c.to === player.location;

    if (atDest && !overdue) {
      // Successful delivery!
      if (c.type === 'cargo') {
        player.cargo[c.good] = Math.max(0, (player.cargo[c.good] || 0) - c.qty);
        if (player.cargo[c.good] === 0) delete player.cargo[c.good];
      } else {
        player.passengers = Math.max(0, player.passengers - c.qty);
      }
      player.money = round2(player.money + c.reward);
      player.stats.delivered += 1;
      player.stats.earned = round2(player.stats.earned + c.reward);
      player.reputation = clamp(player.reputation + 3, 0, 100);
      player.crewHappiness = clamp(player.crewHappiness + 1, 0, 100);
      log.push({ kind: 'good', text: `✅ Delivered "${c.title}" for ${c.reward} credits! (+rep)` });
      logLeaderboard(state, player, c);
    } else if (overdue) {
      // Missed the deadline — brand damage and lost goods/passengers.
      if (c.type === 'cargo') {
        player.cargo[c.good] = Math.max(0, (player.cargo[c.good] || 0) - c.qty);
        if (player.cargo[c.good] === 0) delete player.cargo[c.good];
      } else {
        player.passengers = Math.max(0, player.passengers - c.qty);
      }
      const penalty = Math.round(c.reward * 0.3);
      player.money = round2(player.money - penalty);
      player.stats.failed += 1;
      player.reputation = clamp(player.reputation - 7, 0, 100);
      log.push({ kind: 'bad', text: `❌ Missed deadline on "${c.title}". Penalty ${penalty}, brand damaged.` });
    } else {
      // Still in transit toward its destination — keep carrying it.
      remaining.push(c);
    }
  }
  player.contracts = remaining;
}

function logLeaderboard(state, player, c) {
  state.leaderboardLog.unshift({
    name: player.name, text: c.title, reward: c.reward, day: state.gameDay,
  });
  state.leaderboardLog = state.leaderboardLog.slice(0, 30);
}

// --- Pleasure planet: crew shore leave --------------------------------------

function takeShoreLeave(state, player) {
  const planet = D.planetById(player.location);
  if (!planet.pleasure) fail('Shore leave is only available on a pleasure world like Funzo.');
  if (state.gameDay - player.lastHolidayDay < 5) fail('Your crew just had leave — give it a few days.');
  // Cost scales with crew size; happiness jumps.
  const cost = 120 * player.crew;
  if (player.money < cost) fail(`Shore leave for ${player.crew} crew costs ${cost} credits.`);
  player.money = round2(player.money - cost);
  player.crewHappiness = clamp(player.crewHappiness + 25, 0, 100);
  player.lastHolidayDay = state.gameDay;
  store.save();
  return { cost, crewHappiness: player.crewHappiness };
}

module.exports = {
  GameError, SPEED_MODES, BUY_SPREAD, SELL_SPREAD,
  createPlayer, playerByToken,
  cargoUsed, netWorth, distanceBetween,
  quoteTrip, travel,
  buy, sell, refuel, buyWaterForCrew,
  upgradeCost, upgrade,
  runAd,
  loanCap, takeLoan, repayLoan,
  refreshContracts, acceptContract,
  takeShoreLeave,
};
