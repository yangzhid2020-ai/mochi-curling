// Rendering: arena, ice sheet, house, toy-style players, stones, brush trail,
// scoreboard HUD, power/spin controls and overlays. Art assets load from
// game/assets/ when present; every sprite has a detailed drawn fallback.
import {
  W, H, SHEET, CENTER_Y, HOUSE, RINGS, HACK, HOG_X, BACK_X, STONE_R,
  TEAMS, speedForPower,
} from './config.js';
import { predictStop } from './physics.js';

const ASSET_PATHS = {
  ice: 'assets/ice.png',
  stoneRed: 'assets/stone-red.png',
  stoneYellow: 'assets/stone-yellow.png',
  playerThrow: 'assets/player-throw.png',
  playerSweep: 'assets/player-sweep.png',
  sweepStrip: 'assets/sweep-strip.png',       // 4 frames, yellow kit
  deliveryStrip: 'assets/delivery-strip.png', // 4 frames, red kit
  idleStrip: 'assets/idle-strip.png',         // 3 frames, red kit
};
const assets = {};
for (const [key, path] of Object.entries(ASSET_PATHS)) {
  const img = new Image();
  img.onload = () => { assets[key] = img; };
  img.src = path;
}

// The supplied player art is one red thrower and one yellow sweeper. Recolour
// the team jacket at runtime so both teams have both poses in their colours:
// yellow kit -> red, red kit -> yellow. Skin tones stay untouched because
// they never pass the saturated-kit thresholds below.
const recolorCache = {};
function recolored(img, mode) {
  const cacheKey = `${img.src}|${mode}`;
  if (recolorCache[cacheKey]) return recolorCache[cacheKey];
  const c = document.createElement('canvas');
  c.width = img.naturalWidth; c.height = img.naturalHeight;
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0);
  const data = g.getImageData(0, 0, c.width, c.height);
  const px = data.data;
  for (let i = 0; i < px.length; i += 4) {
    const r = px[i], gr = px[i + 1], b = px[i + 2];
    if (mode === 'toRed' && r > 150 && gr > 110 && b < 115 && gr > b + 45) {
      px[i + 1] = gr * 0.22;
    } else if (mode === 'toYellow' && r > 125 && gr < 115 && b < 115 && r > gr + 55) {
      px[i + 1] = r * 0.8;
    }
  }
  g.putImageData(data, 0, 0);
  recolorCache[cacheKey] = c;
  return c;
}
function playerArt(pose, teamKey) {
  if (pose === 'throw' && assets.playerThrow) {
    return teamKey === 'red' ? assets.playerThrow : recolored(assets.playerThrow, 'toYellow');
  }
  if ((pose === 'sweep' || pose === 'stand') && assets.playerSweep) {
    return teamKey === 'yellow' ? assets.playerSweep : recolored(assets.playerSweep, 'toRed');
  }
  return null;
}

// Sprite-strip animation: athletes are frame-animated, never static stickers.
// Each strip is equal cells (256x384) with feet on a shared baseline, so
// frames swap without jumping. Native kit colours: sweep=yellow,
// delivery/idle=red; the other team goes through the recolour above.
const STRIPS = {
  sweep: { key: 'sweepStrip', frames: 4, native: 'yellow', h: 152 },
  throw: { key: 'deliveryStrip', frames: 4, native: 'red', h: 192 },
  stand: { key: 'idleStrip', frames: 3, native: 'red', h: 124 },
};
function stripArt(pose, teamKey) {
  const strip = STRIPS[pose];
  const img = strip && assets[strip.key];
  if (!img) return null;
  const art = teamKey === strip.native ? img
    : recolored(img, strip.native === 'yellow' ? 'toRed' : 'toYellow');
  return { img: art, frames: strip.frames, h: strip.h };
}
function stripFrame(pose, t, opts) {
  if (pose === 'sweep') {
    // Scrub cycle: fast strokes while sweeping, slower escort shuffle.
    return Math.floor(t * (opts.sweeping ? 9 : 4.5)) % 4;
  }
  if (pose === 'throw') {
    if (opts.slide > 0) {
      // Delivery: slide-out -> release -> follow-through settle.
      const p = 1 - opts.slide;
      return p < 0.35 ? 1 : p < 0.72 ? 2 : 3;
    }
    // Aiming in the hack, deepening into the slide as power charges.
    return (opts.charge || 0) > 0.55 ? 1 : 0;
  }
  // Skip idle: stand -> lean in calling the line -> point, ping-ponged.
  return [0, 1, 2, 1][Math.floor(t * 1.7) % 4];
}

