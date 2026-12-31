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
  sndBigHit, sndConfetti, sndGroove,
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
  // v2 Groove edition: ice grooves carved by sweeping (cleared each end),
  // broadcast commentary lower-third, and slow-motion camera push-ins.
  grooves: [], grooveTip: null, grooveAnnounced: false, rodeAnnounced: false,
  commentary: null, commentaryTimer: 0,
  slowmo: 0, slowmoUsed: false, camZoom: 1, scorePop: 0,
};

// Broadcast commentary: short play-by-play line in a lower-third bar.
function say(text, seconds = 2.6) {
  state.commentary = text;
  state.commentaryTimer = seconds;
  state.commentaryAge = 0;
}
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
  state.grooves = []; state.grooveTip = null;      // fresh ice every end
  state.grooveAnnounced = false; state.rodeAnnounced = false;
  state.slowmo = 0; state.slowmoUsed = false; state.camZoom = 1; state.timeScale = 1;
  state.thrown = { red: 0, yellow: 0 };
  state.turnTeam = otherTeam(state.hammer);       // hammer throws last
  state.phase = 'aim';
  state.banner = {
    title: `END ${state.end}`,
    sub: `${TEAMS[state.hammer].name} has the hammer (last stone)`,
  };
  state.bannerTimer = 1.6;
  say(state.end === 1
    ? 'Welcome to the Mochi Cup — sweep hard and carve the ice!'
    : `End ${state.end} — ${TEAMS[state.hammer].name} holds the hammer.`, 3.0);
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
  state.grooveTip = null;                 // new throw, new brush chain
  state.rodeAnnounced = false;
  state.lastThrowLabel = label;
  state.throwAnim = 0.85;
  state.slowmoUsed = false;
  state.banner = label ? { title: `${TEAMS[team].name}: ${label}`, sub: '' } : null;
  state.bannerTimer = label ? 1.1 : 0;
  const total = state.thrown.red + state.thrown.yellow;
  if (total === STONES_PER_END * 2) say('Last stone of the end — everything rides on this one!');
  else if (label === 'TAKEOUT') say(`${TEAMS[team].name} calls the takeout — here it comes!`);
  else if (label === 'GUARD') say(`${TEAMS[team].name} lays a guard in front of the house.`);
  else if (label === 'GROOVE RIDE') say(`${TEAMS[team].name} rides the groove toward the house!`);
  else if (label === 'DRAW') say(`${TEAMS[team].name} draws toward the button…`);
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
  // play-by-play on where the thrown stone finished
  if (thrown && thrown.active) {
    const d = Math.hypot(thrown.x - HOUSE.x, thrown.y - HOUSE.y);
    if (d < 26) say(`Right on the button! What a draw from ${TEAMS[thrown.team].name}!`);
    else if (d < HOUSE.r) say(`${TEAMS[thrown.team].name} sits in the house — shot stone pressure builds.`);
    else if (thrown.x > HOG_X && thrown.x < HOUSE.x - HOUSE.r) say('A guard out front — the house is protected.');
  }
  state.sweeping = false;
  setSlideLevel(0); setSweepLevel(false);
  const totalThrown = state.thrown.red + state.thrown.yellow;
  if (totalThrown >= STONES_PER_END * 2) return finishEnd();
  state.turnTeam = otherTeam(state.turnTeam);
  beginTurn();
}

