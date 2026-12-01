import { makeBots, createFight, step, TYPES, EDGE, TPS, MAX_TICKS, ARENA_W, ARENA_H, RADIUS, HOUSE_SEED_CENTS } from './sim.js';
import { sfx, isMuted, setMuted } from './sound.js';

const $ = s => document.querySelector(s);
const money = c => '$' + (c / 100).toFixed(2);
const color = b => `hsl(${b.hue} 65% 55%)`;
const HP_DOTS = 12;

// Player token: kept in the browser so a refresh keeps your balance.
let token;
try { token = localStorage.getItem('bfm-token'); } catch {}
if (!token) {
  token = [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
  try { localStorage.setItem('bfm-token', token); } catch {}
}
try { $('#name').value = localStorage.getItem('bfm-name') || ''; } catch {}
$('#code').value = new URLSearchParams(location.search).get('room') || '';

let state, bots, fight, countdownEnd = null, acc = 0, sparks = [], shake = 0;
let poller, side = 0, stake = 100; // selected bot and chip; stake 'all' = whole balance

async function send(msg) {
  try {
    const r = await fetch('/api/room', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...msg, token, code: state?.code ?? msg.code }),
    });
    const m = await r.json();
    if (m.error && msg.t !== 'view') toast(m.error);
    if (m.state && (poller || msg.t === 'join')) onState(m.state); // ignore late replies after leaving
    return m.state;
  } catch {
    if (msg.t !== 'view') toast('Connection problem, try again');
  }
}

async function connect(code) {
  if (state) return;
  const name = $('#name').value.trim();
  try { localStorage.setItem('bfm-name', name); } catch {}
  if (!(await send({ t: 'join', name, code }))) return;
  // shortcut: polling every second, fine for friend groups; switch to Supabase Realtime broadcast if rooms get big
  poller = setInterval(() => send({ t: 'view' }), 1000);
}
$('#create').onclick = () => connect('');
$('#join').onclick = () => connect($('#code').value.trim());

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.style.display = 'block';
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.style.display = 'none'), 3000);
}

function onState(s) {
  if (state && s.v < state.v) return; // older response arrived late
  if (!state) {
    $('#lobby').style.display = 'none';
    $('#game').style.display = 'block';
    history.replaceState(null, '', '?room=' + s.code);
  }
  const newMatch = !state || s.botSeed !== state.botSeed;
  const prevPick = state && (me().bet || me().pick);
  state = s;
  // round just settled: jingle if your pick won, sad slide if it lost (draws refund, so stay quiet)
  if (newMatch && prevPick && s.last && s.last.winner >= 0) (s.last.winner === prevPick.side ? sfx.win : sfx.lose)();
  countdownEnd = s.countdown == null ? null : performance.now() + s.countdown;
  if (newMatch) {
    bots = makeBots(s.botSeed);
    // display only: keep the two bots' colors apart (hue isn't used by the sim)
    if (Math.abs(((bots[0].hue - bots[1].hue + 540) % 360) - 180) < 60) bots[1].hue = (bots[1].hue + 180) % 360;
    fight = createFight(bots, s.botSeed); // idle preview pose, never stepped
    sparks = [];
  }
  if (s.phase === 'fighting' && fight.seed !== s.fightSeed) {
    fight = createFight(bots, s.fightSeed);
    fight.seed = s.fightSeed;
    // late joiners skip ahead to where everyone else is
    const skip = Math.min(MAX_TICKS, Math.floor(s.elapsed / 1000 * TPS));
    while (fight.tick < skip && !fight.over) step(fight);
    acc = 0;
    if (skip < TPS) sfx.start(); // not for late joiners landing mid-fight
  }
  render();
}

const me = () => state.players.find(p => p.id === state.you);
const stakeCents = () => Math.min(stake === 'all' ? me().cents : stake, me().cents);

