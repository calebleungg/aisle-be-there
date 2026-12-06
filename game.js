(() => {
'use strict';

/* ───────────────────────── Edit me ───────────────────────── */
const CONFIG = {
  title: 'Aisle Be There',
  couple: 'Jenny & Caleb',
  // Face photos: a PNG with a transparent background (head cut out) is drawn as-is.
  // If a file is missing, a cartoon placeholder face is drawn instead.
  players: {
    jenny: { name: 'Jenny', role: 'bride', face: 'assets/jenny.png' },
    caleb: { name: 'Caleb', role: 'groom', face: 'assets/caleb.png' },
  },
  // Family & wedding party — they dance across the lanes and get in the way.
  // outfit: 'suit' or 'dress'. name is optional: fill it in and the game-over
  // screen says who caught you (e.g. name: 'Uncle Bob').
  guests: [
    { face: 'assets/guests/guest01.png', outfit: 'suit', name: '' },
    { face: 'assets/guests/guest02.png', outfit: 'suit', name: '' },
    { face: 'assets/guests/guest03.png', outfit: 'suit', name: '' },
    { face: 'assets/guests/guest04.png', outfit: 'dress', name: '' },
    { face: 'assets/guests/guest05.png', outfit: 'dress', name: '' },
    { face: 'assets/guests/guest06.png', outfit: 'suit', name: '' },
    { face: 'assets/guests/guest07.png', outfit: 'suit', name: '' },
    { face: 'assets/guests/guest08.png', outfit: 'dress', name: '' },
    { face: 'assets/guests/guest09.png', outfit: 'suit', name: '' },
    { face: 'assets/guests/guest10.png', outfit: 'dress', name: '' },
    { face: 'assets/guests/guest11.png', outfit: 'dress', name: '' },
    { face: 'assets/guests/guest12.png', outfit: 'dress', name: '' },
    { face: 'assets/guests/guest13.png', outfit: 'dress', name: '' },
  ],
  // Shared leaderboard: the Firebase Realtime Database URL and the path this
  // game's scores live under. Leave url '' to turn it off.
  leaderboard: { url: 'https://leap-of-love-2f1f30-default-rtdb.asia-southeast1.firebasedatabase.app', path: 'aisle' },
  // [score, banner text] — shown once as the player passes each score.
  milestones: [
    [10, 'Save the date!'],
    [25, 'Cocktail hour!'],
    [50, 'First dance!'],
    [80, 'Cut the cake!'],
    [120, 'Bouquet toss!'],
    [170, 'Just married!'],
    [250, 'Happily ever after'],
  ],
  // Game-over headline for each way a run can end.
  causes: {
    guest: 'Pulled onto the dance floor!',
    conga: 'Swept up in the conga line!',
    water: 'Splash! Into the pond!',
    swept: 'Drifted off downstream!',
    late: 'Late to the altar!',
  },
};
/* ─────────────────────────────────────────────────────────── */

const COLS = 7, CELL = 56, W = COLS * CELL;   // world width in game units; height follows the screen
const HOP_T = 0.13, STEP = 1 / 120, RING_PTS = 5, MIN_ROW = -2, FEET = 9;
const CONGA_GAP = 34, CONGA_WARN = 1.25, HIT = 26;
const QS = new URLSearchParams(location.search), DEMO = QS.has('demo');
const WARP = DEMO ? +QS.get('warp') || 0 : 0;      // testing: ?demo&warp=120 starts the scenery/difficulty 120 rows in

const $ = (id) => document.getElementById(id);
const stage = $('stage'), canvas = $('c'), ctx = canvas.getContext('2d');
const rand = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[(Math.random() * arr.length) | 0];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const mod = (v, m) => ((v % m) + m) % m;
const hash = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
const colX = (c) => (c + 0.5) * CELL;
const rowY = (r) => -r * CELL;              // bottom edge of a row; rows climb up the screen
const feetY = (r) => rowY(r) - FEET;
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};

let H = 700, scale = 1, dpr = 1;
let state = 'menu';            // menu | playing | dying | over
let who = store.get('aisle-who', store.get('leap-who', 'jenny'));
if (!CONFIG.players[who]) who = Object.keys(CONFIG.players)[0];
let best = +store.get('aisle-best', 0) || 0;
let muted = store.get('aisle-muted', store.get('leap-muted', '0')) === '1';
let rows = new Map(), player, particles = [], queue = [];
let camY = 0, topRow = 0, maxRow = 0, rings = 0, score = 0, msIdx = 0, time = 0, started = false;
let plan = [], lastHazard = '', lastWaterDir = 1, guestBag = [];
let dieT = 0, deathCause = '', culprit = -1, botT = 0;

/* ───────────────────────── Faces ───────────────────────── */
const faces = {};              // player id or guest index → loaded Image
function loadFace(key, src) {
  const img = new Image();
  img.onload = () => { faces[key] = img; };
  img.onerror = () => {};
  img.src = src;
}
for (const [id, cfg] of Object.entries(CONFIG.players)) loadFace(id, cfg.face);
CONFIG.guests.forEach((gst, i) => loadFace(i, gst.face));
const SUITS = ['#3a4a63', '#4b5d52', '#5a4a5e', '#6b5a4c', '#2f3247'];
const DRESSES = ['#e8a0b0', '#9cc3a0', '#b9a6d9', '#f0c078', '#8fbcd4', '#e58c7a'];
function shuffledGuests() {
  const a = CONFIG.guests.map((_, i) => i);
  for (let i = a.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
function nextGuest() {
  // Shuffle-bag so everyone in the family gets their turn on the dance floor.
  if (!guestBag.length) guestBag = shuffledGuests();
  return guestBag.pop();
}
function guestLook(id) {
  const cfg = CONFIG.guests[id] || {};
  const dress = cfg.outfit === 'dress';
  return { face: faces[id], outfit: dress ? 'dress' : 'suit', color: (dress ? DRESSES : SUITS)[id % (dress ? DRESSES : SUITS).length] };
}

/* ───────────────────────── Sound ───────────────────────── */
let actx = null;
function initAudio() {
  if (actx) { if (actx.state === 'suspended') actx.resume(); return; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (AC) actx = new AC();
}
function beep(f0, f1, dur, type = 'sine', vol = 0.12, delay = 0) {
  if (!actx || muted) return;
  const t = actx.currentTime + delay, o = actx.createOscillator(), g = actx.createGain();
  o.type = type; o.frequency.setValueAtTime(f0, t);
  if (f1) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g); g.connect(actx.destination); o.start(t); o.stop(t + dur + 0.02);
}
const sfx = {
  hop: () => beep(520, 760, 0.07, 'sine', 0.08),
  bonk: () => beep(180, 120, 0.08, 'triangle', 0.07),
  ring: () => { beep(1320, 0, 0.12, 'sine', 0.1); beep(1760, 0, 0.28, 'sine', 0.1, 0.08); },
  raft: () => beep(240, 160, 0.09, 'triangle', 0.09),
  whistle: () => { for (let i = 0; i < 3; i++) beep(1500, 1900, 0.09, 'square', 0.035, i * 0.16); },
  hit: () => { beep(400, 90, 0.4, 'sawtooth', 0.08); beep(900, 300, 0.2, 'triangle', 0.08, 0.05); },
  splash: () => { beep(900, 120, 0.3, 'sine', 0.12); beep(300, 60, 0.35, 'triangle', 0.08, 0.05); },
  over: () => { beep(520, 0, 0.18, 'sine', 0.1); beep(390, 0, 0.18, 'sine', 0.1, 0.16); beep(260, 0, 0.4, 'sine', 0.1, 0.32); },
  cheer: () => [523, 659, 784, 1047].forEach((f, i) => beep(f, 0, 0.22, 'triangle', 0.1, i * 0.09)),
};

/* ───────────────────────── Input ───────────────────────── */
// Tap = hop forward. Swipe = hop that way. Arrow keys / WASD on a keyboard.
const touches = new Map();
const SWIPE = 22;
stage.addEventListener('pointerdown', (e) => {
  if (e.target.closest('button, input, .scroll, .overlay')) return;
  touches.set(e.pointerId, { x: e.clientX, y: e.clientY, used: false });
});
stage.addEventListener('pointermove', (e) => {
  const t = touches.get(e.pointerId);
  if (!t || t.used) return;
  const dx = e.clientX - t.x, dy = e.clientY - t.y;
  if (Math.abs(dx) < SWIPE && Math.abs(dy) < SWIPE) return;
  t.used = true;
  if (Math.abs(dx) > Math.abs(dy)) tryMove(Math.sign(dx), 0); else tryMove(0, dy < 0 ? 1 : -1);
});
window.addEventListener('pointerup', (e) => {
  const t = touches.get(e.pointerId);
  touches.delete(e.pointerId);
  if (t && !t.used) tryMove(0, 1);
});
window.addEventListener('pointercancel', (e) => touches.delete(e.pointerId));
const KEYS = {
  ArrowUp: [0, 1], w: [0, 1], W: [0, 1], ' ': [0, 1],
  ArrowDown: [0, -1], s: [0, -1], S: [0, -1],
  ArrowLeft: [-1, 0], a: [-1, 0], A: [-1, 0],
  ArrowRight: [1, 0], d: [1, 0], D: [1, 0],
};
window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') { if (e.key === 'Enter') $('play').click(); return; }
  if (!$('board').classList.contains('hidden')) return;
  const go = e.key === ' ' || e.key === 'Enter';
  if (go && state === 'menu' && !$('menu').classList.contains('hidden')) { $('play').click(); return; }
  if (go && state === 'over' && !$('over').classList.contains('hidden')) { $('again').click(); return; }
  if (KEYS[e.key] && state === 'playing') { e.preventDefault(); if (!e.repeat) tryMove(...KEYS[e.key]); }
});
// Stop the page scrolling / zooming / rubber-banding under the game.
document.addEventListener('touchmove', (e) => { if (!e.target.closest('.scroll')) e.preventDefault(); }, { passive: false });
document.addEventListener('gesturestart', (e) => e.preventDefault());
document.addEventListener('contextmenu', (e) => e.preventDefault());

/* ───────────────────────── World ───────────────────────── */
// The ground slowly changes from a daytime garden, through golden hour, to an evening reception.
const PAL = [
  [0, { ga: [204, 232, 192], gb: [193, 224, 180], fa: [253, 241, 232], fb: [247, 229, 217], w: [176, 221, 241], cp: [247, 190, 203] }],
  [70, { ga: [228, 219, 168], gb: [219, 209, 155], fa: [255, 228, 208], fb: [250, 214, 192], w: [178, 200, 234], cp: [240, 156, 170] }],
  [150, { ga: [92, 122, 131], gb: [83, 112, 123], fa: [108, 96, 154], fb: [94, 82, 138], w: [60, 84, 146], cp: [160, 78, 120] }],
];
function palAt(i) {
  let k = 0;
  while (k < PAL.length - 2 && i > PAL[k + 1][0]) k++;
  const a = PAL[k], b = PAL[k + 1], t = clamp((i - a[0]) / (b[0] - a[0]), 0, 1), out = { night: clamp((i - 95) / 55, 0, 1) };
  for (const key of Object.keys(a[1])) out[key] = `rgb(${a[1][key].map((c, n) => Math.round(c + (b[1][key][n] - c) * t)).join(',')})`;
  return out;
}
const diff = (i) => clamp((i + WARP - 6) / 150, 0, 1);    // difficulty 0 → 1
const BLOCKERS = ['urn', 'urn', 'gifts', 'cake', 'chair'];

function planNext(i) {
  const d = diff(i), r = Math.random();
  let type = 'dance';
  i += WARP;
  if (i > 26 && lastHazard !== 'conga' && r < 0.15 + 0.07 * d) type = 'conga';
  else if (i > 11 && lastHazard !== 'water' && r < 0.45) type = 'water';
  lastHazard = type;
  let n = 1;
  if (type === 'dance') n = 1 + Math.floor(Math.random() * (1.7 + 2.6 * d));
  if (type === 'water') n = 1 + Math.floor(Math.random() * (1.45 + 1.5 * d));
  for (let k = 0; k < n; k++) plan.push(type);
  const lawn = Math.random() < 0.32 - 0.17 * d ? 2 : 1;
  for (let k = 0; k < lawn; k++) plan.push('grass');
}
// Every stretch of open ground in the row behind must have a way forward.
function reachable(prev, blocked) {
  let open = false, run = false;
  for (let c = 0; c <= COLS; c++) {
    const free = c < COLS && !(prev && prev.type === 'grass' && prev.blocked[c]);
    if (free) { run = true; if (!blocked[c]) open = true; }
    else { if (run && !open) return false; run = false; open = false; }
  }
  return true;
}
function makeRow(i) {
  let type = 'grass';
  if (i >= 4) { if (!plan.length) planNext(i); type = plan.shift(); }
  const d = diff(i), prev = rows.get(i - 1);
  const row = { i, type, pal: palAt(Math.max(0, i + WARP)), ring: -1 };
  if (type === 'grass') {
    row.blocked = new Array(COLS).fill(0);
    if (i <= MIN_ROW - 1) row.blocked.fill('hedge');
    else if (i <= 2) { for (const c of [0, 1, 5, 6]) row.blocked[c] = 'chair'; }   // the aisle
    else if (i > 3 && !(prev && prev.type === 'water')) {
      for (let tries = 0; tries < 8; tries++) {
        const b = new Array(COLS).fill(0), n = Math.min(3, Math.floor(Math.random() * (2.3 + 1.6 * d)));
        for (let k = 0; k < n; k++) b[(Math.random() * COLS) | 0] = pick(BLOCKERS);
        if (reachable(prev, b)) { row.blocked = b; break; }
      }
    }
    if (i > 3 && Math.random() < 0.22) {
      const free = []; for (let c = 0; c < COLS; c++) if (!row.blocked[c]) free.push(c);
      row.ring = pick(free);
    }
  } else if (type === 'dance') {
    row.dir = Math.random() < 0.5 ? -1 : 1;
    row.speed = rand(36, 58) + d * rand(15, 70);
    row.span = W + 120; row.off = rand(0, row.span); row.guests = [];
    const n = 1 + Math.floor(Math.random() * (1.5 + 1.7 * d));
    for (let k = 0; k < n; k++) {
      const pos = (k + rand(-0.14, 0.14)) * row.span / n;
      row.guests.push({ pos, id: nextGuest(), phase: rand(0, 6.28) });
      if (n < 3 && Math.random() < 0.1 + 0.2 * d) row.guests.push({ pos: pos + 46, id: nextGuest(), phase: rand(0, 6.28) });   // dancing pair
    }
    if (Math.random() < 0.16) row.ring = (Math.random() * COLS) | 0;
  } else if (type === 'conga') {
    row.dir = Math.random() < 0.5 ? -1 : 1;
    row.speed = 400 + 90 * d;
    row.period = rand(4.2, 6.4) - d;
    row.t = rand(1.8, row.period); row.line = null; row.warned = false;
  } else {
    row.dir = prev && prev.type === 'water' ? -prev.dir : (Math.random() < 0.5 ? -1 : 1);
    row.speed = rand(30, 44) + d * rand(8, 34);
    row.rafts = [];
    let x = 0;
    while (x < W + 200) {
      const w = CELL * pick(d < 0.4 ? [2, 3, 3] : [1.5, 2, 2, 3]);
      row.rafts.push({ pos: x, w });
      x += w + CELL * (1.15 + 0.7 * d) * rand(0.9, 1.3);
    }
    row.span = x; row.off = rand(0, x);
  }
  return row;
}
const guestX = (row, gst) => mod(gst.pos + row.off, row.span) - 60;
const raftX = (row, raft) => mod(raft.pos + row.off, row.span) - 190;
function getRow(i) {
  // Rows are built in order so each one can look at the row behind it.
  while (topRow < i) { topRow++; rows.set(topRow, makeRow(topRow)); }
  return rows.get(i);
}

function reset() {
  rows = new Map(); particles = []; queue = []; plan = []; lastHazard = ''; guestBag = [];
  maxRow = 0; rings = 0; score = 0; msIdx = 0; started = false; dieT = 0; deathCause = ''; culprit = -1;
  const lowest = MIN_ROW - 8;
  topRow = lowest - 1;
  getRow(Math.ceil(H / CELL) + 4);
  player = {
    col: 3, row: 0, fromRow: 0, x: colX(3), y: feetY(0), z: 0, t: 1, fx: 0, fy: 0, tx: 0, ty: 0,
    carry: 0, raft: null, dir: 0, squash: 0, spin: 0, vx: 0, vz: 0, spinV: 0, sink: 0,
  };
  camY = player.y - H * 0.68;
  updateHud();
}

function burst(x, y, n, kind, colors, speed = 170) {
  for (let i = 0; i < n && particles.length < 160; i++) {
    particles.push({
      x, y, vx: rand(-1, 1) * speed, vy: rand(-1.3, -0.1) * speed, life: 0, max: rand(0.5, 1.0),
      kind, color: pick(colors), size: rand(4, 8), rot: rand(0, 6.28), vr: rand(-6, 6),
    });
  }
}
const PINKS = ['#f8b4c4', '#e8839b', '#ffd6de', '#fff'];
const GOLDS = ['#f6d77a', '#fff', '#e9b949'];
const BLUES = ['#d9f1fb', '#fff', '#9fd4ee'];

function bonk() { player.squash = Math.max(player.squash, 0.45); sfx.bonk(); }
function tryMove(dx, dy) {
  if (state !== 'playing') return;
  const p = player;
  if (p.t < 1) { if (queue.length < 2) queue.push([dx, dy]); return; }
  const nr = p.row + dy;
  if (nr < MIN_ROW) return bonk();
  const cur = getRow(p.row), next = getRow(nr);
  let tx, carry = 0;
  if (next.type === 'water') {
    // On the water you land wherever you jump — make sure there's a raft there.
    tx = p.x + dx * CELL;
    if (tx < 6 || tx > W - 6) return bonk();
    if (cur === next && p.raft) carry = cur.dir * cur.speed;
  } else {
    const col = cur.type === 'water' ? clamp(Math.round((p.x + dx * CELL) / CELL - 0.5), 0, COLS - 1) : p.col + dx;
    if (col < 0 || col >= COLS) return bonk();
    if (next.type === 'grass' && next.blocked[col]) return bonk();
    tx = colX(col);
  }
  if (!started) { started = true; $('hint').classList.add('gone'); }
  p.fromRow = p.row; p.row = nr; p.fx = p.x; p.fy = p.y; p.tx = tx; p.ty = feetY(nr);
  p.t = 0; p.carry = carry; p.raft = null; if (dx) p.dir = dx;
  sfx.hop();
}
function land() {
  const p = player, row = getRow(p.row);
  p.z = 0; p.squash = 1; p.x = p.tx; p.y = p.ty;
  if (row.type === 'water') {
    const raft = row.rafts.find((r) => { const x = raftX(row, r); return p.x >= x - 8 && p.x <= x + r.w + 8; });
    if (!raft) return die('water');
    const x = raftX(row, raft);
    p.raft = raft; p.x = clamp(p.x, x + 16, x + raft.w - 16); sfx.raft();
  } else {
    p.raft = null; p.col = clamp(Math.round(p.x / CELL - 0.5), 0, COLS - 1);
    if (row.ring === p.col) {
      row.ring = -1; rings++; sfx.ring();
      burst(p.x, p.y - 26, 8, 'spark', GOLDS, 140);
    }
  }
  if (p.row > maxRow) maxRow = p.row;
  const s = maxRow + rings * RING_PTS;
  if (s !== score) { score = s; updateHud(); }
  while (msIdx < CONFIG.milestones.length && score >= CONFIG.milestones[msIdx][0]) {
    showBanner(CONFIG.milestones[msIdx][1]); msIdx++;
    burst(p.x, p.y - 40, 16, 'heart', PINKS, 260);
  }
}
function die(cause, guestId = -1, dir = 0) {
  if (state !== 'playing') return;
  const p = player;
  state = 'dying'; dieT = 0; deathCause = cause; culprit = guestId; queue.length = 0;
  if (cause === 'guest' || cause === 'conga') {
    p.vx = dir * 170; p.vz = 280; p.spinV = (dir || 1) * 13; sfx.hit();
    burst(p.x, p.y - 30, 14, 'heart', PINKS, 240);
  } else if (cause === 'water' || cause === 'swept') {
    p.z = 0; sfx.splash();
    burst(p.x, p.y - 6, 18, 'drop', BLUES, 210);
  } else sfx.bonk();
  if (navigator.vibrate) navigator.vibrate(120);
}

function updateWorld(dt) {
  const lo = Math.floor(-(camY + H) / CELL) - 2, hi = Math.floor(-camY / CELL) + 3;
  getRow(hi + 2);
  for (let i = lo; i <= hi; i++) {
    const row = rows.get(i);
    if (!row) continue;
    if (row.type === 'dance' || row.type === 'water') row.off += row.dir * row.speed * dt;
    else if (row.type === 'conga') {
      if (!row.line) {
        row.t -= dt;
        if (row.t <= CONGA_WARN && !row.warned) { row.warned = true; if (state === 'playing') sfx.whistle(); }
        if (row.t <= 0) {
          const order = shuffledGuests(), n = 7 + ((Math.random() * 4) | 0), len = n * CONGA_GAP;
          row.line = { x: row.dir > 0 ? -len - 30 : W + 30, len, ids: Array.from({ length: n }, (_, k) => order[k % order.length]) };
        }
      } else {
        row.line.x += row.dir * row.speed * dt;
        if (row.dir > 0 ? row.line.x > W + 30 : row.line.x + row.line.len < -30) { row.line = null; row.t = row.period; row.warned = false; }
      }
    }
  }
  for (const k of rows.keys()) if (k < lo - 3) rows.delete(k);
  for (const q of particles) {
    q.life += dt; q.x += q.vx * dt; q.y += q.vy * dt; q.rot += q.vr * dt; q.vy += 500 * dt;
  }
  particles = particles.filter((q) => q.life < q.max);
}

function step(dt) {
  time += dt;
  updateWorld(dt);
  const p = player;
  p.squash = Math.max(0, p.squash - dt * 6);

  if (state === 'dying') {
    dieT += dt;
    if (deathCause === 'guest' || deathCause === 'conga') {
      p.x += p.vx * dt; p.z += p.vz * dt; p.vz -= 1000 * dt; p.spin += p.spinV * dt;
      if (p.z < 0) { p.z = 0; p.vz *= -0.35; p.vx *= 0.5; p.spinV *= 0.5; }
    } else if (deathCause !== 'late') p.sink = Math.min(1, dieT / 0.3);
    if (dieT > (deathCause === 'late' ? 0.25 : 0.95)) gameOver();
    return;
  }

  if (DEMO && !QS.has('nobot')) bot(dt);
  if (p.t < 1) {
    if (p.carry) { p.fx += p.carry * dt; p.tx += p.carry * dt; }
    p.t = Math.min(1, p.t + dt / HOP_T);
    p.x = p.fx + (p.tx - p.fx) * p.t; p.y = p.fy + (p.ty - p.fy) * p.t;
    p.z = Math.sin(Math.PI * p.t) * 15;
    if (p.t >= 1) land();
  } else if (p.raft) {
    const row = getRow(p.row);
    p.x += row.dir * row.speed * dt;
    if (p.x < -4 || p.x > W + 4) die('swept');
  }
  if (state !== 'playing') return;

  // Bumping into the family.
  const row = getRow(p.t < 0.5 ? p.fromRow : p.row);
  if (row.type === 'dance') {
    for (const gst of row.guests) if (Math.abs(guestX(row, gst) - p.x) < HIT) return die('guest', gst.id, row.dir);
  } else if (row.type === 'conga' && row.line && p.x > row.line.x - 10 && p.x < row.line.x + row.line.len + 10) {
    const k = clamp(Math.floor((p.x - row.line.x) / CONGA_GAP), 0, row.line.ids.length - 1);
    return die('conga', row.line.ids[k], row.dir);
  }

  // The camera follows you up the aisle, and never stops creeping forward.
  const target = p.y - H * 0.68;
  if (target < camY) camY += (target - camY) * Math.min(1, dt * 5);
  if (started) camY -= (10 + 22 * diff(maxRow)) * dt;
  if (p.y - camY > H + 24) return die('late');

  if (p.t >= 1 && queue.length) tryMove(...queue.shift());
}

/* ───────────────────────── Auto-play (?demo, for testing) ───────────────────────── */
function laneClear(row, x, t0, t1) {
  if (row.type === 'dance') {
    const v = row.dir * row.speed;
    return row.guests.every((gst) => {
      const a = guestX(row, gst) + v * t0, b = guestX(row, gst) + v * t1;
      return Math.min(a, b) - 36 > x || Math.max(a, b) + 36 < x;
    });
  }
  if (row.type === 'conga') return !row.line && row.t > t1 + 0.5;
  if (row.type === 'water') {
    const v = row.dir * row.speed * t0;
    return row.rafts.some((r) => { const rx = raftX(row, r) + v; return x > rx + 12 && x < rx + r.w - 12; });
  }
  return true;
}
function bot(dt) {
  const p = player;
  botT -= dt;
  if (state !== 'playing' || p.t < 1 || botT > 0) return;
  const cur = getRow(p.row), drift = cur.type === 'water' ? cur.dir * cur.speed : 0;
  const can = (dx, dy) => {
    const nr = p.row + dy;
    if (nr < MIN_ROW) return false;
    const next = getRow(nr);
    let x;
    if (next.type === 'water') {
      x = p.x + dx * CELL + (cur === next ? drift * HOP_T : 0);
      if (x < 34 || x > W - 34) return false;
      return laneClear(next, x, HOP_T, HOP_T);
    }
    const col = cur.type === 'water' ? clamp(Math.round((p.x + dx * CELL) / CELL - 0.5), 0, COLS - 1) : p.col + dx;
    if (col < 0 || col >= COLS || (next.type === 'grass' && next.blocked[col])) return false;
    x = colX(col);
    return (cur.type === 'water' || laneClear(cur, p.x, 0, HOP_T * 0.5)) && laneClear(next, x, 0, HOP_T + 0.45);
  };
  const go = (dx, dy) => { tryMove(dx, dy); botT = 0.07; return true; };
  if (can(0, 1)) return go(0, 1);
  const safeHere = cur.type === 'water' ? p.x + drift * 0.6 > 30 && p.x + drift * 0.6 < W - 30 : laneClear(cur, p.x, 0, 0.35);
  if (cur.type === 'water' && !safeHere && can(-cur.dir, 0)) return go(-cur.dir, 0);
  if (cur.type === 'grass') {
    // Blocked by a flower stand? Shuffle towards the nearest gap.
    const next = getRow(p.row + 1);
    if (next.type === 'grass' && next.blocked[p.col]) {
      for (let k = 1; k < COLS; k++) for (const s of [1, -1]) {
        const c = p.col + s * k;
        if (c >= 0 && c < COLS && !next.blocked[c] && can(s, 0)) return go(s, 0);
      }
    }
    return;
  }
  if (!safeHere) for (const [dx, dy] of [[1, 0], [-1, 0], [0, -1]]) if (can(dx, dy)) return go(dx, dy);
}

/* ───────────────────────── Drawing ───────────────────────── */
function rr(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}
function heartPath(g, x, y, s) {
  g.beginPath();
  g.moveTo(x, y + s * 0.7);
  g.bezierCurveTo(x - s * 1.3, y - s * 0.2, x - s * 0.6, y - s * 1.1, x, y - s * 0.35);
  g.bezierCurveTo(x + s * 0.6, y - s * 1.1, x + s * 1.3, y - s * 0.2, x, y + s * 0.7);
  g.closePath();
}
function dot(g, x, y, r) { g.beginPath(); g.arc(x, y, r, 0, 6.3); g.fill(); }
function shadow(g, x, y, w = 15) {
  g.fillStyle = 'rgba(60,40,60,.16)'; g.beginPath(); g.ellipse(x, y + 1, w, w * 0.36, 0, 0, 6.3); g.fill();
}

/** Draws a bobble-head wedding guest with feet at (x, y). */
function drawPerson(g, x, y, o) {
  const { s = 1, squash = 0, lean = 0, rot = 0, up = false, outfit = 'suit', color = '#3a4a63', face = null, veil = false, accent = '#e8839b' } = o;
  const SKIN = '#f3cdb4', HH = 48, HB = -19;      // head height, and where its chin sits
  g.save(); g.translate(x, y);
  if (rot) { g.translate(0, -30 * s); g.rotate(rot); g.translate(0, 30 * s); }
  g.scale(s * (1 + squash * 0.2), s * (1 - squash * 0.2));
  if (lean) g.rotate(lean);
  g.lineCap = 'round'; g.lineJoin = 'round';
  const hand = up ? -30 : -12;

  if (veil) {
    g.fillStyle = 'rgba(255,255,255,.75)'; g.strokeStyle = 'rgba(243,196,208,.9)'; g.lineWidth = 1;
    g.beginPath(); g.moveTo(0, -70); g.quadraticCurveTo(-31, -48, -21, -4); g.lineTo(21, -4); g.quadraticCurveTo(31, -48, 0, -70); g.fill(); g.stroke();
  }
  if (outfit === 'dress') {
    g.strokeStyle = SKIN; g.lineWidth = 3.6; g.beginPath();
    g.moveTo(-6, -22); g.lineTo(-12.5, hand); g.moveTo(6, -22); g.lineTo(12.5, hand); g.stroke();
    g.fillStyle = veil ? '#f2c4d0' : 'rgba(60,40,60,.55)'; dot(g, -5, -0.6, 2.7); dot(g, 5, -0.6, 2.7);
    g.fillStyle = color; g.beginPath();
    g.moveTo(-6, -20); g.quadraticCurveTo(-14, -14, -15.5, -2.5); g.quadraticCurveTo(0, 2, 15.5, -2.5); g.quadraticCurveTo(14, -14, 6, -20); g.closePath(); g.fill();
    if (veil) { g.strokeStyle = '#f2c4d0'; g.lineWidth = 1; g.stroke(); }
    rr(g, -6.5, -27, 13, 9, 3.5); g.fill();
    g.strokeStyle = veil ? accent : 'rgba(255,255,255,.75)'; g.lineWidth = 1.8; g.beginPath(); g.moveTo(-6, -18.8); g.lineTo(6, -18.8); g.stroke();
  } else {
    g.fillStyle = '#23253a'; rr(g, -7, -8, 5.6, 8, 2); g.fill(); rr(g, 1.4, -8, 5.6, 8, 2); g.fill();
    g.strokeStyle = color; g.lineWidth = 4.6; g.beginPath();
    g.moveTo(-8, -21); g.lineTo(-13.5, hand); g.moveTo(8, -21); g.lineTo(13.5, hand); g.stroke();
    g.fillStyle = SKIN; dot(g, -13.8, hand + (up ? -1.5 : 1.5), 2.5); dot(g, 13.8, hand + (up ? -1.5 : 1.5), 2.5);
    g.fillStyle = color; rr(g, -9.5, -27, 19, 21, 6); g.fill();
    g.fillStyle = '#fff'; g.beginPath(); g.moveTo(-4.2, -27); g.lineTo(4.2, -27); g.lineTo(0, -14.5); g.closePath(); g.fill();
    g.fillStyle = accent; g.beginPath();
    g.moveTo(0, -17.5); g.lineTo(-4.4, -20); g.lineTo(-4.4, -15); g.closePath(); g.moveTo(0, -17.5); g.lineTo(4.4, -20); g.lineTo(4.4, -15); g.closePath(); g.fill();
  }

  if (face) {
    const ww = HH * (face.width / face.height);
    g.imageSmoothingQuality = 'high';
    g.drawImage(face, -ww / 2, HB - HH, ww, HH);
  } else {
    // Placeholder until (or instead of) a photo.
    const cy = HB - 21, R = 20, HAIR = '#3a2a24';
    if (outfit === 'dress') { g.fillStyle = HAIR; g.beginPath(); g.ellipse(0, cy + 4, R + 3, R + 6, 0, 0, 6.3); g.fill(); }
    g.fillStyle = SKIN; dot(g, 0, cy, R);
    g.save(); g.beginPath(); g.arc(0, cy, R, 0, 6.3); g.clip();
    g.fillStyle = HAIR; g.beginPath(); g.ellipse(outfit === 'dress' ? -6 : 0, cy - 20, 25, 14, outfit === 'dress' ? -0.25 : 0, 0, 6.3); g.fill(); g.restore();
    g.fillStyle = '#3a2a2a'; dot(g, -7, cy + 3, 2.2); dot(g, 7, cy + 3, 2.2);
    g.fillStyle = 'rgba(240,120,140,.45)'; dot(g, -12, cy + 9, 3.6); dot(g, 12, cy + 9, 3.6);
    g.strokeStyle = '#3a2a2a'; g.lineWidth = 1.8; g.beginPath(); g.arc(0, cy + 6, 5, Math.PI * 0.15, Math.PI * 0.85); g.stroke();
  }
  g.restore();
}
function playerLook(id) {
  const bride = CONFIG.players[id].role === 'bride';
  return { face: faces[id], outfit: bride ? 'dress' : 'suit', color: bride ? '#fff' : '#2f3247', veil: bride };
}

function drawRing(g, x, y) {
  const bob = Math.sin(time * 3 + x) * 2.5;
  shadow(g, x, y + 16, 8);
  g.strokeStyle = '#e9b949'; g.lineWidth = 3.5; g.beginPath(); g.arc(x, y + bob, 8.5, 0, 6.3); g.stroke();
  g.fillStyle = '#c8f0fa'; g.strokeStyle = '#fff'; g.lineWidth = 1.2; g.beginPath();
  g.moveTo(x - 5.5, y + bob - 11.5); g.lineTo(x, y + bob - 18.5); g.lineTo(x + 5.5, y + bob - 11.5); g.lineTo(x, y + bob - 6);
  g.closePath(); g.fill(); g.stroke();
  g.fillStyle = '#fff'; g.globalAlpha = 0.5 + 0.5 * Math.sin(time * 6 + x);
  dot(g, x + 9, y + bob - 15.5, 1.8); g.globalAlpha = 1;
}
function flowers(g, x, y, list) {
  for (const [fx, fy, c, r] of list) {
    g.fillStyle = c; dot(g, x + fx, y + fy, r);
    g.fillStyle = '#f6d77a'; dot(g, x + fx, y + fy, r * 0.3);
  }
}
function drawBlocker(g, kind, x, y, seed) {
  // x = centre of the cell, y = bottom edge of the cell
  if (kind === 'hedge') {
    g.fillStyle = '#7fae82'; rr(g, x - 28, y - 50, 56, 50, 14); g.fill();
    g.fillStyle = '#8fbb90'; dot(g, x - 13, y - 40, 14); dot(g, x + 12, y - 42, 15); dot(g, x, y - 30, 14);
    g.fillStyle = '#fff'; g.globalAlpha = 0.85;
    dot(g, x - 15 + hash(seed) * 8, y - 36, 2.2); dot(g, x + 8 + hash(seed + 1) * 8, y - 44, 2.2); dot(g, x - 2 + hash(seed + 2) * 10, y - 22, 2.2);
    g.globalAlpha = 1;
    return;
  }
  shadow(g, x, y - 7, 20);
  if (kind === 'urn') {               // flowers on a pedestal
    g.fillStyle = '#fff'; rr(g, x - 9, y - 26, 18, 19, 3); g.fill();
    g.fillStyle = '#ece3e6'; rr(g, x - 12, y - 11, 24, 5, 2); g.fill(); rr(g, x - 11, y - 29, 22, 5, 2); g.fill();
    g.fillStyle = '#86ad84'; g.beginPath(); g.ellipse(x - 17, y - 36, 8, 4, 0.6, 0, 6.3); g.ellipse(x + 17, y - 36, 8, 4, -0.6, 0, 6.3); g.fill();
    const alt = hash(seed) < 0.5;
    g.fillStyle = alt ? '#ffd6de' : '#fff'; dot(g, x - 4, y - 32, 7); dot(g, x + 9, y - 33, 6.5);
    flowers(g, x, y, [[-10, -40, alt ? '#f8b4c4' : '#e8839b', 8], [9, -42, alt ? '#e8839b' : '#f8b4c4', 7.5], [0, -49, '#fff', 7], [2, -37, alt ? '#fff' : '#ffd6de', 6]]);
  } else if (kind === 'gifts') {      // a pile of presents
    g.fillStyle = '#f8b4c4'; rr(g, x - 17, y - 26, 34, 20, 4); g.fill();
    g.fillStyle = '#f6d77a'; g.fillRect(x - 3, y - 26, 6, 20);
    g.fillStyle = '#a9c9a4'; rr(g, x - 11, y - 40, 22, 15, 4); g.fill();
    g.fillStyle = '#fff'; g.fillRect(x - 2.5, y - 40, 5, 15);
    g.beginPath(); g.ellipse(x - 5, y - 43, 5.5, 3.5, -0.5, 0, 6.3); g.ellipse(x + 5, y - 43, 5.5, 3.5, 0.5, 0, 6.3); g.fill();
  } else if (kind === 'cake') {       // the wedding cake
    g.fillStyle = '#d9b48a'; rr(g, x - 18, y - 13, 36, 6, 3); g.fill();
    for (const [w, top] of [[30, -26], [22, -38], [14, -48]]) {
      g.fillStyle = '#fffaf3'; rr(g, x - w / 2, y + top, w, 14, 4); g.fill();
      g.fillStyle = '#f8b4c4'; rr(g, x - w / 2, y + top, w, 5, 3); g.fill();
      for (let k = 0; k < 3; k++) { g.beginPath(); g.arc(x - w / 2 + w * (0.22 + k * 0.28), y + top + 5, 2.6, 0, Math.PI); g.fill(); }
    }
    g.fillStyle = '#e8839b'; heartPath(g, x, y - 53, 4.5); g.fill();
  } else {                            // a ceremony chair with a bow
    g.strokeStyle = '#fff'; g.lineWidth = 3.4; g.lineCap = 'round';
    g.beginPath(); g.moveTo(x - 11, y - 8); g.lineTo(x - 11, y - 40); g.quadraticCurveTo(x, y - 47, x + 11, y - 40); g.lineTo(x + 11, y - 8); g.stroke();
    g.lineWidth = 2; g.beginPath();
    for (const dx of [-4, 4]) { g.moveTo(x + dx, y - 42); g.lineTo(x + dx, y - 22); }
    g.stroke();
    g.fillStyle = '#fff'; rr(g, x - 14, y - 24, 28, 7, 3); g.fill();
    g.fillStyle = '#f1e6e9'; rr(g, x - 14, y - 19, 28, 3, 1.5); g.fill();
    g.fillStyle = '#f8b4c4'; g.beginPath(); g.ellipse(x - 5, y - 44, 5.5, 3.6, -0.5, 0, 6.3); g.ellipse(x + 5, y - 44, 5.5, 3.6, 0.5, 0, 6.3); g.fill();
    g.fillStyle = '#e8839b'; dot(g, x, y - 44, 2.4);
  }
}

function drawGround(g, row) {
  const top = rowY(row.i) - CELL, P = row.pal, i = row.i;
  if (row.type === 'grass') {
    g.fillStyle = i & 1 ? P.gb : P.ga; g.fillRect(0, top, W, CELL + 0.5);
    for (let c = 0; c < COLS; c++) {
      const h = hash(i * 31 + c * 7), x = c * CELL + 10 + hash(i * 17 + c) * 36, y = top + 12 + hash(i * 5 + c * 3) * 34;
      if (h < 0.3) {
        g.strokeStyle = 'rgba(40,80,50,.16)'; g.lineWidth = 1.6; g.lineCap = 'round'; g.beginPath();
        g.moveTo(x - 4, y); g.lineTo(x - 5.5, y - 5); g.moveTo(x, y); g.lineTo(x, y - 7); g.moveTo(x + 4, y); g.lineTo(x + 5.5, y - 5); g.stroke();
      } else if (h < 0.42) {
        g.fillStyle = h < 0.36 ? 'rgba(255,255,255,.9)' : 'rgba(248,180,196,.95)';
        for (let k = 0; k < 4; k++) dot(g, x + Math.cos(k * 1.57) * 2.6, y + Math.sin(k * 1.57) * 2.6, 2);
        g.fillStyle = '#f6d77a'; dot(g, x, y, 1.5);
      }
    }
    if (P.night > 0 && i > MIN_ROW && i % 2 === 0) {       // fairy lights for the evening
      g.strokeStyle = `rgba(40,40,60,${0.35 * P.night})`; g.lineWidth = 1; g.beginPath();
      for (let k = 0; k < 4; k++) { g.moveTo(k * 98, top + 4); g.quadraticCurveTo(k * 98 + 49, top + 20, k * 98 + 98, top + 4); }
      g.stroke();
      for (let k = 0; k < 12; k++) {
        const u = (k % 3 + 0.5) / 3, x = Math.floor(k / 3) * 98 + u * 98, y = top + 4 + 16 * 2 * u * (1 - u);
        const tw = 0.7 + 0.3 * Math.sin(time * 3 + k * 2.1 + i);
        g.fillStyle = `rgba(255,224,150,${0.22 * P.night * tw})`; dot(g, x, y + 2, 8);
        g.fillStyle = `rgba(255,240,200,${P.night * tw})`; dot(g, x, y + 2, 2.4);
      }
    }
  } else if (row.type === 'dance') {
    g.fillStyle = P.fa; g.fillRect(0, top, W, CELL + 0.5);
    g.fillStyle = P.fb;
    for (let k = 0; k < COLS * 2; k++) g.fillRect(k * 28, top + ((k + i) & 1 ? 28 : 0), 28, 28);
    if (P.night > 0) {                                     // the dance floor lights up after dark
      const beat = Math.floor(time * 2.2);
      for (let k = 0; k < COLS * 4; k++) {
        const h = hash(k * 3.7 + i * 9.1 + beat * 1.3);
        if (h > 0.26) continue;
        g.fillStyle = `rgba(${h < 0.09 ? '255,150,190' : h < 0.18 ? '140,210,255' : '255,225,140'},${0.4 * P.night})`;
        g.fillRect((k % (COLS * 2)) * 28, top + (k >= COLS * 2 ? 28 : 0), 28, 28);
      }
    }
    g.fillStyle = 'rgba(91,58,74,.07)'; g.fillRect(0, top, W, 2); g.fillRect(0, top + CELL - 2, W, 2);
  } else if (row.type === 'conga') {
    g.fillStyle = P.cp; g.fillRect(0, top, W, CELL + 0.5);
    g.fillStyle = '#e9c46a'; g.fillRect(0, top + 3, W, 2.5); g.fillRect(0, top + CELL - 5.5, W, 2.5);
    const live = row.warned || row.line, flash = live && Math.floor(time * 9) % 2 === 0;
    for (let k = 0; k < 10; k++) {
      const on = live && (k + Math.floor(time * 9)) % 2 === 0, x = 20 + k * 39;
      for (const y of [top + 4.2, top + CELL - 4.2]) {
        if (on) { g.fillStyle = 'rgba(255,236,150,.5)'; dot(g, x, y, 7); }
        g.fillStyle = on ? '#fff6c8' : 'rgba(255,255,255,.55)'; dot(g, x, y, 3);
      }
    }
    // Arrows show which way the conga line is coming from.
    g.strokeStyle = `rgba(255,255,255,${live ? (flash ? 0.95 : 0.45) : 0.28})`; g.lineWidth = 3.5; g.lineCap = 'round'; g.lineJoin = 'round';
    g.beginPath();
    for (let k = 0; k < 5; k++) {
      const x = 44 + k * 76, y = top + CELL / 2, a = row.dir * 7;
      g.moveTo(x - a, y - 9); g.lineTo(x + a, y); g.lineTo(x - a, y + 9);
    }
    g.stroke();
  } else {
    g.fillStyle = P.w; g.fillRect(0, top, W, CELL + 0.5);
    g.strokeStyle = 'rgba(255,255,255,.55)'; g.lineWidth = 2; g.lineCap = 'round'; g.beginPath();
    for (let k = 0; k < 6; k++) {
      const x = mod(hash(i * 3 + k) * W + row.dir * row.speed * 0.5 * time, W + 40) - 20, y = top + 9 + hash(i + k * 11) * 38;
      const len = 8 + hash(k + i) * 10;
      g.moveTo(x, y); g.quadraticCurveTo(x + len / 2, y - 3, x + len, y);
    }
    g.stroke();
    g.fillStyle = 'rgba(40,60,110,.10)'; g.fillRect(0, top, W, 3);
    for (const raft of row.rafts) {
      const x = raftX(row, raft);
      if (x > W || x + raft.w < 0) continue;
      const bob = Math.sin(time * 2 + raft.pos) * 1.2;
      g.fillStyle = 'rgba(30,50,100,.16)'; rr(g, x + 2, top + 12 + bob, raft.w, CELL - 16, 12); g.fill();
      g.fillStyle = '#b98d5a'; rr(g, x, top + 8 + bob, raft.w, CELL - 16, 12); g.fill();
      g.fillStyle = '#dcb98d'; rr(g, x + 2, top + 9 + bob, raft.w - 4, CELL - 21, 10); g.fill();
      g.strokeStyle = 'rgba(150,105,60,.45)'; g.lineWidth = 1.2; g.beginPath();
      for (let px = x + 28; px < x + raft.w - 10; px += 28) { g.moveTo(px, top + 12 + bob); g.lineTo(px, top + CELL - 14 + bob); }
      g.stroke();
      // garland along the far edge
      for (let px = x + 12, k = 0; px < x + raft.w - 8; px += 13, k++) {
        g.fillStyle = k % 3 === 0 ? '#f8b4c4' : k % 3 === 1 ? '#9cc3a0' : '#fff'; dot(g, px, top + 11 + bob, k % 3 === 1 ? 3 : 3.6);
      }
    }
  }
}

function drawPlayer(g) {
  const p = player;
  if (deathCause === 'late' && state !== 'playing') return;
  const sinking = (deathCause === 'water' || deathCause === 'swept') && state !== 'playing';
  if (sinking) {
    g.strokeStyle = `rgba(255,255,255,${0.9 * (1 - Math.min(1, dieT / 0.8))})`; g.lineWidth = 2.5;
    g.beginPath(); g.ellipse(p.x, p.y, 10 + dieT * 46, (10 + dieT * 46) * 0.4, 0, 0, 6.3); g.stroke();
    if (p.sink >= 1) return;
  } else shadow(g, p.x, p.y, Math.max(5, 15 - p.z * 0.25));
  drawPerson(g, p.x, p.y - p.z + (sinking ? p.sink * 18 : 0), {
    ...playerLook(who), s: sinking ? 1 - p.sink * 0.75 : 1, squash: p.squash, up: p.t < 1 || state === 'dying',
    lean: p.t < 1 ? p.dir * 0.12 * Math.sin(Math.PI * p.t) : 0, rot: p.spin,
  });
}
function render() {
  const g = ctx;
  g.setTransform(dpr * scale, 0, 0, dpr * scale, 0, 0);
  g.fillStyle = '#cfe8c2'; g.fillRect(0, 0, W, H);
  g.save(); g.translate(0, -camY);
  const lo = Math.floor(-(camY + H) / CELL) - 1, hi = Math.floor(-camY / CELL) + 2;
  for (let i = hi; i >= lo; i--) { const row = rows.get(i); if (row) drawGround(g, row); }

  const p = player, pRow = p.t < 1 ? Math.min(p.fromRow, p.row) : p.row;
  for (let i = hi; i >= lo; i--) {
    const row = rows.get(i);
    if (!row) continue;
    const y = rowY(i);
    if (row.type === 'grass') {
      for (let c = 0; c < COLS; c++) if (row.blocked[c]) drawBlocker(g, row.blocked[c], colX(c), y, i * 13 + c);
    } else if (row.type === 'dance') {
      for (const gst of row.guests) {
        const x = guestX(row, gst);
        if (x < -40 || x > W + 40) continue;
        const beat = Math.sin(time * 7 + gst.phase);
        shadow(g, x, y - FEET, 14);
        drawPerson(g, x, y - FEET - Math.abs(beat) * 3, { ...guestLook(gst.id), lean: beat * 0.1, up: beat > 0.2 });
      }
    } else if (row.type === 'conga' && row.line) {
      const n = row.line.ids.length;
      for (let k = 0; k < n; k++) {
        // draw back-to-front so the leader's head is on top
        const idx = row.dir > 0 ? k : n - 1 - k, x = row.line.x + (idx + 0.5) * CONGA_GAP;
        if (x < -40 || x > W + 40) continue;
        const beat = Math.sin(time * 16 + idx * 1.6);
        shadow(g, x, y - FEET, 13);
        drawPerson(g, x, y - FEET - Math.abs(beat) * 4, { ...guestLook(row.line.ids[idx]), lean: row.dir * 0.14 + beat * 0.07, s: 0.94 });
      }
    }
    if (row.ring >= 0) drawRing(g, colX(row.ring), y - 26);
    if (i === pRow) drawPlayer(g);
  }

  for (const q of particles) {
    g.globalAlpha = 1 - q.life / q.max; g.fillStyle = q.color;
    if (q.kind === 'heart') { heartPath(g, q.x, q.y, q.size); g.fill(); }
    else if (q.kind === 'drop') { g.beginPath(); g.ellipse(q.x, q.y, q.size * 0.4, q.size * 0.7, 0, 0, 6.3); g.fill(); }
    else dot(g, q.x, q.y, q.size * 0.5);
  }
  g.globalAlpha = 1;
  g.restore();
}

/* ───────────────────────── Leaderboard ───────────────────────── */
const LB_URL = (CONFIG.leaderboard.url || '').replace(/\/+$/, '');
const LB_PATH = CONFIG.leaderboard.path || 'aisle';
let playerName = store.get('aisle-name', '') || store.get('leap-name', '');
let playerId = store.get('aisle-id', '');
if (!playerId) {
  playerId = window.crypto && crypto.randomUUID ? crypto.randomUUID() : `p${Date.now()}${Math.random().toString(36).slice(2)}`;
  store.set('aisle-id', playerId);
}
// One entry per phone: we only ever send that phone's best score.
async function sendBest() {
  if (!LB_URL || !playerName || best <= 0 || DEMO) return;
  const stamp = `${best}|${playerName}`;
  if (store.get('aisle-sent', '') === stamp) return;
  const res = await fetch(`${LB_URL}/${LB_PATH}/${playerId}.json`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: playerName, score: best, who, t: Date.now() }),
  });
  if (res.ok) store.set('aisle-sent', stamp);
}
async function fetchBoard() {
  const res = await fetch(`${LB_URL}/${LB_PATH}.json`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`leaderboard ${res.status}`);
  const data = (await res.json()) || {};
  return Object.entries(data)
    .filter(([, v]) => v && typeof v.score === 'number' && typeof v.name === 'string')
    .map(([id, v]) => ({ id, name: v.name, score: v.score, who: v.who, t: v.t || 0 }))
    .sort((a, b) => b.score - a.score || a.t - b.t);
}
function renderBoard(el, entries, top) {
  el.textContent = '';
  const mine = entries.findIndex((e) => e.id === playerId);
  const list = entries.slice(0, top).map((e, i) => [e, i]);
  if (mine >= top) list.push(null, [entries[mine], mine]);
  for (const item of list) {
    const d = document.createElement('div');
    if (!item) { d.className = 'dots'; d.textContent = '⋯'; el.append(d); continue; }
    const [e, i] = item, role = CONFIG.players[e.who] && CONFIG.players[e.who].role;
    d.className = e.id === playerId ? 'entry me' : 'entry';
    for (const [cls, text] of [['rk', i < 3 ? ['🥇', '🥈', '🥉'][i] : i + 1], ['nm', `${role === 'groom' ? '🤵' : '👰'} ${e.name}`], ['sc', e.score]]) {
      const sp = document.createElement('span'); sp.className = cls; sp.textContent = text; d.append(sp);
    }
    el.append(d);
  }
}
async function showOverBoard() {
  if (!LB_URL) return;
  const el = $('overBoard');
  el.classList.remove('hidden'); el.textContent = 'Loading leaderboard…';
  try { await sendBest(); } catch { /* retried after the next game */ }
  try {
    const entries = await fetchBoard();
    if (state === 'over') renderBoard(el, entries, 3);
  } catch { el.textContent = 'Leaderboard unavailable right now'; }
}
async function openBoard() {
  $('board').classList.remove('hidden');
  $('boardList').textContent = ''; $('boardStatus').textContent = 'Loading…';
  try {
    const entries = await fetchBoard();
    renderBoard($('boardList'), entries, 50);
    $('boardStatus').textContent = entries.length ? `${entries.length} player${entries.length === 1 ? '' : 's'} so far` : 'No scores yet — be the first!';
  } catch { $('boardStatus').textContent = "Couldn't load the leaderboard. Check your connection."; }
}
function setupLeaderboardUi() {
  if (!LB_URL) return;
  const input = $('nameInput');
  input.value = playerName;
  for (const id of ['nameInput', 'openBoard', 'overOpenBoard']) $(id).classList.remove('hidden');
  input.addEventListener('input', () => { playerName = input.value.trim().slice(0, 16); store.set('aisle-name', playerName); });
  // Keep the name box in view above the keyboard, and undo any page shift once it closes.
  input.addEventListener('focus', () => setTimeout(() => input.scrollIntoView({ block: 'center' }), 300));
  input.addEventListener('blur', () => { window.scrollTo(0, 0); stage.scrollTop = 0; $('menu').scrollTop = 0; });
  $('openBoard').addEventListener('click', openBoard);
  $('overOpenBoard').addEventListener('click', openBoard);
  $('closeBoard').addEventListener('click', () => $('board').classList.add('hidden'));
}

