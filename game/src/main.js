// Mochi Curling — match flow and input. Red (you) vs Yellow (CPU), 4 ends,
// 4 stones each per end, hammer throws last, sweeping extends the slide.
// Full rules: closest stone to the button scores one per stone inside the
// opponent's best; the scoring team throws first next end, a blank end
// keeps the hammer where it is.
import {
  W, H, SHEET, HOUSE, HACK, HOG_X, BACK_X, STONE_R, ENDS, STONES_PER_END,
  TEAMS, otherTeam, speedForPower, FREE_GUARD_THROWS,
} from './config.js';
import { makeStone, stepStones, speedOf, isMoving } from './physics.js';
import { planAiShot } from './ai.js';
import { drawGame } from './render.js';
import {
  unlockAudio, setMuted, setSlideLevel, setSweepLevel,
  sndThrow, sndClick, sndScore, sndButton, sndHogged,
} from './audio.js';

const cv = document.getElementById('game');
const ctx = cv.getContext('2d');
const statusEl = document.getElementById('status');
let scale = 1, ox = 0, oy = 0;
function resize() {
  cv.width = innerWidth * devicePixelRatio;
  cv.height = innerHeight * devicePixelRatio;
  scale = Math.min(cv.width / W, cv.height / H);
  ox = (cv.width - W * scale) / 2;
  oy = (cv.height - H * scale) / 2;
}
addEventListener('resize', resize); resize();

const params = new URLSearchParams(location.search);
const shotParam = params.get('shot');
const shotMode = { 1: 'start', 2: 'play', 3: 'end', start: 'start', play: 'play', end: 'end' }[shotParam] || null;
// ?t=<seconds> freezes a shot scene at that animation time (frame proofs).
const shotTime = shotMode && params.has('t') ? parseFloat(params.get('t')) || 0 : null;

let nextId = 1;
const state = {
  phase: 'title',            // title | aim | sliding | endScore | matchEnd
  stones: [], trail: [], particles: [],
  end: 1, endsTotal: ENDS,
  score: { red: 0, yellow: 0 },
  hammer: 'red', turnTeam: 'yellow',
  thrown: { red: 0, yellow: 0 },
  aim: { angle: 0, power: 0, charging: false, spin: 0.45, pdir: 1 },
  activeStoneId: -1, sweeping: false, sweepHeld: false,
  banner: null, bannerTimer: 0, aiTimer: 0, slideTimer: 0,
  hint: '', paused: false, muted: false, time: 0, timeScale: 1, shake: 0,
  lastThrowLabel: '', shotMode, throwAnim: 0, guardSnapshot: null,
};
const keys = new Set();
let mouse = { x: HOUSE.x, y: HOUSE.y, speed: 0, lastX: 0, lastY: 0, lastT: 0 };

export function computeScore(stones) {
  const inHouse = stones.filter(s => s.active &&
    Math.hypot(s.x - HOUSE.x, s.y - HOUSE.y) < HOUSE.r + STONE_R)
    .map(s => ({ team: s.team, d: Math.hypot(s.x - HOUSE.x, s.y - HOUSE.y) }))
    .sort((a, b) => a.d - b.d);
  if (!inHouse.length) return { team: null, points: 0 };
  const winner = inHouse[0].team;
  const bestOther = inHouse.find(s => s.team !== winner)?.d ?? Infinity;
  return { team: winner, points: inHouse.filter(s => s.team === winner && s.d < bestOther).length };
}

function setHint() {
  state.hint =
    state.phase === 'title' ? 'Click to start the match' :
    state.phase === 'matchEnd' ? 'Click for a rematch' :
    state.phase === 'aim' && state.turnTeam === 'red'
      ? (state.aim.charging ? 'Release to throw!' : 'Aim with mouse · hold to charge · A/D curl')
      : state.phase === 'aim' ? 'CPU is reading the ice…' :
    state.phase === 'sliding'
      ? (state.sweeping ? 'SWEEPING! Stone runs farther and straighter'
        : 'Hold SPACE / mouse to sweep the stone farther')
      : '';
  statusEl.textContent = state.hint;
}

