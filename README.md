# Bot Fighters Max

Bet play money on random robot fights with friends. Everyone starts with $10; go broke and a correct free pick gives you $1 back.

- `public/sim.js` — deterministic fight sim + pool-bet payouts (shared by server and browser)
- `game.js` — room rules on a plain-JSON room
- `api/room.js` — Vercel function; stores each room as one row in the `botfighters` schema of the floww Supabase project
- `supabase/migrations/` — schema (Data API must expose `botfighters`)

Local: put `BFM_SECRET=...` in `.env`, then `npm run dev`. Tests: `npm test`.
