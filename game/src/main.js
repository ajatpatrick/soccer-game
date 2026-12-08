// Neon Striker FC — an original 5-a-side arcade soccer game.
// You captain the teal Neon Strikers against the magenta Circuit Rovers.
// Full match: kickoff, goals, throw-ins, corners, goal kicks, tackling,
// stamina, AI teammates and opponents, goalkeepers, a match clock,
// golden-goal extra time, and a full-time result screen.
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const params = new URLSearchParams(location.search);
const SHOT = params.get('shot');
let W = 1280, H = 720, DPR = 1;
function resize() {
  DPR = Math.min(devicePixelRatio || 1, 2);
  W = innerWidth; H = innerHeight;
  canvas.width = W * DPR; canvas.height = H * DPR;
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
}
addEventListener('resize', resize); resize();

const P = { w: 105, h: 68 };
const GOAL_HALF = 3.66, GOAL_DEPTH = 2.4;
const MATCH_LEN = 120;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const len = (x, y) => Math.hypot(x, y);
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const lerp = (a, b, t) => a + (b - a) * t;

// synthesized audio, no assets
let AC = null, muted = false;
function audio() { if (!AC) { try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch { AC = null; } } if (AC && AC.state === 'suspended') AC.resume(); return AC; }
function tone(f, d, type = 'sine', g = 0.12, slide = 0) {
  if (muted || !audio()) return;
  const t = AC.currentTime, o = AC.createOscillator(), gn = AC.createGain();
  o.type = type; o.frequency.setValueAtTime(f, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, f + slide), t + d);
  gn.gain.setValueAtTime(g, t); gn.gain.exponentialRampToValueAtTime(0.0001, t + d);
  o.connect(gn).connect(AC.destination); o.start(t); o.stop(t + d);
}
function noise(d, g = 0.15, fc = 1200) {
  if (muted || !audio()) return;
  const t = AC.currentTime, n = AC.sampleRate * d, buf = AC.createBuffer(1, n, AC.sampleRate), ch = buf.getChannelData(0);
  for (let i = 0; i < n; i++) ch[i] = (Math.random() * 2 - 1) * (1 - i / n);
  const s = AC.createBufferSource(); s.buffer = buf;
  const f = AC.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = fc;
  const gn = AC.createGain(); gn.gain.value = g;
  s.connect(f).connect(gn).connect(AC.destination); s.start(t);
}
const sfx = {
  kick: () => { noise(0.08, 0.2, 300); tone(90, 0.1, 'sine', 0.18, -40); },
  pass: () => noise(0.05, 0.1, 500),
  whistle: (n = 1) => { for (let i = 0; i < n; i++) setTimeout(() => tone(2350, 0.22, 'square', 0.05), i * 280); },
  goal: () => { noise(1.4, 0.22, 900); [523, 659, 784, 1047].forEach((f, i) => setTimeout(() => tone(f, 0.35, 'triangle', 0.14), i * 130)); },
  post: () => tone(1400, 0.3, 'triangle', 0.1, -500),
  tackle: () => noise(0.12, 0.16, 250),
  ui: () => tone(660, 0.07, 'triangle', 0.08),
};

const TEAMS = [
  { name: 'NEON STRIKERS', short: 'NEO', kit: '#12e6c8', kit2: '#063f3a', skin: ['#f2c79b', '#c98d5e', '#8a5a34', '#f7d7b5', '#a06a3f'], hair: ['#1a1a22', '#3a2415', '#0d0d0d', '#5a3a1a', '#222'] },
  { name: 'CIRCUIT ROVERS', short: 'CIR', kit: '#ff2e88', kit2: '#4a0a2a', skin: ['#c98d5e', '#f2c79b', '#8a5a34', '#a06a3f', '#f7d7b5'], hair: ['#0d0d0d', '#222', '#3a2415', '#1a1a22', '#6b4a2a'] },
];
const FORM = [[0.04, 0.5], [0.24, 0.28], [0.24, 0.72], [0.44, 0.5], [0.62, 0.5]];
const NAMES = [['Vega', 'Okafor', 'Lindqvist', 'Marsh', 'Ito'], ['Rios', 'Kane', 'Petrov', 'Diallo', 'Frost']];
const NUMS = [1, 4, 5, 8, 9];
const DIFF = [{ n: 'AMATEUR', ai: 0.82, react: 0.45 }, { n: 'PRO', ai: 1.0, react: 0.28 }, { n: 'LEGEND', ai: 1.14, react: 0.16 }];

let players = [], ball, state, score, clock, banner, bannerT, particles, cam, controlled, lastTouch, restart, stats, difficulty = 1;