function startMatch() {
  state.score = { red: 0, yellow: 0 };
  state.end = 1; state.endsTotal = ENDS; state.hammer = 'red';
  startEnd();
}
function startEnd() {
  state.stones = []; state.trail = []; state.particles = [];
  state.thrown = { red: 0, yellow: 0 };
  state.turnTeam = otherTeam(state.hammer);       // hammer throws last
  state.phase = 'aim';
  state.banner = {
    title: `END ${state.end}`,
    sub: `${TEAMS[state.hammer].name} has the hammer (last stone)`,
  };
  state.bannerTimer = 1.6;
  beginTurn();
}
function beginTurn() {
  state.phase = 'aim';
  state.aim.power = 0; state.aim.charging = false; state.aim.pdir = 1;
  state.activeStoneId = -1; state.sweeping = false;
  if (state.turnTeam === 'yellow') state.aiTimer = 1.0;
  setHint();
}

const inGuardZone = s => s.active && s.x > HOG_X && s.x < HOUSE.x &&
  Math.hypot(s.x - HOUSE.x, s.y - HOUSE.y) >= HOUSE.r + STONE_R;
function throwStone(team, angle, power, spin, label = '') {
  // Free guard zone: during the opening throws, snapshot opponent guards so
  // one knocked out can be restored (and the thrown stone removed) by rule.
  const throwNumber = state.thrown.red + state.thrown.yellow + 1;
  state.guardSnapshot = throwNumber <= FREE_GUARD_THROWS
    ? state.stones.filter(s => s.team !== team && inGuardZone(s))
        .map(s => ({ stone: s, x: s.x, y: s.y }))
    : null;
  const stone = makeStone(team, nextId++, HACK.x, HACK.y);
  const speed = speedForPower(power);
  stone.vx = Math.cos(angle) * speed;
  stone.vy = Math.sin(angle) * speed;
  stone.spin = spin;
  stone.thrown = true;
  state.stones.push(stone);
  state.thrown[team]++;
  state.activeStoneId = stone.id;
  state.phase = 'sliding';
  state.slideTimer = 0;
  state.lastThrowLabel = label;
  state.throwAnim = 0.85;
  state.banner = label ? { title: `${TEAMS[team].name}: ${label}`, sub: '' } : null;
  state.bannerTimer = label ? 1.1 : 0;
  sndThrow();
  setHint();
  return stone;
}

function removeStone(s, reason) {
  if (!s.active) return;
  s.active = false; s.fading = 0.001; s.vx = 0; s.vy = 0;
  if (reason === 'hogged') {
    state.banner = { title: 'HOGGED!', sub: 'Stone stopped before the hog line — removed' };
    state.bannerTimer = 1.6; sndHogged();
  } else if (reason === 'out') {
    state.banner = { title: 'OUT OF PLAY', sub: 'Stone left the sheet — removed' };
    state.bannerTimer = 1.2;
  }
}
function enforceBounds() {
  for (const s of state.stones) {
    if (!s.active) continue;
    if (s.x - STONE_R > BACK_X || s.y < SHEET.y - 4 || s.y > SHEET.y + SHEET.h + 4 || s.x < SHEET.x - 30) {
      if (speedOf(s) > 0 || s.x - STONE_R > BACK_X) removeStone(s, 'out');
    }
  }
}

function onAllStopped() {
  const thrown = state.stones.find(s => s.id === state.activeStoneId);
  if (state.guardSnapshot && thrown) {
    const violated = state.guardSnapshot.filter(g => !g.stone.active || !inGuardZone(g.stone));
    if (violated.length) {
      for (const g of violated) {           // restore the guard, remove the throw
        g.stone.active = true; g.stone.fading = 0;
        g.stone.x = g.x; g.stone.y = g.y; g.stone.vx = 0; g.stone.vy = 0;
      }
      removeStone(thrown, 'fgz');
      state.banner = { title: 'FREE GUARD ZONE', sub: 'Guard restored — thrown stone removed' };
      state.bannerTimer = 2.0;
    }
    state.guardSnapshot = null;
  }
  if (thrown && thrown.active && !thrown.touched && thrown.x < HOG_X) removeStone(thrown, 'hogged');
  enforceBounds();
  state.sweeping = false;
  setSlideLevel(0); setSweepLevel(false);
  const totalThrown = state.thrown.red + state.thrown.yellow;
  if (totalThrown >= STONES_PER_END * 2) return finishEnd();
  state.turnTeam = otherTeam(state.turnTeam);
  beginTurn();
}