function render() {
  const s = state, p = me(), betting = s.phase === 'betting';
  const staked = p.bet || p.pick || p.watching, broke = p.cents === 0 && !p.bet;
  const total = s.pools[0] + s.pools[1] + 2 * HOUSE_SEED_CENTS; // matches settle()
  if (p.bet) side = p.bet.side;
  if (p.pick) side = p.pick.side;

  $('#roomCode').textContent = s.code;
  bots.forEach((b, i) => { $('#name' + i).textContent = b.name.toUpperCase(); });

  bots.forEach((b, i) => {
    const tile = $('#tile' + i), mine = (p.bet || p.pick)?.side === i;
    const bettors = s.players.filter(x => x.bet?.side === i).length;
    // payout per $1: your own stake joins the pool before you bet
    const add = staked ? 0 : stakeCents();
    const pool = s.pools[i] + HOUSE_SEED_CENTS + add, mult = (total + add) / pool;
    const good = Object.keys(EDGE[b.type]).map(t => TYPES[t].label.toLowerCase());
    tile.className = 'tile' + (side === i && !p.watching ? ' on' : '');
    tile.disabled = !betting || !!staked;
    tile.setAttribute('aria-pressed', String(side === i));
    tile.innerHTML = `<div class="who"><b></b><span>${mine ? 'Your pick' : `${bettors} ${bettors === 1 ? 'bettor' : 'bettors'}`}</span></div>
      <div class="odds led">${mult.toFixed(2)}×</div>
      <div class="sub">${money(s.pools[i])} in the pool · ${TYPES[b.type].label}${good.length ? `, strong vs ${good.join(', ')}` : ''}</div>`;
    tile.querySelector('b').textContent = b.name;
    // who backed this bot, biggest stake first
    const backers = s.players.filter(x => (x.bet || x.pick)?.side === i).sort((a, b) => (b.bet?.cents || 0) - (a.bet?.cents || 0));
    const list = document.createElement('div');
    list.className = 'backers';
    list.append(...backers.map(x => pill(x, x.id === s.you ? 'You' : x.name, x.bet ? money(x.bet.cents) : 'free pick')));
    if (!backers.length) list.textContent = 'No backers yet';
    tile.append(list);
    tile.onclick = () => { side = i; sfx.click(); render(); };
  });

  $('#balance').textContent = money(p.cents);
  $('#walletNote').textContent = p.bet ? `${money(p.bet.cents)} on ${bots[p.bet.side].name}` : broke ? 'Second wind' : '';
  const chips = $('#chips');
  chips.hidden = broke;
  chips.replaceChildren(...[50, 100, 500, 'all'].map(v => {
    const b = document.createElement('button');
    b.textContent = v === 'all' ? 'All' : money(v).replace('.00', '');
    b.setAttribute('aria-pressed', String(v === stake));
    b.disabled = !betting || !!staked || (v !== 'all' && v > p.cents);
    b.onclick = () => { stake = v; sfx.click(); render(); };
    return b;
  }));

  const bet = $('#bet');
  bet.disabled = !betting || !!staked;
  bet.textContent = !betting ? 'Bets locked'
    : p.watching ? 'Watching this round'
    : p.pick ? `Free pick on ${bots[p.pick.side].name}`
    : p.bet ? 'Bet placed'
    : broke ? `Free pick: ${bots[side].name}`
    : `Bet ${money(stakeCents())} on ${bots[side].name}`;
  bet.onclick = () => { sfx.coin(); broke ? send({ t: 'pick', side }) : send({ t: 'bet', side, cents: stakeCents() }); };
  $('#watch').disabled = !betting || !!staked;
  $('#fight').hidden = !(s.you === s.host && betting);

  const host = s.players.find(x => x.id === s.host);
  let status = !betting ? 'Fight in progress'
    : s.countdown != null ? 'Everyone is in'
    : `Starts when everyone has bet or chosen to watch, or when ${s.you === s.host ? 'you start' : host.name + ' starts'} it`;
  if (broke && betting && !staked) status = 'You are out of money. Pick the winner for free to get $1 back';
  if (s.last && betting) {
    const lb = makeBots(s.last.botSeed), got = s.last.credit[s.you];
    status = (s.last.winner < 0 ? 'Last fight was a draw' : `Last fight: ${lb[s.last.winner].name} won ${s.last.ko ? 'by KO' : 'on HP'}`)
      + (got ? `, you got ${money(got)}` : '') + ' · ' + status;
  }
  $('#status').textContent = status;

  const crowd = $('#crowd');
  crowd.replaceChildren('In the stands', ...[...s.players].sort((a, b) => b.cents - a.cents).map(x => {
    const pick = x.bet || x.pick;
    return pill(x, x.name + (x.id === s.host ? ' (host)' : ''), x.watching ? 'watching' : x.pick ? 'free pick' : money(x.cents), pick && color(bots[pick.side]));
  }));
}