// Deterministic crowd + ice speckle so frames look identical between loads.
function seeded(seed) {
  let s = seed;
  return () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
}
const crowd = [];
{
  const rnd = seeded(12345);
  const coats = ['#e8b4b8', '#a8c8e8', '#f2d492', '#b5d9b0', '#d9c2e8', '#f4f1ea', '#e88f7a', '#7ab5c9'];
  for (let i = 0; i < 520; i++) {
    const top = rnd() < 0.72;
    crowd.push({
      x: 20 + rnd() * (W - 40),
      y: top ? 8 + rnd() * 96 : 668 + rnd() * 42,
      r: 4.5 + rnd() * 3.5,
      coat: coats[(rnd() * coats.length) | 0],
      skin: ['#ffd9b3', '#f2c094', '#c98d64', '#8a5a3b'][(rnd() * 4) | 0],
      bob: rnd() * 6.28,
    });
  }
}
let iceCanvas = null;
function drawnIce() {
  if (iceCanvas) return iceCanvas;
  iceCanvas = document.createElement('canvas');
  iceCanvas.width = SHEET.w; iceCanvas.height = SHEET.h;
  const c = iceCanvas.getContext('2d');
  const grad = c.createLinearGradient(0, 0, SHEET.w, 0);
  grad.addColorStop(0, '#cfe7f4'); grad.addColorStop(0.55, '#e2f1f9'); grad.addColorStop(1, '#d4eaf6');
  c.fillStyle = grad; c.fillRect(0, 0, SHEET.w, SHEET.h);
  const rnd = seeded(777);
  for (let i = 0; i < 5200; i++) {
    c.fillStyle = rnd() < 0.5 ? 'rgba(255,255,255,.5)' : 'rgba(150,190,220,.35)';
    c.fillRect(rnd() * SHEET.w, rnd() * SHEET.h, 2, 2);
  }
  c.strokeStyle = 'rgba(255,255,255,.45)'; c.lineWidth = 1;
  for (let i = 0; i < 70; i++) {
    const x = rnd() * SHEET.w, y = rnd() * SHEET.h, a = (rnd() - 0.5) * 0.7, l = 30 + rnd() * 130;
    c.beginPath(); c.moveTo(x, y); c.lineTo(x + l * Math.cos(a), y + l * Math.sin(a)); c.stroke();
  }
  return iceCanvas;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function panel(ctx, x, y, w, h, fill = 'rgba(13,32,54,.88)') {
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = 14; ctx.shadowOffsetY = 4;
  roundRect(ctx, x, y, w, h, 16); ctx.fillStyle = fill; ctx.fill();
  ctx.restore();
  roundRect(ctx, x, y, w, h, 16);
  ctx.strokeStyle = 'rgba(255,255,255,.25)'; ctx.lineWidth = 1.5; ctx.stroke();
}
function text(ctx, str, x, y, size, color = '#fff', align = 'left', weight = 800) {
  ctx.fillStyle = color;
  ctx.font = `${weight} ${size}px "Trebuchet MS", system-ui, sans-serif`;
  ctx.textAlign = align; ctx.textBaseline = 'middle';
  ctx.fillText(str, x, y);
}

function drawArena(ctx, t) {
  if (assets.ice) {                                // full arena artwork
    ctx.drawImage(assets.ice, 0, 0, W, H);
    return;
  }
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, '#1b3a5f'); grad.addColorStop(0.5, '#274b73'); grad.addColorStop(1, '#16283f');
  ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);
  for (const p of crowd) {                       // toy crowd in the stands
    const bob = Math.sin(t * 2 + p.bob) * 1.6;
    ctx.beginPath(); ctx.arc(p.x, p.y + bob, p.r, 0, 7); ctx.fillStyle = p.coat; ctx.fill();
    ctx.beginPath(); ctx.arc(p.x, p.y - p.r * 0.85 + bob, p.r * 0.62, 0, 7); ctx.fillStyle = p.skin; ctx.fill();
  }
  // rink boards with sponsor boards, like a real curling hall
  ctx.fillStyle = '#f4f7fa'; ctx.fillRect(SHEET.x - 14, SHEET.y - 16, SHEET.w + 28, 14);
  ctx.fillRect(SHEET.x - 14, SHEET.y + SHEET.h + 2, SHEET.w + 28, 14);
  const boards = ['MOCHI CUP', 'SWEEP!', 'ICE & STONE', 'HURRY HARD', 'MOCHI CUP', 'DRAW TO THE BUTTON'];
  boards.forEach((b, i) => {
    const x = SHEET.x + 30 + i * 196;
    text(ctx, b, x, SHEET.y - 9, 11, i % 2 ? '#2b6cb0' : '#d53f3f', 'left', 900);
    text(ctx, b, x, SHEET.y + SHEET.h + 9, 11, i % 2 ? '#d53f3f' : '#2b6cb0', 'left', 900);
  });
}

