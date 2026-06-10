// OWNER: vfx agent. Procedural multi-layer parallax background for the playfield
// (0,0)-(PF_W,PF_H). Five layers + oscilloscope ribbon, composited at HALF RATE (30Hz)
// into one offscreen, blitted every frame (the perf budget that funded the bullet pass):
//   1. static vignette base (barrel corners + glass sheen over bgDeep)
//   2. dead-pixel starfield, 3 parallax bands (0.2/0.5/1.0x)
//   3. drifting wireframe debris (cached stroke sprites, sine sway)
//   4. perspective raster floor, bottom third, kick-pulsed via conductor.beatPhase
//   5. rolling refresh band (~6s sweep, 'lighter', ~5%)
//   + oscilloscope ribbon stroking conductor.wave (the world drawn by the soundtrack)
// Reacts to G.mode/G.section/G.intensity/G.boss.phase; freezes while G.player.deathT > 0.
//
// Imports per CONTRACTS DAG: constants, sprites, state, audio (conductor only).

import { PF_W, PF_H, PALETTE } from './constants.js';
import { offCanvas, withAlpha } from './sprites.js';
import { G } from './state.js';
import { conductor } from './audio.js';

const TAU = Math.PI * 2;

// ---------------------------------------------------------------------------
// Tunables (module-local)
// ---------------------------------------------------------------------------
const FLOOR_Y = Math.round(PF_H * 0.66); // raster floor horizon (bottom third)
const VPX = PF_W / 2;                    // vanishing point x
const STAR_COUNTS = [92, 68, 44];        // ~200 dead pixels
const STAR_BANDS = [0.2, 0.5, 1.0];      // parallax speed factors
const DEBRIS_N = 8;
const BAND_PERIOD = 6;                   // s per refresh-band sweep
const SCOPE_DX = PF_W / 63;
const TITLE_ENERGY = 0.06;               // calm attract drift
const BREATHER_ENERGY = 0.03;            // calmest — silence is awe

// Pure black / white ramps below are alpha masks (vignette darkening, sheen), not hues;
// every rendered hue comes from PALETTE.
function grayOf(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  const l = ((n >> 16) & 255) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114;
  const v = Math.min(255, Math.round(l) + 38); // lift so gray wireframes stay readable
  return `rgba(${v},${v},${v},${a})`;
}

// Pre-computed styles (no string building per compose)
const C_STAR = [
  withAlpha(PALETTE.bgNear, 0.55),
  withAlpha(PALETTE.bgNear, 0.85),
  withAlpha(PALETTE.bgAccent, 0.95),
];
const C_STAR_G = [
  grayOf(PALETTE.bgNear, 0.55),
  grayOf(PALETTE.bgNear, 0.85),
  grayOf(PALETTE.bgAccent, 0.95),
];
const C_FLOOR_V = withAlpha(PALETTE.bgNear, 0.6);
const C_FLOOR_H = withAlpha(PALETTE.bgAccent, 0.85);
const C_FLOOR_VG = grayOf(PALETTE.bgNear, 0.6);
const C_FLOOR_HG = grayOf(PALETTE.bgAccent, 0.85);
const C_SCOPE = withAlpha(PALETTE.bgAccent, 0.6);
const C_SCOPE2 = withAlpha(PALETTE.bgNear, 0.35);
const C_SCOPE_G = grayOf(PALETTE.bgAccent, 0.6);

// ---------------------------------------------------------------------------
// Static bakes
// ---------------------------------------------------------------------------

