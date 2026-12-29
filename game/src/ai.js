// Yellow CPU skip: draws to the button, guards a counting stone, and takes out
// the red shot stone when it matters. Aim compensates for curl; small errors
// keep it beatable.
import { HOUSE, HACK, STONE_R, speedToReach, powerForSpeed } from './config.js';

const gauss = (sd) => (Math.random() + Math.random() + Math.random() - 1.5) / 1.5 * sd * 1.7;
const distToButton = s => Math.hypot(s.x - HOUSE.x, s.y - HOUSE.y);
const inHouse = s => s.active && distToButton(s) < HOUSE.r + STONE_R;

// stones: all stones this end; stonesLeft: yellow stones including this throw.
export function planAiShot(stones, stonesLeft) {
  const reds = stones.filter(s => s.team === 'red' && inHouse(s))
    .sort((a, b) => distToButton(a) - distToButton(b));
  const yellows = stones.filter(s => s.team === 'yellow' && inHouse(s))
    .sort((a, b) => distToButton(a) - distToButton(b));
  const redShot = reds[0], yellowShot = yellows[0];
  const spin = (Math.random() < 0.5 ? -1 : 1) * (0.35 + Math.random() * 0.4);

  let target, finalSpeed = 0, label = 'DRAW';
  if (redShot && (!yellowShot || distToButton(redShot) < distToButton(yellowShot)) && stonesLeft <= 3) {
    target = { x: redShot.x, y: redShot.y };       // take out the counting red
    finalSpeed = 210;
    label = 'TAKEOUT';
  } else if (yellowShot && (!redShot || distToButton(yellowShot) < distToButton(redShot)) && stonesLeft > 1) {
    target = { x: HOUSE.x - 215, y: yellowShot.y + (yellowShot.y > HOUSE.y ? -26 : 26) };
    label = 'GUARD';
  } else {
    // Draw to the button, nudged to the emptier side of the house.
    const side = yellows.length && yellows[0].y > HOUSE.y ? -1 : 1;
    target = { x: HOUSE.x + gauss(16), y: HOUSE.y + side * (8 + Math.random() * 26) };
  }

  const dist = Math.hypot(target.x - HACK.x, target.y - HACK.y);
  // Curl bends the stone sideways ~45px at this spin; aim off to compensate.
  const curlOffset = spin * 52;
  const aimY = target.y - curlOffset;
  const angle = Math.atan2(aimY - HACK.y, target.x - HACK.x) + gauss(0.0055);
  const speed = speedToReach(dist, finalSpeed) * (1 + gauss(0.016));
  return {
    angle,
    power: Math.max(0.05, Math.min(1, powerForSpeed(speed))),
    spin,
    label,
  };
}