/* ───────────────────────── UI ───────────────────────── */
const previews = [];
function buildMenu() {
  $('title').textContent = CONFIG.title;
  $('coupleName').textContent = CONFIG.couple;
  document.title = `${CONFIG.title} · ${CONFIG.couple}`;
  for (const [id, cfg] of Object.entries(CONFIG.players)) {
    const b = document.createElement('button');
    b.className = 'pick'; b.dataset.id = id;
    const c = document.createElement('canvas');
    c.width = 208; c.height = 248;
    b.append(c, document.createTextNode(cfg.name));
    b.addEventListener('click', () => { who = id; store.set('aisle-who', id); markPick(); initAudio(); sfx.hop(); });
    $('picks').append(b);
    previews.push({ id, c, g: c.getContext('2d') });
  }
  markPick();
}
function markPick() {
  for (const b of document.querySelectorAll('.pick')) b.classList.toggle('sel', b.dataset.id === who);
  $('menuBest').textContent = best ? `Your best: ${best}` : '';
}
function drawPreviews() {
  for (const { id, c, g } of previews) {
    g.setTransform(2, 0, 0, 2, 0, 0); g.clearRect(0, 0, c.width, c.height);
    const sel = id === who, hop = sel ? Math.abs(Math.sin(time * 5)) * 9 : 0;
    drawPerson(g, 52, 116 - hop, { ...playerLook(id), s: 1.5, up: sel && hop > 4 });
  }
}
function drawCulprit() {
  const c = $('culprit'), g = c.getContext('2d');
  g.setTransform(2, 0, 0, 2, 0, 0); g.clearRect(0, 0, c.width, c.height);
  const beat = Math.sin(time * 7);
  drawPerson(g, 48, 92 - Math.abs(beat) * 3, { ...guestLook(culprit), s: 1.25, lean: beat * 0.1, up: beat > 0.2 });
}
function updateHud() {
  $('score').textContent = score;
  $('ringsHud').textContent = `💍 ${rings}`;
}
function showBanner(text) {
  const b = $('banner');
  b.textContent = text; b.classList.remove('show'); void b.offsetWidth; b.classList.add('show');
  sfx.cheer();
}
function setMuteIcon() { $('mute').textContent = muted ? '🔇' : '🔊'; }

