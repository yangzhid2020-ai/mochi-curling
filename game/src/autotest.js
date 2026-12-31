// Passive-feedback & physics review harness (?autotest=1): unit-checks the
// physics, then plays a full match with deliberately messy inputs and
// reports PASS/FAIL lines into the page status element.
import { HACK, HOUSE, speedForPower, frictionAt, curlAccel } from './config.js';
import { makeStone, stepStones, speedOf, predictStop } from './physics.js';

const results = [];
const check = (name, ok, detail = '') =>
  results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
const sim = (stones, seconds, sweepId = -1) => {
  for (let t = 0; t < seconds; t += 1 / 120) stepStones(stones, 1 / 120, sweepId);
};
const throwSim = (power, spin, sweep = false) => {
  const s = makeStone('red', 1, HACK.x, HACK.y);
  s.vx = speedForPower(power); s.spin = spin;
  let prevSpeed = speedOf(s), speedRose = false;
  for (let t = 0; t < 16 && speedOf(s) > 0; t += 1 / 120) {
    stepStones([s], 1 / 120, sweep ? 1 : -1);
    if (speedOf(s) > prevSpeed + 0.5) speedRose = true;
    prevSpeed = speedOf(s);
  }
  return { s, speedRose };
};

// 1. Friction: a draw-weight stone stops at the button, then never drifts.
{
  const { s } = throwSim(0.383, 0);
  const d = Math.hypot(s.x - HOUSE.x, s.y - HOUSE.y);
  check('draw weight stops in the house', d < 60, `stopped ${d.toFixed(0)}px from button`);
  const x0 = s.x, y0 = s.y;
  sim([s], 2);
  check('stopped stone does not drift', s.x === x0 && s.y === y0 && speedOf(s) === 0);
}
// 2. Curl direction matches rotation direction, and is clearly visible.
{
  const cw = throwSim(0.383, 0.8).s;    // clockwise -> curls right (down-screen)
  const ccw = throwSim(0.383, -0.8).s;  // counter-clockwise -> curls left
  check('clockwise spin curls right', cw.y > HACK.y + 18, `dy=${(cw.y - HACK.y).toFixed(0)}px`);
  check('counter-clockwise spin curls left', ccw.y < HACK.y - 18, `dy=${(ccw.y - HACK.y).toFixed(0)}px`);
}
// 3. Sweeping only cuts friction: farther slide, speed never increases.
{
  const plain = throwSim(0.3, 0).s;
  const swept = throwSim(0.3, 0, true);
  check('sweeping extends the slide', swept.s.x > plain.x + 90,
    `+${(swept.s.x - plain.x).toFixed(0)}px`);
  check('sweeping never adds speed', !swept.speedRose);
}
// 4. Collision: target moves off, hitter deflects and slows, momentum sane,
//    stones end separated and still (no overlap, no jitter).
{
  const a = makeStone('red', 1, 700, HOUSE.y - 12);
  const b = makeStone('yellow', 2, 920, HOUSE.y);
  a.vx = 430;
  let p0 = 0;
  let bMoved = false, aDeflected = false, pAtHit = null;
  for (let t = 0; t < 8; t += 1 / 240) {
    const pBefore = Math.hypot(a.vx + b.vx, a.vy + b.vy);
    const ev = stepStones([a, b], 1 / 240);
    if (ev.length && pAtHit === null) p0 = pBefore;
    if (ev.length && pAtHit === null) {
      pAtHit = Math.hypot(a.vx + b.vx, a.vy + b.vy);   // vector momentum (offset hit turns some into vy)
      bMoved = speedOf(b) > 60;
      aDeflected = Math.abs(a.vy) > 8 || speedOf(a) < 430 * 0.75;
    }
  }
  check('struck stone moves away', bMoved, `target ended x=${b.x.toFixed(0)}`);
  check('hitting stone deflects/slows', aDeflected);
  check('momentum roughly conserved at impact', pAtHit !== null && Math.abs(pAtHit - p0) / p0 < 0.09,
    `${p0.toFixed(0)} -> ${pAtHit?.toFixed(0)}`);
  const gap = Math.hypot(a.x - b.x, a.y - b.y);
  const ax = a.x, bx = b.x;
  sim([a, b], 1.5);
  check('no overlap or jitter after collision', gap >= 33.9 && a.x === ax && b.x === bx,
    `gap=${gap.toFixed(1)}px`);
}
// 5. Takeout weight really removes a stone from the house.
{
  const a = makeStone('red', 1, HACK.x, HACK.y);
  const b = makeStone('yellow', 2, HOUSE.x, HOUSE.y);
  a.vx = speedForPower(0.8);
  sim([a, b], 10);
  check('takeout knocks target out of house',
    Math.hypot(b.x - HOUSE.x, b.y - HOUSE.y) > HOUSE.r, `target x=${b.x.toFixed(0)}`);
}
// 6. Scoring: closest team counts, blank end scores nothing.
{
  const { computeScore } = window.__curling;
  const mk = (team, x, y) => { const s = makeStone(team, Math.random() * 1e6, x, y); return s; };
  const r1 = computeScore([mk('red', HOUSE.x + 10, HOUSE.y), mk('red', HOUSE.x + 40, HOUSE.y),
    mk('yellow', HOUSE.x + 70, HOUSE.y)]);
  check('scoring counts stones inside best opponent', r1.team === 'red' && r1.points === 2);
  const r2 = computeScore([mk('red', 600, HOUSE.y), mk('yellow', 640, HOUSE.y)]);
  check('blank end when house is empty', r2.team === null && r2.points === 0);
}

