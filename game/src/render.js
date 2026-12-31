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
  crowdCalm: 'assets/audience-calm.png',      // 8 seated 3D fans, calm strip
  crowdCheer: 'assets/audience-cheer.png',    // same 8 fans, cheering strip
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
// Each strip is equal cells (256x384 aspect) with feet on a shared baseline,
// so frames swap without jumping. Target art (v3, high 3/4 top-down angle):
// sweep 6 frames, delivery 6, skip idle 4, all native RED kit; the yellow
// team goes through the recolour above. Until that art lands, the legacy
// strips (sweep 4 yellow / delivery 4 red / idle 3 red) keep working: the
// real frame count is inferred from the image aspect (cell = 2:3), and a
// short strip falls back to its legacy native colour. Dropping the new PNGs
// into assets/ is the only swap step — no code change needed.
// Heights are sized against the house (232px across) and against each
// other as ONE squad of athletes: the standing skip (~106px) is clearly
// taller than the crouched sweepers (~90px), and the delivery thrower
// (~85px, lowest in the slide) sits below both — same people, natural
// stand-vs-crouch height difference instead of equal-height figures.
// h = drawn cell height; base = feet baseline as a fraction of cell height
// (the v3 cells carry headroom, so figure height is h * content fraction).
const STRIPS = {
  sweep: { key: 'sweepStrip', frames: 6, native: 'red', legacyNative: 'yellow', h: 173, base: 0.775, figH: 90 },
  throw: { key: 'deliveryStrip', frames: 6, native: 'red', legacyNative: 'red', h: 186, base: 0.75, figH: 85 },
  stand: { key: 'idleStrip', frames: 4, native: 'red', legacyNative: 'red', h: 139, base: 0.905, figH: 106 },
};
function stripArt(pose, teamKey) {
  const strip = STRIPS[pose];
  const img = strip && assets[strip.key];
  if (!img) return null;
  // Infer the shipped frame count from aspect so legacy art (fewer frames)
  // and target art both slice correctly.
  const inferred = Math.round(img.width / (img.height * 320 / 420));
  const frames = Math.max(1, Math.min(strip.frames, inferred || strip.frames));
  const native = frames < strip.frames ? strip.legacyNative : strip.native;
  const art = teamKey === native ? img
    : recolored(img, native === 'yellow' ? 'toRed' : 'toYellow');
  return { img: art, frames, h: strip.h, base: strip.base, figH: strip.figH };
}
function stripFrame(pose, t, opts, frames) {
  if (pose === 'sweep') {
    // Scrub cycle: 12fps hard sweeping, 6fps escort shuffle (scaled down
    // proportionally on legacy 4-frame art so the stroke rate feels same).
    const fps = (opts.sweeping ? 12 : 6) * frames / 6;
    if (frames === 6) {
      // Frame 2 is a near-frontal angle unlike its neighbours; park it at
      // the ping-pong turnaround (…3 -> 2 -> 1…) so the stroke reads as a
      // weight shift instead of a jump cut.
      const seq = [0, 1, 3, 4, 5, 4, 3, 2, 1];
      return seq[Math.floor(t * fps) % seq.length];
    }
    return Math.floor(t * fps) % frames;
  }
  if (pose === 'throw') {
    if (opts.slide > 0) {
      // Delivery chronology: hack crouch -> push -> slide -> release ->
      // follow-through. Aiming owns the first two frames; the slide-out
      // walks the remaining frames as opts.slide decays 1 -> 0.
      const p = 1 - opts.slide;
      const first = Math.min(2, frames - 1);
      return Math.min(frames - 1, first + Math.floor(p * (frames - first)));
    }
    // Aiming in the hack, deepening into the push as power charges.
    return (opts.charge || 0) > 0.55 ? Math.min(1, frames - 1) : 0;
  }
  // Skip idle: stand -> lean in calling the line -> point, ping-ponged
  // across however many frames shipped (4 target, 3 legacy).
  if (frames < 2) return 0;
  const seq = [];
  for (let i = 0; i < frames; i++) seq.push(i);
  for (let i = frames - 2; i > 0; i--) seq.push(i);
  return seq[Math.floor(t * 1.7) % seq.length];
}