// Layer 1 base: bgDeep + nebula washes + glass sheen + stuck "dead" pixels (they never move —
// they are flaws in the glass, not the world). Baked in color and near-grayscale variants
// for the boss P3 desaturation crossfade.
function bakeBase(colored) {
  const c = offCanvas(PF_W, PF_H);
  const g = c.getContext('2d');
  g.fillStyle = PALETTE.bgDeep;
  g.fillRect(0, 0, PF_W, PF_H);

  const blobCol = colored ? PALETTE.bgMid : null;
  let r = g.createRadialGradient(PF_W * 0.3, PF_H * 0.28, 0, PF_W * 0.3, PF_H * 0.28, 520);
  r.addColorStop(0, colored ? withAlpha(blobCol, 0.55) : grayOf(PALETTE.bgMid, 0.4));
  r.addColorStop(1, colored ? withAlpha(blobCol, 0) : 'rgba(0,0,0,0)');
  g.fillStyle = r;
  g.fillRect(0, 0, PF_W, PF_H);
  r = g.createRadialGradient(PF_W * 0.78, PF_H * 0.62, 0, PF_W * 0.78, PF_H * 0.62, 420);
  r.addColorStop(0, colored ? withAlpha(blobCol, 0.38) : grayOf(PALETTE.bgMid, 0.28));
  r.addColorStop(1, colored ? withAlpha(blobCol, 0) : 'rgba(0,0,0,0)');
  g.fillStyle = r;
  g.fillRect(0, 0, PF_W, PF_H);

  // faint radial glass sheen, biased above center like real curved glass
  const sheen = g.createRadialGradient(PF_W * 0.5, PF_H * 0.34, 0, PF_W * 0.5, PF_H * 0.34, 470);
  sheen.addColorStop(0, 'rgba(255,255,255,0.045)');
  sheen.addColorStop(0.55, 'rgba(255,255,255,0.015)');
  sheen.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = sheen;
  g.fillRect(0, 0, PF_W, PF_H);

  // stuck pixels in dim phosphor green (visible in both variants — the glass is the glass)
  g.fillStyle = withAlpha(PALETTE.uiDim, 0.45);
  for (let i = 0; i < 8; i++) {
    g.fillRect((Math.sin(i * 37.7) * 0.5 + 0.5) * PF_W | 0, (Math.sin(i * 91.3) * 0.5 + 0.5) * PF_H | 0, 1, 1);
  }
  return c;
}

// Barrel-darkened corners, drawn LAST over all layers (kept modest: ui.js owns the heavy
// scanline+vignette overlay at frame end; this is the in-world glass falloff).
function bakeVignette() {
  const c = offCanvas(PF_W, PF_H);
  const g = c.getContext('2d');
  const r = g.createRadialGradient(VPX, PF_H / 2, PF_H * 0.32, VPX, PF_H / 2, PF_H * 0.74);
  r.addColorStop(0, 'rgba(0,0,0,0)');
  r.addColorStop(0.72, 'rgba(0,0,0,0.16)');
  r.addColorStop(1, 'rgba(0,0,0,0.46)');
  g.fillStyle = r;
  g.fillRect(0, 0, PF_W, PF_H);
  return c;
}

// Rolling refresh band: bright core fading both ways; drawn 'lighter' at ~5% alpha.
function bakeBand() {
  const c = offCanvas(PF_W, 72);
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, 72);
  grad.addColorStop(0, withAlpha(PALETTE.white, 0));
  grad.addColorStop(0.42, withAlpha(PALETTE.bgAccent, 0.55));
  grad.addColorStop(0.5, withAlpha(PALETTE.white, 0.85));
  grad.addColorStop(0.58, withAlpha(PALETTE.bgAccent, 0.55));
  grad.addColorStop(1, withAlpha(PALETTE.white, 0));
  g.fillStyle = grad;
  g.fillRect(0, 0, PF_W, 72);
  return c;
}

// --- wireframe debris sprites (cached strokes; colored + gray pairs share geometry) ---

const CUBE_V = [-1, -1, -1, 1, -1, -1, 1, 1, -1, -1, 1, -1, -1, -1, 1, 1, -1, 1, 1, 1, 1, -1, 1, 1];
const CUBE_E = [0, 1, 1, 2, 2, 3, 3, 0, 4, 5, 5, 6, 6, 7, 7, 4, 0, 4, 1, 5, 2, 6, 3, 7];
const OCTA_V = [1, 0, 0, -1, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 1, 0, 0, -1];
const OCTA_E = [0, 2, 0, 3, 0, 4, 0, 5, 1, 2, 1, 3, 1, 4, 1, 5, 2, 4, 2, 5, 3, 4, 3, 5];
const TETRA_V = [1, 1, 1, 1, -1, -1, -1, 1, -1, -1, -1, 1];
const TETRA_E = [0, 1, 0, 2, 0, 3, 1, 2, 1, 3, 2, 3];