function drawSheet(ctx) {
  if (!assets.ice) {
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,.4)'; ctx.shadowBlur = 22; ctx.shadowOffsetY = 8;
    ctx.fillStyle = '#dceef7'; ctx.fillRect(SHEET.x, SHEET.y, SHEET.w, SHEET.h);
    ctx.restore();
    ctx.drawImage(drawnIce(), SHEET.x, SHEET.y, SHEET.w, SHEET.h);
  }
  // With the arena artwork the ice is already painted full-screen and has no
  // house of its own, so only the markings below are drawn over it.
  ctx.strokeStyle = '#8fc3dd'; ctx.lineWidth = 3;
  ctx.strokeRect(SHEET.x, SHEET.y, SHEET.w, SHEET.h);
  // centre line, hog line, tee line, back line
  ctx.strokeStyle = 'rgba(43,108,176,.55)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(SHEET.x, CENTER_Y); ctx.lineTo(SHEET.x + SHEET.w, CENTER_Y); ctx.stroke();
  ctx.fillStyle = 'rgba(213,63,63,.75)'; ctx.fillRect(HOG_X - 3, SHEET.y, 6, SHEET.h);
  text(ctx, 'HOG LINE', HOG_X, SHEET.y + 16, 11, 'rgba(158,43,43,.9)', 'center', 900);
  ctx.strokeStyle = 'rgba(43,108,176,.5)';
  ctx.beginPath(); ctx.moveTo(HOUSE.x, SHEET.y); ctx.lineTo(HOUSE.x, SHEET.y + SHEET.h); ctx.stroke();
  ctx.fillStyle = 'rgba(43,108,176,.65)'; ctx.fillRect(BACK_X - 2, SHEET.y, 4, SHEET.h);
  text(ctx, 'BACK LINE', BACK_X, SHEET.y + SHEET.h - 14, 11, 'rgba(43,108,176,.9)', 'center', 900);
  // hack (starting footholds)
  ctx.fillStyle = '#33475e';
  roundRect(ctx, HACK.x - 26, HACK.y - 30, 34, 12, 5); ctx.fill();
  roundRect(ctx, HACK.x - 26, HACK.y + 18, 34, 12, 5); ctx.fill();
  drawHouse(ctx, HOUSE.x, HOUSE.y, 1);
}

function drawHouse(ctx, cx, cy, s) {
  const cols = ['#2b6cb0', '#ffffff', '#d53f3f', '#ffffff'];
  RINGS.forEach((r, i) => {
    ctx.beginPath(); ctx.arc(cx, cy, r * s, 0, 7);
    ctx.fillStyle = cols[i]; ctx.fill();
    ctx.strokeStyle = 'rgba(30,60,90,.35)'; ctx.lineWidth = 1.5; ctx.stroke();
  });
  ctx.beginPath(); ctx.arc(cx, cy, 4 * s, 0, 7); ctx.fillStyle = '#2b6cb0'; ctx.fill();
}

function drawTrail(ctx, trail) {
  for (const p of trail) {
    ctx.beginPath();
    ctx.ellipse(p.x, p.y, 19, 8.5, 0, 0, 7);
    ctx.fillStyle = `rgba(255,255,255,${0.38 * p.a})`;
    ctx.fill();
  }
}

function drawStone(ctx, s) {
  const alpha = s.fading > 0 ? Math.max(0, 1 - s.fading) : 1;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.beginPath(); ctx.ellipse(s.x + 3, s.y + 6, STONE_R, STONE_R * 0.82, 0, 0, 7);
  ctx.fillStyle = 'rgba(30,60,90,.28)'; ctx.fill();
  const img = s.team === 'red' ? assets.stoneRed : assets.stoneYellow;
  if (img) {
    // Trimmed stone art is wider than tall (3/4 view); keep its aspect so the
    // granite body is never squashed, centred on the physics circle.
    const w = (STONE_R + 3) * 2;
    const h = w * img.naturalHeight / img.naturalWidth;
    ctx.save();
    ctx.translate(s.x, s.y); ctx.rotate(s.angle * 0.35);
    ctx.drawImage(img, -w / 2, -h / 2 - 2, w, h);
    ctx.restore();
  } else {
    const team = TEAMS[s.team];
    const body = ctx.createRadialGradient(s.x - 6, s.y - 7, 3, s.x, s.y, STONE_R + 2);
    body.addColorStop(0, '#c3ccd6'); body.addColorStop(0.7, '#8d99a6'); body.addColorStop(1, '#5f6b78');
    ctx.beginPath(); ctx.arc(s.x, s.y, STONE_R, 0, 7); ctx.fillStyle = body; ctx.fill();
    ctx.strokeStyle = '#46525f'; ctx.lineWidth = 1.6; ctx.stroke();
    const rnd = seeded(s.id * 131 + 17);          // granite speckle, fixed per stone
    for (let i = 0; i < 46; i++) {
      const a = rnd() * 6.28, rr = Math.sqrt(rnd()) * (STONE_R - 3);
      ctx.fillStyle = rnd() < 0.5 ? 'rgba(50,60,72,.55)' : 'rgba(240,246,250,.6)';
      ctx.fillRect(s.x + rr * Math.cos(a), s.y + rr * Math.sin(a), 1.8, 1.8);
    }
    ctx.beginPath(); ctx.arc(s.x, s.y, 10.5, 0, 7); ctx.fillStyle = team.color; ctx.fill();
    ctx.strokeStyle = team.dark; ctx.lineWidth = 1.6; ctx.stroke();
    ctx.save();                                    // handle turns with the rotation
    ctx.translate(s.x, s.y); ctx.rotate(s.angle);
    ctx.fillStyle = '#3c4654';
    roundRect(ctx, -11, -4, 22, 8, 4); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.35)'; ctx.fillRect(-11, -4, 22, 2.6);
    ctx.restore();
    ctx.beginPath(); ctx.ellipse(s.x - 6, s.y - 8, 6, 3.4, -0.6, 0, 7);
    ctx.fillStyle = 'rgba(255,255,255,.5)'; ctx.fill();
  }
  ctx.restore();
}