function start() {
  initAudio();
  reset();
  $('menu').classList.add('hidden'); $('over').classList.add('hidden'); $('hud').classList.remove('hidden');
  $('hint').classList.remove('hidden', 'gone');
  state = 'playing';
}
function gameOver() {
  if (state === 'over') return;
  state = 'over'; sfx.over();
  const isBest = score > best;
  if (isBest) { best = score; store.set('aisle-best', best); }
  const byGuest = culprit >= 0, name = byGuest && CONFIG.guests[culprit] && CONFIG.guests[culprit].name;
  $('overMsg').textContent = CONFIG.causes[deathCause] || 'So close!';
  $('culprit').classList.toggle('hidden', !byGuest);
  $('overWho').classList.toggle('hidden', !name);
  $('overWho').textContent = name ? `${name} got you!` : '';
  $('overScore').textContent = score;
  $('overDetail').textContent = `💍 ${rings} ring${rings === 1 ? '' : 's'} · Best ${best}`;
  $('newBest').classList.toggle('hidden', !isBest || score === 0);
  $('overBoard').classList.add('hidden');
  $('hint').classList.add('hidden');
  showOverBoard();
  setTimeout(() => { if (state === 'over') $('over').classList.remove('hidden'); }, 350);
}

$('play').addEventListener('click', () => {
  const input = $('nameInput');
  if (LB_URL && !playerName) {          // need a name to go on the leaderboard
    input.classList.remove('shake'); void input.offsetWidth; input.classList.add('shake'); input.focus();
    return;
  }
  input.blur();
  start();
});
$('again').addEventListener('click', start);
$('switch').addEventListener('click', () => {
  reset(); state = 'menu'; markPick();
  $('over').classList.add('hidden'); $('hud').classList.add('hidden'); $('menu').classList.remove('hidden');
});
$('mute').addEventListener('click', () => { muted = !muted; store.set('aisle-muted', muted ? '1' : '0'); setMuteIcon(); });

