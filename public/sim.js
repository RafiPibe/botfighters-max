// Shared by server and browser. Must be deterministic across engines:
// only + - * / and Math.sqrt (IEEE exact) — no Math.sin/cos/atan2/hypot.
export const TPS = 30;
export const MAX_TICKS = 60 * TPS;
export const ARENA_W = 800; // wide, like a stadium screen
export const ARENA_H = 400;
export const RADIUS = 34;
const MISS = 0.3, CRIT = 0.08;

export function rng(seed) { // mulberry32
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const TYPES = {
  spinner:  { label: 'Horizontal spinner', hp: 300, power: 30, cd: 40, knock: 12, speed: 0.55 },
  vertical: { label: 'Vertical spinner',   hp: 300, power: 24, cd: 30, knock: 10, speed: 0.6 },
  wedge:    { label: 'Wedge',              hp: 380, power: 8,  cd: 8,  knock: 7,  speed: 0.8 },
  flipper:  { label: 'Flipper',            hp: 330, power: 18, cd: 24, knock: 14, speed: 0.7 },
  hammer:   { label: 'Hammer',             hp: 330, power: 18, cd: 22, knock: 3,  speed: 0.6 },
};
// attacker type -> defender type -> damage multiplier
export const EDGE = {
  wedge:    { spinner: 1.3, vertical: 1.2 },
  spinner:  { flipper: 1.2, hammer: 1.2 },
  flipper:  {},
  vertical: { wedge: 1.2, flipper: 1.2 },
  hammer:   { vertical: 1.2, spinner: 1.2 },
};

const NAMES_A = ['Rust', 'Grim', 'Iron', 'Turbo', 'Scrap', 'Mega', 'Feral', 'Chrome', 'Static', 'Molten', 'Lucky', 'Angry', 'Gravel', 'Nitro', 'Hollow', 'Rabid'];
const NAMES_B = ['Molar', 'Toaster', 'Badger', 'Anvil', 'Gnasher', 'Wombat', 'Kettle', 'Mauler', 'Biscuit', 'Crusher', 'Possum', 'Furnace', 'Wrench', 'Goblin', 'Mangler', 'Lobster'];
const KEYS = Object.keys(TYPES);

function genBot(r) {
  const type = KEYS[Math.floor(r() * KEYS.length)];
  const T = TYPES[type], a = r(), p = r();
  return {
    type,
    name: NAMES_A[Math.floor(r() * 16)] + ' ' + NAMES_B[Math.floor(r() * 16)],
    hue: Math.floor(r() * 360),
    // trade-offs so no roll is strictly better: armor costs speed, power costs HP
    maxHp: Math.round(T.hp * (1.15 - 0.3 * p)),
    armor: 0.05 + 0.25 * a,
    speed: T.speed * (1.15 - 0.3 * a),
    power: T.power * (0.85 + 0.3 * p),
    cd: T.cd,
    knock: T.knock,
  };
}

export function makeBots(seed) {
  const r = rng(seed);
  return [genBot(r), genBot(r)];
}

export function createFight(bots, seed) {
  const r = rng(seed);
  return {
    r, tick: 0, over: false, winner: null, ko: false, events: [],
    b: bots.map((bot, i) => ({
      ...bot, x: i ? 560 : 240, y: 120 + r() * 160, vx: 0, vy: 0,
      hx: i ? -1 : 1, hy: 0, hp: bot.maxHp, cdLeft: 20,
    })),
  };
}

// cos/sin(0.12 rad) as literals so every engine turns identically
const TURN_C = 0.9928086358538663, TURN_S = 0.11971220728891936;

export function step(f) {
  if (f.over) return;
  const { r, b } = f;
  f.events = [];

  for (let i = 0; i < 2; i++) {
    const me = b[i], foe = b[1 - i];
    let dx = foe.x - me.x, dy = foe.y - me.y;
    const d = Math.sqrt(dx * dx + dy * dy) || 1;
    dx /= d; dy /= d;
    const dot = me.hx * dx + me.hy * dy, cross = me.hx * dy - me.hy * dx;
    if (dot < 0.99) {
      const s = cross > 0 ? TURN_S : -TURN_S;
      const hx = me.hx * TURN_C - me.hy * s, hy = me.hx * s + me.hy * TURN_C;
      const n = Math.sqrt(hx * hx + hy * hy);
      me.hx = hx / n; me.hy = hy / n;
    }
    // back off right after a hit (weapon spin-up), otherwise charge
    const recoiling = me.cdLeft > me.cd - 6;
    const thrust = recoiling ? -me.speed * 0.6 : me.speed * (dot > 0.5 ? 1 : 0.35);
    me.vx = (me.vx + me.hx * thrust + (r() - 0.5) * 0.6) * 0.9;
    me.vy = (me.vy + me.hy * thrust + (r() - 0.5) * 0.6) * 0.9;
    me.x += me.vx; me.y += me.vy;
    if (me.cdLeft > 0) me.cdLeft--;
  }

  const [p, q] = b;
  let nx = q.x - p.x, ny = q.y - p.y;
  const dist = Math.sqrt(nx * nx + ny * ny) || 1;
  nx /= dist; ny /= dist;
  const overlap = 2 * RADIUS - dist;
  if (overlap > 0) {
    p.x -= nx * overlap / 2; p.y -= ny * overlap / 2;
    q.x += nx * overlap / 2; q.y += ny * overlap / 2;
    const vn = (q.vx - p.vx) * nx + (q.vy - p.vy) * ny;
    if (vn < 0) {
      const j = -1.3 * vn / 2;
      p.vx -= j * nx; p.vy -= j * ny; q.vx += j * nx; q.vy += j * ny;
    }
  }
  for (const me of b) {
    if (me.x < RADIUS) { me.x = RADIUS; me.vx = -me.vx * 0.5; }
    if (me.x > ARENA_W - RADIUS) { me.x = ARENA_W - RADIUS; me.vx = -me.vx * 0.5; }
    if (me.y < RADIUS) { me.y = RADIUS; me.vy = -me.vy * 0.5; }
    if (me.y > ARENA_H - RADIUS) { me.y = ARENA_H - RADIUS; me.vy = -me.vy * 0.5; }
  }
  if (overlap > -6) {
    const first = r() < 0.5 ? 0 : 1; // random order so both can't die on the same tick
    for (const i of [first, 1 - first]) {
      const me = b[i], foe = b[1 - i], sx = i ? -nx : nx, sy = i ? -ny : ny;
      if (me.hp > 0 && me.cdLeft === 0 && me.hx * sx + me.hy * sy > 0.6) {
        me.cdLeft = me.cd;
        if (r() < MISS) continue; // glancing blow
        const edge = (EDGE[me.type] && EDGE[me.type][foe.type]) || 1;
        const crit = r() < CRIT ? 2.5 : 1;
        const dmg = Math.max(1, me.power * edge * crit * (1 - foe.armor) * (0.5 + r()));
        foe.hp -= dmg;
        foe.vx += sx * me.knock; foe.vy += sy * me.knock;
        f.events.push({ by: i, x: me.x + sx * RADIUS, y: me.y + sy * RADIUS, dmg, crit: crit > 1 });
      }
    }
  }

  f.tick++;
  if (p.hp <= 0 || q.hp <= 0) {
    f.over = true; f.ko = true;
    f.winner = p.hp <= 0 ? 1 : 0;
  } else if (f.tick >= MAX_TICKS) {
    f.over = true;
    const a = p.hp / p.maxHp, c = q.hp / q.maxHp;
    f.winner = a === c ? -1 : a > c ? 0 : 1;
  }
}

export function runFight(bots, seed) {
  const f = createFight(bots, seed);
  while (!f.over) step(f);
  return { winner: f.winner, ko: f.ko, ticks: f.tick };
}

// The house seeds each bot's pool so a lone bettor still wins or loses money.
export const HOUSE_SEED_CENTS = 200;

// Pool betting with a house seed. bets: [{id, side, cents}], one per id. Returns {id: cents credited}.
// Draw (winner -1) refunds everyone; if nobody backed the winner, losing bets go to the house.
export function settle(bets, winner) {
  const credit = {};
  if (winner < 0) {
    for (const x of bets) credit[x.id] = x.cents;
    return credit;
  }
  const total = bets.reduce((s, x) => s + x.cents, 0) + 2 * HOUSE_SEED_CENTS;
  const pool = bets.filter(x => x.side === winner).reduce((s, x) => s + x.cents, 0) + HOUSE_SEED_CENTS;
  // rounding down keeps the house from ever paying out more than the pot
  for (const x of bets) if (x.side === winner) credit[x.id] = Math.floor(x.cents * total / pool);
  return credit;
}