// Cute toy player: big head, beanie, scarf, team jacket. Pose: throw | sweep | stand.
// Athletes are never static stickers: every pose is procedurally animated
// (scrub sway, delivery glide, breathing idle) and bound to game state via
// opts: charge (aim power), slide (delivery follow-through 1->0), sweeping.
function drawCharacter(ctx, x, y, teamKey, pose, t, flip = 1, scale = 1, opts = {}) {
  const team = TEAMS[teamKey];
  const strip = stripArt(pose, teamKey);
  const img = strip ? null : playerArt(pose, teamKey);
  // --- procedural animation, all pivoting at the feet (local y=36) ---
  let swayX = 0, bobY = 0, lean = 0, squashX = 1, squashY = 1;
  if (pose === 'sweep') {
    // Scrubbing: broom strokes side to side across the stone's path, body
    // rocking with each stroke, feet shuffling to keep up with the stone.
    // Full speed while actually sweeping, gentler while just escorting.
    const inten = opts.sweeping ? 1 : 0.45;
    const ph = t * (opts.sweeping ? 19 : 10);
    swayX = Math.sin(ph + 1.1) * 6.5 * inten;
    bobY = Math.sin(ph) * 4.2 * inten - Math.abs(Math.sin(t * 9)) * 3;
    lean = 0.05 + Math.sin(ph) * 0.08 * inten;
    squashY = 1 + Math.sin(ph * 2) * 0.028 * inten;
    squashX = 1 - Math.sin(ph * 2) * 0.02 * inten;
  } else if (pose === 'throw' && opts.slide > 0) {
    // Delivery slide-out: stretched forward glide after release, settling
    // back upright as the follow-through (opts.slide 1->0) decays.
    const s = opts.slide;
    lean = 0.11 * s + Math.sin(t * 7) * 0.015 * s;
    bobY = -Math.abs(Math.sin(t * 7)) * 2.8 * s;
    swayX = Math.sin(t * 7) * 2 * s;
    squashY = 1 + 0.035 * s;
  } else if (pose === 'throw') {
    // Aiming: rocking in the hack, crouching deeper as power charges.
    const charge = opts.charge || 0;
    lean = 0.02 + Math.sin(t * 1.8) * 0.022 + charge * 0.09;
    swayX = Math.sin(t * 1.8) * 2.4 + charge * 7;
    bobY = Math.sin(t * 2.2) * 1.3 + charge * 4;
    squashY = 1 - charge * 0.07 + Math.sin(t * 2.2) * 0.012;
    squashX = 1 + charge * 0.03;
  } else {
    // Skip idle by the house: breathing, weight shifting foot to foot, and
    // a periodic lean toward the house as if calling the line.
    const call = Math.pow(Math.max(0, Math.sin(t * 0.85)), 3);
    lean = Math.sin(t * 1.3) * 0.03 + call * 0.075;
    swayX = Math.sin(t * 1.3) * 3.2 + call * 4.5;
    bobY = Math.sin(t * 1.9) * 1.5;
    squashY = 1 + Math.sin(t * 1.9) * 0.02;
  }
  if (strip) {
    // Frame animation carries the pose; keep a damped share of the
    // procedural sway/bob so movement still binds to game state.
    swayX *= 0.45; bobY *= 0.5; lean *= 0.5;
    squashX = 1 + (squashX - 1) * 0.5; squashY = 1 + (squashY - 1) * 0.5;
  }
  ctx.save();
  ctx.translate(x, y); ctx.scale(flip * scale, scale);
  ctx.beginPath();
  ctx.ellipse(swayX * 0.5, 34, 26 * (1 - bobY * 0.012), 7, 0, 0, 7);
  ctx.fillStyle = 'rgba(30,60,90,.25)'; ctx.fill();
  if (strip) {
    // One cell of the strip, true aspect, feet anchored at y+36 (the cell
    // baseline sits at 760/768 of its height, a hair above the cell edge).
    const cellW = strip.img.width / strip.frames;
    const cellH = strip.img.height;
    const h = strip.h;
    const w = h * cellW / cellH;
    const frame = stripFrame(pose, t, opts);
    ctx.translate(swayX, bobY);
    ctx.translate(0, 36); ctx.rotate(lean); ctx.scale(squashX, squashY); ctx.translate(0, -36);
    ctx.drawImage(strip.img, frame * cellW, 0, cellW, cellH, -w / 2, 36 - h, w, h);
    ctx.restore();
    return;
  }
  if (img) {
    // Trimmed art, true aspect, feet anchored at y+36. The thrower leans
    // right with her own stone at the frame edge; the sweeper's broom head
    // sits bottom-right, ahead of the sliding stone.
    const h = pose === 'throw' ? 128 : pose === 'stand' ? 118 : 124;
    const w = h * img.width / img.height;
    ctx.translate(swayX, bobY);
    ctx.translate(0, 36); ctx.rotate(lean); ctx.scale(squashX, squashY); ctx.translate(0, -36);
    ctx.drawImage(img, -w / 2, 36 - h, w, h);
    ctx.restore();
    return;
  }
  ctx.translate(swayX, bobY);
  ctx.translate(0, 36); ctx.rotate(lean); ctx.scale(squashX, squashY); ctx.translate(0, -36);
  const sweepSwing = pose === 'sweep' ? Math.sin(t * 17) * 0.5 : 0;
  const crouch = pose === 'throw' ? 12 : 0;
  // legs + shoes
  ctx.strokeStyle = '#2c3e5c'; ctx.lineWidth = 11; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(-4, 8 + crouch * 0.4); ctx.lineTo(pose === 'throw' ? -24 : -12, 32); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(6, 8 + crouch * 0.4); ctx.lineTo(pose === 'throw' ? 22 : 14, 32); ctx.stroke();
  ctx.fillStyle = '#2b2b33';
  ctx.beginPath(); ctx.ellipse(pose === 'throw' ? -26 : -14, 35, 10, 4.6, 0, 0, 7); ctx.fill();
  ctx.beginPath(); ctx.ellipse(pose === 'throw' ? 26 : 18, 35, 10, 4.6, 0, 0, 7); ctx.fill();
  // jacket body
  ctx.save(); ctx.translate(0, crouch); ctx.rotate(pose === 'throw' ? 0.32 : pose === 'sweep' ? 0.18 : 0);
  roundRect(ctx, -17, -26, 36, 42, 13); ctx.fillStyle = team.color; ctx.fill();
  ctx.fillStyle = team.dark; ctx.fillRect(-17, 6, 36, 6);
  ctx.fillStyle = '#fff'; ctx.fillRect(-2.4, -26, 4.8, 42);
  // arms
  ctx.strokeStyle = team.color; ctx.lineWidth = 10;
  if (pose === 'throw') {
    ctx.beginPath(); ctx.moveTo(12, -14); ctx.lineTo(38, 12); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-12, -14); ctx.lineTo(-30, 6); ctx.stroke();
  } else if (pose === 'sweep') {
    ctx.beginPath(); ctx.moveTo(12, -14); ctx.lineTo(30 + sweepSwing * 12, 8); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-8, -12); ctx.lineTo(16 + sweepSwing * 12, 14); ctx.stroke();
  } else {
    ctx.beginPath(); ctx.moveTo(14, -14); ctx.lineTo(22, 10); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-14, -14); ctx.lineTo(-22, 10); ctx.stroke();
  }
  ctx.restore();
  if (pose === 'sweep') {                          // broom, scrubbing the ice
    const bx = 34 + sweepSwing * 15;
    ctx.strokeStyle = '#96683a'; ctx.lineWidth = 5;
    ctx.beginPath(); ctx.moveTo(14 + sweepSwing * 8, -2); ctx.lineTo(bx, 32); ctx.stroke();
    ctx.fillStyle = '#f2b705';
    roundRect(ctx, bx - 15, 30, 32, 9, 4); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.85)';
    for (let i = 0; i < 5; i++) {
      const px = bx - 14 + i * 7 + Math.sin(t * 23 + i * 2) * 3;
      ctx.beginPath(); ctx.arc(px, 27 - Math.abs(Math.sin(t * 19 + i)) * 6, 2.2, 0, 7); ctx.fill();
    }
  }
  // head, beanie, scarf, face
  const hy = -44 + crouch * 0.8;
  ctx.beginPath(); ctx.arc(2, hy, 19, 0, 7); ctx.fillStyle = '#ffcdab'; ctx.fill();
  ctx.beginPath(); ctx.arc(2, hy - 3, 20, Math.PI, 0); ctx.fillStyle = team.color; ctx.fill();
  roundRect(ctx, -19, hy - 9, 42, 9, 4.5); ctx.fillStyle = team.dark; ctx.fill();
  ctx.beginPath(); ctx.arc(2, hy - 25, 6.5, 0, 7); ctx.fillStyle = '#fff'; ctx.fill();
  ctx.beginPath(); ctx.arc(11, hy + 3, 2.6, 0, 7); ctx.fillStyle = '#28242a'; ctx.fill();
  ctx.beginPath(); ctx.arc(16, hy + 9, 4.6, 0, 7); ctx.fillStyle = 'rgba(255,150,140,.65)'; ctx.fill();
  ctx.strokeStyle = '#96504a'; ctx.lineWidth = 2.2;
  ctx.beginPath(); ctx.arc(9, hy + 8, 6, 0.25, 1.5); ctx.stroke();
  roundRect(ctx, -15, hy + 15, 36, 9, 4.5); ctx.fillStyle = '#ffd94d'; ctx.fill();
  roundRect(ctx, 8, hy + 22, 9, 20, 4); ctx.fillStyle = '#f2b705'; ctx.fill();
  ctx.restore();
}