/* ───────────────────────── Loop ───────────────────────── */
function resize() {
  const r = stage.getBoundingClientRect();
  if (!r.width || !r.height) return;
  dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  scale = r.width / W; H = r.height / scale;
  canvas.width = Math.round(r.width * dpr); canvas.height = Math.round(r.height * dpr);
  if (state === 'menu' && player) camY = player.y - H * 0.68;
}
// "Turn your phone upright" notice. This reads the phone's real orientation: the
// page's own shape is no guide, because an open keyboard makes it wider than tall.
function checkRotate() {
  const type = screen.orientation && screen.orientation.type;
  const sideways = type ? type.startsWith('landscape') : Math.abs(window.orientation || 0) === 90;
  const phone = matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 600;
  $('rotate').classList.toggle('show', sideways && phone);
}
window.addEventListener('resize', () => { resize(); checkRotate(); });
window.addEventListener('orientationchange', () => { resize(); checkRotate(); });
if (screen.orientation && screen.orientation.addEventListener) screen.orientation.addEventListener('change', checkRotate);

let last = 0, acc = 0;
function frame(t) {
  requestAnimationFrame(frame);          // queued first, so one bad frame can never freeze the game
  const dt = Math.min(0.05, (t - last) / 1000 || 0); last = t;
  if (state === 'playing' || state === 'dying') {
    acc += dt;
    while (acc >= STEP) { step(STEP); acc -= STEP; if (state === 'over') break; }
  } else {
    // The party carries on behind the menus.
    time += dt; updateWorld(dt);
    if (state === 'menu') drawPreviews();
    else if (culprit >= 0) drawCulprit();
  }
  render();
}

resize();
checkRotate();
buildMenu();
setupLeaderboardUi();
setMuteIcon();
reset();
if (DEMO) {
  window.__aisle = { get state() { return state; }, get score() { return score; }, get cause() { return deathCause; }, get row() { return player.row; }, get rows() { return rows; }, get player() { return player; }, getRow, start, tryMove, step };
  start();
}
requestAnimationFrame(frame);
})();