function pill(x, name, note, dot) {
  const el = document.createElement('span');
  el.className = 'pill' + (x.online ? '' : ' off');
  el.innerHTML = `<b></b><strong></strong><span></span>${dot ? `<span class="dot" style="background:${dot}"></span>` : ''}`;
  el.querySelector('b').textContent = x.name[0].toUpperCase();
  el.querySelector('strong').textContent = name;
  el.querySelector('span').textContent = note;
  return el;
}

$('#fight').onclick = () => send({ t: 'fight' });
const muteLabel = () => { $('#mute').textContent = isMuted() ? 'Sound off' : 'Sound on'; $('#mute').setAttribute('aria-pressed', String(!isMuted())); };
muteLabel();
$('#mute').onclick = () => { setMuted(!isMuted()); muteLabel(); sfx.click(); };
$('#leave').onclick = async () => {
  if (!confirm('Leave this room? Your balance here will be lost.')) return;
  clearInterval(poller);
  poller = null;
  await send({ t: 'leave' });
  state = null;
  history.replaceState(null, '', location.pathname);
  $('#code').value = '';
  $('#game').style.display = 'none';
  $('#lobby').style.display = 'block';
};
$('#watch').onclick = () => send({ t: 'watch' });
$('#copy').onclick = () => navigator.clipboard.writeText(location.href).then(() => toast('Invite link copied'), () => toast(location.href));

// ---------- scoreboard + arena, every frame ----------
for (const i of [0, 1]) $('#hp' + i).innerHTML = '<i></i>'.repeat(HP_DOTS);
const ctx = $('#arena').getContext('2d');
let lastT = performance.now(), lastBoard = '';

function frame(t) {
  const dt = Math.min(1000, t - lastT);
  lastT = t;
  if (state?.phase === 'fighting' && fight.seed != null && !fight.over) {
    acc += dt;
    while (acc >= 1000 / TPS && !fight.over) {
      step(fight);
      acc -= 1000 / TPS;
      for (const e of fight.events) burst(e);
    }
  }
  for (const p of sparks) { p.x += p.vx * dt / 16; p.y += p.vy * dt / 16; p.vx *= 0.96; p.vy *= 0.96; p.life -= dt; }
  sparks = sparks.filter(p => p.life > 0);
  shake *= 0.88;
  if (fight) { drawArena(t); updateBoard(); }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

function updateBoard() {
  const fighting = state.phase === 'fighting';
  const secs = fighting ? Math.ceil((MAX_TICKS - fight.tick) / TPS) : 60;
  const lit = fight.b.map(b => Math.ceil(Math.max(0, b.hp) / b.maxHp * HP_DOTS));
  let call = '';
  if (!fighting) call = countdownEnd ? `FIGHT IN ${Math.max(1, Math.ceil((countdownEnd - performance.now()) / 1000))}` : 'PLACE YOUR BETS';
  else if (fight.over) call = fight.winner < 0 ? 'DRAW' : `${fight.ko ? 'KO' : 'TIME'} · ${fight.b[fight.winner].name.toUpperCase()} WINS`;
  const key = [secs, lit, call].join('|');
  if (key === lastBoard) return; // only touch the DOM when something changed
  lastBoard = key;
  if (call !== $('#call').textContent) {
    if (call.startsWith('FIGHT IN')) sfx.tick();
    else if (fighting && fight.over) (fight.ko ? sfx.ko : sfx.buzzer)();
  }
  $('#clock').textContent = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
  lit.forEach((n, i) => [...$('#hp' + i).children].forEach((d, k) => d.classList.toggle('off', i ? k < HP_DOTS - n : k >= n)));
  $('#call').textContent = call;
}

function burst(e) {
  sfx.hit(e.dmg, e.crit);
  const n = 8 + Math.round(e.dmg) + (e.crit ? 30 : 0);
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, v = 2 + Math.random() * (e.crit ? 14 : 8);
    sparks.push({ x: e.x, y: e.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 300 + Math.random() * 500 });
  }
  shake = Math.min(18, shake + e.dmg * 0.4 + (e.crit ? 10 : 0));
}