function finishEnd() {
  const { team, points } = computeScore(state.stones);
  if (team) {
    state.score[team] += points;
    state.hammer = otherTeam(team);               // scorer throws first next end
  }                                                // blank end: hammer unchanged
  state.phase = 'endScore';
  state.banner = team
    ? { title: `${TEAMS[team].name} SCORES ${points}`, sub: `End ${state.end} · Red ${state.score.red} — ${state.score.yellow} Yellow` }
    : { title: 'BLANK END', sub: `No score · hammer stays with ${TEAMS[state.hammer].name}` };
  state.bannerTimer = 3.0;
  if (team) {                                // scoring confetti over the house
    const cols = ['#d53f3f', '#f2b705', '#2b6cb0', '#7ac74f', '#ffffff'];
    for (let i = 0; i < 90; i++) {
      state.particles.push({
        x: HOUSE.x + (Math.random() - 0.5) * 220, y: HOUSE.y - 130 + Math.random() * 40,
        vx: (Math.random() - 0.5) * 130, vy: 40 + Math.random() * 120,
        r: 2.4 + Math.random() * 3, a: 1, g: 190, col: cols[i % cols.length],
      });
    }
  }
  sndScore(team === 'red');
  setHint();
}
function afterEndBanner() {
  if (state.end >= state.endsTotal) {
    if (state.score.red === state.score.yellow) {
      state.endsTotal++;                           // tied: extra end decides it
      state.end++;
      startEnd();
      state.banner = { title: 'TIED! EXTRA END', sub: 'Next score wins the cup' };
      state.bannerTimer = 2.2;
      return;
    }
    state.phase = 'matchEnd';
    state.banner = null;
    setHint();
    return;
  }
  state.end++;
  startEnd();
}

// ---- deterministic screenshot scenes -------------------------------------
function presetStone(team, x, y, angle = 0) {
  const s = makeStone(team, nextId++, x, y);
  s.thrown = true; s.angle = angle;
  state.stones.push(s);
  return s;
}
function setupShotScene(mode) {
  state.score = { red: 3, yellow: 2 };
  state.end = 3; state.endsTotal = ENDS; state.hammer = 'red';
  state.thrown = { red: 3, yellow: 3 };
  state.turnTeam = 'red';
  // stones around the house + guards, brush trail already on the ice
  presetStone('red', HOUSE.x - 18, HOUSE.y - 26, 0.6);
  presetStone('yellow', HOUSE.x + 34, HOUSE.y + 30, -0.4);
  presetStone('red', HOUSE.x + 62, HOUSE.y - 52, 1.2);
  presetStone('yellow', HOUSE.x - 74, HOUSE.y + 58, 0.2);
  presetStone('red', HOUSE.x - 218, HOUSE.y - 14, -0.8);   // guard
  presetStone('yellow', HOUSE.x - 268, HOUSE.y + 66, 0.9); // guard
  for (let i = 0; i < 46; i++) {
    const t = i / 45;
    state.trail.push({ x: 430 + t * 520, y: HOUSE.y - 64 + Math.sin(t * 5.2) * 26 + t * 38, a: 0.35 + t * 0.65 });
  }
  if (mode === 'start') {
    state.phase = 'title';
    state.hint = 'Click to start the match';
  } else if (mode === 'play') {
    state.phase = 'sliding';
    state.thrown = { red: 3, yellow: 2 };
    const s = presetStone('red', 690, HOUSE.y - 34, 0.8);
    s.vx = 240; s.spin = 0.5;
    state.activeStoneId = s.id;
    state.sweeping = true;
    state.banner = { title: 'SWEEP! SWEEP!', sub: 'Brushing extends the slide' };
    state.hint = 'Hold SPACE / mouse to sweep the stone farther';
    for (let i = 0; i < 26; i++) {
      state.particles.push({
        x: 700 + Math.random() * 90, y: HOUSE.y - 70 + Math.random() * 80,
        vx: 0, vy: 0, r: 1.6 + Math.random() * 2.4, a: 0.5 + Math.random() * 0.5,
      });
    }
  } else {
    state.phase = 'matchEnd';
    state.end = ENDS;
    state.score = { red: 5, yellow: 3 };
    state.thrown = { red: 4, yellow: 4 };
    state.hint = 'Click for a rematch';
  }
}