function drawAimGuide(ctx, state) {
  const { aim } = state;
  const power = aim.charging ? aim.power : 0.383;   // ghost = draw weight
  const { path, stop } = predictStop(HACK.x, HACK.y, aim.angle, speedForPower(power), aim.spin);
  ctx.save();
  ctx.setLineDash([2, 13]);
  ctx.lineCap = 'round';
  ctx.strokeStyle = aim.charging ? 'rgba(213,63,63,.95)' : 'rgba(43,108,176,.75)';
  ctx.lineWidth = 5;
  ctx.beginPath();
  path.forEach((p, i) => i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y));
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.beginPath(); ctx.arc(stop.x, stop.y, STONE_R, 0, 7);
  ctx.strokeStyle = aim.charging ? '#d53f3f' : 'rgba(43,108,176,.8)';
  ctx.lineWidth = 2.6; ctx.stroke();
  ctx.beginPath(); ctx.arc(stop.x, stop.y, 3.4, 0, 7);
  ctx.fillStyle = aim.charging ? '#d53f3f' : '#2b6cb0'; ctx.fill();
  ctx.restore();
}

function drawHammer(ctx, x, y, s = 1) {
  ctx.save(); ctx.translate(x, y); ctx.scale(s, s); ctx.rotate(-0.5);
  ctx.fillStyle = '#96683a'; ctx.fillRect(-2.4, -2, 4.8, 17);
  ctx.fillStyle = '#5f6b78'; roundRect(ctx, -10, -11, 20, 10, 3); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,.4)'; ctx.fillRect(-10, -11, 20, 3);
  ctx.restore();
}