function makePlayers() {
  players = [];
  for (let t = 0; t < 2; t++) for (let i = 0; i < 5; i++) {
    const dir = t === 0 ? 1 : -1;
    const hx = dir > 0 ? FORM[i][0] * P.w : P.w - FORM[i][0] * P.w;
    players.push({
      team: t, role: i, name: NAMES[t][i], num: NUMS[i],
      x: hx, y: FORM[i][1] * P.h, hx, hy: FORM[i][1] * P.h,
      vx: 0, vy: 0, dir, face: dir > 0 ? 0 : Math.PI,
      speed: i === 0 ? 8.5 : 10.5 + (i === 4 ? 1.2 : 0), stamina: 1,
      kickCd: 0, tackleCd: 0, think: Math.random() * 0.3, tx: hx, ty: FORM[i][1] * P.h,
      runPhase: Math.random() * 6.28, dive: 0, sprint: false,
    });
  }
}
function resetPositions(kickTeam) {
  makePlayers();
  ball = { x: P.w / 2, y: P.h / 2, vx: 0, vy: 0, z: 0, vz: 0, owner: null, spin: 0 };
  const fw = players.find(p => p.team === kickTeam && p.role === 4);
  fw.x = P.w / 2 - fw.dir * 1.2; fw.y = P.h / 2;
  ball.owner = fw; lastTouch = kickTeam;
  controlled = players.find(p => p.team === 0 && p.role === 4);
  cam = { x: P.w / 2, y: P.h / 2 };
}
function newMatch() {
  score = [0, 0]; clock = 0; particles = []; banner = ''; bannerT = 0; restart = null;
  stats = { shots: [0, 0], poss: [0, 0] };
  resetPositions(0);
  state = 'kickoff'; banner = 'KICK OFF'; bannerT = 1.6; sfx.whistle(1);
  statusEl.textContent = 'Match started. Neon Strikers versus Circuit Rovers.';
}
state = 'title'; score = [0, 0]; clock = 0; particles = []; banner = ''; bannerT = 0; restart = null;
stats = { shots: [0, 0], poss: [0, 0] }; resetPositions(0);

const keys = {};
addEventListener('keydown', e => {
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
  if (e.repeat) return; keys[e.code] = true; audio();
  if (state === 'title') {
    if (e.code === 'Digit1') difficulty = 0; if (e.code === 'Digit2') difficulty = 1; if (e.code === 'Digit3') difficulty = 2;
    if (e.code === 'Enter' || e.code === 'Space') { sfx.ui(); newMatch(); }
  } else if (state === 'fulltime' && (e.code === 'Enter' || e.code === 'Space' || e.code === 'KeyR')) newMatch();
  else if (e.code === 'KeyP' || e.code === 'Escape') { if (state === 'play') state = 'pause'; else if (state === 'pause') state = 'play'; }
  else if (e.code === 'KeyM') muted = !muted;
  else if (e.code === 'KeyR' && state === 'pause') newMatch();
});
addEventListener('keyup', e => keys[e.code] = false);
canvas.addEventListener('pointerdown', () => { audio(); if (state === 'title' || state === 'fulltime') newMatch(); });

function inputVec() {
  let x = 0, y = 0;
  if (keys.KeyA || keys.ArrowLeft) x -= 1; if (keys.KeyD || keys.ArrowRight) x += 1;
  if (keys.KeyW || keys.ArrowUp) y -= 1; if (keys.KeyS || keys.ArrowDown) y += 1;
  const l = len(x, y); return l ? { x: x / l, y: y / l } : { x: 0, y: 0 };
}

function kickBall(p, tx, ty, power, lift = 0) {
  const dx = tx - ball.x, dy = ty - ball.y, d = Math.max(0.001, len(dx, dy));
  ball.vx = dx / d * power; ball.vy = dy / d * power; ball.vz = lift; ball.z = Math.max(ball.z, 0.01);
  ball.owner = null; lastTouch = p.team; p.kickCd = 0.35;
}
const goalX = team => team === 0 ? P.w : 0;
const ownGoalX = team => team === 0 ? 0 : P.w;
function shoot(p) {
  const gx = goalX(p.team), gy = P.h / 2 + (Math.random() * 2 - 1) * (GOAL_HALF - 0.7);
  const d = Math.hypot(gx - p.x, gy - p.y);
  kickBall(p, gx + (p.team === 0 ? 3 : -3), gy, clamp(16 + d * 0.55, 18, 34), d > 22 ? 3.2 : 1.4);
  stats.shots[p.team]++; sfx.kick(); burst(ball.x, ball.y, '#ffffff', 6, 3);
}
function pass(p, through = false) {
  const mates = players.filter(q => q.team === p.team && q !== p && q.role !== 0);
  const iv = p.team === 0 && p === controlled ? inputVec() : null;
  let best = null, bs = -1e9;
  for (const m of mates) {
    let s = (m.x - p.x) * p.dir * 1.4 - dist(p, m) * 0.35;
    if (iv && (iv.x || iv.y)) { const d = Math.max(1, dist(p, m)); s += ((m.x - p.x) / d * iv.x + (m.y - p.y) / d * iv.y) * 26; }
    if (s > bs) { bs = s; best = m; }
  }
  if (!best) return;
  kickBall(p, best.x + best.dir * (through ? 4.5 : 1.2), best.y + (best.vy || 0) * 0.3,
    clamp(dist(p, best) * 1.15 + 6, 10, 26), through ? 1.2 : 0);
  sfx.pass();
}
function burst(x, y, color, n, sp) {
  for (let i = 0; i < n; i++) { const a = Math.random() * 6.28, v = (0.3 + Math.random()) * sp; particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 1, life: 0.5 + Math.random() * 0.7, color, r: 0.12 + Math.random() * 0.2 }); }
}