function finishEnd() {
  const { team, points } = computeScore(state.stones);
  const leaderBefore = Math.sign(state.score.red - state.score.yellow);
  if (team) {
    state.score[team] += points;
    state.hammer = otherTeam(team);               // scorer throws first next end
  }                                                // blank end: hammer unchanged
  const leaderAfter = Math.sign(state.score.red - state.score.yellow);
  if (!team) say('Blank end — nobody scores, the hammer stays put.', 3.2);
  else if (leaderAfter !== 0 && leaderAfter !== leaderBefore)
    say(`${TEAMS[team].name} takes the lead, ${state.score.red}–${state.score.yellow}!`, 3.4);
  else if (points >= 3) say(`A big end! ${TEAMS[team].name} piles up ${points} points!`, 3.4);
  else say(`${TEAMS[team].name} scores ${points} — Red ${state.score.red}, Yellow ${state.score.yellow}.`, 3.2);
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
  if (team) { sndConfetti(); state.scorePop = 1; }  // broadcast score pop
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
  // a carved ice groove sweeping down the sheet into the house (v2 signature)
  {
    let px = 448, py = HOUSE.y + 58;
    for (let i = 1; i <= 30; i++) {
      const t = i / 30;
      const x = 448 + t * 512;
      const y = HOUSE.y + 58 - Math.sin(t * Math.PI * 0.92) * 96 + t * 30;
      state.grooves.push({ x1: px, y1: py, x2: x, y2: y, team: 'red' });
      px = x; py = y;
    }
    state.grooveAnnounced = true;
  }
  if (mode === 'start') {
    state.phase = 'title';
    state.hint = 'Click to start the match';
    say('Sweep to carve a groove — later stones ride the ice you shape.', 99);
  } else if (mode === 'play') {
    state.phase = 'sliding';
    state.thrown = { red: 3, yellow: 2 };
    const s = presetStone('red', 690, HOUSE.y - 34, 0.8);
    s.vx = 240; s.spin = 0.5;
    state.activeStoneId = s.id;
    state.sweeping = true;
    say('SWEEP! The groove bends the stone toward the button!', 99);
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
    state.bannerTimer = 1.6; state.scorePop = 1;   // crowd mid-celebration
    say('Red takes the cup, 5–3 — the groove made the difference!', 99);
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
      const plan = planAiShot(state.stones, STONES_PER_END - state.thrown.yellow, state.grooves);
      throwStone('yellow', plan.angle, plan.power, plan.spin, plan.label);
    }
  }
  // commentary lower-third lifetime (real seconds, slow-mo proof)
  if (state.commentaryTimer > 0) {
    state.commentaryTimer -= dt / Math.max(0.05, state.timeScale);
    state.commentaryAge = (state.commentaryAge || 0) + dt / Math.max(0.05, state.timeScale);
    if (state.commentaryTimer <= 0) state.commentary = null;
  }
  state.scorePop = Math.max(0, (state.scorePop || 0) - dt * 1.8);
  // slow-motion: 0.35x for a breath, camera pushes toward the house,
  // then everything eases back. Any input cancels it (see input handlers).
  if (state.slowmo > 0) {
    state.slowmo -= dt / 0.35;
    state.timeScale = state.slowmo > 0 ? 0.35 : 1;
  } else state.timeScale = 1;
  const zoomTarget = state.slowmo > 0 ? 1.16 : 1;
  // frame-rate independent exponential smoothing (camera-systems skill)
  state.camZoom += (zoomTarget - state.camZoom) * (1 - Math.exp(-3.4 * dt / Math.max(0.05, state.timeScale)));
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
    const events = stepStones(state.stones, dt, sweeping ? state.activeStoneId : -1, state.grooves);
    // decisive moment -> slow-motion push-in: last stone reaching the house
    // end of the sheet, or a heavy collision among stones in the house.
    const totalThrown = state.thrown.red + state.thrown.yellow;
    if (!state.slowmoUsed && active && active.active && speedOf(active) > 60 &&
        totalThrown >= STONES_PER_END * 2 && active.x > HOUSE.x - 300) {
      state.slowmo = 1.5; state.slowmoUsed = true;
      say('Slow motion — the last stone decides the end…', 2.2);
    }
    for (const e of events) {
      if (!state.slowmoUsed && e.impact > 190 &&
          Math.hypot(e.b.x - HOUSE.x, e.b.y - HOUSE.y) < HOUSE.r + 60) {
        state.slowmo = 1.2; state.slowmoUsed = true;
        sndBigHit();
        say('CRACK! A heavy hit in the house!', 2.4);
      } else if (e.impact > 150) {
        sndBigHit();
        say('CRACK! Granite on granite — what a takeout!', 2.2);
      }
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
    if (active && active.inGroove && !state.rodeAnnounced && speedOf(active) > 40) {
      state.rodeAnnounced = true;
      say('It catches the groove — the ice itself is steering the stone!', 2.8);
    }
    if (sweeping && active) {
      state.trail.push({ x: active.x, y: active.y, a: 1 });
      // Carve the groove: brush point just ahead of the stone, chained into
      // segments. It stays in the ice for the rest of the end.
      const sp = speedOf(active);
      const bx = active.x + (sp > 1 ? active.vx / sp : 1) * 30;
      const by = active.y + (sp > 1 ? active.vy / sp : 0) * 30;
      if (!state.grooveTip || Math.hypot(bx - state.grooveTip.x, by - state.grooveTip.y) > 15) {
        if (state.grooveTip && state.grooves.length < 700) {
          state.grooves.push({
            x1: state.grooveTip.x, y1: state.grooveTip.y, x2: bx, y2: by,
            team: active.team,
          });
          if (!state.grooveAnnounced && state.grooves.length >= 6) {
            state.grooveAnnounced = true;
            sndGroove();
            say('A groove is carved in the ice — later stones will ride it!', 3.2);
          }
        }
        state.grooveTip = { x: bx, y: by };
      }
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
  state.slowmo = 0;                       // tap skips the slow-motion replay feel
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
