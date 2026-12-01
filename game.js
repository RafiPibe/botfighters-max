// Room rules on a plain-JSON room (stored as one jsonb row), kept free of I/O so they can be tested directly.
import { randomInt } from 'node:crypto';
import { makeBots, runFight, settle, TPS } from './public/sim.js';

export const START_CENTS = 1000;
export const SECOND_WIND_CENTS = 100;
const ONLINE_MS = 20000; // no poll for this long = offline
const RESULT_DELAY_MS = 3000;
const COUNTDOWN_MS = 5000; // auto-start delay once everyone online has decided // settle a bit after the replay ends so everyone sees the KO first
const seed = () => randomInt(2 ** 31);

export function newRoom(code) {
  return { code, players: {}, nextId: 1, host: null, phase: 'betting', botSeed: seed(), fightSeed: null, result: null, startedAt: 0, bets: [], picks: [], watchers: [], countdownAt: null, last: null };
}

export function join(room, token, name, now) {
  // ids are never reused, so a leaver's bet can't be credited to a newcomer
  const p = room.players[token] ||= { id: room.nextId++, name, cents: START_CENTS, seen: now };
  p.name = name;
  touch(room, token, now);
}

// Removes the player. Returns false when nobody is left, so the room can be deleted.
export function leave(room, token) {
  const { id } = room.players[token];
  delete room.players[token];
  if (room.phase === 'betting') { // before the fight their stake simply leaves with them
    room.bets = room.bets.filter(x => x.id !== id);
    room.picks = room.picks.filter(x => x.id !== id);
    room.watchers = room.watchers.filter(x => x !== id);
  }
  const rest = Object.entries(room.players);
  if (!rest.length) return false;
  if (room.host === token) room.host = rest.sort((a, b) => b[1].seen - a[1].seen)[0][0];
  return true;
}

// Marks the player seen and hands host to them if the host went offline. Returns true if the room changed.
export function touch(room, token, now) {
  const p = room.players[token];
  let changed = false;
  if (now - p.seen > ONLINE_MS / 2) { p.seen = now; changed = true; }
  const host = room.players[room.host];
  if (!host || now - host.seen > ONLINE_MS) { room.host = token; p.seen = now; changed = true; }
  return changed;
}

// Time-driven changes: settle a finished fight, or run the auto-start countdown. Returns true if the room changed.
export function tick(room, now) {
  if (room.phase === 'fighting') {
    if (now < room.startedAt + fightMs(room) + RESULT_DELAY_MS) return false;
    finish(room);
    return true;
  }
  const online = Object.values(room.players).filter(p => now - p.seen < ONLINE_MS);
  const ready = online.length > 0 && online.every(p => hasStake(room, p.id));
  if (!ready) {
    if (room.countdownAt == null) return false;
    room.countdownAt = null; // someone new joined mid-countdown
    return true;
  }
  if (room.countdownAt == null) { room.countdownAt = now + COUNTDOWN_MS; return true; }
  if (now < room.countdownAt) return false;
  begin(room, now);
  return true;
}

const hasStake = (room, id) => room.bets.some(x => x.id === id) || room.picks.some(x => x.id === id) || room.watchers.includes(id);

export function bet(room, token, side, cents) {
  const p = room.players[token];
  if (room.phase !== 'betting') return 'Bets are closed';
  if (side !== 0 && side !== 1) return 'Pick a bot';
  if (!Number.isInteger(cents) || cents < 1) return 'Bet at least $0.01';
  if (cents > p.cents) return 'Not enough money';
  if (hasStake(room, p.id)) return 'You already bet this round';
  p.cents -= cents;
  room.bets.push({ id: p.id, side, cents });
}

// Second wind: a broke player picks for free; a correct pick pays $1.
export function pick(room, token, side) {
  const p = room.players[token];
  if (room.phase !== 'betting') return 'Bets are closed';
  if (side !== 0 && side !== 1) return 'Pick a bot';
  if (p.cents !== 0 || hasStake(room, p.id)) return 'Second wind is only for players at $0';
  room.picks.push({ id: p.id, side });
}

// Sit this round out; counts as decided for the auto-start.
export function watch(room, token) {
  const p = room.players[token];
  if (room.phase !== 'betting') return 'Bets are closed';
  if (hasStake(room, p.id)) return 'You already decided this round';
  room.watchers.push(p.id);
}

export function startFight(room, token, now) {
  if (token !== room.host) return 'Only the host can start the fight';
  if (room.phase !== 'betting') return 'Fight already running';
  begin(room, now);
}

function begin(room, now) {
  room.countdownAt = null;
  room.fightSeed = seed();
  room.result = runFight(makeBots(room.botSeed), room.fightSeed);
  room.phase = 'fighting';
  room.startedAt = now;
}

export const fightMs = room => room.result.ticks / TPS * 1000;

export function finish(room) {
  const { winner, ko } = room.result;
  const credit = settle(room.bets, winner);
  for (const x of room.picks) if (x.side === winner) credit[x.id] = SECOND_WIND_CENTS;
  for (const p of Object.values(room.players)) p.cents += credit[p.id] || 0;
  room.last = { botSeed: room.botSeed, winner, ko, credit };
  Object.assign(room, { phase: 'betting', botSeed: seed(), fightSeed: null, result: null, bets: [], picks: [], watchers: [], countdownAt: null });
}

// What a player may see: no tokens, and no fight result until it has played out.
export function view(room, token, now) {
  const fighting = room.phase === 'fighting';
  const pool = side => room.bets.filter(x => x.side === side).reduce((s, x) => s + x.cents, 0);
  return {
    code: room.code,
    phase: room.phase,
    botSeed: room.botSeed,
    fightSeed: fighting ? room.fightSeed : null,
    elapsed: fighting ? now - room.startedAt : 0,
    countdown: room.countdownAt == null ? null : room.countdownAt - now,
    you: room.players[token].id,
    host: room.players[room.host].id,
    pools: [pool(0), pool(1)],
    players: Object.values(room.players).map(p => ({
      id: p.id, name: p.name, cents: p.cents, online: now - p.seen < ONLINE_MS,
      bet: room.bets.find(x => x.id === p.id) || null,
      pick: room.picks.find(x => x.id === p.id) || null,
      watching: room.watchers.includes(p.id),
    })),
    last: room.last,
  };
}