// ---- update ---------------------------------------------------------------
function update(dt) {
  if (shotTime === null) state.time += dt;
  if (state.bannerTimer > 0) {
    state.bannerTimer -= dt;
    if (state.bannerTimer <= 0) {
      state.banner = null;
      if (state.phase === 'endScore') afterEndBanner();
    }
  }
  for (const p of state.trail) p.a -= dt * 0.055;
  state.trail = state.trail.filter(p => p.a > 0).slice(-420);
  for (const p of state.particles) { p.x += p.vx * dt; p.y += p.vy * dt; if (p.g) p.vy += p.g * dt; p.a -= dt * (p.g ? 0.55 : 1.6); }
  state.particles = state.particles.filter(p => p.a > 0);
  for (const s of state.stones) {
    if (s.fading > 0) s.fading += dt * 1.3;
    if (s.settle) { s.angle += s.settle * dt; s.settle *= Math.exp(-3.2 * dt); if (Math.abs(s.settle) < 0.01) s.settle = 0; }
  }
  state.throwAnim = Math.max(0, state.throwAnim - dt);
  state.shake = Math.max(0, state.shake - dt * 26);

  if (state.phase === 'aim' && state.turnTeam === 'red') {
    if (keys.has('a') || keys.has('arrowleft')) state.aim.spin = Math.max(-1, state.aim.spin - dt * 1.6);
    if (keys.has('d') || keys.has('arrowright')) state.aim.spin = Math.min(1, state.aim.spin + dt * 1.6);
    if (state.aim.charging) {
      state.aim.power += state.aim.pdir * dt * 0.72;
      if (state.aim.power >= 1) { state.aim.power = 1; state.aim.pdir = -1; }
      if (state.aim.power <= 0) { state.aim.power = 0; state.aim.pdir = 1; }
    }
  }
  if (state.phase === 'aim' && state.turnTeam === 'yellow' && !shotMode) {
    state.aiTimer -= dt;
    if (state.aiTimer <= 0) {
      const plan = planAiShot(state.stones, STONES_PER_END - state.thrown.yellow);
      throwStone('yellow', plan.angle, plan.power, plan.spin, plan.label);
    }
  }
  if (state.phase === 'sliding' && !shotMode) {
    state.slideTimer += dt;
    const active = state.stones.find(s => s.id === state.activeStoneId);
    // Sweeping: player holds Space/mouse or scrubs the mouse fast; CPU sweeps
    // its own draw when the stone looks short of the house.
    let sweeping = false;
    if (active && active.active && speedOf(active) > 25) {
      if (active.team === 'red') sweeping = state.sweepHeld || mouse.speed > 900;
      else sweeping = active.x < HOUSE.x - 120 && speedOf(active) < 330 && state.lastThrowLabel !== 'TAKEOUT';
    }
    state.sweeping = sweeping;
    const events = stepStones(state.stones, dt, sweeping ? state.activeStoneId : -1);
    for (const e of events) {
      if (e.impact > 22) {
        sndClick(e.impact); state.shake = Math.min(5, e.impact / 90);
        for (let i = 0; i < 10; i++) {        // granite spark burst at contact
          const a = Math.random() * 6.28, v = 40 + Math.random() * 130;
          state.particles.push({
            x: (e.a.x + e.b.x) / 2, y: (e.a.y + e.b.y) / 2,
            vx: Math.cos(a) * v, vy: Math.sin(a) * v,
            r: 1.4 + Math.random() * 2, a: 0.95, col: '#ffe9a8',
          });
        }
      }
    }
    enforceBounds();
    if (sweeping && active) {
      state.trail.push({ x: active.x, y: active.y, a: 1 });
      for (let i = 0; i < 3; i++) {
        state.particles.push({
          x: active.x + 22 + Math.random() * 36, y: active.y + (Math.random() - 0.5) * 74,
          vx: 30 + Math.random() * 60, vy: (Math.random() - 0.5) * 60,
          r: 1.4 + Math.random() * 2.2, a: 0.85,
        });
      }
    }
    setSlideLevel(active && active.active ? speedOf(active) : 0);
    setSweepLevel(sweeping);
    if (state.slideTimer > 0.5 && !state.stones.some(isMoving)) onAllStopped();
    setHint();
  }
}