function drawArena(t) {
  ctx.save();
  ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
  const g = ctx.createRadialGradient(ARENA_W / 2, ARENA_H * 0.4, 40, ARENA_W / 2, ARENA_H * 0.4, ARENA_W * 0.6);
  g.addColorStop(0, '#34363a');
  g.addColorStop(1, '#121315');
  ctx.fillStyle = g;
  ctx.fillRect(-20, -20, ARENA_W + 40, ARENA_H + 40);
  ctx.strokeStyle = 'rgba(0,0,0,0.4)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let x = 160; x < ARENA_W; x += 160) { ctx.moveTo(x, 0); ctx.lineTo(x, ARENA_H); }
  for (let y = 160; y < ARENA_H; y += 160) { ctx.moveTo(0, y); ctx.lineTo(ARENA_W, y); }
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,178,30,0.5)';
  ctx.lineWidth = 8;
  ctx.setLineDash([36, 24]);
  ctx.strokeRect(4, 4, ARENA_W - 8, ARENA_H - 8);
  ctx.setLineDash([]);

  fight.b.forEach(b => drawBot(b, t));

  ctx.globalCompositeOperation = 'lighter';
  for (const p of sparks) {
    ctx.strokeStyle = `rgba(255,${150 + Math.random() * 100 | 0},60,${Math.min(1, p.life / 300)})`;
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x - p.vx * 1.5, p.y - p.vy * 1.5); ctx.stroke();
  }
  ctx.restore();
}

function drawBot(b, t) {
  const R = RADIUS, swing = b.cdLeft > b.cd - 8; // weapon just fired
  ctx.save();
  ctx.translate(b.x, b.y);
  ctx.rotate(Math.atan2(b.hy, b.hx));
  ctx.shadowColor = 'rgba(0,0,0,0.7)';
  ctx.shadowBlur = 12;
  ctx.shadowOffsetY = 8;
  ctx.fillStyle = '#0a0a0a';
  for (const s of [-1, 1]) for (const x of [-R * 0.75, R * 0.05]) ctx.fillRect(x, s * R * 0.8 - 7, R * 0.6, 14);
  ctx.fillStyle = color(b);
  ctx.beginPath(); ctx.roundRect(-R * 0.85, -R * 0.65, R * 1.6, R * 1.3, 6); ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.fillStyle = 'rgba(255,255,255,0.18)';
  ctx.beginPath(); ctx.roundRect(-R * 0.85, -R * 0.65, R * 1.6, R * 0.3, 6); ctx.fill();
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.fillRect(-R * 0.5, -R * 0.3, R * 0.8, R * 0.6);
  ctx.fillStyle = '#dfe3e8';
  ctx.strokeStyle = '#dfe3e8';
  if (b.type === 'spinner') {
    ctx.strokeStyle = 'rgba(255,255,255,0.12)'; ctx.lineWidth = 6;
    ctx.beginPath(); ctx.arc(R * 0.9, 0, R * 0.9, 0, Math.PI * 2); ctx.stroke();
    ctx.save(); ctx.translate(R * 0.9, 0); ctx.rotate(t / 25);
    ctx.fillRect(-R * 0.9, -5, R * 1.8, 10); ctx.restore();
  } else if (b.type === 'vertical') {
    ctx.fillRect(R * 0.75, -R * 0.5, 14, R);
    ctx.fillStyle = '#555';
    for (let k = 0; k < 4; k++) ctx.fillRect(R * 0.75, -R * 0.5 + ((t / 8 + k * 9) % R), 14, 3);
  } else if (b.type === 'wedge') {
    ctx.beginPath(); ctx.moveTo(R * 0.75, -R * 0.65); ctx.lineTo(R * 1.35, 0); ctx.lineTo(R * 0.75, R * 0.65); ctx.fill();
  } else if (b.type === 'flipper') {
    ctx.fillStyle = swing ? '#fff' : '#dfe3e8';
    ctx.fillRect(R * 0.75, -R * 0.55, swing ? R * 0.7 : R * 0.4, R * 1.1);
  } else {
    ctx.lineWidth = 8;
    ctx.beginPath(); ctx.moveTo(-R * 0.2, 0); ctx.lineTo(swing ? R * 1.3 : R * 0.2, swing ? 0 : -R * 0.9); ctx.stroke();
    ctx.fillRect(swing ? R * 1.1 : 0, swing ? -12 : -R * 0.9 - 12, 22, 24);
  }
  ctx.restore();
}

