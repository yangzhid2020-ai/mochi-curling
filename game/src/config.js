// Mochi Curling v2 "Groove" — rink geometry, physics constants, team colours.
// The sheet is drawn side-on from above: hack on the left, house on the right.
export const W = 1280;
export const H = 720;

// Sheet bounds match the ice band in the arena artwork (assets/ice.png is
// drawn full-screen; its ice surface spans roughly y 182..583 at 1280x720).
export const SHEET = { x: 20, y: 190, w: 1240, h: 388 };
export const CENTER_Y = SHEET.y + SHEET.h / 2;          // 384
export const HOUSE = { x: 1012, y: CENTER_Y, r: 116 };  // outer (12-foot) ring
export const RINGS = [116, 80, 44, 15];                 // blue, white, red, button
export const HACK = { x: 176, y: CENTER_Y };
export const HOG_X = 452;                               // stone must cross this line
export const TEE_X = HOUSE.x;
export const BACK_X = 1136;                             // beyond this a stone is out
export const STONE_R = 17;

export const ENDS = 4;              // ends per match (extra end if tied)
export const STONES_PER_END = 4;    // per team, alternating throws
export const FREE_GUARD_THROWS = 4; // opening throws where guards are protected

// Ice friction: a constant bite plus a speed-proportional drag, so a stone
// sheds speed quickly at first, then glides out slowly — the real slide curve.
// Sweeping warms the ice and cuts total friction, so the stone runs farther
// and straighter (it never adds speed).
export const FRICTION_BASE = 72;    // px/s^2
export const FRICTION_DRAG = 0.09;  // extra px/s^2 per px/s of speed
export const SWEEP_FACTOR = 0.72;   // friction multiplier while sweeping
export const frictionAt = (speed, sweeping = false) =>
  (FRICTION_BASE + FRICTION_DRAG * speed) * (sweeping ? SWEEP_FACTOR : 1);

// Curl: rotation bends the stone sideways, and the bend grows as it slows —
// a real stone curls most in the last metres. spin > 0 is clockwise seen
// from above and bends right of the travel line; spin < 0 bends left.
export const CURL_K = 5.6;
export const curlAccel = (spin, speed, sweeping = false) =>
  spin * CURL_K * (1 + 260 / (speed + 70)) * (sweeping ? 0.3 : 1);

export const RESTITUTION = 0.94;    // stone-on-stone bounciness
export const STOP_SPEED = 4;        // below this a stone is at rest

// Signature mechanic — the ICE GROOVE. Sweeping carves a glowing groove into
// the ice ahead of the stone; it lasts the whole end. Any later stone that
// slides across a groove is gently guided along it: the groove only bends
// the direction of travel (speed is preserved, never added), weakly at high
// speed and clearly as the stone slows — like a real track worn into the ice.
export const GROOVE_RADIUS = 34;    // px: how close to the groove line it bites
export const GROOVE_PULL = 24;      // px/s^2 peak lateral pull toward the line
export const GROOVE_ALIGN = 1.25;   // 1/s: heading alignment rate along groove
export const GROOVE_MIN_SPEED = 14; // below this the groove lets go (no creep)

export const speedForPower = p => 170 + 600 * p;              // charge 0..1 -> px/s
export const powerForSpeed = v => (v - 170) / 600;
// Exact stopping distance under the friction curve above.
export function distanceForSpeed(v, sweeping = false) {
  const a = FRICTION_BASE * (sweeping ? SWEEP_FACTOR : 1);
  const b = FRICTION_DRAG * (sweeping ? SWEEP_FACTOR : 1);
  return (v - (a / b) * Math.log((a + b * v) / a)) / b;
}
// Launch speed to travel `dist` and still be moving at `finalSpeed` there.
export function speedToReach(dist, finalSpeed = 0) {
  let lo = finalSpeed, hi = 900;
  for (let i = 0; i < 42; i++) {
    const mid = (lo + hi) / 2;
    if (distanceForSpeed(mid) - distanceForSpeed(finalSpeed) < dist) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

export const TEAMS = {
  red:    { name: 'RED',    label: 'YOU', color: '#d53f3f', dark: '#9e2b2b', light: '#ff8a7a' },
  yellow: { name: 'YELLOW', label: 'CPU', color: '#f2b705', dark: '#b97f02', light: '#ffd94d' },
};
export const otherTeam = t => (t === 'red' ? 'yellow' : 'red');