function renderWire(V, E, size, rx, ry, cMain, cHi) {
  const c = offCanvas(size, size);
  const g = c.getContext('2d');
  const cx = size / 2, s = size * 0.3;
  const ca = Math.cos(rx), sa = Math.sin(rx);
  const cb = Math.cos(ry), sb = Math.sin(ry);
  const nv = V.length / 3;
  const X = new Float32Array(nv), Y = new Float32Array(nv);
  for (let i = 0; i < nv; i++) {
    const x = V[i * 3], y = V[i * 3 + 1], z = V[i * 3 + 2];
    const y2 = y * ca - z * sa, z2 = y * sa + z * ca;
    const x3 = x * cb + z2 * sb;
    X[i] = cx + x3 * s;
    Y[i] = cx + y2 * s;
  }
  g.lineJoin = 'round';
  g.strokeStyle = cMain;
  g.lineWidth = 1.4;
  g.beginPath();
  for (let e = 0; e < E.length; e += 2) {
    g.moveTo(X[E[e]], Y[E[e]]);
    g.lineTo(X[E[e + 1]], Y[E[e + 1]]);
  }
  g.stroke();
  g.strokeStyle = cHi; // thin bright re-stroke of the same path = cheap edge glint
  g.lineWidth = 0.7;
  g.stroke();
  return c;
}

// Broken sprite-sheet fragment: corrupted tile grid with a torn scanline gap.
function renderFragment(cols, rows, cell, pattern, cFill, cEdge) {
  const w = cols * cell + 4, h = rows * cell + 4;
  const c = offCanvas(w, h);
  const g = c.getContext('2d');
  g.fillStyle = cFill;
  for (let r = 0; r < rows; r++) {
    for (let cl = 0; cl < cols; cl++) {
      if (pattern[r * cols + cl]) g.fillRect(2 + cl * cell, 2 + r * cell, cell - 1, cell - 1);
    }
  }
  g.strokeStyle = cEdge;
  g.lineWidth = 1;
  g.strokeRect(1.5, 1.5, w - 3, h - 3);
  g.clearRect(0, (h * 0.38) | 0, w, 2); // torn scanline
  return c;
}

const W_MAIN = withAlpha(PALETTE.bgMid, 0.95);
const W_HI = withAlpha(PALETTE.bgNear, 0.5);
const W_MAIN_G = grayOf(PALETTE.bgMid, 0.95);
const W_HI_G = grayOf(PALETTE.bgNear, 0.5);
const F_FILL = withAlpha(PALETTE.bgMid, 0.8);
const F_EDGE = withAlpha(PALETTE.bgNear, 0.55);
const F_FILL_G = grayOf(PALETTE.bgMid, 0.8);
const F_EDGE_G = grayOf(PALETTE.bgNear, 0.55);

const DEBRIS_SPR = [];
{
  const hedrons = [
    [CUBE_V, CUBE_E, 64], [OCTA_V, OCTA_E, 56], [TETRA_V, TETRA_E, 52], [CUBE_V, CUBE_E, 44],
  ];
  for (let i = 0; i < hedrons.length; i++) {
    const hd = hedrons[i];
    const rx = Math.random() * TAU, ry = Math.random() * TAU;
    DEBRIS_SPR.push({
      c: renderWire(hd[0], hd[1], hd[2], rx, ry, W_MAIN, W_HI),
      g: renderWire(hd[0], hd[1], hd[2], rx, ry, W_MAIN_G, W_HI_G),
    });
  }
  for (let i = 0; i < 3; i++) {
    const cols = 5 + ((Math.random() * 3) | 0), rows = 4 + ((Math.random() * 3) | 0);
    const pattern = new Uint8Array(cols * rows);
    for (let j = 0; j < pattern.length; j++) pattern[j] = Math.random() < 0.55 ? 1 : 0;
    DEBRIS_SPR.push({
      c: renderFragment(cols, rows, 6, pattern, F_FILL, F_EDGE),
      g: renderFragment(cols, rows, 6, pattern, F_FILL_G, F_EDGE_G),
    });
  }
}

const BASE = bakeBase(true);
const BASE_G = bakeBase(false);
const VIGN = bakeVignette();
const BAND = bakeBand();

// ---------------------------------------------------------------------------
// Dynamic state (all preallocated)
// ---------------------------------------------------------------------------
const BGC = offCanvas(PF_W, PF_H);
const bctx = BGC.getContext('2d');

const STARS = [
  new Float32Array(STAR_COUNTS[0] * 2),
  new Float32Array(STAR_COUNTS[1] * 2),
  new Float32Array(STAR_COUNTS[2] * 2),
];
for (let b = 0; b < 3; b++) {
  const arr = STARS[b];
  for (let i = 0; i < arr.length; i += 2) {
    arr[i] = Math.random() * PF_W;
    arr[i + 1] = Math.random() * PF_H;
  }
}

