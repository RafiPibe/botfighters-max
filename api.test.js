import test from 'node:test';
import assert from 'node:assert/strict';
import handler from './api/room.js';

// In-memory stand-in for the two Supabase RPCs, with the same version check as the SQL.
const rows = new Map();
globalThis.fetch = async (url, { body }) => {
  const a = JSON.parse(body);
  await new Promise(r => setTimeout(r, Math.random() * 5)); // shuffle concurrent requests
  let out = null;
  if (url.endsWith('/delete_room')) {
    out = rows.get(a.p_code)?.version === a.p_version && rows.delete(a.p_code);
  } else if (url.endsWith('/load_room')) {
    const row = rows.get(a.p_code);
    out = row ? structuredClone(row) : null;
  } else {
    const row = rows.get(a.p_code);
    if (a.p_version === 0 ? !row : row?.version === a.p_version) {
      rows.set(a.p_code, { state: a.p_state, version: (row?.version ?? 0) + 1 });
      out = true;
    } else out = false;
  }
  return { ok: true, json: async () => out };
};

const call = body => new Promise(resolve => {
  const res = { writeHead(status) { this.status = status; }, end(s) { resolve({ status: this.status, ...JSON.parse(s) }); } };
  handler({ method: 'POST', body }, res);
});

test('concurrent bets in one room all land, none overwritten', async () => {
  const tokens = Array.from({ length: 5 }, (_, i) => String(i).repeat(16));
  const { state } = await call({ t: 'join', token: tokens[0], name: 'P0' });
  for (const token of tokens.slice(1)) await call({ t: 'join', token, name: 'P', code: state.code });

  const results = await Promise.all(tokens.map((token, i) => call({ t: 'bet', token, code: state.code, side: i % 2, cents: 100 })));
  assert.ok(results.every(r => r.status === 200 && !r.error), JSON.stringify(results.map(r => r.error)));
  const room = rows.get(state.code).state;
  assert.equal(room.bets.length, 5);
  assert.ok(Object.values(room.players).every(p => p.cents === 900));
});

test('rejects unknown rooms and strangers', async () => {
  assert.equal((await call({ t: 'view', token: 'z'.repeat(16), code: 'NOPE' })).status, 404);
  const { state } = await call({ t: 'join', token: 'y'.repeat(16), name: 'Y' });
  assert.equal((await call({ t: 'bet', token: 'x'.repeat(16), code: state.code, side: 0, cents: 1 })).status, 403);
  assert.equal((await call({ t: 'view', token: 'short', code: state.code })).status, 400);
});

test('leaving passes host on, last one out deletes the room', async () => {
  const A = 'l'.repeat(16), B = 'm'.repeat(16);
  const { state } = await call({ t: 'join', token: A, name: 'A' });
  await call({ t: 'join', token: B, name: 'B', code: state.code });
  assert.equal((await call({ t: 'leave', token: A, code: state.code })).status, 200);
  const room = rows.get(state.code).state;
  assert.equal(room.host, B);
  assert.equal(room.players[A], undefined);
  await call({ t: 'leave', token: B, code: state.code });
  assert.equal(rows.has(state.code), false);
});
