// Stone physics: ice friction, rotation curl, sweeping and elastic collisions.
// Pure functions over plain stone objects so the autotest can drive them directly.
import { frictionAt, curlAccel, RESTITUTION, STOP_SPEED, STONE_R } from './config.js';

export function makeStone(team, id, x, y) {
  return {
    team, id, x, y, vx: 0, vy: 0, spin: 0, angle: 0, settle: 0,
    active: true, thrown: false, touched: false, fading: 0,
  };
}
export const speedOf = s => Math.hypot(s.vx, s.vy);
export const isMoving = s => s.active && speedOf(s) > STOP_SPEED;

// Advance every stone by dt. `sweepingId` is the stone being swept (less friction,
// straighter line). Returns collision events [{a, b, impact}] for sound/feedback.
export function stepStones(stones, dt, sweepingId = -1) {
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
export function predictStop(x, y, angle, speed, spin) {
  const s = makeStone('red', -99, x, y);
  s.vx = Math.cos(angle) * speed;
  s.vy = Math.sin(angle) * speed;
  s.spin = spin;
  const path = [{ x, y }];
  for (let t = 0; t < 14 && speedOf(s) > STOP_SPEED; t += 1 / 60) {
    stepStones([s], 1 / 60);
    if (path.length === 0 || Math.hypot(s.x - path[path.length - 1].x, s.y - path[path.length - 1].y) > 26) {
      path.push({ x: s.x, y: s.y });
    }
  }
  return { path, stop: { x: s.x, y: s.y } };
}