function aiTarget(p) {
  const myGoal = ownGoalX(p.team), atkGoal = goalX(p.team);
  const ballTeam = ball.owner ? ball.owner.team : -1;
  const shift = clamp((ball.x - P.w / 2) * 0.32, -16, 16);
  let tx = p.hx + shift * (p.role === 0 ? 0.15 : 1), ty = p.hy + (ball.y - P.h / 2) * 0.22;
  if (p.role === 0) {
    tx = myGoal + p.dir * clamp(Math.abs(ball.x - myGoal) * 0.14, 1.6, 7);
    ty = P.h / 2 + clamp((ball.y - P.h / 2) * clamp(1 - Math.abs(ball.x - myGoal) / 60, 0.25, 0.9), -GOAL_HALF, GOAL_HALF);
    if (!ball.owner && Math.abs(ball.x - myGoal) < 13 && Math.abs(ball.y - P.h / 2) < 11 && len(ball.vx, ball.vy) < 9) { tx = ball.x; ty = ball.y; }
    return { tx, ty, sprint: dist(p, ball) < 14 };
  }
  const mates = players.filter(q => q.team === p.team && q.role !== 0);
  const nearest = mates.reduce((a, q) => dist(q, ball) < dist(a, ball) ? q : a, mates[0]);
  const second = mates.filter(q => q !== nearest).reduce((a, q) => !a || dist(q, ball) < dist(a, ball) ? q : a, null);
  if (ball.owner === p) {
    const opp = players.filter(q => q.team !== p.team).reduce((a, q) => dist(q, p) < dist(a, p) ? q : a);
    const avoid = dist(opp, p) < 7 ? (p.y < opp.y ? -7 : 7) : 0;
    return { tx: atkGoal, ty: P.h / 2 + avoid + Math.sin(clock * 0.7 + p.role) * 4, sprint: dist(opp, p) > 6 };
  }
  if (ballTeam === p.team) { tx += p.dir * (p.role === 4 ? 10 : 5); ty = p.hy + (ball.y - P.h / 2) * 0.35; }
  else if (ballTeam === -1) { if (p === nearest) { tx = ball.x + ball.vx * 0.25; ty = ball.y + ball.vy * 0.25; } }
  else {
    if (p === nearest) { tx = ball.x; ty = ball.y; }
    else if (p === second) { tx = (ball.x + myGoal) / 2; ty = (ball.y + P.h / 2) / 2; }
    else tx = lerp(p.hx, myGoal, 0.25) + shift * 0.5;
  }
  return { tx: clamp(tx, 1, P.w - 1), ty: clamp(ty, 1, P.h - 1), sprint: p === nearest && ballTeam !== p.team };
}
function aiDecide(p) {
  const atkGoal = goalX(p.team), dGoal = Math.abs(atkGoal - p.x);
  const oppNear = Math.min(...players.filter(q => q.team !== p.team).map(q => dist(q, p)));
  if (p.role === 0) {
    const mate = players.filter(q => q.team === p.team && q.role >= 2)[Math.floor(Math.random() * 3)];
    kickBall(p, mate.x, mate.y, 24, 5); sfx.kick(); return;
  }
  if (dGoal < 30 && Math.abs(p.y - P.h / 2) < 20 && Math.random() < 0.75) { shoot(p); return; }
  if (oppNear < 4.5 && Math.random() < 0.8) { pass(p, Math.random() < 0.3); return; }
  if (Math.random() < 0.12) pass(p, true);
}