function drawScoreboard(ctx, state) {
  panel(ctx, 298, 12, 684, 104);
  text(ctx, 'MOCHI CURLING CUP', W / 2, 34, 21, '#ffd94d', 'center', 900);
  for (const [key, cx] of [['red', 445], ['yellow', 835]]) {
    const team = TEAMS[key];
    ctx.beginPath(); ctx.arc(cx - 92, 76, 15, 0, 7); ctx.fillStyle = team.color; ctx.fill();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 2.4; ctx.stroke();
    text(ctx, `${team.name} ${team.label}`, cx - 68, 76, 19, '#fff', 'left', 900);
    text(ctx, String(state.score[key]), key === 'red' ? cx + 74 : cx + 94, 74, 38, '#fff', 'center', 900);
    if (state.hammer === key) {
      const hx = key === 'red' ? cx - 118 : cx + 118;
      drawHammer(ctx, hx, 70, 1.15);
      text(ctx, 'HAMMER', hx, 96, 10, '#ffd94d', 'center', 900);
    }
    // stones remaining this end
    const left = 4 - state.thrown[key];
    for (let i = 0; i < 4; i++) {
      ctx.beginPath(); ctx.arc(cx - 66 + i * 21, 100, 6.4, 0, 7);
      ctx.fillStyle = i < left ? team.color : 'rgba(255,255,255,.18)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,.6)'; ctx.lineWidth = 1.2; ctx.stroke();
    }
  }
  text(ctx, `END ${state.end} / ${state.endsTotal}`, W / 2, 66, 17, '#a8c8e8', 'center', 900);
  const turnLabel = state.phase === 'matchEnd' ? 'FINAL'
    : state.phase === 'sliding' ? (state.turnTeam === 'red' ? 'RED SLIDING…' : 'YELLOW SLIDING…')
    : state.turnTeam === 'red' ? 'YOUR THROW' : 'CPU THROW';
  text(ctx, turnLabel, W / 2, 92, 14, state.turnTeam === 'red' ? '#ff8a7a' : '#ffd94d', 'center', 900);
  // mute button
  panel(ctx, W - 66, 14, 52, 44, 'rgba(13,32,54,.8)');
  text(ctx, state.muted ? 'MUTE' : 'SOUND', W - 40, 36, 12, state.muted ? '#8aa4bd' : '#fff', 'center', 900);
}

