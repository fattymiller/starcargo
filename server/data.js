'use strict';

// ---------------------------------------------------------------------------
// Static game data. All of the "design" lives here so the simulation in
// world.js / game.js stays generic. Nothing in this file mutates at runtime.
// ---------------------------------------------------------------------------

// Tradeable commodities. basePrice is the long-run anchor the live market
// drifts around. volatility controls how jumpy the random walk is.
const GOODS = [
  { id: 'water',       name: 'Water',        icon: '💧', basePrice: 10,  volatility: 0.06 },
  { id: 'food',        name: 'Food',         icon: '🍔', basePrice: 18,  volatility: 0.07 },
  { id: 'fuel',        name: 'Fuel Cells',   icon: '⛽', basePrice: 25,  volatility: 0.08 },
  { id: 'parts',       name: 'Ship Parts',   icon: '🔧', basePrice: 45,  volatility: 0.05 },
  { id: 'minerals',    name: 'Minerals',     icon: '⛏️', basePrice: 60,  volatility: 0.10 },
  { id: 'electronics', name: 'Electronics',  icon: '💾', basePrice: 110, volatility: 0.09 },
  { id: 'medicine',    name: 'Medicine',     icon: '💊', basePrice: 140, volatility: 0.11 },
  { id: 'luxury',      name: 'Luxury Goods', icon: '💎', basePrice: 200, volatility: 0.13 },
];

const GOOD_IDS = GOODS.map((g) => g.id);

// The 8 planets of the Tycho system. `pos` is a 1-D coordinate; the distance
// between two planets is the absolute difference, which drives travel time and
// fuel burn. `produces` goods are cheaper here, `demands` goods sell higher.
const PLANETS = [
  {
    id: 'aquaria', name: 'Aquaria', theme: 'Ocean World', color: '#2ba3e0',
    pos: 1, blurb: 'A planet of endless turquoise seas. Water is practically free.',
    produces: ['water'], demands: ['electronics', 'luxury'],
  },
  {
    id: 'verdant', name: 'Verdant', theme: 'Farm World', color: '#4caf3f',
    pos: 3, blurb: 'Rolling green megafarms feed half the system.',
    produces: ['food'], demands: ['parts', 'medicine'],
  },
  {
    id: 'forgeheim', name: 'Forgeheim', theme: 'Industrial World', color: '#e0772b',
    pos: 5, blurb: 'Smokestacks and shipyards. Where machines are born.',
    produces: ['parts', 'electronics'], demands: ['minerals', 'food'],
  },
  {
    id: 'glitteron', name: 'Glitteron', theme: 'Gem World', color: '#a24cd6',
    pos: 8, blurb: 'Crystal mountains glitter under a violet sky.',
    produces: ['luxury', 'minerals'], demands: ['food', 'water'],
  },
  {
    id: 'drystar', name: 'Drystar', theme: 'Desert World', color: '#e0c64c',
    pos: 11, blurb: 'A parched dust-bowl. They will pay anything for water.',
    produces: ['minerals'], demands: ['water', 'food'],
  },
  {
    id: 'medika', name: 'Medika', theme: 'Medical World', color: '#e0506b',
    pos: 14, blurb: 'Sterile white labs curing the system\'s ills.',
    produces: ['medicine'], demands: ['electronics', 'luxury'],
  },
  {
    id: 'funzo', name: 'Funzo', theme: 'Pleasure World', color: '#e85fb0',
    pos: 18, blurb: 'Neon beaches and theme parks. Your crew DREAMS of shore leave here.',
    produces: ['luxury'], demands: ['food', 'water'], pleasure: true,
  },
  {
    id: 'cryos', name: 'Cryos', theme: 'Ice Frontier', color: '#5fd6d6',
    pos: 22, blurb: 'A frozen frontier outpost mining ice and ore.',
    produces: ['water', 'minerals'], demands: ['food', 'parts', 'medicine'],
  },
];

const PLANET_IDS = PLANETS.map((p) => p.id);

// Price multipliers applied on top of the live global price, per planet.
const PRODUCE_MULTIPLIER = 0.62; // goods a planet makes are cheap to buy here
const DEMAND_MULTIPLIER = 1.55;  // goods a planet wants pay a premium here

// Starter ship. Upgrades raise individual stats. Stats:
//  speed         – higher = fewer travel days
//  cargo         – units of goods the hold can carry
//  fuelCap       – max fuel cells stored for propulsion
//  efficiency    – fuel burned per unit distance (lower is better)
//  passengers    – paying passenger berths
//  lifeSupport   – litres of water reserve for crew + passengers
const STARTER_SHIP = {
  speed: 1.0,
  cargo: 20,
  fuelCap: 120,
  efficiency: 1.0,
  passengers: 2,
  lifeSupport: 60,
};

