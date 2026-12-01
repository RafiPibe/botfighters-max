import { makeBots, createFight, step, TYPES, EDGE, TPS, MAX_TICKS, ARENA, RADIUS } from './sim.js';

const $ = s => document.querySelector(s);
const money = c => '$' + (c / 100).toFixed(2);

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

async function send(msg) {
  try {
    const r = await fetch('/api/room', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...msg, token, code: state?.code ?? msg.code }),
    });
    const m = await r.json();
    if (m.error && msg.t !== 'view') toast(m.error);
    if (m.state) onState(m.state);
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
  setInterval(() => send({ t: 'view' }), 1000);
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
    $('#game').style.display = 'grid';
    history.replaceState(null, '', '?room=' + s.code);
  }
  const newMatch = !state || s.botSeed !== state.botSeed;
  state = s;
  countdownEnd = s.countdown == null ? null : performance.now() + s.countdown;
  if (newMatch) {
    bots = makeBots(s.botSeed);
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
  }
  renderPanel();
}

function renderPanel() {
  const s = state, me = s.players.find(p => p.id === s.you), betting = s.phase === 'betting';
  const isHost = s.you === s.host, staked = me.bet || me.pick || me.watching;
  $('#roomCode').textContent = s.code;
  $('#balance').textContent = money(me.cents);

  const box = $('#bots');
  box.replaceChildren(...bots.map((b, i) => {
    const el = document.createElement('div');
    el.className = 'bot';
    el.style.borderColor = `hsl(${b.hue} 70% 50%)`;
    const good = Object.keys(EDGE[b.type]).map(t => TYPES[t].label.toLowerCase());
    el.innerHTML = `<b></b><span class="dim"></span>
      <div class="stats">
        <div>HP<strong>${b.maxHp}</strong></div>
        <div>Armor<strong>${Math.round(b.armor * 100)}%</strong></div>
        <div>Speed<strong>${Math.round(b.speed * 100)}</strong></div>
        <div>Hit<strong>${Math.round(b.power)}</strong></div>
      </div>
      <div class="dim">Pool: ${money(s.pools[i])}</div><button></button>`;
    el.querySelector('b').textContent = b.name;
    el.querySelector('span').textContent = TYPES[b.type].label + (good.length ? ` · strong vs ${good.join(', ')}` : '');
    const btn = el.querySelector('button');
    const free = me.cents === 0;
    btn.textContent = free ? `Free pick: ${b.name}` : `Bet on ${b.name}`;
    btn.disabled = !betting || !!staked;
    btn.onclick = () => {
      if (free) return send({ t: 'pick', side: i });
      const cents = Math.round(parseFloat($('#amount').value) * 100);
      send({ t: 'bet', side: i, cents });
    };
    return el;
  }));

  const host = s.players.find(p => p.id === s.host);
  let status = betting
    ? (s.countdown != null ? 'Everyone is in. The fight starts in a few seconds.'
      : isHost ? 'The fight starts by itself once everyone has bet or chosen to watch. Press FIGHT to start now.'
      : `Waiting for everyone to bet or watch (or for ${host.name} to start).`)
    : 'Fight in progress. Bets are locked.';
  if (me.bet) status = `Your bet: ${money(me.bet.cents)} on ${bots[me.bet.side].name}. ` + status;
  if (me.watching) status = 'You are watching this round. ' + status;
  if (me.pick) status = `Second wind pick: ${bots[me.pick.side].name}. ` + status;
  else if (me.cents === 0 && !me.bet && betting) status = 'You are broke! Pick the winner for free to get $1. ' + status;
  $('#status').textContent = status;
  $('#fight').hidden = !(isHost && betting);
  $('#watch').disabled = !betting || !!staked;
  $('#amount').disabled = !betting || !!staked || me.cents === 0;

  $('#players').replaceChildren(...[...s.players].sort((a, b) => b.cents - a.cents).map(p => {
    const li = document.createElement('li');
    li.className = p.online ? '' : 'off';
    const tag = p.bet ? ` · ${money(p.bet.cents)} on ${bots[p.bet.side].name}` : p.pick ? ` · free pick` : p.watching ? ' · watching' : '';
    li.textContent = `${p.name}${p.id === s.host ? ' (host)' : ''}${tag}`;
    const amt = document.createElement('span');
    amt.textContent = money(p.cents);
    li.append(amt);
    return li;
  }));

  const last = $('#last');
  last.hidden = !s.last;
  if (s.last) {
    const lb = makeBots(s.last.botSeed);
    const got = s.last.credit[s.you];
    last.textContent = (s.last.winner < 0 ? 'Last fight was a draw.' : `Last fight: ${lb[s.last.winner].name} won ${s.last.ko ? 'by KO' : 'on HP'}.`)
      + (got ? ` You got ${money(got)}.` : '');
  }
}

$('#fight').onclick = () => send({ t: 'fight' });
$('#watch').onclick = () => send({ t: 'watch' });
$('#copy').onclick = () => navigator.clipboard.writeText(location.href).then(() => toast('Invite link copied'), () => toast(location.href));

// ---------- rendering ----------
const ctx = $('#arena').getContext('2d');
let lastT = performance.now();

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
  if (fight) draw(t);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

function burst(e) {
  const n = 8 + Math.round(e.dmg) + (e.crit ? 30 : 0);
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, v = 2 + Math.random() * (e.crit ? 14 : 8);
    sparks.push({ x: e.x, y: e.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 300 + Math.random() * 500 });
  }
  shake = Math.min(18, shake + e.dmg * 0.4 + (e.crit ? 10 : 0));
}