function drawControls(ctx, state) {
  // power bar with weight zones (guard / draw / takeout)
  const x = 356, y = 676, w = 470, h = 20;
  panel(ctx, x - 16, y - 30, w + 32, 58, 'rgba(13,32,54,.82)');
  text(ctx, 'WEIGHT', x, y - 15, 12, '#a8c8e8', 'left', 900);
  const zones = [[0.25, 'GUARD'], [0.383, 'DRAW'], [0.58, 'HIT'], [0.8, 'TAKEOUT']];
  for (const [p, label] of zones) {
    const zx = x + p * w;
    ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(zx, y - 3); ctx.lineTo(zx, y + h + 3); ctx.stroke();
    text(ctx, label, zx, y - 15, 10.5, '#dbe9f5', 'center', 800);
  }
  roundRect(ctx, x, y, w, h, 10); ctx.fillStyle = '#22384f'; ctx.fill();
  const power = state.aim.charging ? state.aim.power : 0;
  if (power > 0) {
    const grad = ctx.createLinearGradient(x, 0, x + w, 0);
    grad.addColorStop(0, '#7ac74f'); grad.addColorStop(0.55, '#f6c945'); grad.addColorStop(1, '#d53f3f');
    roundRect(ctx, x, y, Math.max(20, w * power), h, 10); ctx.fillStyle = grad; ctx.fill();
  }
  // spin dial
  const sx = 896, sy = 686;
  panel(ctx, sx - 16, sy - 40, 196, 58, 'rgba(13,32,54,.82)');
  text(ctx, 'CURL  A / D', sx, sy - 25, 12, '#a8c8e8', 'left', 900);
  roundRect(ctx, sx, sy - 12, 164, 12, 6); ctx.fillStyle = '#22384f'; ctx.fill();
  ctx.fillStyle = '#fff'; ctx.fillRect(sx + 81, sy - 14, 2, 16);
  const spinX = sx + 82 + state.aim.spin * 74;
  ctx.beginPath(); ctx.arc(spinX, sy - 6, 10, 0, 7);
  ctx.fillStyle = state.aim.spin === 0 ? '#8aa4bd' : '#f6c945'; ctx.fill();
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke();
  text(ctx, state.aim.spin < -0.05 ? '◀ curls left' : state.aim.spin > 0.05 ? 'curls right ▶' : 'straight',
    sx + 82, sy + 12, 12, '#dbe9f5', 'center', 800);
  // hint panel, bottom-left clear of the boards
  panel(ctx, 52, 664, 272, 46, 'rgba(13,32,54,.82)');
  const words = state.hint.split(' ');
  let line1 = '', line2 = '';
  for (const wd of words) { if ((line1 + ' ' + wd).length <= 34) line1 = (line1 + ' ' + wd).trim(); else line2 = (line2 + ' ' + wd).trim(); }
  text(ctx, line1, 66, line2 ? 680 : 687, 13.5, '#dbe9f5', 'left', 700);
  if (line2) text(ctx, line2, 66, 698, 13.5, '#dbe9f5', 'left', 700);
}

function drawHouseZoom(ctx, state) {
  const cx = 158, cy = 548, r = 84;
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, r + 8, 0, 7);
  ctx.fillStyle = 'rgba(13,32,54,.85)'; ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = 2; ctx.stroke();
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, 7); ctx.clip();
  ctx.fillStyle = '#dceef7'; ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
  const k = r / (HOUSE.r + 46);
  drawHouse(ctx, cx, cy, k);
  for (const s of state.stones) {
    if (!s.active) continue;
    const zx = cx + (s.x - HOUSE.x) * k, zy = cy + (s.y - HOUSE.y) * k;
    if (Math.hypot(zx - cx, zy - cy) > r + 12) continue;
    ctx.beginPath(); ctx.arc(zx, zy, STONE_R * k, 0, 7);
    ctx.fillStyle = '#8d99a6'; ctx.fill();
    ctx.beginPath(); ctx.arc(zx, zy, STONE_R * k * 0.58, 0, 7);
    ctx.fillStyle = TEAMS[s.team].color; ctx.fill();
  }
  ctx.restore();
  text(ctx, 'HOUSE CAM', cx, cy - r - 20, 12, '#a8c8e8', 'center', 900);
}

function drawOverlay(ctx, state) {
  if (state.banner) {
    panel(ctx, W / 2 - 300, 126, 600, state.banner.sub ? 92 : 68);
    text(ctx, state.banner.title, W / 2, state.banner.sub ? 158 : 160, 34, '#fff', 'center', 900);
    if (state.banner.sub) text(ctx, state.banner.sub, W / 2, 194, 18, '#ffd94d', 'center', 800);
  }
  if (state.phase === 'title') {
    panel(ctx, 64, 156, 452, 322, 'rgba(13,32,54,.92)');
    text(ctx, 'MOCHI', 96, 204, 52, '#fff', 'left', 900);
    text(ctx, 'CURLING', 96, 254, 52, '#ffd94d', 'left', 900);
    text(ctx, 'Red (you) vs Yellow (CPU) · 4 ends', 96, 296, 17, '#dbe9f5', 'left', 700);
    const lines = [
      'Mouse — aim the throw',
      'Hold mouse / Space — charge, release to throw',
      'A / D — set the curl (rotation)',
      'Hold Space while sliding — sweep to go farther',
      'Closest to the button scores. Hammer throws last.',
    ];
    lines.forEach((l, i) => text(ctx, l, 96, 330 + i * 26, 15, '#c9dcee', 'left', 600));
    const pulse = 0.75 + Math.sin(state.time * 4) * 0.25;
    ctx.save(); ctx.globalAlpha = pulse;
    roundRect(ctx, 96, 492 - 44, 250, 0, 0); ctx.restore();
    text(ctx, '▶  CLICK OR PRESS ENTER TO PLAY', 96, 462, 18, '#7ac74f', 'left', 900);
  }
  if (state.phase === 'matchEnd') {
    panel(ctx, 238, 196, 620, 300, 'rgba(13,32,54,.94)');
    const won = state.score.red > state.score.yellow;
    text(ctx, won ? '🏆 YOU WIN THE CUP!' : 'YELLOW TAKES THE CUP', 548, 262, 40, won ? '#ffd94d' : '#fff', 'center', 900);
    text(ctx, `RED ${state.score.red}  —  ${state.score.yellow} YELLOW`, 548, 322, 34, '#fff', 'center', 900);
    text(ctx, won ? 'Draws on the button, takeouts on time. Champion sweeping!'
      : 'So close — sweep harder and steal the hammer back.',
      548, 368, 17, '#dbe9f5', 'center', 700);
    text(ctx, 'CLICK OR PRESS ENTER FOR A REMATCH', 548, 432, 18, '#7ac74f', 'center', 900);
  }
  if (state.paused) {
    ctx.fillStyle = 'rgba(10,22,38,.55)'; ctx.fillRect(0, 0, W, H);
    panel(ctx, W / 2 - 190, 290, 380, 130);
    text(ctx, 'PAUSED', W / 2, 338, 36, '#fff', 'center', 900);
    text(ctx, 'Press P to resume · R to restart', W / 2, 382, 16, '#dbe9f5', 'center', 700);
  }
}