// 6b. Motion details: friction curve, curl growth, sweep straightening.
check('friction bites harder at high speed (fast-then-slow slide)',
  frictionAt(600) > frictionAt(150) * 1.35,
  `${frictionAt(600).toFixed(0)} vs ${frictionAt(150).toFixed(0)} px/s^2`);
check('curl grows as the stone slows',
  Math.abs(curlAccel(1, 60)) > Math.abs(curlAccel(1, 420)) * 1.5,
  `${Math.abs(curlAccel(1, 60)).toFixed(1)} vs ${Math.abs(curlAccel(1, 420)).toFixed(1)} px/s^2`);
{
  const plain = throwSim(0.383, 0.8).s;
  const swept = throwSim(0.383, 0.8, true).s;
  check('sweeping straightens the line', Math.abs(swept.y - HACK.y) < Math.abs(plain.y - HACK.y),
    `dy swept ${(swept.y - HACK.y).toFixed(0)}px vs plain ${(plain.y - HACK.y).toFixed(0)}px`);
}
// 6c. Ice groove: a stone crossing a carved groove is guided along it
// (direction bends toward the groove, speed never rises), and the aim
// prediction that simulates grooves matches the real stop.
{
  const grooves = [];
  let px = 430, py = HOUSE.y;
  for (let i = 1; i <= 26; i++) {
    const t = i / 26;
    const x = 430 + t * 540, y = HOUSE.y + Math.sin(t * Math.PI) * 10 + t * 64;
    grooves.push({ x1: px, y1: py, x2: x, y2: y, team: 'red' });
    px = x; py = y;
  }
  const runGroove = gr => {
    const s = makeStone('red', 7, HACK.x, HACK.y);
    s.vx = speedForPower(0.383);
    let prev = speedOf(s), rose = false, rode = false;
    for (let t = 0; t < 16 && speedOf(s) > 0; t += 1 / 120) {
      stepStones([s], 1 / 120, -1, gr);
      if (speedOf(s) > prev + 0.5) rose = true;
      prev = speedOf(s);
      if (s.inGroove) rode = true;
    }
    return { s, rose, rode };
  };
  const plain = runGroove([]).s;
  const grooved = runGroove(grooves);
  check('groove guides stone toward groove line', grooved.rode && grooved.s.y > plain.y + 18,
    `stop y ${plain.y.toFixed(0)} -> ${grooved.s.y.toFixed(0)} (+${(grooved.s.y - plain.y).toFixed(0)}px)`);
  check('groove never adds speed (direction only)', !grooved.rose);
  const pred = predictStop(HACK.x, HACK.y, 0, speedForPower(0.383), 0, grooves);
  const err = Math.hypot(pred.stop.x - grooved.s.x, pred.stop.y - grooved.s.y);
  check('aim prediction includes groove (stop matches)', err < 6, `err=${err.toFixed(1)}px`);
}
// 7. Full match with messy play: max-power blasts, wild angles, sweep spam.
const api = window.__curling;
const waitFor = (fn, timeoutMs, label = '') => new Promise((resolve, reject) => {
  const t0 = Date.now();
  const iv = setInterval(() => {
    if (fn()) { clearInterval(iv); resolve(); }
    else if (Date.now() - t0 > timeoutMs) { clearInterval(iv); reject(new Error('timeout:' + label + ' phase=' + window.__curling.state.phase +
        ' stones=' + window.__curling.state.stones.map(st =>
          `${st.team[0]}${st.id}@${st.x.toFixed(0)},${st.y.toFixed(0)} v=${Math.hypot(st.vx, st.vy).toFixed(1)} act=${st.active}`).join(' '))); }
  }, 60);
});
async function playMatch() {
  // Drive the game logic directly in fixed steps: headless virtual time runs
  // timers far faster than animation frames, so wall-clock waits lie.
  const stepUntil = (fn, maxGameSec, label) => {
    for (let t = 0; t < maxGameSec; t += 0.25) {
      if (fn()) return;
      api.step(0.25);
    }
    if (!fn()) throw new Error('timeout:' + label + ' phase=' + api.state.phase +
      ' stones=' + api.state.stones.map(st =>
        `${st.team[0]}${st.id}@${st.x.toFixed(0)},${st.y.toFixed(0)} v=${Math.hypot(st.vx, st.vy).toFixed(1)} act=${st.active}`).join(' '));
  };
  api.startMatch();
  const throws = [
    [0.383, 0.5, 0], [1, -1, 0.3], [0.25, 0, -0.2], [0.8, 0.3, 0.05],
    [0.05, 0, 0], [0.5, -0.8, -0.44], [0.38, -0.45, 0.02], [0.9, 1, 0.44],
  ];
  let i = 0, guard = 0;
  const endScores = [];
  let lastPhase = '';
  while (api.state.phase !== 'matchEnd' && guard++ < 900) {
    if (api.state.phase === 'endScore' && lastPhase !== 'endScore') {
      endScores.push(`end${api.state.end}:${api.state.score.red}-${api.state.score.yellow}`);
    }
    lastPhase = api.state.phase;
    if (api.state.phase === 'aim' && api.state.turnTeam === 'red') {
      const [p, spin, ang] = throws[i++ % throws.length];
      api.throwStone(p, spin, ang);
      api.setSweep(i % 2 === 0);                    // sweep spam on alternate throws
      stepUntil(() => api.state.phase !== 'sliding', 30, 'slide');
      api.setSweep(false);
    } else {
      api.step(0.25);
    }
    if (guard % 40 === 0) await new Promise(r => setTimeout(r, 0));
  }
  check('full match completes without soft-lock', api.state.phase === 'matchEnd',
    `final red ${api.state.score.red} - ${api.state.score.yellow} yellow, ends=${api.state.endsTotal}`);
  check('ends were scored along the way', endScores.length >= 4, endScores.join(' '));
  check('match winner decided', api.state.score.red !== api.state.score.yellow);
  // 8. Hogged stone is really removed (weak throw, no contact).
  api.startMatch();
  stepUntil(() => api.state.phase === 'aim' && api.state.turnTeam === 'red', 30, 'red-aim');
  const before = api.state.stones.length;
  const weak = api.throwStone(0.04, 0, 0);
  stepUntil(() => api.state.phase !== 'sliding', 30, 'hog-slide');
  check('hogged stone removed from play', weak.active === false,
    `stones before=${before} banner="${api.state.banner?.title ?? ''}"`);
  // 9. Free guard zone: opening throws cannot remove an opponent guard.
  api.startMatch();
  check('restart resets score and stones',
    api.state.score.red === 0 && api.state.score.yellow === 0 && api.state.stones.length === 0);
  stepUntil(() => api.state.phase === 'aim' && api.state.turnTeam === 'red', 30, 'fgz-aim');
  const guardStone = makeStone('yellow', 4242, 800, HOUSE.y);
  guardStone.thrown = true;
  api.state.stones.push(guardStone);
  const hitter = api.throwStone(0.85, 0, 0);
  stepUntil(() => api.state.phase !== 'sliding', 30, 'fgz-slide');
  check('free guard zone restores guard, removes thrown stone',
    guardStone.active && Math.abs(guardStone.x - 800) < 1 && hitter.active === false,
    `guard x=${guardStone.x.toFixed(0)} active=${guardStone.active} hitter active=${hitter.active}`);
  // 10. Sweeping carves a groove; a fresh end clears it (fresh ice).
  api.startMatch();
  stepUntil(() => api.state.phase === 'aim' && api.state.turnTeam === 'red', 30, 'groove-aim');
  api.throwStone(0.383, 0.2, 0);
  api.setSweep(true);
  api.step(2.5);
  api.setSweep(false);
  check('sweeping carves an ice groove', api.state.grooves.length >= 5,
    `${api.state.grooves.length} groove segments carved`);
  api.startMatch();
  check('new end clears the groove', api.state.grooves.length === 0);
  // 11. Slow-motion recovers to full speed on its own (never soft-locks).
  api.state.slowmo = 1.2;
  api.step(0.1);
  const slowedScale = api.state.timeScale;
  api.step(3);
  check('slow-motion engages then recovers', slowedScale === 0.35 && api.state.timeScale === 1,
    `scale ${slowedScale} -> ${api.state.timeScale}`);
}
playMatch()
  .catch(err => check('full match completes without soft-lock', false, String(err)))
  .finally(() => {
    const passed = results.filter(r => r.startsWith('PASS')).length;
    const summary = `AUTOTEST ${passed}/${results.length} PASS`;
    document.title = summary;
    window.__curling.state.paused = true;   // freeze hint overwriting results
    document.getElementById('status').textContent = summary + '\n' + results.join('\n');
    window.__testResults = results;
  });