let switchCd = 0, actionCd = 0;
function update(dt) {
  if (bannerT > 0) bannerT -= dt;
  particles = particles.filter(pt => (pt.life -= dt) > 0);
  for (const pt of particles) { pt.x += pt.vx * dt; pt.y += pt.vy * dt; pt.vy += 6 * dt; }
  if (state === 'title' || state === 'fulltime' || state === 'pause') {
    cam.x = P.w / 2 + Math.sin(performance.now() / 4000) * 14;
    cam.y = P.h / 2 + Math.cos(performance.now() / 5200) * 6;
    for (const p of players) p.runPhase += dt * 2;
    return;
  }
  if (state === 'goal' || state === 'kickoff') {
    updatePlayers(dt, true); updateBall(dt, true);
    if (bannerT <= 0) {
      if (state === 'goal') { resetPositions(restart); state = 'kickoff'; banner = 'KICK OFF'; bannerT = 1.2; sfx.whistle(1); }
      else state = 'play';
    }
    return;
  }
  clock += dt;
  if (ball.owner) stats.poss[ball.owner.team] += dt;
  if (clock >= MATCH_LEN) {
    if (score[0] === score[1] && clock < MATCH_LEN + 30) { if (bannerT <= 0) { banner = 'GOLDEN GOAL!'; bannerT = 2; } }
    else { state = 'fulltime'; sfx.whistle(3); statusEl.textContent = `Full time. Neon Strikers ${score[0]}, Circuit Rovers ${score[1]}.`; return; }
  }
  updatePlayers(dt, false);
  updateBall(dt, false);
  cam.x = lerp(cam.x, clamp(ball.x, 26, P.w - 26), 1 - Math.pow(0.001, dt));
  cam.y = lerp(cam.y, clamp(ball.y, 20, P.h - 20), 1 - Math.pow(0.001, dt));
}
function movePlayer(p, tx, ty, sprint, dt, speedMul = 1) {
  const dx = tx - p.x, dy = ty - p.y, d = len(dx, dy);
  const want = d > 0.4 ? Math.min(1, d / 3) : 0;
  const sp = p.speed * speedMul * (sprint && p.stamina > 0.05 ? 1.38 : 1) * (0.72 + 0.28 * p.stamina);
  const acc = 1 - Math.pow(0.0001, dt);
  p.vx = lerp(p.vx, d > 0.01 ? dx / d * sp * want : 0, acc);
  p.vy = lerp(p.vy, d > 0.01 ? dy / d * sp * want : 0, acc);
  p.x = clamp(p.x + p.vx * dt, -2, P.w + 2); p.y = clamp(p.y + p.vy * dt, -2, P.h + 2);
  const spd = len(p.vx, p.vy);
  if (spd > 0.6) { p.face = Math.atan2(p.vy, p.vx); p.runPhase += dt * spd * 1.6; }
  p.stamina = clamp(p.stamina + (sprint && spd > p.speed ? -dt * 0.16 : dt * 0.05), 0, 1);
}
function updatePlayers(dt, frozen) {
  switchCd -= dt; actionCd -= dt;
  const iv = inputVec();
  if (!frozen && (keys.KeyL || keys.KeyQ) && switchCd <= 0) {
    const mates = players.filter(q => q.team === 0 && q.role !== 0 && q !== controlled);
    controlled = mates.reduce((a, q) => dist(q, ball) < dist(a, ball) ? q : a, mates[0]);
    switchCd = 0.35; sfx.ui();
  }
  if (!frozen && ball.owner && ball.owner.team === 0) controlled = ball.owner;
  for (const p of players) {
    p.kickCd -= dt; p.tackleCd -= dt; p.dive = Math.max(0, p.dive - dt * 2);
    if (frozen) { movePlayer(p, p.x, p.y, false, dt); continue; }
    if (p === controlled) {
      movePlayer(p, p.x + iv.x * 10, p.y + iv.y * 10, keys.ShiftLeft || keys.ShiftRight, dt);
      if (actionCd <= 0) {
        if (ball.owner === p) {
          if (keys.KeyK || keys.Space) { shoot(p); actionCd = 0.4; }
          else if (keys.KeyJ) { pass(p, false); actionCd = 0.35; }
          else if (keys.KeyU) { pass(p, true); actionCd = 0.35; }
        } else if ((keys.KeyJ || keys.KeyK) && dist(p, ball) < 2.6 && p.tackleCd <= 0) {
          p.tackleCd = 0.8; sfx.tackle(); actionCd = 0.3;
          if (ball.owner && ball.owner.team !== 0) {
            if (Math.random() < 0.72) { ball.owner = p; burst(ball.x, ball.y, '#12e6c8', 8, 4); }
            else kickBall(ball.owner, ball.x + p.dir * 8, ball.y + (Math.random() * 10 - 5), 14, 1);
          }
        }
      }
      continue;
    }
    p.think -= dt;
    if (p.think <= 0) { p.think = DIFF[difficulty].react * (0.7 + Math.random() * 0.6); const t = aiTarget(p); p.tx = t.tx; p.ty = t.ty; p.sprint = t.sprint; }
    movePlayer(p, p.tx, p.ty, p.sprint, dt, p.team === 1 ? DIFF[difficulty].ai : 0.97);
    if (ball.owner === p && p.kickCd <= 0 && Math.random() < dt * (p.team === 1 ? 1.6 : 1.1)) aiDecide(p);
    if (ball.owner && ball.owner.team !== p.team && p.role !== 0 && dist(p, ball) < 2.2 && p.tackleCd <= 0 && Math.random() < dt * 3) {
      p.tackleCd = 1.1; sfx.tackle();
      if (Math.random() < (p.team === 1 ? 0.34 * DIFF[difficulty].ai : 0.3)) ball.owner = p;
      else if (Math.random() < 0.4) kickBall(ball.owner, ball.x + (Math.random() * 16 - 8), ball.y + (Math.random() * 16 - 8), 13, 1.5);
    }
  }
}
function updateBall(dt, frozen) {
  if (ball.owner) {
    const o = ball.owner;
    ball.x = o.x + Math.cos(o.face) * 1.05; ball.y = o.y + Math.sin(o.face) * 1.05;
    ball.vx = o.vx; ball.vy = o.vy; ball.z = 0; ball.vz = 0; ball.spin += len(o.vx, o.vy) * dt;
    return;
  }
  ball.x += ball.vx * dt; ball.y += ball.vy * dt;
  ball.z += ball.vz * dt; ball.vz -= 22 * dt;
  if (ball.z <= 0) { ball.z = 0; ball.vz = Math.abs(ball.vz) > 2 ? -ball.vz * 0.45 : 0; }
  const damp = Math.pow(1 - (ball.z > 0.05 ? 0.12 : 0.85), dt * 3);
  ball.vx *= damp; ball.vy *= damp; ball.spin += len(ball.vx, ball.vy) * dt;
  if (frozen) return;
  for (const gx of [0, P.w]) for (const s of [-1, 1]) {
    const py = P.h / 2 + s * GOAL_HALF;
    if (Math.hypot(ball.x - gx, ball.y - py) < 0.45 && ball.z < 2.6) { ball.vx = -ball.vx * 0.55; ball.vy += s * 3; sfx.post(); burst(ball.x, ball.y, '#ffd23f', 8, 4); }
  }
  if ((ball.x < -0.4 || ball.x > P.w + 0.4) && Math.abs(ball.y - P.h / 2) < GOAL_HALF && ball.z < 2.6) {
    const scorer = ball.x > P.w ? 0 : 1;
    score[scorer]++; restart = 1 - scorer;
    banner = scorer === 0 ? 'GOAL! NEON STRIKERS' : 'GOAL — CIRCUIT ROVERS'; bannerT = 2.6;
    state = clock >= MATCH_LEN ? 'fulltime' : 'goal';
    sfx.goal(); sfx.whistle(1);
    burst(ball.x, ball.y, TEAMS[scorer].kit, 60, 9); burst(ball.x, ball.y, '#ffd23f', 40, 7);
    statusEl.textContent = `Goal. Score ${score[0]} to ${score[1]}.`;
    return;
  }
  let out = null;
  if (ball.y < -0.6 || ball.y > P.h + 0.6) out = { team: 1 - lastTouch, x: clamp(ball.x, 3, P.w - 3), y: ball.y < 0 ? 1.2 : P.h - 1.2, label: 'THROW-IN' };
  else if (ball.x < -0.6 || ball.x > P.w + 0.6) {
    const defTeam = ball.x < 0 ? 0 : 1;
    if (lastTouch === defTeam) out = { team: 1 - defTeam, x: ball.x < 0 ? 1.5 : P.w - 1.5, y: ball.y < P.h / 2 ? 1.5 : P.h - 1.5, label: 'CORNER' };
    else out = { team: defTeam, x: ball.x < 0 ? 6 : P.w - 6, y: P.h / 2, label: 'GOAL KICK', gk: true };
  }
  if (out) {
    ball.x = out.x; ball.y = out.y; ball.vx = ball.vy = ball.vz = 0; ball.z = 0;
    const taker = out.gk ? players.find(p => p.team === out.team && p.role === 0)
      : players.filter(p => p.team === out.team && p.role !== 0).reduce((a, q) => dist(q, ball) < dist(a, ball) ? q : a);
    taker.x = out.x - taker.dir * 0.8; taker.y = out.y; taker.face = Math.atan2(P.h / 2 - out.y, taker.dir);
    ball.owner = taker; lastTouch = out.team; banner = out.label; bannerT = 1.1;
    if (out.team === 0) controlled = taker;
    return;
  }
  const spd = len(ball.vx, ball.vy);
  for (const p of players) {
    if (p.kickCd > 0.12) continue;
    if (dist(p, ball) < (p.role === 0 ? 2.3 : 1.55) && ball.z < (p.role === 0 ? 2.8 : 1.6)) {
      if (p.role === 0 && spd > 13) {
        p.dive = 1; sfx.tackle();
        ball.vx = p.dir * (6 + Math.random() * 7);
        ball.vy = (ball.y < P.h / 2 ? -1 : 1) * (5 + Math.random() * 6); ball.vz = 2.5;
        lastTouch = p.team; banner = 'SAVED!'; bannerT = 1.0; burst(ball.x, ball.y, '#ffffff', 12, 5);
        return;
      }
      if (spd > 24 && p.role !== 0 && Math.random() < 0.55) continue;
      ball.owner = p; lastTouch = p.team;
      if (spd > 1) p.face = Math.atan2(ball.vy, ball.vx);
      if (p.team === 0) controlled = p;
      return;
    }
  }
}