const deb = [];
for (let i = 0; i < DEBRIS_N; i++) {
  deb.push({
    s: i % DEBRIS_SPR.length,
    x: Math.random() * PF_W,
    y: Math.random() * PF_H,
    spd: 14 + Math.random() * 16,
    swA: 12 + Math.random() * 22,
    swF: 0.15 + Math.random() * 0.35,
    ph: Math.random() * TAU,
    sc: 0.7 + Math.random() * 0.8,
    al: 0.45 + Math.random() * 0.4,
  });
}

let bgT = 0;          // ambient clock (frozen during death hold)
let bandPh = 0.5;     // refresh band sweep phase 0..1
let fph = 0;          // raster floor scroll phase 0..1
let scopePh = 0;      // oscilloscope drift phase
let eff = TITLE_ENERGY; // smoothed energy (G.intensity with mode overrides)
let gray = 0;         // 0..1 boss-P3 desaturation
let pulse = 0;        // kick envelope: sharp attack, fast decay
let lastBeatId = -1;
let lastBeatPhase = 0;
let frameCt = 0;

export function resetBackground() {
  bgT = 0;
  bandPh = 0.5;
  fph = 0;
  scopePh = 0;
  eff = TITLE_ENERGY;
  gray = 0;
  pulse = 0;
  lastBeatId = -1;
  lastBeatPhase = 0;
  frameCt = 0;
  compose(); // cover the playfield before the first tick ever runs
}

export function updateBackground(dt) {
  // Kick detection from the conductor (also catches the pre-unlock synthesized beatPhase).
  const id = conductor.bar * 8 + conductor.beat;
  if (id !== lastBeatId || conductor.beatPhase < lastBeatPhase - 0.5) {
    pulse = 1;
    lastBeatId = id;
  }
  lastBeatPhase = conductor.beatPhase;
  pulse *= Math.exp(-10 * dt);

  // Energy: title = calm attract drift, breather = calmest, else follow stage intensity.
  let tgt;
  if (G.mode === 'title') tgt = TITLE_ENERGY;
  else if (G.section === 'breather') tgt = BREATHER_ENERGY;
  else tgt = G.intensity;
  eff += (tgt - eff) * Math.min(1, dt * 1.4);

  // Boss P3: desaturate toward grayscale wireframe so only bullets and boss carry color.
  // (phase assumed 1-indexed per DESIGN "P1..P3"; phase===phaseCount also accepted.)
  const b = G.boss;
  const gt = (G.section === 'boss' && b && (b.phase >= 3 || (b.phaseCount > 0 && b.phase >= b.phaseCount))) ? 1 : 0;
  gray += (gt - gray) * Math.min(1, dt * 1.8);

  // The tube holds its breath: freeze all ambient motion (and skip recompose) during death.
  const frozen = G.mode === 'play' && G.player.deathT > 0;
  if (frozen) return;

  bgT += dt;
  const sp = 10 + 150 * eff; // base drift + intensity-scaled scroll
  for (let bd = 0; bd < 3; bd++) {
    const arr = STARS[bd];
    const v = sp * STAR_BANDS[bd] * dt;
    for (let i = 1; i < arr.length; i += 2) {
      arr[i] += v;
      if (arr[i] > PF_H + 2) arr[i] -= PF_H + 4;
    }
  }
  for (let i = 0; i < DEBRIS_N; i++) {
    const d = deb[i];
    d.y += d.spd * (0.4 + eff * 1.3) * dt;
    if (d.y > PF_H + 70) {
      d.y = -70;
      d.x = Math.random() * PF_W;
    }
  }
  fph += dt * (0.32 + eff * 1.5);
  if (fph >= 1) fph -= 1;
  bandPh += dt / BAND_PERIOD;
  if (bandPh >= 1) bandPh -= 1;
  scopePh += dt * 0.25;

  frameCt++;
  if ((frameCt & 1) === 0) compose(); // HALF RATE: recomposite at 30Hz, blit at 60
}

export function drawBackground(ctx) {
  // bgDeep underlay slightly oversized so integer screen shake never exposes raw black.
  ctx.fillStyle = PALETTE.bgDeep;
  ctx.fillRect(-20, -20, PF_W + 40, PF_H + 40);
  ctx.drawImage(BGC, 0, 0);
}

