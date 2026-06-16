# 🚀 StarCargo — Space Delivery Tycoon

Run a delivery company across the **Tycho system** of 8 planets. Buy low, fly,
sell high, upgrade your ship, advertise, juggle a bank loan, keep your crew
watered and happy, and ride out the world events. It's a single-player tycoon
game — but every captain shares **one live universe**, so other players' trades
move the prices you see.

The whole game is driven by a single bearer-token-authenticated REST API, so you
can also write a **bot** to play and compete.

```
┌─────────────┐   pure HTML/CSS/JS    ┌──────────────────────┐
│  Browser /  │ ───────────────────►  │  Node.js (zero deps) │
│    Bot      │   Authorization:      │  JSON REST API +     │
│             │ ◄─────────────────── │  static host + world │
└─────────────┘   Bearer <token>      │  tick + state.json   │
                                      └──────────────────────┘
```

## Run it

```bash
node server/server.js
# → http://localhost:3000   (set PORT=xyz to change)
```

No `npm install` — there are zero dependencies. The frontend in `public/` is
plain static files (host them anywhere); they talk to the API only.
Game state persists to `data/state.json` and survives restarts.

## How to play

- **🪐 Bridge** — overview of your ship, current planet, cargo, and live world events.
- **🛒 Market** — buy/sell 8 commodities. Each planet *produces* some goods (cheap
  to buy) and *demands* others (sell at a premium). Refuel and load crew water here too.
- **🚀 Travel** — pick a destination and a speed mode. **Eco** saves fuel but is slow,
  **Cruise** is balanced, **Burn** is fast but thirsty. Longer trips drink more crew water.
- **🔧 Shipyard** — upgrade engine, cargo bay, fuel tank, eco thrusters, passenger
  cabins, and life support. Each level costs more.
- **📦 Contracts** — accept cargo & passenger jobs. Deliver before the deadline for
  pay + brand reputation; miss it and your brand (and future ad payoff) suffers.
- **📣 Marketing** — spend on radio / newspaper / magazine / online ads. Ads build
  **hype**, which spins up more & richer contracts. A stronger brand makes ads work harder.
- **🏦 Bank** — borrow up to your credit limit; interest compounds daily.
- **🏆 Board** — shared leaderboard + recent deliveries from all captains.

Watch your **crew water** (life support): run dry mid-flight and happiness — and
your brand — take a hit. Visit the pleasure world **Funzo** to grant shore leave.

**World events** (strikes, droughts, tech booms, pirate raids, plagues, …) fire
over time and shift prices, fuel costs, and upgrade costs across the whole system.

## API (for bots)

Base URL: `http://localhost:3000/api`. Send/receive JSON. After registering,
include `Authorization: Bearer <token>` on every call. Every mutating endpoint
returns `{ ok, result, state }` where `state` is the full fresh snapshot.

| Method & path | Body | Auth | Purpose |
|---|---|---|---|
| `GET /api/info` | — | no | Static game data + docs |
| `GET /api/market` | — | no | Live global prices + events |
| `GET /api/leaderboard` | — | no | Top captains + recent deliveries |
| `POST /api/register` | `{name}` | no | Create a captain → `{token, state}` |
| `GET /api/state` | — | yes | Full game snapshot for you |
| `POST /api/travel` | `{to, mode}` | yes | Fly to a planet (`mode`: eco/cruise/burn) |
| `POST /api/buy` | `{good, qty}` | yes | Buy a commodity at current planet |
| `POST /api/sell` | `{good, qty}` | yes | Sell a commodity |
| `POST /api/refuel` | `{qty}` | yes | Buy propulsion fuel |
| `POST /api/water` | `{qty}` | yes | Load crew/life-support water |
| `POST /api/upgrade` | `{key}` | yes | Buy a ship upgrade |
| `POST /api/ad` | `{channel}` | yes | Run an ad campaign |
| `POST /api/loan` | `{action, amount}` | yes | `take` or `repay` a loan |
| `POST /api/contract` | `{action, id}` | yes | `accept` a job, or `refresh` offers |
| `POST /api/shore-leave` | — | yes | Grant crew shore leave (pleasure worlds) |

### Minimal bot example

```js
const base = 'http://localhost:3000/api';
const { token } = await (await fetch(base + '/register',
  { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'TradeBot' }) })).json();

const auth = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token };
const post = (p, b) => fetch(base + p, { method: 'POST', headers: auth, body: JSON.stringify(b) }).then(r => r.json());

await post('/buy', { good: 'water', qty: 20 });      // cheap on Aquaria
await post('/travel', { to: 'drystar', mode: 'cruise' });
await post('/sell', { good: 'water', qty: 20 });      // drought premium on Drystar
```

## Project layout

```
server/
  server.js   HTTP server, static host, API routing, world tick
  data.js     static game design (planets, goods, ships, upgrades, ads, events)
  world.js    shared market + world events + the day clock
  game.js     all player actions (travel, trade, upgrade, ads, loans, contracts)
  view.js     builds the JSON snapshot the client/bots read
  store.js    JSON-file persistence + token/id generation
public/
  index.html  control panel shell
  css/style.css   1990s MS-Paint aesthetic
  js/api.js   API client wrapper
  js/app.js   UI rendering + canvas travel animation
```

## Design notes

- **One shared world.** Prices live on the server and are common to all players;
  buying nudges a price up, selling nudges it down, so other captains' activity
  (and world events) shift the market for everyone.
- **One clock.** A "game day" advances both on a real-time idle tick and whenever
  someone travels, so the universe keeps evolving whether or not you're online.
- **Authoritative server.** Travel resolves instantly server-side (fuel/water
  burn, deliveries, deadline misses); the browser just plays the animation. Bots
  get the same result synchronously.