// Upgrade tracks. Each purchase raises `stat` by `step` (efficiency steps are
// negative because lower is better) and the next level costs more.
const UPGRADES = {
  engine: {
    name: 'Ion Engine', icon: '🚀', stat: 'speed', step: 0.35,
    baseCost: 1500, costGrowth: 1.7, maxLevel: 6,
    desc: 'Bolt on bigger thrusters. +0.35 speed per level (faster trips).',
  },
  cargo: {
    name: 'Cargo Bay', icon: '📦', stat: 'cargo', step: 18,
    baseCost: 1200, costGrowth: 1.6, maxLevel: 8,
    desc: 'Expand the hold. +18 cargo units per level.',
  },
  tank: {
    name: 'Fuel Tank', icon: '🛢️', stat: 'fuelCap', step: 60,
    baseCost: 900, costGrowth: 1.55, maxLevel: 8,
    desc: 'Strap on extra tanks. +60 max fuel per level.',
  },
  thrusters: {
    name: 'Eco Thrusters', icon: '♻️', stat: 'efficiency', step: -0.12,
    baseCost: 2000, costGrowth: 1.8, maxLevel: 5,
    desc: 'Burn less per light-second. -0.12 fuel use per level.',
  },
  cabins: {
    name: 'Passenger Cabins', icon: '🛏️', stat: 'passengers', step: 4,
    baseCost: 1800, costGrowth: 1.65, maxLevel: 6,
    desc: 'Fit out berths. +4 passenger seats per level.',
  },
  lifesupport: {
    name: 'Life Support', icon: '🌿', stat: 'lifeSupport', step: 60,
    baseCost: 1400, costGrowth: 1.6, maxLevel: 6,
    desc: 'Bigger water reserves. +60 litres of life support per level.',
  },
};

// Advertising channels. Buying an ad spends money up front and converts to
// "hype" weighted by reach, modified by your brand reputation.
const AD_CHANNELS = {
  radio:     { name: 'Radio Spot',     icon: '📻', cost: 250,  reach: 12 },
  newspaper: { name: 'Newspaper Ad',   icon: '📰', cost: 600,  reach: 28 },
  magazine:  { name: 'Glossy Magazine',icon: '📖', cost: 1400, reach: 65 },
  online:    { name: 'Online Campaign',icon: '🖥️', cost: 3200, reach: 150 },
};

// Crew + passenger life-support consumption (litres of water per person/day).
const WATER_PER_PERSON_PER_DAY = 1.0;

// How many real seconds make up one "world tick" (market drift + event rolls).
const WORLD_TICK_SECONDS = 20;
// On each world tick there's this chance of a fresh world event spawning.
const EVENT_SPAWN_CHANCE = 0.18;

// World event templates. `effects` are price multipliers keyed by good id,
// and may also raise upgrade/part costs or planet-specific demand.
const EVENT_TEMPLATES = [
  {
    id: 'strike', title: 'Shipwrights Strike!', icon: '🪧',
    desc: 'Forgeheim workers downed tools — ship parts and upgrades cost more.',
    durationDays: 6, goodEffects: { parts: 1.5, electronics: 1.2 }, upgradeCostMult: 1.35,
  },
  {
    id: 'drought', title: 'Drought on Drystar', icon: '🏜️',
    desc: 'Drystar\'s wells ran dry. Water sells there at a huge premium.',
    durationDays: 8, planetDemand: { drystar: { water: 2.2, food: 1.4 } },
  },
  {
    id: 'techboom', title: 'Tech Boom', icon: '📈',
    desc: 'A gadget craze sweeps the system. Electronics are red hot.',
    durationDays: 5, goodEffects: { electronics: 1.6, parts: 1.25 },
  },
  {
    id: 'pirates', title: 'Pirate Raids', icon: '🏴‍☠️',
    desc: 'Raiders prowl the lanes. Fuel is scarce and dear.',
    durationDays: 6, goodEffects: { fuel: 1.6 }, fuelPriceMult: 1.5,
  },
  {
    id: 'festival', title: 'Funzo Mega-Festival', icon: '🎉',
    desc: 'Funzo throws a system-wide party. Luxury demand explodes.',
    durationDays: 7, goodEffects: { luxury: 1.7 }, planetDemand: { funzo: { food: 1.5, water: 1.4 } },
  },
  {
    id: 'plague', title: 'Plague Scare', icon: '🦠',
    desc: 'A bug spreads through the system. Medicine is priceless.',
    durationDays: 9, goodEffects: { medicine: 1.9, food: 1.2 },
  },
  {
    id: 'bumper', title: 'Bumper Harvest', icon: '🌾',
    desc: 'Verdant\'s farms overflow. Food is dirt cheap everywhere.',
    durationDays: 6, goodEffects: { food: 0.55 },
  },
  {
    id: 'goldrush', title: 'Mineral Rush', icon: '💰',
    desc: 'A fresh seam is struck on Cryos. Minerals flood the market.',
    durationDays: 6, goodEffects: { minerals: 0.6 },
  },
  {
    id: 'solarflare', title: 'Solar Flare', icon: '☀️',
    desc: 'Radiation storms slow every ship. Travel burns extra fuel.',
    durationDays: 4, travelFuelMult: 1.4,
  },
];

// Loan terms.
const LOAN = {
  maxMultiplier: 1.5,    // you can borrow up to 1.5x your net worth
  minCap: 5000,          // ...but always at least this much
  dailyInterest: 0.012,  // interest accrued per game day on outstanding balance
};

const STARTING_MONEY = 3000;
const STARTING_CREW = 3;

module.exports = {
  GOODS, GOOD_IDS,
  PLANETS, PLANET_IDS,
  PRODUCE_MULTIPLIER, DEMAND_MULTIPLIER,
  STARTER_SHIP, UPGRADES, AD_CHANNELS,
  WATER_PER_PERSON_PER_DAY,
  WORLD_TICK_SECONDS, EVENT_SPAWN_CHANCE, EVENT_TEMPLATES,
  LOAN, STARTING_MONEY, STARTING_CREW,
  goodById: (id) => GOODS.find((g) => g.id === id),
  planetById: (id) => PLANETS.find((p) => p.id === id),
};