// ---- input ----------------------------------------------------------------
function toGame(e) {
  return { x: (e.clientX * devicePixelRatio - ox) / scale, y: (e.clientY * devicePixelRatio - oy) / scale };
}
cv.addEventListener('pointermove', e => {
  const p = toGame(e);
  const now = performance.now();
  const dtm = Math.max(1, now - mouse.lastT) / 1000;
  mouse.speed = Math.hypot(p.x - mouse.lastX, p.y - mouse.lastY) / dtm;
  mouse = { ...p, speed: mouse.speed, lastX: p.x, lastY: p.y, lastT: now };
  if (state.phase === 'aim' && state.turnTeam === 'red') {
    const dx = Math.max(90, p.x - HACK.x);
    state.aim.angle = Math.max(-0.44, Math.min(0.44, Math.atan2(p.y - HACK.y, dx)));
  }
});
cv.addEventListener('pointerdown', e => {
  unlockAudio();
  const p = toGame(e);
  if (p.x > W - 72 && p.y < 64) {                  // sound button
    state.muted = setMuted(!state.muted); sndButton(); return;
  }
  if (shotMode) return;
  if (state.phase === 'title' || state.phase === 'matchEnd') { sndButton(); startMatch(); return; }
  if (state.phase === 'aim' && state.turnTeam === 'red' && !state.paused) {
    state.aim.charging = true; state.aim.power = 0; state.aim.pdir = 1; setHint();
  }
  if (state.phase === 'sliding') state.sweepHeld = true;
});
addEventListener('pointerup', () => {
  state.sweepHeld = false;
  if (state.phase === 'aim' && state.turnTeam === 'red' && state.aim.charging && !shotMode) {
    state.aim.charging = false;
    throwStone('red', state.aim.angle, Math.max(0.04, state.aim.power), state.aim.spin);
  }
});
addEventListener('keydown', e => {
  const k = e.key.toLowerCase();
  if (k === ' ') e.preventDefault();
  if (keys.has(k)) return;
  keys.add(k);
  unlockAudio();
  if (k === 'm') state.muted = setMuted(!state.muted);
  if (k === 'p') state.paused = !state.paused;
  if (k === 'r' && !shotMode) startMatch();
  if (k === 'enter' && (state.phase === 'title' || state.phase === 'matchEnd') && !shotMode) startMatch();
  if (k === 'a' || k === 'arrowleft') state.aim.spin = Math.max(-1, state.aim.spin - 0.25);
  if (k === 'd' || k === 'arrowright') state.aim.spin = Math.min(1, state.aim.spin + 0.25);
  if (k === ' ') {
    if (state.phase === 'aim' && state.turnTeam === 'red' && !shotMode) {
      state.aim.charging = true; state.aim.power = 0; state.aim.pdir = 1; setHint();
    }
    if (state.phase === 'sliding') state.sweepHeld = true;
  }
});
addEventListener('keyup', e => {
  const k = e.key.toLowerCase();
  keys.delete(k);
  if (k === ' ') {
    state.sweepHeld = false;
    if (state.phase === 'aim' && state.turnTeam === 'red' && state.aim.charging && !shotMode) {
      state.aim.charging = false;
      throwStone('red', state.aim.angle, Math.max(0.04, state.aim.power), state.aim.spin);
    }
  }
});

// ---- main loop --------------------------------------------------------------
if (shotMode) { setupShotScene(shotMode); if (shotTime !== null) state.time = shotTime; }
setHint();
let last = performance.now();
function frame(now) {
  const rawDt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (!state.paused) {
    const dt = rawDt * state.timeScale;
    const steps = Math.max(1, Math.ceil(dt / (1 / 60)));
    for (let i = 0; i < steps; i++) update(dt / steps);
  }
  mouse.speed *= 0.82;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#16283f'; ctx.fillRect(0, 0, cv.width, cv.height);
  const shX = state.shake ? (Math.random() - 0.5) * state.shake : 0;
  const shY = state.shake ? (Math.random() - 0.5) * state.shake : 0;
  ctx.setTransform(scale, 0, 0, scale, ox + shX * scale, oy + shY * scale);
  drawGame(ctx, state);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// Test / automation surface (also handy for curious players in the console).
window.__curling = {
  state, startMatch, computeScore,
  throwStone: (power, spin = 0, angle = 0) => throwStone(state.turnTeam, angle, power, spin),
  setSweep: on => { state.sweepHeld = on; },
  setTimeScale: n => { state.timeScale = n; },
  step: seconds => { for (let t = 0; t < seconds; t += 1 / 60) update(1 / 60); },
};
if (params.has('autotest')) import('./autotest.js');