// ---------- how to play ----------
const HOWTO = [
  ['1-lobby', 'Start a room', 'Type your name and press Create room. Share the 4-letter code or the Invite link so friends land in the same room. Everyone starts with $10 of play money.'],
  ['2-bots', 'Meet the bots', 'Every round two random bots roll into the arena. Their names and HP sit on the scoreboard. Each tile below says what type the bot is and which types it is strong against.'],
  ['3-bet', 'Place your bet', 'Tap a bot, pick an amount, press Bet. The big number is what $1 pays if that bot wins. The more people back a bot, the less it pays. The house adds $2 to each side, so even a solo bet can win.'],
  ['4-countdown', 'Or just watch', 'Not feeling it? Press Just watch this round. Once everyone has bet or chosen to watch, a 5 second countdown starts the fight. The host can also press Start now.'],
  ['5-fight', 'The fight', 'Bots fight for up to 60 seconds. The HP dots on the scoreboard drop with every hit, and big crits throw extra sparks. Watch who backed whom on each tile.'],
  ['6-result', 'Get paid', 'Knock the other bot out, or have more HP left when time runs out. Winning bets split the whole pot by stake, losing bets are gone, and a draw refunds everyone. Then two new bots roll in.'],
  ['7-broke', 'Second wind', 'Hit $0? You get a free pick every round. Call the winner and you get $1 back to bet with again.'],
];
const how = $('#howto');
let howAt = 0;
$('#howBar').innerHTML = HOWTO.map((_, i) => `<li><button data-how="${i}" aria-label="Step ${i + 1}"></button></li>`).join('');
function howGo(i) {
  if (i >= HOWTO.length) return how.close();
  howAt = Math.max(0, i);
  const [img, title, text] = HOWTO[howAt];
  how.querySelector('.how-img').src = `howto/${img}.jpg`;
  how.querySelector('.how-img').alt = title;
  how.querySelector('small').textContent = `Step ${howAt + 1} of ${HOWTO.length}`;
  how.querySelector('h2').textContent = title.toUpperCase();
  how.querySelector('p').textContent = text;
  how.querySelectorAll('.how-bar button').forEach((b, k) => { b.classList.toggle('done', k <= howAt); b.toggleAttribute('aria-current', k === howAt); });
  how.querySelector('[data-how=prev]').disabled = howAt === 0;
  how.querySelector('[data-how=next]').textContent = howAt === HOWTO.length - 1 ? 'Got it' : 'Next';
}
document.querySelectorAll('.how-open').forEach(b => b.onclick = () => { sfx.click(); howGo(0); how.showModal(); });
how.addEventListener('click', e => {
  const r = how.getBoundingClientRect(); // the backdrop counts as the dialog, so check the click landed outside the box
  if (e.target === how && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) return how.close();
  const a = e.target.closest('[data-how]')?.dataset.how;
  if (a == null) return;
  sfx.click();
  if (a === 'close') how.close();
  else if (a === 'prev') howGo(howAt - 1);
  else if (a === 'next') howGo(howAt + 1);
  else howGo(Number(a));
});
how.addEventListener('keydown', e => {
  if (e.key === 'ArrowRight') howGo(howAt + 1);
  if (e.key === 'ArrowLeft') howGo(howAt - 1);
});