// Deterministic crowd + ice speckle so frames look identical between loads.
function seeded(seed) {
  let s = seed;
  return () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
}
// Seated crowd, v4: the studio's 3D audience strips (8 seated fans in
// the athletes' toy style, calm + cheering versions of the same people).
// Modest size — ~80 fans, each figure ~40-47px tall (v5: shrunk from
// 48-60px, which read as staged/oversized next to the athletes) —
// repeated with mirror flips, slight tint shifts and
// staggered rows so the repetition does not read as copy-paste. Calm
// pose idles with a gentle out-of-phase bob; scoring flips everyone to
// the cheering strip with a jump. All colour-block fans are gone.
// Variants are pre-rendered once (8 chars x 2 poses x flip x tint), so
// runtime is ~70 small drawImage calls — no per-frame filtering.
const crowdSeats = [];
(function buildSeats() {
  const rnd = seeded(20261231);
  const rows = [
    { feetY: 72, cell: 54 }, { feetY: 124, cell: 58 }, { feetY: 178, cell: 63 },
    { feetY: 620, cell: 55 }, { feetY: 688, cell: 60 },
  ];
  const order = [0, 3, 5, 1, 7, 2, 4, 6];   // shuffled so neighbours differ
  rows.forEach((row, ri) => {
    const offset = (ri % 2) * 41;
    let i = 0;
    for (let x = 46 + offset; x < W - 30; x += 83, i++) {
      crowdSeats.push({
        x: x + (rnd() - 0.5) * 10,
        feetY: row.feetY + (rnd() - 0.5) * 4,
        cell: row.cell * (0.94 + rnd() * 0.12),
        char: order[(i + ri * 3) % 8],
        flip: rnd() < 0.5,
        tint: (rnd() * 4) | 0,
        phase: rnd() * 6.28,
      });
    }
  });
})();
let crowdSprites = null;   // [pose][char][flip][tint] -> canvas
function buildCrowdSprites() {
  if (crowdSprites || !assets.crowdCalm || !assets.crowdCheer) return;
  const tints = ['none', 'brightness(1.08) saturate(1.1)',
    'brightness(.92) hue-rotate(-9deg)', 'brightness(1.03) hue-rotate(11deg)'];
  crowdSprites = {};
  for (const [pose, img] of [['calm', assets.crowdCalm], ['cheer', assets.crowdCheer]]) {
    const cellSrc = img.width / 8;
    crowdSprites[pose] = [];
    for (let ch = 0; ch < 8; ch++) {
      crowdSprites[pose][ch] = [0, 1].map(flip => tints.map(tint => {
        const c = document.createElement('canvas');
        c.width = c.height = 128;
        const g = c.getContext('2d');
        g.filter = tint;
        if (flip) { g.translate(128, 0); g.scale(-1, 1); }
        g.drawImage(img, ch * cellSrc, 0, cellSrc, img.height, 0, 0, 128, 128);
        return c;
      }));
    }
  }
}
function drawCrowd(ctx, t, excite) {
  buildCrowdSprites();
  if (!crowdSprites) return;   // strips still loading; stands fill in on load
  const cheering = excite > 0.22;
  const pose = cheering ? 'cheer' : 'calm';
  // calm figures are waist-up crops, cheering are full seated bodies;
  // scale the cheer cell down so heads/bodies match across the switch
  const poseScale = cheering ? 0.88 : 1;
  for (const seat of crowdSeats) {
    const size = seat.cell * poseScale;
    const bob = cheering
      ? -Math.abs(Math.sin(t * 6.4 + seat.phase)) * (4 + excite * 6)
      : Math.sin(t * 2.1 + seat.phase) * 1.7;
    const x = seat.x - size / 2;
    const y = seat.feetY - size + bob;
    // soft seat shadow grounds each fan in the stand
    ctx.beginPath();
    ctx.ellipse(seat.x, seat.feetY - 2, size * 0.34, size * 0.07, 0, 0, 7);
    ctx.fillStyle = 'rgba(40,25,10,.22)';
    ctx.fill();
    ctx.drawImage(crowdSprites[pose][seat.char][seat.flip ? 1 : 0][seat.tint],
      x, y, size, size);
    // the sign-holder (char 2) gets lettering on the blank board
    if (seat.char === 2) {
      ctx.save();
      const sx = seat.x + (seat.flip ? 1 : -1) * size * (cheering ? 0.17 : 0.10);
      const sy = y + size * (cheering ? 0.20 : 0.56);
      ctx.translate(sx, sy);
      ctx.rotate((seat.flip ? 1 : -1) * (cheering ? 0.12 : 0.02));
      ctx.fillStyle = '#c81e1e';
      ctx.font = `900 ${size * 0.14}px "Trebuchet MS", sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('GO!', 0, 0);
      ctx.restore();
    }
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

// ---- Global lighting, baked into the background ----
// Per the studio lighting prompt (3D original, 2D Canvas adaptation):
// 01 IBL ambient = warm/cool radial environment washes, shadows never
//    dead black; 02 key light = window beam from the upper-left decaying
//    to the lower-right + weak cool fill from the opposite side, soft
//    feathered shadows only; 03 GTAO = contact-shadow bands where the
//    sheet meets the boards and around the house rings; 04 Bloom = glow
//    only on true light sources (arena lamps, house pool), no full-screen
//    bloom; 05 colour grade = ~6% warm overlay, exposure kept bright;
// 06 performance = ALL static light is baked into one background canvas
//    (milk-cat lesson: per-frame full-screen light layers cost ~20fps),
//    so runtime draws exactly one background image, same as before.
// Dynamic elements (stones, athletes) get only light sprite shadows.
let backgroundCanvas = null;
function bakedBackground() {
  if (backgroundCanvas) return backgroundCanvas;
  if (!assets.ice) return null;
  backgroundCanvas = document.createElement('canvas');
  backgroundCanvas.width = W; backgroundCanvas.height = H;
  const c = backgroundCanvas.getContext('2d');
  c.drawImage(assets.ice, 0, 0, W, H);
  // 01 IBL ambient: warm environment from the lamps above, cool bounce
  // from the ice below — dark areas keep a layer of light, never dead.
  let g = c.createRadialGradient(W * 0.3, -80, 60, W * 0.3, -80, 900);
  g.addColorStop(0, 'rgba(255,205,130,.4)'); g.addColorStop(1, 'rgba(255,205,130,0)');
  c.fillStyle = g; c.fillRect(0, 0, W, H);
  g = c.createRadialGradient(W * 0.72, H + 60, 60, W * 0.72, H + 60, 820);
  g.addColorStop(0, 'rgba(150,200,240,.26)'); g.addColorStop(1, 'rgba(150,200,240,0)');
  c.fillStyle = g; c.fillRect(0, 0, W, H);
  // warm wash over both stands — stands glow amber against the cold sheet
  for (const [y0, y1] of [[0, SHEET.y], [SHEET.y + SHEET.h, H]]) {
    const wash = c.createLinearGradient(0, y0, 0, y1);
    wash.addColorStop(0, 'rgba(255,176,80,.34)');
    wash.addColorStop(1, 'rgba(255,176,80,.08)');
    c.fillStyle = wash; c.fillRect(0, y0, W, y1 - y0);
  }
  // 04 Bloom on true sources only: the arena lamp rows over each stand
  for (const ly of [16, H - 14]) {
    for (let i = 0; i < 7; i++) {
      const lx = 110 + i * 178;
      const lamp = c.createRadialGradient(lx, ly, 2, lx, ly, 110);
      lamp.addColorStop(0, 'rgba(255,240,200,.85)');
      lamp.addColorStop(0.25, 'rgba(255,220,160,.34)');
      lamp.addColorStop(1, 'rgba(255,220,160,0)');
      c.fillStyle = lamp;
      c.beginPath(); c.arc(lx, ly, 110, 0, 7); c.fill();
    }
  }
  // sheet-local light, clipped to the ice
  c.save();
  c.beginPath(); c.rect(SHEET.x, SHEET.y, SHEET.w, SHEET.h); c.clip();
  // Cold sheet tint first: the ice reads blue-cold against amber stands
  c.fillStyle = 'rgba(130,185,235,.13)';
  c.fillRect(SHEET.x, SHEET.y, SHEET.w, SHEET.h);
  // 02 key light, EXAGGERATED (v3: v2 beam was invisible in screenshots):
  // a bright warm window beam raking diagonally from the upper-left with
  // a readable bright band and a shaded fall-off to the lower-right, so
  // the ice has an obvious lit side and shadow side.
  const beam = c.createLinearGradient(SHEET.x, SHEET.y, SHEET.x + SHEET.w * 0.85, SHEET.y + SHEET.h);
  beam.addColorStop(0, 'rgba(255,240,200,.52)');
  beam.addColorStop(0.3, 'rgba(255,248,226,.3)');
  beam.addColorStop(0.46, 'rgba(255,255,255,.08)');
  beam.addColorStop(0.56, 'rgba(255,250,232,.34)');   // second window band
  beam.addColorStop(0.68, 'rgba(200,226,248,.05)');
  beam.addColorStop(1, 'rgba(96,150,205,.3)');        // shaded far corner
  c.fillStyle = beam; c.fillRect(SHEET.x, SHEET.y, SHEET.w, SHEET.h);
  // hard-edged-ish light shaft polygon over the beam core (soft via blur
  // substitute: stacked translucent quads), raking across the mid-sheet
  c.save();
  c.translate(SHEET.x + 330, SHEET.y - 40); c.rotate(0.42);
  for (const [wHalf, a] of [[210, 0.1], [150, 0.13], [95, 0.16]]) {
    const shaft = c.createLinearGradient(-wHalf, 0, wHalf, 0);
    shaft.addColorStop(0, 'rgba(255,244,210,0)');
    shaft.addColorStop(0.5, `rgba(255,244,210,${a})`);
    shaft.addColorStop(1, 'rgba(255,244,210,0)');
    c.fillStyle = shaft; c.fillRect(-wHalf, 0, wHalf * 2, SHEET.h + 220);
  }
  c.restore();
  // warm pool over the house (04: the scoring end is a lit stage) —
  // bright enough to see the house glow against the cold sheet
  const pool = c.createRadialGradient(HOUSE.x - 30, HOUSE.y - 46, 20, HOUSE.x, HOUSE.y, HOUSE.r * 2.2);
  pool.addColorStop(0, 'rgba(255,234,180,.44)');
  pool.addColorStop(0.5, 'rgba(255,234,180,.18)');
  pool.addColorStop(1, 'rgba(255,234,180,0)');
  c.fillStyle = pool; c.fillRect(SHEET.x, SHEET.y, SHEET.w, SHEET.h);
  // 03 GTAO contact bands: sheet edges against the boards, ring grooves
  const ao = (x0, y0, x1, y1, a) => {
    const gr = c.createLinearGradient(x0, y0, x1, y1);
    gr.addColorStop(0, `rgba(38,66,96,${a})`); gr.addColorStop(1, 'rgba(38,66,96,0)');
    c.fillStyle = gr; c.fillRect(SHEET.x, SHEET.y, SHEET.w, SHEET.h);
  };
  ao(0, SHEET.y, 0, SHEET.y + 30, 0.34);                    // top board seam
  ao(0, SHEET.y + SHEET.h, 0, SHEET.y + SHEET.h - 34, 0.42); // bottom seam
  ao(SHEET.x, 0, SHEET.x + 28, 0, 0.28);
  ao(SHEET.x + SHEET.w, 0, SHEET.x + SHEET.w - 28, 0, 0.28);
  for (const r of [116, 80, 44]) {                          // ring groove AO
    c.beginPath(); c.arc(HOUSE.x, HOUSE.y, r + 2.5, 0, 7);
    c.strokeStyle = 'rgba(30,56,86,.3)'; c.lineWidth = 6; c.stroke();
  }
  c.restore();
  // 05 colour grade: warm overlay + deep corner vignette (edge 0.5) that
  // visibly funnels the eye onto the sheet; centre exposure stays bright
  c.fillStyle = 'rgba(255,196,120,.09)'; c.fillRect(0, 0, W, H);
  const v = c.createRadialGradient(W * 0.46, H * 0.5, H * 0.4, W * 0.5, H * 0.52, W * 0.72);
  v.addColorStop(0, 'rgba(10,24,44,0)');
  v.addColorStop(0.66, 'rgba(10,24,44,.14)');
  v.addColorStop(1, 'rgba(8,20,38,.5)');
  c.fillStyle = v; c.fillRect(0, 0, W, H);
  return backgroundCanvas;
}

// Soft feathered shadow sprite (02: no hard-edged black shadows).
// One radial-gradient ellipse, scaled per use; drawn under stones and
// athletes, always offset to the lower-right of the key light.
let shadowSprite = null;
function softShadow(ctx, x, y, rx, alpha) {
  if (!shadowSprite) {
    shadowSprite = document.createElement('canvas');
    shadowSprite.width = 128; shadowSprite.height = 64;
    const g = shadowSprite.getContext('2d');
    const gr = g.createRadialGradient(64, 32, 4, 64, 32, 62);
    gr.addColorStop(0, 'rgba(20,44,70,.85)');
    gr.addColorStop(0.55, 'rgba(24,52,82,.45)');
    gr.addColorStop(1, 'rgba(24,52,82,0)');
    g.save(); g.translate(64, 32); g.scale(1, 0.5); g.translate(-64, -32);
    g.fillStyle = gr;
    g.beginPath(); g.arc(64, 32, 62, 0, 7); g.fill();
    g.restore();
  }
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.drawImage(shadowSprite, x - rx, y - rx * 0.25, rx * 2, rx * 0.5);
  ctx.restore();
}

// ---- Stone material ----
// Top-down round stone (v4 fix): the old 3/4 side-view photo sprite read
// as a flattened, deformed oval on the top-down sheet, so the stone is
// now pre-rendered as a true top-down granite disc — a perfect circle
// matching the physics radius, with bevel rings, coarse granite speckle
// and a dark mounting plate. The coloured handle is drawn separately in
// drawStone so it can turn with the stone's rotation while the disc
// itself never rotates or stretches.
const stoneSpriteCache = {};
function shadedStone(teamKey) {
  if (stoneSpriteCache[teamKey]) return stoneSpriteCache[teamKey];
  const S = 256, c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  const cx = S / 2, cy = S / 2, R = S / 2 - 4;
  // granite body: radial light from upper-left, darkening to the rim
  const body = g.createRadialGradient(cx - R * 0.38, cy - R * 0.42, R * 0.1, cx, cy, R);
  body.addColorStop(0, '#e8edf1');
  body.addColorStop(0.45, '#b9c2cb');
  body.addColorStop(0.78, '#87929e');
  body.addColorStop(0.94, '#5d6874');
  body.addColorStop(1, '#454f5a');
  g.beginPath(); g.arc(cx, cy, R, 0, 7); g.fillStyle = body; g.fill();
  g.save();
  g.beginPath(); g.arc(cx, cy, R, 0, 7); g.clip();
  // coarse granite speckle that survives downscaling to 44px
  const rnd = seeded(teamKey === 'red' ? 4242 : 9797);
  for (let i = 0; i < 2600; i++) {
    const a = rnd() * 6.283, rr = Math.sqrt(rnd()) * R;
    const sz = 2 + rnd() * 4.5;
    g.fillStyle = rnd() < 0.55 ? 'rgba(38,50,64,.4)' : 'rgba(250,253,255,.42)';
    g.fillRect(cx + rr * Math.cos(a), cy + rr * Math.sin(a), sz, sz * 0.8);
  }
  // polished running band: bright ring where the stone meets the ice
  g.beginPath(); g.arc(cx, cy, R * 0.9, 0, 7);
  g.strokeStyle = 'rgba(255,255,255,.34)'; g.lineWidth = R * 0.09; g.stroke();
  g.beginPath(); g.arc(cx, cy, R * 0.97, 0, 7);
  g.strokeStyle = 'rgba(24,36,50,.55)'; g.lineWidth = R * 0.05; g.stroke();
  // bevel: lit upper-left shoulder, shaded lower-right
  g.beginPath(); g.arc(cx, cy, R * 0.8, Math.PI * 0.85, Math.PI * 1.75);
  g.strokeStyle = 'rgba(255,250,232,.75)'; g.lineWidth = R * 0.07; g.stroke();
  g.beginPath(); g.arc(cx, cy, R * 0.8, Math.PI * -0.15, Math.PI * 0.75);
  g.strokeStyle = 'rgba(30,44,60,.4)'; g.lineWidth = R * 0.07; g.stroke();
  // flat crown face, slightly lighter, inside the bevel
  const crown = g.createRadialGradient(cx - R * 0.25, cy - R * 0.3, 4, cx, cy, R * 0.72);
  crown.addColorStop(0, 'rgba(255,255,255,.5)');
  crown.addColorStop(0.7, 'rgba(255,255,255,.08)');
  crown.addColorStop(1, 'rgba(255,255,255,0)');
  g.beginPath(); g.arc(cx, cy, R * 0.72, 0, 7); g.fillStyle = crown; g.fill();
  g.restore();
  // dark mounting plate under the handle
  g.beginPath(); g.arc(cx, cy, R * 0.46, 0, 7);
  g.fillStyle = '#2c333c'; g.fill();
  g.beginPath(); g.arc(cx, cy, R * 0.46, 0, 7);
  g.strokeStyle = 'rgba(255,255,255,.28)'; g.lineWidth = 3; g.stroke();
  g.beginPath(); g.arc(cx, cy, R * 0.38, 0, 7);
  g.strokeStyle = 'rgba(0,0,0,.5)'; g.lineWidth = 2; g.stroke();
  stoneSpriteCache[teamKey] = c;
  return c;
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

function drawArena(ctx, t, excite = 0) {
  const bg = bakedBackground();
  if (bg) {                                      // arena + baked lighting
    ctx.drawImage(bg, 0, 0);
    drawCrowd(ctx, t, excite);                   // seated fans, both stands
    return;
  }
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, '#1b3a5f'); grad.addColorStop(0.5, '#274b73'); grad.addColorStop(1, '#16283f');
  ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);
  drawCrowd(ctx, t, excite);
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

// The ice groove: a glowing carved channel in the sheet. Wide soft halo,
// bright core, white centre thread — readable at a glance in a screenshot,
// with a small tag so a first-time viewer knows what it does.
function drawGrooves(ctx, state) {
  const grooves = state.grooves || [];
  if (!grooves.length) return;
  ctx.save();
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const trace = () => {
    ctx.beginPath();
    for (const g of grooves) { ctx.moveTo(g.x1, g.y1); ctx.lineTo(g.x2, g.y2); }
    ctx.stroke();
  };
  ctx.strokeStyle = 'rgba(64,164,255,.34)'; ctx.lineWidth = 19; trace();
  ctx.strokeStyle = 'rgba(125,211,252,.75)'; ctx.lineWidth = 10; trace();
  ctx.strokeStyle = 'rgba(224,246,255,.98)'; ctx.lineWidth = 4; trace();
  // sparkle flecks frozen into the groove walls
  ctx.fillStyle = 'rgba(255,255,255,.9)';
  grooves.forEach((g, i) => {
    if (i % 3) return;
    const mx = (g.x1 + g.x2) / 2, my = (g.y1 + g.y2) / 2;
    ctx.beginPath(); ctx.arc(mx, my - 7, 1.9, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.arc(mx + 5, my + 7, 1.5, 0, 7); ctx.fill();
  });
  ctx.restore();
}

// Groove tag, drawn separately AFTER the athletes so a sweeper's body can
// never cover it. Anchored at ~35% along the groove (clear of the sliding
// stone's sweepers, who work the far half) and lifted above the channel.
function drawGrooveTag(ctx, state) {
  const grooves = state.grooves || [];
  if (grooves.length >= 8) {
    ctx.save();
    const g = grooves[Math.floor(grooves.length * 0.35)];
    const tx = (g.x1 + g.x2) / 2, ty = (g.y1 + g.y2) / 2 - 34;
    const label = 'ICE GROOVE · stones ride it';
    ctx.font = '900 12.5px "Trebuchet MS", system-ui, sans-serif';
    const w = ctx.measureText(label).width + 22;
    ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = 8; ctx.shadowOffsetY = 3;
    roundRect(ctx, tx - w / 2, ty - 13, w, 26, 13);
    ctx.fillStyle = 'rgba(8,74,140,.92)'; ctx.fill();
    ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
    roundRect(ctx, tx - w / 2, ty - 13, w, 26, 13);
    ctx.strokeStyle = 'rgba(186,230,253,.9)'; ctx.lineWidth = 1.6; ctx.stroke();
    text(ctx, label, tx, ty + 0.5, 12.5, '#e0f2fe', 'center', 900);
    ctx.restore();
  }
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
  const speed = Math.hypot(s.vx || 0, s.vy || 0);
  ctx.save();
  ctx.globalAlpha = alpha;
  // Contact shadow thrown to the lower-right by the upper-left key light,
  // EXAGGERATED (v3): deep penumbra + near-solid core + a dark contact
  // ring crushed under the base, so the stone visibly sits IN the ice
  // with weight — the v2 shadow was too polite to see in a screenshot.
  softShadow(ctx, s.x + 7, s.y + 10, STONE_R * 1.65, 0.52);   // penumbra
  softShadow(ctx, s.x + 4, s.y + 8, STONE_R * 1.12, 0.78);    // contact core
  ctx.beginPath();
  ctx.ellipse(s.x + 2, s.y + STONE_R * 0.62, STONE_R + 3, 8, 0, 0, 7);
  ctx.fillStyle = 'rgba(14,34,54,.42)'; ctx.fill();            // contact ring
  // Ice reflection: a smeared mirror streak under the stone, always
  // present (polished ice), stretching and brightening with speed, with
  // a tint of the handle colour smeared into it.
  {
    const k = Math.min(1, speed / 420);
    const ry = s.y + STONE_R * 0.95;
    const refl = ctx.createRadialGradient(s.x, ry, 2, s.x, ry, STONE_R * (1.5 + k * 1.3));
    refl.addColorStop(0, `rgba(240,249,255,${0.34 + 0.34 * k})`);
    refl.addColorStop(0.55, `rgba(220,238,252,${0.16 + 0.16 * k})`);
    refl.addColorStop(1, 'rgba(220,238,252,0)');
    ctx.save();
    ctx.translate(s.x, ry); ctx.scale(1, 0.36); ctx.translate(-s.x, -ry);
    ctx.beginPath(); ctx.arc(s.x, ry, STONE_R * (1.5 + k * 1.3), 0, 7);
    ctx.fillStyle = refl; ctx.fill();
    ctx.restore();
    const tint = s.team === 'red' ? '213,63,63' : '242,183,5';
    ctx.beginPath();
    ctx.ellipse(s.x, ry + 2, STONE_R * 0.62, 4.5 + k * 3, 0, 0, 7);
    ctx.fillStyle = `rgba(${tint},${0.16 + 0.14 * k})`; ctx.fill();
  }
  // Frost spray kicked up behind a fast stone: deterministic flecks
  // hashed from position, so no particle state is needed.
  if (speed > 70) {
    const k = Math.min(1, speed / 460);
    const bx = s.x - (s.vx / speed) * STONE_R, by = s.y - (s.vy / speed) * STONE_R * 0.7;
    for (let i = 0; i < 14; i++) {
      const hsh = Math.sin((s.id * 97 + i * 57) * 12.9898) * 43758.5453;
      const fr = hsh - Math.floor(hsh);
      const back = fr * 34 * k, side = (fr - 0.5) * 26;
      ctx.beginPath();
      ctx.arc(bx - (s.vx / speed) * back - (s.vy / speed) * side,
        by - (s.vy / speed) * back * 0.7 + (s.vx / speed) * side * 0.7 + 6,
        1.2 + fr * 2.2, 0, 7);
      ctx.fillStyle = `rgba(255,255,255,${0.75 * k * (1 - fr * 0.6)})`;
      ctx.fill();
    }
  }
  const img = shadedStone(s.team);
  if (img) {
    // Top-down disc drawn SQUARE (44x44) centred on the physics circle:
    // a perfect circle, never stretched, never rotated — only the handle
    // turns with the stone's spin.
    const d = (STONE_R + 5) * 2;
    ctx.drawImage(img, s.x - d / 2, s.y - d / 2, d, d);
    // handle: coloured grip bar on two posts, rotating with the stone
    const team = TEAMS[s.team];
    ctx.save();
    ctx.translate(s.x, s.y); ctx.rotate(s.angle);
    ctx.fillStyle = 'rgba(0,0,0,.35)';
    ctx.beginPath(); ctx.ellipse(1.5, 3, 13, 5.5, 0, 0, 7); ctx.fill();
    for (const px of [-9, 9]) {
      ctx.beginPath(); ctx.arc(px, 0, 4.6, 0, 7);
      ctx.fillStyle = team.dark; ctx.fill();
      ctx.beginPath(); ctx.arc(px - 1.2, -1.4, 1.6, 0, 7);
      ctx.fillStyle = 'rgba(255,255,255,.55)'; ctx.fill();
    }
    const grip = ctx.createLinearGradient(0, -5, 0, 5);
    grip.addColorStop(0, team.light || team.color);
    grip.addColorStop(0.45, team.color);
    grip.addColorStop(1, team.dark);
    roundRect(ctx, -13, -4.6, 26, 9.2, 4.6);
    ctx.fillStyle = grip; ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,.35)'; ctx.lineWidth = 1; ctx.stroke();
    roundRect(ctx, -11.5, -3.8, 23, 3, 1.5);
    ctx.fillStyle = 'rgba(255,255,255,.5)'; ctx.fill();
    ctx.restore();
    // fixed specular kiss on the lit shoulder (light does not rotate)
    ctx.beginPath(); ctx.ellipse(s.x - 9, s.y - 12, 6.5, 3.2, -0.6, 0, 7);
    ctx.fillStyle = 'rgba(255,255,255,.75)'; ctx.fill();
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
    // Scrubbing: the whole body presses forward over the broom on each
    // stroke and rocks back between strokes, phase-locked to the frame
    // cycle (12fps / 6 frames = 2 strokes a second sweeping, 1 escorting)
    // so arms, torso and weight all move together instead of a sticker
    // sliding. Feet stay planted; the press is lean + bob, not travel.
    const inten = opts.sweeping ? 1 : 0.45;
    const ph = t * (opts.sweeping ? 12.57 : 6.28);   // 2Hz / 1Hz stroke
    const press = Math.sin(ph);
    swayX = Math.sin(ph + 1.1) * 4.5 * inten;
    bobY = (press * 2.6 - Math.abs(Math.sin(ph / 2)) * 1.6) * inten;
    lean = 0.07 + press * 0.075 * inten;
    squashY = 1 - Math.max(0, press) * 0.03 * inten;
    squashX = 1 + Math.max(0, press) * 0.018 * inten;
  } else if (pose === 'throw' && opts.slide > 0) {
    // Delivery slide-out: body pressed low over the sliding leg, stretched
    // forward after release, rising back upright as the follow-through
    // (opts.slide 1->0) decays.
    const s = opts.slide;
    lean = 0.15 * s + Math.sin(t * 7) * 0.015 * s;
    bobY = 3.2 * s - Math.abs(Math.sin(t * 7)) * 1.6 * s;
    swayX = Math.sin(t * 7) * 2 * s;
    squashY = 1 - 0.055 * s;
    squashX = 1 + 0.02 * s;
  } else if (pose === 'throw') {
    // Aiming: rocking in the hack, crouching deeper as power charges.
    const charge = opts.charge || 0;
    lean = 0.03 + Math.sin(t * 1.8) * 0.022 + charge * 0.1;
    swayX = Math.sin(t * 1.8) * 2.4 + charge * 7;
    bobY = Math.sin(t * 2.2) * 1.3 + charge * 4.5;
    squashY = 1 - charge * 0.08 + Math.sin(t * 2.2) * 0.012;
    squashX = 1 + charge * 0.03;
  } else {
    // Skip idle by the house: breathing, weight shifting foot to foot, and
    // a periodic probe-lean toward the house as if calling the line.
    const call = Math.pow(Math.max(0, Math.sin(t * 0.85)), 3);
    lean = Math.sin(t * 1.3) * 0.035 + call * 0.1;
    swayX = Math.sin(t * 1.3) * 3.2 + call * 5;
    bobY = Math.sin(t * 1.9) * 1.6 + call * 2;
    squashY = 1 + Math.sin(t * 1.9) * 0.02 - call * 0.02;
  }
  if (strip) {
    // Frame animation carries the limbs; keep most of the procedural
    // weight shift so the body visibly loads and unloads with the frames.
    swayX *= 0.7; bobY *= 0.85; lean *= 0.8;
    squashX = 1 + (squashX - 1) * 0.7; squashY = 1 + (squashY - 1) * 0.7;
  }
  ctx.save();
  ctx.translate(x, y); ctx.scale(flip * scale, scale);
  // Contact shadow: a soft two-layer ellipse glued to the feet baseline.
  // It widens/darkens as the body presses down (bobY > 0) and shrinks/
  // lightens as the body lifts, and it drifts with sway + lean, so the
  // athlete sits ON the ice instead of floating over it like a sticker.
  const figH = strip ? strip.figH : pose === 'throw' ? 82 : pose === 'stand' ? 92 : 88;
  const load = Math.max(-1, Math.min(1, bobY / 4));       // -1 lifted, +1 pressed
  const shRx = figH * 0.34 * (1 + load * 0.14);
  // shadow falls to the lower-right, same direction as the stones'
  const shX = swayX * 0.6 + lean * figH * 0.35 + figH * 0.07;
  softShadow(ctx, shX + 4, 38, shRx * 1.65, 0.46 + load * 0.08);
  softShadow(ctx, shX + 2, 37, shRx * 1.12, 0.62 + load * 0.1);
  if (strip) {
    // One cell of the strip, true aspect, feet anchored at y+36 (the cell
    // baseline sits at 760/768 of its height, a hair above the cell edge).
    const cellW = strip.img.width / strip.frames;
    const cellH = strip.img.height;
    const h = strip.h;
    const w = h * cellW / cellH;
    const frame = stripFrame(pose, t, opts, strip.frames);
    ctx.translate(swayX, bobY);
    ctx.translate(0, 36); ctx.rotate(lean); ctx.scale(squashX, squashY); ctx.translate(0, -36);
    ctx.drawImage(strip.img, frame * cellW, 0, cellW, cellH, -w / 2, 36 - h * strip.base, w, h);
    ctx.restore();
    return;
  }
  if (img) {
    // Trimmed art, true aspect, feet anchored at y+36. The thrower leans
    // right with her own stone at the frame edge; the sweeper's broom head
    // sits bottom-right, ahead of the sliding stone.
    const h = pose === 'throw' ? 128 : pose === 'stand' ? 92 : 104;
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
  const { path, stop } = predictStop(HACK.x, HACK.y, aim.angle, speedForPower(power), aim.spin, state.grooves || []);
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
  // broadcast bug: dark lower-third style bar, team colour blocks, LIVE pill
  panel(ctx, 298, 12, 684, 104, 'rgba(10,24,42,.94)');
  ctx.fillStyle = '#d53f3f'; roundRect(ctx, 298, 12, 10, 104, 5); ctx.fill();
  ctx.fillStyle = '#f2b705'; roundRect(ctx, 972, 12, 10, 104, 5); ctx.fill();
  const livePulse = 0.65 + Math.sin(state.time * 4) * 0.35;
  roundRect(ctx, W / 2 - 118, 20, 62, 24, 12); ctx.fillStyle = '#c81e1e'; ctx.fill();
  ctx.save(); ctx.globalAlpha = livePulse;
  ctx.beginPath(); ctx.arc(W / 2 - 102, 32, 4.5, 0, 7); ctx.fillStyle = '#fff'; ctx.fill();
  ctx.restore();
  text(ctx, 'LIVE', W / 2 - 78, 32.5, 13, '#fff', 'center', 900);
  text(ctx, 'MOCHI CURLING CUP', W / 2 + 52, 33, 20, '#ffd94d', 'center', 900);
  for (const [key, cx] of [['red', 445], ['yellow', 835]]) {
    const team = TEAMS[key];
    ctx.beginPath(); ctx.arc(cx - 92, 76, 15, 0, 7); ctx.fillStyle = team.color; ctx.fill();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 2.4; ctx.stroke();
    text(ctx, `${team.name} ${team.label}`, cx - 68, 76, 19, '#fff', 'left', 900);
    // score number pops with overshoot when an end is scored (game-feel tier)
    const pop = 1 + Math.sin(Math.min(1, state.scorePop || 0) * Math.PI) * 0.28;
    text(ctx, String(state.score[key]), key === 'red' ? cx + 74 : cx + 94, 74, 38 * pop, '#fff', 'center', 900);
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
  roundRect(ctx, cx - 52, cy - r - 32, 104, 22, 11);
  ctx.fillStyle = 'rgba(10,24,42,.88)'; ctx.fill();
  text(ctx, 'HOUSE CAM', cx, cy - r - 20.5, 12, '#cfe4f7', 'center', 900);
}

// Broadcast commentary lower-third: gold-accent bar under the sheet,
// fades with its timer, never covers the ice.
function drawCommentary(ctx, state) {
  if (!state.commentary) return;
  const fade = Math.min(1, state.commentaryTimer / 0.45);
  // ease-out slide-up on entry (game-feel: ease everything that moves)
  const age = state.commentaryAge === undefined ? 1 : state.commentaryAge;
  const slide = Math.pow(1 - Math.min(1, age / 0.32), 3) * 26;
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(fade, age / 0.18));
  const x = 252, y = 596 + slide, w = 776, h = 40;
  ctx.shadowColor = 'rgba(0,0,0,.4)'; ctx.shadowBlur = 12; ctx.shadowOffsetY = 4;
  roundRect(ctx, x, y, w, h, 10);
  ctx.fillStyle = 'rgba(10,24,42,.93)'; ctx.fill();
  ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
  ctx.fillStyle = '#f6c945'; roundRect(ctx, x, y, 9, h, 4); ctx.fill();
  roundRect(ctx, x + 18, y + 9, 74, 22, 11); ctx.fillStyle = '#c81e1e'; ctx.fill();
  text(ctx, 'ON AIR', x + 55, y + h / 2 + 0.5, 12, '#fff', 'center', 900);
  // shrink-to-fit so long play-by-play never runs under the SLOW-MO pill
  let cSize = 18.5;
  ctx.font = `800 ${cSize}px "Trebuchet MS", system-ui, sans-serif`;
  const maxW = w - 106 - (state.slowmo > 0 ? 132 : 24);
  while (ctx.measureText(state.commentary).width > maxW && cSize > 12) {
    cSize -= 0.5;
    ctx.font = `800 ${cSize}px "Trebuchet MS", system-ui, sans-serif`;
  }
  text(ctx, state.commentary, x + 106, y + h / 2 + 0.5, cSize, '#f4f8fc', 'left', 800);
  if (state.slowmo > 0) {
    roundRect(ctx, x + w - 118, y + 8, 104, 24, 12);
    ctx.fillStyle = 'rgba(200,30,30,.95)'; ctx.fill();
    text(ctx, 'SLOW-MO', x + w - 66, y + h / 2 + 0.5, 13, '#fff', 'center', 900);
  }
  ctx.restore();
}

function drawOverlay(ctx, state) {
  if (state.banner) {
    panel(ctx, W / 2 - 300, 126, 600, state.banner.sub ? 92 : 68);
    text(ctx, state.banner.title, W / 2, state.banner.sub ? 158 : 160, 34, '#fff', 'center', 900);
    if (state.banner.sub) text(ctx, state.banner.sub, W / 2, 194, 18, '#ffd94d', 'center', 800);
  }
  if (state.phase === 'title') {
    panel(ctx, 64, 148, 470, 342, 'rgba(13,32,54,.92)');
    text(ctx, 'MOCHI', 96, 204, 52, '#fff', 'left', 900);
    text(ctx, 'CURLING', 96, 254, 52, '#ffd94d', 'left', 900);
    text(ctx, 'Red (you) vs Yellow (CPU) · 4 ends', 96, 296, 17, '#dbe9f5', 'left', 700);
    const lines = [
      'Mouse — aim the throw',
      'Hold mouse / Space — charge, release to throw',
      'A / D — set the curl (rotation)',
      'Hold Space while sliding — sweep to go farther',
      'Sweeping carves an ICE GROOVE: later stones ride it!',
      'Closest to the button scores. Hammer throws last.',
    ];
    lines.forEach((l, i) => text(ctx, l, 96, 326 + i * 24, i === 4 ? 15.5 : 15,
      i === 4 ? '#7dd3fc' : '#c9dcee', 'left', i === 4 ? 900 : 600));
    const pulse = 0.75 + Math.sin(state.time * 4) * 0.25;
    ctx.save(); ctx.globalAlpha = pulse;
    text(ctx, '▶  CLICK OR PRESS ENTER TO PLAY', 96, 472, 18, '#7ac74f', 'left', 900);
    ctx.restore();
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
  // slow-motion camera push-in toward the house (world only, HUD stays put)
  const zoom = state.camZoom || 1;
  ctx.save();
  if (zoom !== 1) {
    const fx = HOUSE.x - 150, fy = CENTER_Y;
    ctx.translate(fx, fy); ctx.scale(zoom, zoom); ctx.translate(-fx, -fy);
  }
  const excite = Math.max(state.scorePop || 0,
    (state.phase === 'endScore' || state.phase === 'matchEnd')
      ? Math.min(1, (state.bannerTimer || 0) / 1.6) : 0);
  drawArena(ctx, state.time, excite);
  drawSheet(ctx);
  drawGrooves(ctx, state);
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
    // Thrower crouched in the hack, hand on the stone: feet just behind it.
    drawCharacter(ctx, HACK.x - 24, HACK.y + 2, state.turnTeam, 'throw', state.time, 1, 1,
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
      // Sweepers tight on the stone's front corners, broom heads on the ice
      // just ahead of it (feet baseline = y+36): upper feet 34px above the
      // stone's line, lower feet 40px below, both shifted ahead so bodies
      // never cover the stone itself. Phase offset keeps strokes alternate.
      drawCharacter(ctx, sliding.x - 14, sliding.y - 70, sliding.team, 'sweep', state.time, 1, 1,
        { sweeping: state.sweeping });
      drawCharacter(ctx, sliding.x - 8, sliding.y + 4, sliding.team, 'sweep', state.time + 0.25, 1, 1,
        { sweeping: state.sweeping });
    }
  }
  // Skips flank the house clear of the rings, feet level with its top and
  // bottom edges, facing back up the sheet to call the line.
  drawCharacter(ctx, HOUSE.x + 168, HOUSE.y - 124, 'yellow', 'stand', state.time, -1, 1);
  drawCharacter(ctx, HOUSE.x + 168, HOUSE.y + 60, 'red', 'stand', state.time + 1, -1, 1);
  // ice-spray particles while sweeping
  for (const p of state.particles) {
    ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 7);
    ctx.fillStyle = p.col ? p.col : `rgba(255,255,255,${p.a})`;
    ctx.globalAlpha = Math.max(0, Math.min(1, p.a)); ctx.fill(); ctx.globalAlpha = 1;
  }
  drawGrooveTag(ctx, state);                      // tag above athletes, never occluded
  ctx.restore();                                  // end camera push-in
  drawHouseZoom(ctx, state);
  drawScoreboard(ctx, state);
  drawCommentary(ctx, state);
  drawControls(ctx, state);
  drawOverlay(ctx, state);
}
