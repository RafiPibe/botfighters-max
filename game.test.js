import test from 'node:test';
import assert from 'node:assert/strict';
import { makeBots, runFight, settle, MAX_TICKS, HOUSE_SEED_CENTS } from './public/sim.js';
import * as game from './game.js';

test('same seed gives the same bots and the same fight', () => {
  assert.deepEqual(makeBots(42), makeBots(42));
  assert.deepEqual(runFight(makeBots(42), 7), runFight(makeBots(42), 7));
});

test('fights end by the timer and archetypes stay balanced', () => {
  const wins = {}, games = {};
  for (let s = 1; s <= 2000; s++) {
    const bots = makeBots(s * 7919), r = runFight(bots, s * 104729);
    assert.ok(r.ticks <= MAX_TICKS);
    if (bots[0].type === bots[1].type) continue;
    bots.forEach((b, i) => {
      games[b.type] = (games[b.type] || 0) + 1;
      if (r.winner === i) wins[b.type] = (wins[b.type] || 0) + 1;
    });
  }
  for (const t in games) {
    const rate = wins[t] / games[t];
    assert.ok(rate > 0.3 && rate < 0.7, `${t} wins ${(rate * 100).toFixed(1)}%`);
  }
});

test('payouts: winners profit, house never overpays, draws refund', () => {
  for (let s = 1; s <= 500; s++) {
    const bets = Array.from({ length: 1 + (s % 7) }, (_, i) => ({ id: i, side: (s * (i + 3)) % 2, cents: 1 + ((s * 31 + i * 17) % 997) }));
    const total = bets.reduce((a, x) => a + x.cents, 0);
    const sum = c => Object.values(c).reduce((a, v) => a + v, 0);
    assert.equal(sum(settle(bets, -1)), total, 'draw refunds exactly');
    for (const winner of [0, 1]) {
      const credit = settle(bets, winner);
      assert.ok(sum(credit) <= total + 2 * HOUSE_SEED_CENTS, 'never more than the pot');
      for (const x of bets) {
        if (x.side === winner) assert.ok(credit[x.id] >= x.cents, 'winners at least get their stake back');
        else assert.equal(credit[x.id], undefined, 'losers get nothing');
      }
    }
  }
  // alone: a win pays more than the stake, a loss costs it
  assert.deepEqual(settle([{ id: 1, side: 0, cents: 100 }], 0), { 1: 166 });
  assert.deepEqual(settle([{ id: 1, side: 0, cents: 100 }], 1), {});
});

test('betting rules, second wind and settling after the replay', () => {
  const A = 'a'.repeat(16), B = 'b'.repeat(16);
  const room = game.newRoom('TEST');
  game.join(room, A, 'Rich', 0);
  game.join(room, B, 'Broke', 0);
  const rich = room.players[A], broke = room.players[B];
  broke.cents = 0;

  assert.ok(game.bet(room, A, 0, 1001), 'over balance');
  assert.ok(game.bet(room, A, 0, 1.5), 'fractional cents');
  assert.ok(game.pick(room, A, 0), 'free pick needs $0');
  assert.equal(game.bet(room, A, 0, 500), undefined);
  assert.ok(game.bet(room, A, 1, 100), 'one bet per round');
  assert.equal(game.pick(room, B, 1), undefined);
  assert.ok(game.startFight(room, B, 0), 'only host starts');

  assert.equal(game.startFight(room, A, 1000), undefined);
  assert.ok(game.bet(room, B, 0, 1), 'bets close at fight');
  assert.equal(game.view(room, B, 1000).fightSeed, room.fightSeed);
  assert.equal('result' in game.view(room, B, 1000), false, 'result stays hidden');
  const winner = room.result.winner;

  assert.equal(game.tick(room, 1000 + game.fightMs(room)), false, 'not settled mid-replay');
  assert.equal(game.tick(room, 1000 + game.fightMs(room) + 3000), true);
  assert.equal(broke.cents, winner === 1 ? 100 : 0);
  // sole bettor with $5: win pays floor(500 * 900 / 700), loss costs the stake, draw refunds
  assert.equal(rich.cents, { 0: 500 + 642, 1: 500, [-1]: 1000 }[winner]);
  assert.equal(room.phase, 'betting');
});

test('host passes to someone else when the host goes offline', () => {
  const room = game.newRoom('HOST');
  game.join(room, 'a'.repeat(16), 'A', 0);
  game.join(room, 'b'.repeat(16), 'B', 0);
  assert.equal(room.host, 'a'.repeat(16));
  game.touch(room, 'b'.repeat(16), 25000);
  assert.equal(room.host, 'b'.repeat(16));
});

test('auto-start: countdown once everyone online decided, cancelled by a newcomer', () => {
  const A = 'a'.repeat(16), B = 'b'.repeat(16), C = 'c'.repeat(16), D = 'd'.repeat(16);
  const room = game.newRoom('AUTO');
  game.join(room, A, 'A', 0);
  game.join(room, B, 'B', 0);
  game.join(room, D, 'Gone', -60000); // offline player doesn't block the countdown
  room.players[D].seen = -60000;

  assert.equal(game.bet(room, A, 0, 100), undefined);
  assert.equal(game.tick(room, 0), false, 'B has not decided');
  assert.equal(game.watch(room, B), undefined);
  assert.ok(game.watch(room, B), 'decide once per round');
  assert.equal(game.tick(room, 0), true);
  assert.equal(game.view(room, A, 1000).countdown, 4000);

  game.join(room, C, 'Late', 2000);
  assert.equal(game.tick(room, 2000), true);
  assert.equal(room.countdownAt, null, 'newcomer cancels');
  game.watch(room, C);
  game.tick(room, 2000);
  assert.equal(game.tick(room, 6999), false);
  assert.equal(game.tick(room, 7000), true);
  assert.equal(room.phase, 'fighting');
  assert.equal(room.players[B].cents, 1000, 'watching costs nothing');
});

test('leave drops a pre-fight bet and ids are never reused', () => {
  const A = 'a'.repeat(16), B = 'b'.repeat(16), C = 'c'.repeat(16);
  const room = game.newRoom('LEAV');
  game.join(room, A, 'A', 0);
  game.join(room, B, 'B', 0);
  game.bet(room, B, 1, 300);
  assert.equal(game.leave(room, B), true);
  assert.deepEqual(room.bets, []);
  game.join(room, C, 'C', 0);
  assert.equal(room.players[C].id, 3);
  assert.equal(game.leave(room, A), true);
  assert.equal(room.host, C);
  assert.equal(game.leave(room, C), false);
});
