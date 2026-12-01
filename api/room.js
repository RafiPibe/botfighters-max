// Single endpoint: POST {t, token, code, ...}. Every action loads the room row, applies game rules, and saves
// only if nobody else saved in between (version check), retrying otherwise.
import { randomInt } from 'node:crypto';
import * as game from '../game.js';

// Shared floww project; this game only touches the botfighters schema. URL and publishable key are public.
const SUPABASE_URL = 'https://qwkosdxnppljktjxxpfl.supabase.co';
const SUPABASE_KEY = 'sb_publishable_W2vGXzb33zrbITWtevgaQw_RRhh1Vil';

async function rpc(fn, args) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: SUPABASE_KEY, 'content-type': 'application/json', 'content-profile': 'botfighters' },
    body: JSON.stringify({ ...args, p_secret: process.env.BFM_SECRET }),
  });
  if (!r.ok) throw new Error(`${fn} failed: ${r.status} ${await r.text()}`);
  return r.json();
}

const newCode = () => Array.from({ length: 4 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ'[randomInt(24)]).join('');

function reply(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return reply(res, 405, { error: 'POST only' });
  const m = req.body;
  if (!m || typeof m !== 'object') return reply(res, 400, { error: 'Bad request' });
  const { t, token } = m;
  if (typeof token !== 'string' || token.length < 16 || token.length > 64) return reply(res, 400, { error: 'Bad token' });
  const name = String(m.name ?? '').trim().slice(0, 16) || 'Anon';
  const askedCode = typeof m.code === 'string' ? m.code.trim().toUpperCase().slice(0, 4) : '';

  try {
    for (let attempt = 0; attempt < 6; attempt++) {
      const now = Date.now();
      let room, version = 0;
      if (t === 'join' && !askedCode) {
        room = game.newRoom(newCode());
      } else {
        const row = await rpc('load_room', { p_code: askedCode });
        if (!row) return reply(res, 404, { error: 'Room not found' });
        ({ state: room, version } = row);
      }

      let changed = game.tick(room, now), error;
      if (t === 'join') {
        game.join(room, token, name, now);
        changed = true;
      } else {
        if (!room.players[token]) return reply(res, 403, { error: 'Join the room first' });
        changed = game.touch(room, token, now) || changed;
        if (t === 'bet') error = game.bet(room, token, m.side, m.cents);
        else if (t === 'pick') error = game.pick(room, token, m.side);
        else if (t === 'watch') error = game.watch(room, token);
        else if (t === 'fight') error = game.startFight(room, token, now);
        else if (t === 'leave') {
          if (!game.leave(room, token)) { // last one out deletes the room
            if (!(await rpc('delete_room', { p_code: room.code, p_version: version }))) continue;
            return reply(res, 200, {});
          }
        } else if (t !== 'view') return reply(res, 400, { error: 'Unknown action' });
        if (t !== 'view' && !error) changed = true;
      }
      changed = game.tick(room, now) || changed; // the action may have completed (or broken) "everyone decided"

      // someone else saved first (or the new code was taken): reload and try again
      if (changed && !(await rpc('save_room', { p_code: room.code, p_state: room, p_version: version }))) continue;
      if (t === 'leave') return reply(res, 200, {});
      // v lets the client drop responses that arrive out of order
      return reply(res, 200, { error, state: { ...game.view(room, token, now), v: version + (changed ? 1 : 0) } });
    }
    reply(res, 409, { error: 'Room is busy, try again' });
  } catch (e) {
    console.error(e);
    reply(res, 500, { error: 'Server error' });
  }
}