function view() {
  const scale = Math.min(W / 78, H / 52);
  return { scale, ox: W / 2 - cam.x * scale, oy: H / 2 - cam.y * scale };
}
const X = (v, x) => v.ox + x * v.scale, Y = (v, y) => v.oy + y * v.scale;
function drawPitch(v) {
  const g = ctx.createRadialGradient(W / 2, H / 2, 80, W / 2, H / 2, Math.max(W, H) * 0.75);
  g.addColorStop(0, '#0d2b18'); g.addColorStop(1, '#04120a');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  for (let i = 0; i < 14; i++) {
    ctx.fillStyle = i % 2 ? '#177a3d' : '#1b8a45';
    ctx.fillRect(X(v, i * P.w / 14), Y(v, 0), P.w / 14 * v.scale + 1, P.h * v.scale);
  }
  ctx.fillStyle = 'rgba(255,255,255,0.035)';
  for (let i = 0; i < 260; i++) ctx.fillRect(X(v, (i * 37.7) % P.w), Y(v, (i * 53.3) % P.h), 2, 2);
  ctx.strokeStyle = 'rgba(255,255,255,0.92)'; ctx.lineWidth = Math.max(2, v.scale * 0.14);
  ctx.strokeRect(X(v, 0), Y(v, 0), P.w * v.scale, P.h * v.scale);
  ctx.beginPath(); ctx.moveTo(X(v, P.w / 2), Y(v, 0)); ctx.lineTo(X(v, P.w / 2), Y(v, P.h)); ctx.stroke();
  ctx.beginPath(); ctx.arc(X(v, P.w / 2), Y(v, P.h / 2), 9.15 * v.scale, 0, 6.29); ctx.stroke();
  ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(X(v, P.w / 2), Y(v, P.h / 2), 3.5, 0, 6.29); ctx.fill();
  for (const s of [0, 1]) {
    const gx = s === 0 ? 0 : P.w, dir = s === 0 ? 1 : -1;
    ctx.strokeRect(X(v, Math.min(gx, gx + dir * 16.5)), Y(v, P.h / 2 - 20.16), 16.5 * v.scale, 40.32 * v.scale);
    ctx.strokeRect(X(v, Math.min(gx, gx + dir * 5.5)), Y(v, P.h / 2 - 9.16), 5.5 * v.scale, 18.32 * v.scale);
    ctx.beginPath(); ctx.arc(X(v, gx + dir * 11), Y(v, P.h / 2), 3.5, 0, 6.29); ctx.fill();
    ctx.beginPath(); ctx.arc(X(v, gx + dir * 11), Y(v, P.h / 2), 9.15 * v.scale, dir > 0 ? -0.93 : Math.PI - 0.93, dir > 0 ? 0.93 : Math.PI + 0.93); ctx.stroke();
    const nx = gx - dir * GOAL_DEPTH;
    ctx.fillStyle = 'rgba(240,248,255,0.16)';
    ctx.fillRect(X(v, Math.min(gx, nx)), Y(v, P.h / 2 - GOAL_HALF), GOAL_DEPTH * v.scale, GOAL_HALF * 2 * v.scale);
    ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 1;
    for (let i = 0; i <= 4; i++) { ctx.beginPath(); ctx.moveTo(X(v, gx - dir * GOAL_DEPTH * i / 4), Y(v, P.h / 2 - GOAL_HALF)); ctx.lineTo(X(v, gx - dir * GOAL_DEPTH * i / 4), Y(v, P.h / 2 + GOAL_HALF)); ctx.stroke(); }
    for (let i = 0; i <= 6; i++) { ctx.beginPath(); ctx.moveTo(X(v, Math.min(gx, nx)), Y(v, P.h / 2 - GOAL_HALF + i * GOAL_HALF * 2 / 6)); ctx.lineTo(X(v, Math.max(gx, nx)), Y(v, P.h / 2 - GOAL_HALF + i * GOAL_HALF * 2 / 6)); ctx.stroke(); }
    ctx.strokeStyle = '#fff'; ctx.lineWidth = Math.max(3, v.scale * 0.22);
    ctx.beginPath(); ctx.moveTo(X(v, gx), Y(v, P.h / 2 - GOAL_HALF)); ctx.lineTo(X(v, gx), Y(v, P.h / 2 + GOAL_HALF)); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.92)'; ctx.lineWidth = Math.max(2, v.scale * 0.14);
  }
  for (const [cx, cy] of [[0, 0], [P.w, 0], [0, P.h], [P.w, P.h]]) {
    ctx.beginPath(); ctx.arc(X(v, cx), Y(v, cy), v.scale, 0, 6.29); ctx.stroke();
    ctx.fillStyle = '#ffd23f'; ctx.fillRect(X(v, cx) - 1, Y(v, cy) - v.scale * 1.1, 2, v.scale * 1.1);
    ctx.beginPath(); ctx.moveTo(X(v, cx), Y(v, cy) - v.scale * 1.1); ctx.lineTo(X(v, cx) + v.scale * 0.7, Y(v, cy) - v.scale * 0.9); ctx.lineTo(X(v, cx), Y(v, cy) - v.scale * 0.7); ctx.fill();
  }
  ctx.font = `700 ${Math.max(11, v.scale * 0.95)}px system-ui, sans-serif`; ctx.textAlign = 'center';
  ['NEON STRIKER FC', 'MAKE.FUN CUP', 'CIRCUIT ROVERS', 'PLAY BEAUTIFUL', 'NEON STRIKER FC', 'MAKE.FUN CUP'].forEach((a, i) => {
    const x = X(v, 9 + i * 17.5);
    ctx.fillStyle = i % 2 ? 'rgba(255,46,136,0.85)' : 'rgba(18,230,200,0.85)';
    ctx.fillRect(x - v.scale * 8, Y(v, -3.4), v.scale * 16, v.scale * 2.2);
    ctx.fillStyle = '#06121a'; ctx.fillText(a, x, Y(v, -1.75));
  });
}
function drawPlayer(v, p) {
  const x = X(v, p.x), y = Y(v, p.y), s = v.scale * 1.5;
  const team = TEAMS[p.team], spd = len(p.vx, p.vy);
  const bob = Math.abs(Math.sin(p.runPhase)) * s * 0.12 * Math.min(1, spd / 6);
  ctx.fillStyle = 'rgba(0,0,0,0.32)';
  ctx.beginPath(); ctx.ellipse(x, y + s * 0.55, s * 0.62, s * 0.24, 0, 0, 6.29); ctx.fill();
  if (p === controlled && state !== 'title') {
    ctx.strokeStyle = '#ffd23f'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.ellipse(x, y + s * 0.55, s * 0.95, s * 0.38, 0, 0, 6.29); ctx.stroke();
    ctx.fillStyle = '#ffd23f';
    ctx.beginPath(); ctx.moveTo(x, y - s * 2.15); ctx.lineTo(x - s * 0.32, y - s * 2.6); ctx.lineTo(x + s * 0.32, y - s * 2.6); ctx.fill();
  }
  ctx.save(); ctx.translate(x, y - bob);
  ctx.rotate(clamp(spd / 14, 0, 0.35) * Math.cos(p.face) * 0.25 + p.dive * (p.y < P.h / 2 ? -0.7 : 0.7));
  const swing = Math.sin(p.runPhase) * s * 0.5 * Math.min(1, spd / 7);
  ctx.strokeStyle = team.skin[p.role]; ctx.lineWidth = s * 0.30; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(-s * 0.22, s * 0.05); ctx.lineTo(-s * 0.22 + swing, s * 0.62); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(s * 0.22, s * 0.05); ctx.lineTo(s * 0.22 - swing, s * 0.62); ctx.stroke();
  ctx.fillStyle = '#111';
  ctx.beginPath(); ctx.arc(-s * 0.22 + swing, s * 0.66, s * 0.17, 0, 6.29); ctx.fill();
  ctx.beginPath(); ctx.arc(s * 0.22 - swing, s * 0.66, s * 0.17, 0, 6.29); ctx.fill();
  ctx.fillStyle = team.kit2; ctx.fillRect(-s * 0.48, -s * 0.28, s * 0.96, s * 0.42);
  ctx.fillStyle = p.role === 0 ? '#ffd23f' : team.kit;
  ctx.beginPath(); ctx.roundRect(-s * 0.58, -s * 1.25, s * 1.16, s * 1.05, s * 0.3); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.85)'; ctx.fillRect(-s * 0.58, -s * 0.82, s * 1.16, s * 0.20);
  ctx.strokeStyle = team.skin[p.role]; ctx.lineWidth = s * 0.26;
  ctx.beginPath(); ctx.moveTo(-s * 0.55, -s * 1.1); ctx.lineTo(-s * 0.85, -s * 0.45 - swing * 0.6); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(s * 0.55, -s * 1.1); ctx.lineTo(s * 0.85, -s * 0.45 + swing * 0.6); ctx.stroke();
  ctx.fillStyle = '#06121a'; ctx.font = `800 ${s * 0.62}px system-ui, sans-serif`; ctx.textAlign = 'center';
  ctx.fillText(String(p.num), 0, -s * 0.52);
  ctx.fillStyle = team.skin[p.role];
  ctx.beginPath(); ctx.arc(0, -s * 1.62, s * 0.42, 0, 6.29); ctx.fill();
  ctx.fillStyle = team.hair[p.role];
  ctx.beginPath(); ctx.arc(0, -s * 1.78, s * 0.43, Math.PI, 6.29); ctx.fill();
  ctx.restore();
  if (ball.owner === p || p === controlled) {
    ctx.font = `700 ${Math.max(10, s * 0.62)}px system-ui, sans-serif`; ctx.textAlign = 'center';
    const w = ctx.measureText(p.name).width + 12;
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.beginPath(); ctx.roundRect(x - w / 2, y - s * 3.35, w, s * 0.95, 6); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.fillText(p.name, x, y - s * 2.68);
  }
}
function drawBall(v) {
  const x = X(v, ball.x), y = Y(v, ball.y), s = v.scale, r = s * 0.42;
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.beginPath(); ctx.ellipse(x, y + s * 0.2, r * (1 - ball.z * 0.08), r * 0.4, 0, 0, 6.29); ctx.fill();
  const by = y - ball.z * s * 0.55;
  ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(x, by, r, 0, 6.29); ctx.fill();
  ctx.strokeStyle = '#222'; ctx.lineWidth = 1.5; ctx.stroke();
  ctx.fillStyle = '#16161e';
  for (let i = 0; i < 5; i++) {
    const a = ball.spin + i * 1.257;
    ctx.beginPath(); ctx.arc(x + Math.cos(a) * r * 0.62, by + Math.sin(a) * r * 0.62, r * 0.26, 0, 6.29); ctx.fill();
  }
  ctx.beginPath(); ctx.arc(x, by, r * 0.3, 0, 6.29); ctx.fill();
}
function clockText() {
  const mins = Math.min(90, Math.floor(clock / MATCH_LEN * 90));
  const secs = Math.floor((clock / MATCH_LEN * 90 - mins) * 60);
  return clock >= MATCH_LEN ? '90:00 +' : `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}
function drawHUD() {
  const bw = 430, bx = W / 2 - bw / 2, by = 14;
  ctx.fillStyle = 'rgba(4,18,24,0.82)';
  ctx.beginPath(); ctx.roundRect(bx, by, bw, 54, 12); ctx.fill();
  ctx.fillStyle = TEAMS[0].kit; ctx.fillRect(bx, by, 10, 54);
  ctx.fillStyle = TEAMS[1].kit; ctx.fillRect(bx + bw - 10, by, 10, 54);
  ctx.textAlign = 'center'; ctx.fillStyle = '#fff';
  ctx.font = '800 21px system-ui, sans-serif';
  ctx.fillText(`${TEAMS[0].short}  ${score[0]} — ${score[1]}  ${TEAMS[1].short}`, W / 2, by + 26);
  ctx.font = '700 16px system-ui, sans-serif'; ctx.fillStyle = clock >= MATCH_LEN ? '#ffd23f' : '#bfe9ff';
  ctx.fillText(clockText() + (state === 'pause' ? '   PAUSED' : ''), W / 2, by + 47);
  if (controlled) {
    ctx.fillStyle = 'rgba(4,18,24,0.75)'; ctx.beginPath(); ctx.roundRect(16, H - 44, 190, 30, 8); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.font = '700 12px system-ui, sans-serif'; ctx.textAlign = 'left';
    ctx.fillText(`${controlled.name}  stamina`, 26, H - 32);
    ctx.fillStyle = '#333'; ctx.fillRect(26, H - 27, 168, 7);
    ctx.fillStyle = controlled.stamina > 0.3 ? '#12e6c8' : '#ff5252';
    ctx.fillRect(26, H - 27, 168 * controlled.stamina, 7);
  }
  ctx.fillStyle = 'rgba(255,255,255,0.75)'; ctx.font = '600 13px system-ui, sans-serif'; ctx.textAlign = 'right';
  ctx.fillText('WASD move · J pass/tackle · K shoot · U through · Shift sprint · L switch · P pause · M mute', W - 16, H - 18);
  if (banner && bannerT > 0) {
    ctx.globalAlpha = clamp(bannerT, 0, 1);
    ctx.font = '900 54px system-ui, sans-serif'; ctx.textAlign = 'center';
    ctx.lineWidth = 10; ctx.strokeStyle = 'rgba(0,0,0,0.65)';
    ctx.strokeText(banner, W / 2, H * 0.30);
    ctx.fillStyle = banner.includes('NEON') ? '#12e6c8' : '#ffd23f';
    ctx.fillText(banner, W / 2, H * 0.30);
    ctx.globalAlpha = 1;
  }
}
function drawTitle() {
  ctx.fillStyle = 'rgba(3,14,10,0.55)'; ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  ctx.font = '900 76px system-ui, sans-serif';
  ctx.lineWidth = 12; ctx.strokeStyle = 'rgba(0,0,0,0.7)';
  ctx.strokeText('NEON STRIKER FC', W / 2, H * 0.30);
  const g = ctx.createLinearGradient(W / 2 - 320, 0, W / 2 + 320, 0);
  g.addColorStop(0, '#12e6c8'); g.addColorStop(0.55, '#ffffff'); g.addColorStop(1, '#ff2e88');
  ctx.fillStyle = g; ctx.fillText('NEON STRIKER FC', W / 2, H * 0.30);
  ctx.font = '700 24px system-ui, sans-serif'; ctx.fillStyle = '#eafff8';
  ctx.fillText('5-a-side arcade soccer — Neon Strikers vs Circuit Rovers', W / 2, H * 0.30 + 44);
  ctx.font = '600 19px system-ui, sans-serif'; ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ['WASD / Arrows — move        Shift — sprint',
   'J — pass / tackle        K or Space — shoot',
   'U — through ball        L — switch player',
   'P — pause        M — mute', '',
   `Difficulty:  [1] AMATEUR   [2] PRO   [3] LEGEND      selected: ${DIFF[difficulty].n}`,
  ].forEach((l, i) => ctx.fillText(l, W / 2, H * 0.48 + i * 30));
  ctx.globalAlpha = 0.75 + Math.sin(performance.now() / 300) * 0.25;
  ctx.font = '900 30px system-ui, sans-serif'; ctx.fillStyle = '#ffd23f';
  ctx.fillText('PRESS ENTER OR CLICK TO KICK OFF', W / 2, H * 0.86); ctx.globalAlpha = 1;
}
function drawFulltime() {
  ctx.fillStyle = 'rgba(3,14,10,0.62)'; ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  ctx.font = '900 64px system-ui, sans-serif'; ctx.fillStyle = '#fff';
  ctx.fillText('FULL TIME', W / 2, H * 0.28);
  ctx.font = '900 92px system-ui, sans-serif';
  ctx.fillStyle = score[0] > score[1] ? '#12e6c8' : score[0] < score[1] ? '#ff2e88' : '#ffd23f';
  ctx.fillText(`${score[0]} — ${score[1]}`, W / 2, H * 0.28 + 105);
  ctx.font = '800 30px system-ui, sans-serif'; ctx.fillStyle = '#fff';
  ctx.fillText(score[0] > score[1] ? 'NEON STRIKERS WIN THE CUP!' : score[0] < score[1] ? 'CIRCUIT ROVERS TAKE IT' : 'HONOURS EVEN', W / 2, H * 0.28 + 160);
  const poss = stats.poss[0] + stats.poss[1] > 0 ? Math.round(stats.poss[0] / (stats.poss[0] + stats.poss[1]) * 100) : 50;
  ctx.font = '600 20px system-ui, sans-serif'; ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.fillText(`Shots  ${stats.shots[0]} — ${stats.shots[1]}        Possession  ${poss}% — ${100 - poss}%        Difficulty  ${DIFF[difficulty].n}`, W / 2, H * 0.28 + 205);
  ctx.font = '900 26px system-ui, sans-serif'; ctx.fillStyle = '#ffd23f';
  ctx.fillText('PRESS ENTER FOR A REMATCH', W / 2, H * 0.82);
}
function render() {
  const v = view();
  drawPitch(v);
  for (const p of [...players].sort((a, b) => a.y - b.y)) drawPlayer(v, p);
  drawBall(v);
  for (const pt of particles) {
    ctx.globalAlpha = clamp(pt.life, 0, 1); ctx.fillStyle = pt.color;
    ctx.beginPath(); ctx.arc(X(v, pt.x), Y(v, pt.y), pt.r * v.scale, 0, 6.29); ctx.fill();
  }
  ctx.globalAlpha = 1;
  if (state === 'title') drawTitle();
  else if (state === 'fulltime') { drawHUD(); drawFulltime(); }
  else drawHUD();
}

if (SHOT) {
  if (SHOT !== 'title') {
    newMatch(); state = 'play'; banner = ''; bannerT = 0; clock = SHOT === 'end' ? MATCH_LEN - 4 : 37;
    score = SHOT === 'end' ? [3, 2] : [1, 1];
    stats = { shots: [7, 5], poss: [55, 45] };
    const fw = players.find(p => p.team === 0 && p.role === 4);
    fw.x = 78; fw.y = 30; fw.face = -0.25; ball.owner = fw; controlled = fw;
    ball.x = 79; ball.y = 29.7;
    const spots = [[88, 34], [70, 20], [66, 46], [58, 34], [101, 34], [84, 24], [82, 44], [74, 38], [64, 28]];
    players.filter(p => p !== fw).forEach((p, i) => { if (spots[i]) { p.x = spots[i][0]; p.y = spots[i][1]; p.face = p.team === 0 ? 0.2 : Math.PI - 0.2; } });
    cam = { x: 76, y: 34 };
    if (SHOT === 'goal') { banner = 'GOAL! NEON STRIKERS'; bannerT = 2; score = [2, 1]; burst(104, 34, '#12e6c8', 50, 8); burst(104, 34, '#ffd23f', 35, 6); }
    if (SHOT === 'end') state = 'fulltime';
  }
}
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.033, (now - last) / 1000); last = now;
  update(dt); render();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
