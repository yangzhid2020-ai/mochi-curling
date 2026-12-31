// Stone physics: ice friction, rotation curl, sweeping and elastic collisions.
// Pure functions over plain stone objects so the autotest can drive them directly.
import {
  frictionAt, curlAccel, RESTITUTION, STOP_SPEED, STONE_R,
  GROOVE_RADIUS, GROOVE_PULL, GROOVE_ALIGN, GROOVE_MIN_SPEED,
} from './config.js';

export function makeStone(team, id, x, y) {
  return {
    team, id, x, y, vx: 0, vy: 0, spin: 0, angle: 0, settle: 0,
    active: true, thrown: false, touched: false, fading: 0,
  };
}
export const speedOf = s => Math.hypot(s.vx, s.vy);
export const isMoving = s => s.active && speedOf(s) > STOP_SPEED;

// Nearest point on a groove segment to (x, y): distance + unit direction.
function grooveField(grooves, x, y) {
  let best = null;
  for (const g of grooves) {
    const dx = g.x2 - g.x1, dy = g.y2 - g.y1;
    const len2 = dx * dx + dy * dy;
    if (len2 < 1) continue;
    const t = Math.max(0, Math.min(1, ((x - g.x1) * dx + (y - g.y1) * dy) / len2));
    const px = g.x1 + dx * t, py = g.y1 + dy * t;
    const d = Math.hypot(x - px, y - py);
    if (!best || d < best.d) {
      const len = Math.sqrt(len2);
      best = { d, px, py, ux: dx / len, uy: dy / len };
    }
  }
  return best;
}

// The groove bends a stone's heading toward the groove line and along it.
// Speed magnitude is restored afterwards: direction only, never acceleration.
// Bite fades with speed (fast stones shrug it off, slow stones ride it) and
// with distance from the line.
function applyGroove(s, grooves, h, sweeping = false) {
  const sp = speedOf(s);
  if (!grooves.length || sp < GROOVE_MIN_SPEED) return false;
  const f = grooveField(grooves, s.x, s.y);
  if (!f || f.d > GROOVE_RADIUS) return false;
  const speedFactor = Math.max(0.22, Math.min(1.5, 170 / (sp + 55)));
  const distFactor = 1 - f.d / GROOVE_RADIUS;
  // The stone being swept is carving the groove ahead of itself; it only
  // feels a weak guide so sweeping + curl stay in the player's hands.
  const bite = speedFactor * (0.35 + 0.65 * distFactor) * (sweeping ? 0.35 : 1);
  // 1) lateral pull toward the groove line
  if (f.d > 0.5) {
    const pull = GROOVE_PULL * bite * h;
    s.vx += ((f.px - s.x) / f.d) * pull;
    s.vy += ((f.py - s.y) / f.d) * pull;
  }
  // 2) heading alignment: rotate velocity toward the groove direction
  //    (whichever way along the groove the stone is already travelling)
  const sign = (s.vx * f.ux + s.vy * f.uy) >= 0 ? 1 : -1;
  const k = Math.min(1, GROOVE_ALIGN * bite * h);
  const spNow = speedOf(s);
  s.vx += (sign * f.ux * spNow - s.vx) * k;
  s.vy += (sign * f.uy * spNow - s.vy) * k;
  // 3) restore the exact pre-groove speed — direction change only
  const spAfter = speedOf(s);
  if (spAfter > 0.001) { s.vx *= sp / spAfter; s.vy *= sp / spAfter; }
  s.inGroove = true;
  return true;
}

// Advance every stone by dt. `sweepingId` is the stone being swept (less friction,
// straighter line). `grooves` are the ice grooves carved this end; any stone
// crossing one is guided along it. Returns collision events [{a, b, impact}].
export function stepStones(stones, dt, sweepingId = -1, grooves = []) {
  const events = [];
  const sub = Math.max(1, Math.ceil(dt / (1 / 240)));   // substep: no tunnelling
  const h = dt / sub;
  for (let n = 0; n < sub; n++) {
    for (const s of stones) {
      if (!s.active) continue;
      const sp = speedOf(s);
      if (sp <= 0) continue;
      const sweeping = s.id === sweepingId;
      // Curl: rotation bends the stone sideways, more strongly as it slows.
      // spin > 0 is clockwise from above and bends right of the travel line.
      if (s.spin !== 0 && sp > STOP_SPEED) {
        const curl = curlAccel(s.spin, sp, sweeping);
        s.vx += (-s.vy / sp) * curl * h;
        s.vy += (s.vx / sp) * curl * h;
      }
      s.inGroove = false;
      if (grooves.length) applyGroove(s, grooves, h, sweeping);
      const dec = frictionAt(sp, sweeping) * h;
      if (sp <= dec + STOP_SPEED * h) {
        s.vx = 0; s.vy = 0;                    // comes fully to rest…
        s.settle = s.spin * 1.4;               // …with a last settling turn
      }
      else { s.vx -= (s.vx / sp) * dec; s.vy -= (s.vy / sp) * dec; }
      s.x += s.vx * h;
      s.y += s.vy * h;
      s.angle += s.spin * sp * h * 0.012;
    }
    collide(stones, events);
  }
  return events;
}

// Equal-mass elastic collisions: exchange the normal velocity components
// (scaled by restitution), keep tangential parts, separate any overlap.
function collide(stones, events) {
  for (let i = 0; i < stones.length; i++) {
    const a = stones[i];
    if (!a.active) continue;
    for (let j = i + 1; j < stones.length; j++) {
      const b = stones[j];
      if (!b.active) continue;
      let dx = b.x - a.x, dy = b.y - a.y;
      let d = Math.hypot(dx, dy);
      const min = STONE_R * 2;
      if (d >= min) continue;
      if (d < 0.001) { dx = 1; dy = 0; d = 1; }
      const nx = dx / d, ny = dy / d;
      const overlap = (min - d) / 2 + 0.01;
      a.x -= nx * overlap; a.y -= ny * overlap;
      b.x += nx * overlap; b.y += ny * overlap;
      const van = a.vx * nx + a.vy * ny;
      const vbn = b.vx * nx + b.vy * ny;
      const rel = van - vbn;
      if (rel <= 0) continue;                       // already separating
      const impulse = rel * (1 + RESTITUTION) / 2;
      a.vx -= impulse * nx; a.vy -= impulse * ny;
      b.vx += impulse * nx; b.vy += impulse * ny;
      a.touched = b.touched = true;
      events.push({ a, b, impact: rel });
    }
  }
}

// Predict where a thrown stone stops (no collisions) for the aim guide.
// Grooves are simulated too, so the predicted stop matches the real slide
// when the stone rides a groove carved earlier in the end.
export function predictStop(x, y, angle, speed, spin, grooves = []) {
  const s = makeStone('red', -99, x, y);
  s.vx = Math.cos(angle) * speed;
  s.vy = Math.sin(angle) * speed;
  s.spin = spin;
  const path = [{ x, y }];
  for (let t = 0; t < 14 && speedOf(s) > STOP_SPEED; t += 1 / 60) {
    stepStones([s], 1 / 60, -1, grooves);
    if (path.length === 0 || Math.hypot(s.x - path[path.length - 1].x, s.y - path[path.length - 1].y) > 26) {
      path.push({ x: s.x, y: s.y });
    }
  }
  return { path, stop: { x: s.x, y: s.y } };
}