export function drawGame(ctx, state) {
  drawArena(ctx, state.time);
  drawSheet(ctx);
  drawTrail(ctx, state.trail);
  if (state.phase === 'aim' && state.turnTeam === 'red') drawAimGuide(ctx, state);
  // waiting stones rack beside the hack
  for (const key of ['red', 'yellow']) {
    const left = 4 - state.thrown[key] - (state.turnTeam === key && state.phase === 'aim' ? 1 : 0);
    for (let i = 0; i < Math.max(0, left); i++) {
      drawStone(ctx, {
        team: key, id: 50 + i + (key === 'yellow' ? 10 : 0), angle: 0, fading: 0, active: true,
        x: key === 'red' ? 92 : 140, y: 196 + i * 42,
      });
    }
  }
  const sorted = [...state.stones].sort((a, b) => a.y - b.y);
  for (const s of sorted) if (s.active || s.fading > 0) drawStone(ctx, s);
  // gold pulse on the stones currently counting in the house
  const inHouse = state.stones.filter(s => s.active &&
    Math.hypot(s.x - HOUSE.x, s.y - HOUSE.y) < HOUSE.r + STONE_R)
    .sort((a, b) => Math.hypot(a.x - HOUSE.x, a.y - HOUSE.y) - Math.hypot(b.x - HOUSE.x, b.y - HOUSE.y));
  if (inHouse.length) {
    const bestOther = inHouse.find(s => s.team !== inHouse[0].team);
    const limit = bestOther ? Math.hypot(bestOther.x - HOUSE.x, bestOther.y - HOUSE.y) : Infinity;
    for (const s of inHouse) {
      if (s.team !== inHouse[0].team || Math.hypot(s.x - HOUSE.x, s.y - HOUSE.y) >= limit) continue;
      ctx.beginPath();
      ctx.arc(s.x, s.y, STONE_R + 5 + Math.sin(state.time * 5) * 1.8, 0, 7);
      ctx.strokeStyle = 'rgba(246,201,69,.95)'; ctx.lineWidth = 3; ctx.stroke();
    }
  }
  // players: thrower at the hack, sweepers beside the sliding stone, skip by the house
  const sliding = state.stones.find(s => s.id === state.activeStoneId && s.active);
  if (state.phase === 'aim') {
    drawCharacter(ctx, HACK.x - 64, HACK.y + 6, state.turnTeam, 'throw', state.time, 1, 1,
      { charge: state.aim.charging ? state.aim.power : 0 });
    drawStone(ctx, { team: state.turnTeam, id: 90, x: HACK.x, y: HACK.y, angle: state.aim.spin * 0.8, fading: 0, active: true });
  }
  if (sliding && state.phase === 'sliding' && state.throwAnim > 0) {
    // delivery slide-out: thrower glides after the stone, then steps away
    const slideX = Math.min(sliding.x - 52, HACK.x + 168);
    drawCharacter(ctx, slideX, HACK.y + 8, sliding.team, 'throw', state.time, 1, 1,
      { slide: Math.min(1, state.throwAnim / 0.85) });
  }
  if (sliding && (state.phase === 'sliding')) {
    const sp = Math.hypot(sliding.vx, sliding.vy);
    if (sp > 30) {
      drawCharacter(ctx, sliding.x + 2, sliding.y - 66, sliding.team, 'sweep', state.time, 1, 0.92,
        { sweeping: state.sweeping });
      drawCharacter(ctx, sliding.x + 8, sliding.y + 68, sliding.team, 'sweep', state.time + 0.4, 1, 0.92,
        { sweeping: state.sweeping });
    }
  }
  drawCharacter(ctx, HOUSE.x + 170, HOUSE.y - 118, 'yellow', 'stand', state.time, -1, 0.92);
  drawCharacter(ctx, HOUSE.x + 170, HOUSE.y + 122, 'red', 'stand', state.time + 1, -1, 0.92);
  // ice-spray particles while sweeping
  for (const p of state.particles) {
    ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 7);
    ctx.fillStyle = p.col ? p.col : `rgba(255,255,255,${p.a})`;
    ctx.globalAlpha = Math.max(0, Math.min(1, p.a)); ctx.fill(); ctx.globalAlpha = 1;
  }
  drawHouseZoom(ctx, state);
  drawScoreboard(ctx, state);
  drawControls(ctx, state);
  drawOverlay(ctx, state);
}