function draw(t) {
  ctx.save();
  ctx.clearRect(0, 0, ARENA, ARENA);
  ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
  drawFloor();
  fight.b.forEach(b => drawBot(b, t));

  ctx.globalCompositeOperation = 'lighter';
  for (const p of sparks) {
    ctx.strokeStyle = `rgba(255,${150 + Math.random() * 100 | 0},60,${Math.min(1, p.life / 300)})`;
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x - p.vx * 1.5, p.y - p.vy * 1.5); ctx.stroke();
  }
  ctx.restore();
  drawHud();
}

function drawFloor() {
  ctx.fillStyle = '#26282c';
  ctx.fillRect(0, 0, ARENA, ARENA);
  ctx.strokeStyle = 'rgba(255,255,255,0.04)';
  ctx.lineWidth = 2;
  for (let i = 100; i < ARENA; i += 100) {
    ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, ARENA); ctx.moveTo(0, i); ctx.lineTo(ARENA, i); ctx.stroke();
  }
  ctx.strokeStyle = '#f2c200';
  ctx.lineWidth = 3;
  for (const [x, y] of [[90, 90], [650, 90], [90, 650], [650, 650]]) ctx.strokeRect(x, y, 60, 60);
  ctx.lineWidth = 10;
  ctx.setLineDash([30, 20]);
  ctx.strokeRect(5, 5, ARENA - 10, ARENA - 10);
  ctx.setLineDash([]);
}

function drawBot(b, t) {
  const R = RADIUS, color = `hsl(${b.hue} 70% 50%)`;
  const swing = b.cdLeft > b.cd - 8; // weapon just fired
  ctx.save();
  ctx.translate(b.x, b.y);
  ctx.rotate(Math.atan2(b.hy, b.hx));
  ctx.fillStyle = '#111';
  for (const s of [-1, 1]) ctx.fillRect(-R * 0.75, s * R * 0.78 - 7, R * 0.6, 14), ctx.fillRect(R * 0.05, s * R * 0.78 - 7, R * 0.6, 14);
  ctx.fillStyle = color;
  ctx.fillRect(-R * 0.85, -R * 0.62, R * 1.6, R * 1.24);
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.fillRect(-R * 0.5, -R * 0.3, R * 0.8, R * 0.6);
  ctx.fillStyle = '#c9ccd1';
  ctx.strokeStyle = '#c9ccd1';
  if (b.type === 'spinner') {
    ctx.save(); ctx.translate(R * 0.9, 0); ctx.rotate(t / 25);
    ctx.fillRect(-R * 0.9, -5, R * 1.8, 10); ctx.restore();
  } else if (b.type === 'vertical') {
    ctx.fillRect(R * 0.75, -R * 0.5, 14, R);
    ctx.fillStyle = '#555';
    for (let k = 0; k < 4; k++) ctx.fillRect(R * 0.75, -R * 0.5 + ((t / 8 + k * 9) % R), 14, 3);
  } else if (b.type === 'wedge') {
    ctx.beginPath(); ctx.moveTo(R * 0.75, -R * 0.65); ctx.lineTo(R * 1.25, 0); ctx.lineTo(R * 0.75, R * 0.65); ctx.fill();
  } else if (b.type === 'flipper') {
    ctx.fillStyle = swing ? '#fff' : '#c9ccd1';
    ctx.fillRect(R * 0.75, -R * 0.55, swing ? R * 0.7 : R * 0.4, R * 1.1);
  } else {
    ctx.lineWidth = 8;
    ctx.beginPath(); ctx.moveTo(-R * 0.2, 0); ctx.lineTo(swing ? R * 1.3 : R * 0.2, swing ? 0 : -R * 0.9); ctx.stroke();
    ctx.fillRect(swing ? R * 1.1 : 0, swing ? -12 : -R * 0.9 - 12, 22, 24);
  }
  ctx.restore();
}

function drawHud() {
  fight.b.forEach((b, i) => {
    const w = 300, x = i ? ARENA - 20 - w : 20, y = 24, pct = Math.max(0, b.hp / b.maxHp);
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(x, y, w, 18);
    ctx.fillStyle = `hsl(${b.hue} 70% 50%)`;
    ctx.fillRect(i ? x + w * (1 - pct) : x, y, w * pct, 18);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 16px system-ui';
    ctx.textAlign = i ? 'right' : 'left';
    ctx.fillText(b.name, i ? x + w : x, y + 38);
  });
  const left = Math.ceil((MAX_TICKS - fight.tick) / TPS);
  ctx.textAlign = 'center';
  ctx.font = 'bold 28px ui-monospace, monospace';
  ctx.fillStyle = left <= 10 ? '#e5484d' : '#fff';
  ctx.fillText(state.phase === 'fighting' ? left : 60, ARENA / 2, 44);

  let banner = '';
  if (state.phase === 'betting') banner = countdownEnd ? `FIGHT IN ${Math.max(1, Math.ceil((countdownEnd - performance.now()) / 1000))}` : 'PLACE YOUR BETS';
  else if (fight.over) banner = fight.winner < 0 ? 'DRAW' : `${fight.ko ? 'KO!' : 'TIME!'} ${fight.b[fight.winner].name} WINS`;
  if (banner) {
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fillRect(0, ARENA / 2 - 40, ARENA, 80);
    ctx.fillStyle = '#f2c200';
    ctx.font = 'bold 40px system-ui';
    ctx.fillText(banner, ARENA / 2, ARENA / 2 + 14);
  }
}