// ---------------------------------------------------------------------------
// Composition (30Hz; every style below is precomputed — zero string building)
// ---------------------------------------------------------------------------
function compose() {
  const g = bctx;

  // 1. base + desat crossfade
  g.drawImage(BASE, 0, 0);
  if (gray > 0.01) {
    g.globalAlpha = gray;
    g.drawImage(BASE_G, 0, 0); // opaque: fully covers at gray=1
    g.globalAlpha = 1;
  }

  // 2. dead-pixel starfield
  for (let b = 0; b < 3; b++) {
    g.fillStyle = gray > 0.5 ? C_STAR_G[b] : C_STAR[b];
    const arr = STARS[b];
    for (let i = 0; i < arr.length; i += 2) g.fillRect(arr[i] | 0, arr[i + 1] | 0, 1, 1);
  }

  // 3. wireframe debris, sine sway, colored/gray crossfade
  for (let i = 0; i < DEBRIS_N; i++) {
    const d = deb[i];
    const spr = DEBRIS_SPR[d.s];
    const sx = d.x + Math.sin(bgT * d.swF + d.ph) * d.swA;
    const dw = spr.c.width * d.sc, dh = spr.c.height * d.sc;
    if (gray < 0.99) {
      g.globalAlpha = d.al * (1 - gray);
      g.drawImage(spr.c, sx - dw * 0.5, d.y - dh * 0.5, dw, dh);
    }
    if (gray > 0.01) {
      g.globalAlpha = d.al * gray;
      g.drawImage(spr.g, sx - dw * 0.5, d.y - dh * 0.5, dw, dh);
    }
  }
  g.globalAlpha = 1;

  // + oscilloscope ribbon (judge graft)
  drawScope(g);

  // 4. perspective raster floor
  if (gray < 0.99) floorPass(g, C_FLOOR_V, C_FLOOR_H, 1 - gray);
  if (gray > 0.01) floorPass(g, C_FLOOR_VG, C_FLOOR_HG, gray);

  // 5. rolling refresh band
  const by = bandPh * (PF_H + 200) - 140;
  g.globalCompositeOperation = 'lighter';
  g.globalAlpha = 0.055 + 0.04 * eff;
  g.drawImage(BAND, 0, by);
  g.globalCompositeOperation = 'source-over';
  g.globalAlpha = 1;

  // vignette last: the glass curves over everything
  g.drawImage(VIGN, 0, 0);
}

function floorPass(g, vStyle, hStyle, mul) {
  const pm = (1 + 0.15 * pulse) * mul; // +15% line alpha on each kick, fast decay
  g.lineWidth = 1;

  // converging verticals
  g.strokeStyle = vStyle;
  g.globalAlpha = (0.28 + 0.25 * eff) * pm;
  g.beginPath();
  for (let k = 0; k <= 12; k++) {
    const xb = -PF_W * 0.6 + k * (PF_W * 2.2) / 12;
    g.moveTo(VPX + (xb - VPX) * 0.05, FLOOR_Y + (PF_H - FLOOR_Y) * 0.05);
    g.lineTo(xb, PF_H);
  }
  g.stroke();

  // horizon line
  g.globalAlpha = 0.3 * pm;
  g.beginPath();
  g.moveTo(0, FLOOR_Y);
  g.lineTo(PF_W, FLOOR_Y);
  g.stroke();

  // horizontals scrolling toward the viewer (perspective-spaced via u^2)
  g.strokeStyle = hStyle;
  for (let j = 0; j < 10; j++) {
    const u = (j + fph) / 10;
    const y = FLOOR_Y + (PF_H - FLOOR_Y) * u * u;
    g.globalAlpha = (0.06 + 0.5 * u * u) * pm;
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(PF_W, y);
    g.stroke();
  }
  g.globalAlpha = 1;
}

function drawScope(g) {
  const w = conductor.wave; // 64 floats, zeros before audio unlock
  const amp = 10 + 64 * eff; // amplitude scaled by intensity
  const yc = PF_H * 0.42 + Math.sin(scopePh) * 110;
  g.lineWidth = 1.3;

  // afterimage ghost pass
  g.strokeStyle = C_SCOPE2;
  g.globalAlpha = 0.5;
  g.beginPath();
  for (let i = 0; i < 64; i++) {
    const x = i * SCOPE_DX;
    const y = yc + 4 + Math.sin(i * 0.35 + bgT * 3) * 1.5 + w[i] * amp * 0.8;
    if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
  }
  g.stroke();

  // live trace (tiny synthetic ripple keeps it alive pre-unlock)
  g.strokeStyle = gray > 0.5 ? C_SCOPE_G : C_SCOPE;
  g.globalAlpha = 0.8;
  g.beginPath();
  for (let i = 0; i < 64; i++) {
    const x = i * SCOPE_DX;
    const y = yc + Math.sin(i * 0.35 + bgT * 3) * 2 + w[i] * amp;
    if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
  }
  g.stroke();
  g.globalAlpha = 1;
}
