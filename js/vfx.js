// OWNER: vfx agent. Particles (private pool), explosions, sparks, shockwaves, screen shake,
// full-screen flashes, the phosphor persistence buffer (THE signature), and the degauss
// strip-displacement wobble. Pre-rendered glow sprites only — no shadowBlur, no ctx.filter.
// Additive ('lighter') set per batch, never per particle. Zero allocations in hot loops.
//
// Imports per CONTRACTS DAG: constants, sprites, state only.

import { PF_W, PF_H, PALETTE } from './constants.js';
import { offCanvas, withAlpha, makeGlow, makeRing } from './sprites.js';
import { G } from './state.js';

const TAU = Math.PI * 2;

// ---------------------------------------------------------------------------
// Tunables (module-local per CONTRACTS — never in constants.js)
// ---------------------------------------------------------------------------
const MAXP = 3000;           // particle pool size
const STAMP_ALPHA = 0.26;    // alpha of every stampGlow into the persistence buffer
const FADE_MAIN = 'rgba(0,0,0,0.12)';  // P31 phosphor decay per frame (alpha mask, not a hue)
const FADE_DEEP = 'rgba(0,0,0,0.35)';  // periodic residue-floor cleanup (judge graft)
const FADE_PERIOD = 40;      // frames between cleanup passes
const PERSIST_BLIT_A = 0.9;  // alpha when blitting the buffer back to the playfield
const SHAKE_CAP = 14;        // px
const SHAKE_DECAY = 9;       // exp decay rate, 1/s
const FLASH_DECAY = 7;       // exp decay rate, 1/s (~8 frames visible at strength 0.6)
const WOBBLE_LEN = 0.42;     // s — degauss strip-displacement duration
const WOBBLE_STRIPS = 24;
const WOBBLE_AMP = 9;        // logical px at full strength
const DEATH_SLOWMO = 0.30;   // particle timescale while the tube holds its breath

// particle kinds
const K_PUFF = 0, K_SPARK = 1, K_SHARD = 2, K_RING = 3, K_GLINT = 4;
// draw buckets (grouped by sprite family => texture-coherent batches)
const B_PUFF = 0, B_SHARD = 1, B_SPARK_U = 2, B_RING = 3, B_GLINT = 4, B_SPARK_O = 5;

// ---------------------------------------------------------------------------
// Sprite bakes (all at module init — nothing baked per frame)
// ---------------------------------------------------------------------------

// Directional spark streak, 16 pre-rotated frames (no per-particle rotate).
function bakeSparks(hex) {
  const arr = new Array(16);
  for (let i = 0; i < 16; i++) {
    const c = offCanvas(40, 40);
    const g = c.getContext('2d');
    g.translate(20, 20);
    g.rotate((i * TAU) / 16);
    const grd = g.createLinearGradient(-14, 0, 14, 0);
    grd.addColorStop(0, withAlpha(hex, 0));
    grd.addColorStop(0.55, withAlpha(hex, 0.85));
    grd.addColorStop(1, withAlpha(PALETTE.white, 0.95));
    g.strokeStyle = grd;
    g.lineWidth = 2.6;
    g.lineCap = 'round';
    g.beginPath(); g.moveTo(-14, 0); g.lineTo(13, 0); g.stroke();
    g.strokeStyle = withAlpha(PALETTE.white, 0.9);
    g.lineWidth = 1;
    g.beginPath(); g.moveTo(2, 0); g.lineTo(13, 0); g.stroke();
    arr[i] = c;
  }
  return arr;
}

// Triangle shard, 8 pre-rotated variants; spin = advancing the variant index over time.
function bakeShards(hex) {
  const arr = new Array(8);
  for (let i = 0; i < 8; i++) {
    const c = offCanvas(26, 26);
    const g = c.getContext('2d');
    g.translate(13, 13);
    g.rotate((i * TAU) / 8);
    g.beginPath(); g.moveTo(8, 0); g.lineTo(-6, 5); g.lineTo(-4, -6); g.closePath();
    g.fillStyle = withAlpha(hex, 0.35);
    g.fill();
    g.strokeStyle = withAlpha(hex, 0.95);
    g.lineWidth = 1.5;
    g.stroke();
    g.strokeStyle = withAlpha(PALETTE.white, 0.7);
    g.lineWidth = 1;
    g.beginPath(); g.moveTo(8, 0); g.lineTo(-6, 5); g.stroke();
    arr[i] = c;
  }
  return arr;
}

// Gold graze glint: 4-point cross flash with hot white center ("feels like a coin").
function bakeGlint(rot) {
  const c = offCanvas(36, 36);
  const g = c.getContext('2d');
  g.translate(18, 18);
  g.rotate(rot);
  const gold = PALETTE.graze;
  const rg = g.createRadialGradient(0, 0, 0, 0, 0, 9);
  rg.addColorStop(0, withAlpha(PALETTE.white, 0.95));
  rg.addColorStop(0.4, withAlpha(gold, 0.6));
  rg.addColorStop(1, withAlpha(gold, 0));
  g.fillStyle = rg;
  g.fillRect(-12, -12, 24, 24);
  g.strokeStyle = withAlpha(PALETTE.white, 0.95);
  g.lineWidth = 1.6;
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(-15, 0); g.lineTo(15, 0);
  g.moveTo(0, -15); g.lineTo(0, 15);
  g.stroke();
  g.strokeStyle = withAlpha(gold, 0.8);
  g.lineWidth = 1;
  g.beginPath();
  g.moveTo(-8, -8); g.lineTo(8, 8);
  g.moveTo(8, -8); g.lineTo(-8, 8);
  g.stroke();
  return c;
}

// Per-color sprite sets, keyed by hex (PALETTE values; duplicates dedupe naturally).
const GLOW = Object.create(null);
const SPARK = Object.create(null);
const SHARD = Object.create(null);
const RING = Object.create(null);
{
  const cols = [
    PALETTE.white, PALETTE.uiBright, PALETTE.player, PALETTE.playerTrail,
    PALETTE.bullets[0], PALETTE.bullets[1], PALETTE.bullets[2],
    PALETTE.bullets[3], PALETTE.bullets[4], PALETTE.bullets[5],
    PALETTE.itemLife, PALETTE.ui, PALETTE.bgAccent,
  ];
  for (let i = 0; i < cols.length; i++) {
    const hex = cols[i];
    if (GLOW[hex]) continue;
    GLOW[hex] = makeGlow(14, hex);
    RING[hex] = makeRing(60, hex, 3.5);
    SPARK[hex] = bakeSparks(hex);
    SHARD[hex] = bakeShards(hex);
  }
}
const GLINT0 = bakeGlint(0);
const GLINT1 = bakeGlint(Math.PI / 8);

// ---------------------------------------------------------------------------
// Phosphor persistence buffer — full-res offscreen, faded by destination-out.
// Kept permanently in 'lighter' + STAMP_ALPHA so stampGlow is a bare drawImage.
// ---------------------------------------------------------------------------
const pCan = offCanvas(PF_W, PF_H);
const pctx = pCan.getContext('2d');
pctx.globalCompositeOperation = 'lighter';
pctx.globalAlpha = STAMP_ALPHA;
let fadeCt = 0;

// Wobble snapshot canvas. Sized for the max dpr main.js allows (2). Self-blitting the live
// canvas is spec-legal (the source is snapshotted per drawImage call), but snapshotting into
// this copy once per wobble frame is robust across browsers and lets us do the rationed
// chromatic fringe from the same copy.
const wCan = offCanvas(PF_W * 2, PF_H * 2);
const wctx = wCan.getContext('2d');

// ---------------------------------------------------------------------------
// Particle pool (preallocated; release = swap-with-last, zero alloc)
// ---------------------------------------------------------------------------
const parts = new Array(MAXP);
for (let i = 0; i < MAXP; i++) {
  parts[i] = {
    kind: 0, over: false,
    x: 0, y: 0, vx: 0, vy: 0,
    drag: 1, grav: 0,
    t: 0, life: 1,
    s0: 1, s1: 1, a: 1,
    spr: null, set: null, vi: 0, spin: 0,
  };
}
let pn = 0;

// draw buckets, rebuilt allocation-free each update
const bk = [
  new Uint16Array(MAXP), new Uint16Array(MAXP), new Uint16Array(MAXP),
  new Uint16Array(MAXP), new Uint16Array(MAXP), new Uint16Array(MAXP),
];
const bn = new Int32Array(6);

function ps() {
  if (pn >= MAXP) return null;
  const p = parts[pn++];
  p.t = 0; p.drag = 1; p.grav = 0; p.over = false;
  p.spin = 0; p.vi = 0; p.a = 1; p.vx = 0; p.vy = 0;
  return p;
}

// ---------------------------------------------------------------------------
// Feedback state
// ---------------------------------------------------------------------------
let shakeAmp = 0, shakeX = 0, shakeY = 0;
let flashA = 0, flashColor = PALETTE.white;
let wobbleT = 0;
let hitStop = 0; // visual-only freeze frames; internal (mandated: nothing new exported)

function startWobble() { wobbleT = WOBBLE_LEN; }

// ---------------------------------------------------------------------------
// Burst presets
// ---------------------------------------------------------------------------
const PRESETS = {
  soft:      { color: PALETTE.uiBright,    puffs: 6,  sparks: 0,  shards: 0,  speed: 70,  size: 24, life: 0.5,  rings: 0, stamp: 1.3, shake: 0,  hitStop: 0, wobble: false },
  explosion: { color: PALETTE.enemyA,      puffs: 7,  sparks: 9,  shards: 10, speed: 150, size: 30, life: 0.55, rings: 0, stamp: 2.0, shake: 0,  hitStop: 0, wobble: false },
  bigDie:    { color: PALETTE.enemyB,      puffs: 12, sparks: 16, shards: 16, speed: 210, size: 44, life: 0.7,  rings: 1, stamp: 3.2, shake: 5,  hitStop: 2, wobble: false },
  bossDeath: { color: PALETTE.boss,        puffs: 26, sparks: 34, shards: 40, speed: 260, size: 60, life: 1.1,  rings: 3, stamp: 4.5, shake: 12, hitStop: 5, wobble: true },
  shards:    { color: PALETTE.enemyA,      puffs: 0,  sparks: 0,  shards: 12, speed: 170, size: 28, life: 0.6,  rings: 0, stamp: 0,   shake: 0,  hitStop: 0, wobble: false },
  degauss:   { color: PALETTE.playerTrail, puffs: 0,  sparks: 14, shards: 0,  speed: 240, size: 36, life: 0.5,  rings: 2, stamp: 3.0, shake: 6,  hitStop: 2, wobble: true },
};

function spawnRing(x, y, hex, maxR, delay, life, alpha) {
  const p = ps();
  if (!p) return;
  p.kind = K_RING; p.over = true;
  p.spr = RING[hex] || RING[PALETTE.white];
  p.x = x; p.y = y;
  p.t = -delay; p.life = life;
  p.s0 = 14; p.s1 = maxR * 2;
  p.a = alpha;
}

function spawnSpark(x, y, set, speed, life, size, over) {
  const p = ps();
  if (!p) return;
  const a = Math.random() * TAU;
  const v = speed * (0.55 + Math.random() * 0.9);
  p.kind = K_SPARK; p.over = over;
  p.set = set;
  p.vi = (a * 2.546479) | 0; // angle -> one of 16 pre-rotated frames (a in [0,TAU))
  p.x = x; p.y = y;
  p.vx = Math.cos(a) * v; p.vy = Math.sin(a) * v;
  p.drag = 0.94; p.grav = 90;
  p.life = life * (0.7 + Math.random() * 0.6);
  p.s0 = size; p.s1 = size * 0.55;
}

/** Clear all live effects (run start). */
export function resetVfx() {
  pn = 0;
  bn[0] = bn[1] = bn[2] = bn[3] = bn[4] = bn[5] = 0;
  shakeAmp = 0; shakeX = 0; shakeY = 0;
  flashA = 0;
  wobbleT = 0;
  hitStop = 0;
  fadeCt = 0;
  pctx.globalCompositeOperation = 'source-over';
  pctx.clearRect(0, 0, PF_W, PF_H);
  pctx.globalCompositeOperation = 'lighter';
  pctx.globalAlpha = STAMP_ALPHA;
}

/**
 * Stamp a glow sprite into the phosphor persistence buffer (the signature CATHODE HYMN
 * effect — full-res offscreen faded by destination-out ~0.12/frame, drawn in drawFxUnder).
 * Called by player trail, explosions, and bullets' glow twins. Allocation-free; the buffer
 * context lives permanently in 'lighter' + STAMP_ALPHA, so this is one drawImage.
 */
export function stampGlow(sprite, x, y, scale) {
  const s = scale || 1;
  const w = sprite.width * s, h = sprite.height * s;
  pctx.drawImage(sprite, x - w * 0.5, y - h * 0.5, w, h);
}

/**
 * Explosion burst. opts (all optional): { color, count, speed, size, life, kind }.
 * kinds: 'soft' | 'explosion' | 'bigDie' | 'bossDeath' | 'shards' | 'degauss'.
 * 'degauss' also triggers the strip-displacement wobble (bomb / phase-kill spectacle).
 */
export function burst(x, y, opts) {
  const kind = (opts && opts.kind) || 'explosion';
  const P = PRESETS[kind] || PRESETS.explosion;
  const hex = (opts && opts.color) || P.color;
  const speed = (opts && opts.speed) || P.speed;
  const size = (opts && opts.size) || P.size;
  const life = (opts && opts.life) || P.life;
  let f = 1;
  if (opts && opts.count) {
    const base = P.puffs + P.sparks + P.shards;
    if (base > 0) f = opts.count / base;
  }
  const glow = GLOW[hex] || GLOW[PALETTE.white];
  const sset = SPARK[hex] || SPARK[PALETTE.white];
  const hset = SHARD[hex] || SHARD[PALETTE.white];

  const np = (P.puffs * f) | 0;
  for (let i = 0; i < np; i++) {
    const p = ps();
    if (!p) break;
    const a = Math.random() * TAU;
    const v = speed * (0.15 + Math.random() * 0.5);
    p.kind = K_PUFF;
    p.spr = glow;
    p.x = x; p.y = y;
    p.vx = Math.cos(a) * v; p.vy = Math.sin(a) * v - 10;
    p.drag = 0.93; p.grav = -14;
    p.life = life * (0.7 + Math.random() * 0.6);
    p.s0 = size * (0.5 + Math.random() * 0.5);
    p.s1 = p.s0 * 2.4;
    p.a = 0.85;
  }

  const ns = (P.sparks * f) | 0;
  for (let i = 0; i < ns; i++) spawnSpark(x, y, sset, speed * 1.3, life * 0.55, 26 + size * 0.3, false);

  const nh = (P.shards * f) | 0;
  for (let i = 0; i < nh; i++) {
    const p = ps();
    if (!p) break;
    const a = Math.random() * TAU;
    const v = speed * (0.4 + Math.random() * 0.9);
    p.kind = K_SHARD;
    p.set = hset;
    p.vi = (Math.random() * 8) | 0;
    p.spin = 8 + Math.random() * 14;
    p.x = x; p.y = y;
    p.vx = Math.cos(a) * v;
    p.vy = Math.sin(a) * v - speed * 0.15;
    p.drag = 0.965; p.grav = 320;
    p.life = life * (0.8 + Math.random() * 0.7);
    p.s0 = 16 + size * 0.25;
    p.s1 = p.s0 * 0.5;
    p.a = 0.95;
  }

  for (let i = 0; i < P.rings; i++) {
    spawnRing(x, y, hex, size * 3 + speed * 0.9 + i * 50, i * 0.08, 0.5 + i * 0.1, 0.9 - i * 0.2);
  }

  if (P.stamp > 0) stampGlow(glow, x, y, P.stamp);
  if (P.shake > 0) addShake(P.shake);
  if (P.hitStop > hitStop) hitStop = P.hitStop;
  if (P.wobble) startWobble();
}

/** Small directional sparks (bullet kills, item pops, cancel cascades). */
export function sparks(x, y, count, color) {
  const set = SPARK[color] || SPARK[PALETTE.white];
  for (let i = 0; i < count; i++) spawnSpark(x, y, set, 230, 0.35, 26, false);
}

/** Tiny glint at graze point: gold cross-flash + 2 fast gold sparks + phosphor charge stamp. */
export function grazeFx(x, y) {
  const p = ps();
  if (p) {
    p.kind = K_GLINT; p.over = true;
    p.spr = (pn & 1) ? GLINT0 : GLINT1;
    p.x = x; p.y = y;
    p.life = 0.22;
    p.s0 = 8; p.s1 = 34;
    p.a = 0.95;
  }
  const set = SPARK[PALETTE.graze];
  spawnSpark(x, y, set, 330, 0.18, 22, true);
  spawnSpark(x, y, set, 330, 0.18, 22, true);
  stampGlow(GLOW[PALETTE.graze], x, y, 0.9);
}

/** Kick screen shake; impulse accumulator with exponential decay, capped. */
export function addShake(amount) {
  shakeAmp = Math.min(SHAKE_CAP, shakeAmp + amount);
}

/**
 * Full-playfield color flash (bombs, phase breaks, player death). strength 0..1, decays.
 * strength >= 0.8 also fires the degauss wobble (the phase-kill / bomb spectacle).
 */
export function flash(color, strength) {
  const s = Math.min(1, strength || 0.5);
  if (s > flashA) flashA = s;
  flashColor = color || PALETTE.white;
  if (s >= 0.8) startWobble();
}

/** Expanding glowing ring (bomb edge, boss phase break telegraph). Pre-baked ring, scaled. */
export function shockwave(x, y, color, maxR) {
  spawnRing(x, y, color, maxR, 0, 0.55, 0.95);
  spawnRing(x, y, color, maxR * 0.72, 0.09, 0.5, 0.55);
}

// Rebuild draw buckets (sprite-coherent batches), allocation-free.
function rebuildBuckets() {
  bn[0] = 0; bn[1] = 0; bn[2] = 0; bn[3] = 0; bn[4] = 0; bn[5] = 0;
  for (let i = 0; i < pn; i++) {
    const p = parts[i];
    let b;
    if (p.kind === K_PUFF) b = B_PUFF;
    else if (p.kind === K_SHARD) b = B_SHARD;
    else if (p.kind === K_SPARK) b = p.over ? B_SPARK_O : B_SPARK_U;
    else if (p.kind === K_RING) b = B_RING;
    else b = B_GLINT;
    bk[b][bn[b]++] = i;
  }
}

export function updateVfx(dt) {
  // Visual hit-stop: freeze everything this module owns for a couple of frames —
  // but still bucket, so particles born this very frame render (frozen at t=0).
  if (hitStop > 0) {
    hitStop--;
    rebuildBuckets();
    return;
  }

  const dying = G.mode === 'play' && G.player.deathT > 0;

  // Phosphor decay — frozen while the tube holds its breath (but stamping/blitting continue).
  if (!dying) {
    pctx.globalCompositeOperation = 'destination-out';
    pctx.globalAlpha = 1;
    pctx.fillStyle = FADE_MAIN;
    pctx.fillRect(0, 0, PF_W, PF_H);
    if (++fadeCt >= FADE_PERIOD) {
      fadeCt = 0;
      pctx.fillStyle = FADE_DEEP; // periodic residue-floor cleanup
      pctx.fillRect(0, 0, PF_W, PF_H);
    }
    pctx.globalCompositeOperation = 'lighter';
    pctx.globalAlpha = STAMP_ALPHA;
  }

  if (wobbleT > 0) wobbleT -= dt;

  flashA *= Math.exp(-FLASH_DECAY * dt);
  if (flashA < 0.004) flashA = 0;

  shakeAmp *= Math.exp(-SHAKE_DECAY * dt);
  if (shakeAmp < 0.25) {
    shakeAmp = 0; shakeX = 0; shakeY = 0;
  } else {
    shakeX = Math.round((Math.random() * 2 - 1) * shakeAmp);
    shakeY = Math.round((Math.random() * 2 - 1) * shakeAmp);
  }

  // Particles. Death hold: ambient debris runs in slow-mo, but rings/glints (the death
  // feedback itself) play at full speed.
  const slow = dying ? DEATH_SLOWMO : 1;
  let i = 0;
  while (i < pn) {
    const p = parts[i];
    const d = p.kind >= K_RING ? dt : dt * slow;
    p.t += d;
    if (p.t >= p.life) {
      pn--;
      const q = parts[pn];
      parts[pn] = p;
      parts[i] = q;
      continue; // re-process the particle swapped into slot i
    }
    if (p.t > 0) {
      p.vx *= p.drag;
      p.vy *= p.drag;
      p.vy += p.grav * d;
      p.x += p.vx * d;
      p.y += p.vy * d;
    }
    i++;
  }

  rebuildBuckets();
}

/** Layer below enemy bullets: persistence blit, puffs, shards, debris sparks. */
export function drawFxUnder(ctx) {
  ctx.globalCompositeOperation = 'lighter';

  // THE signature: blit the phosphor persistence buffer first.
  ctx.globalAlpha = PERSIST_BLIT_A;
  ctx.drawImage(pCan, 0, 0);

  let arr = bk[B_PUFF], m = bn[B_PUFF];
  for (let j = 0; j < m; j++) {
    const p = parts[arr[j]];
    if (p.t < 0) continue;
    const k = p.t / p.life;
    const w = p.s0 + (p.s1 - p.s0) * k;
    ctx.globalAlpha = p.a * (1 - k);
    ctx.drawImage(p.spr, p.x - w * 0.5, p.y - w * 0.5, w, w);
  }

  arr = bk[B_SHARD]; m = bn[B_SHARD];
  for (let j = 0; j < m; j++) {
    const p = parts[arr[j]];
    if (p.t < 0) continue;
    const k = p.t / p.life;
    const w = p.s0 + (p.s1 - p.s0) * k;
    const s = p.set[(p.vi + ((p.t * p.spin) | 0)) & 7];
    ctx.globalAlpha = p.a * (1 - k);
    ctx.drawImage(s, p.x - w * 0.5, p.y - w * 0.5, w, w);
  }

  arr = bk[B_SPARK_U]; m = bn[B_SPARK_U];
  for (let j = 0; j < m; j++) {
    const p = parts[arr[j]];
    if (p.t < 0) continue;
    const k = p.t / p.life;
    const w = p.s0 + (p.s1 - p.s0) * k;
    ctx.globalAlpha = 1 - k;
    ctx.drawImage(p.set[p.vi], p.x - w * 0.5, p.y - w * 0.5, w, w);
  }

  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
}

/** Layer above enemy bullets: shockwaves, graze glints, flashes, degauss wobble + fringe. */
export function drawFxOver(ctx) {
  ctx.globalCompositeOperation = 'lighter';

  let arr = bk[B_RING], m = bn[B_RING];
  for (let j = 0; j < m; j++) {
    const p = parts[arr[j]];
    if (p.t < 0) continue;
    const k = p.t / p.life;
    const q = 1 - k;
    const e = 1 - q * q * q; // ease-out expansion
    const w = p.s0 + (p.s1 - p.s0) * e;
    ctx.globalAlpha = p.a * q;
    ctx.drawImage(p.spr, p.x - w * 0.5, p.y - w * 0.5, w, w);
  }

  arr = bk[B_GLINT]; m = bn[B_GLINT];
  for (let j = 0; j < m; j++) {
    const p = parts[arr[j]];
    if (p.t < 0) continue;
    const k = p.t / p.life;
    let w = k * 2.4;
    if (w > 1) w = 1;
    w = p.s0 + (p.s1 - p.s0) * w;
    ctx.globalAlpha = p.a * (1 - k * k);
    ctx.drawImage(p.spr, p.x - w * 0.5, p.y - w * 0.5, w, w);
  }

  arr = bk[B_SPARK_O]; m = bn[B_SPARK_O];
  for (let j = 0; j < m; j++) {
    const p = parts[arr[j]];
    if (p.t < 0) continue;
    const k = p.t / p.life;
    const w = p.s0 + (p.s1 - p.s0) * k;
    ctx.globalAlpha = 1 - k;
    ctx.drawImage(p.set[p.vi], p.x - w * 0.5, p.y - w * 0.5, w, w);
  }

  // Flash: colored rect + white rect crossfade (white core when strong, color tail fading).
  if (flashA > 0) {
    ctx.fillStyle = flashColor;
    ctx.globalAlpha = flashA * 0.8;
    ctx.fillRect(0, 0, PF_W, PF_H);
    ctx.fillStyle = PALETTE.white;
    ctx.globalAlpha = flashA * flashA * 0.85;
    ctx.fillRect(0, 0, PF_W, PF_H);
  }

  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';

  if (wobbleT > 0) drawWobble(ctx);
}

// Degauss spectacle: re-draw the current composed playfield in 24 horizontal strips,
// each offset by sin(y*0.13 + t*9)*amp, plus a rationed chromatic fringe.
// dpr handling: main.js draws with ctx.setTransform(dpr,0,0,dpr,0,0) and applyShake only
// adds a translate, so the current transform's .a component IS the dpr — verified against
// main.js fit()/draw(). The clip region is fixed in device space at clip() time, so
// temporarily switching to the identity transform cannot paint outside the playfield.
// getTransform() allocates one DOMMatrix, but only on wobble frames (~25 per event).
function drawWobble(ctx) {
  const m = ctx.getTransform();
  const dpr = m.a || 1;
  const wd = Math.round(PF_W * dpr);
  const hd = Math.round(PF_H * dpr);

  // Snapshot the live playfield into the copy canvas ('copy' replaces all prior content).
  wctx.globalCompositeOperation = 'copy';
  wctx.drawImage(ctx.canvas, 0, 0, wd, hd, 0, 0, wd, hd);

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const k = wobbleT / WOBBLE_LEN;
  const amp = WOBBLE_AMP * dpr * k * k; // ease-out
  const ph = (WOBBLE_LEN - wobbleT) * 9; // t*9 per spec
  const sh = hd / WOBBLE_STRIPS;
  const lh = PF_H / WOBBLE_STRIPS;
  for (let i = 0; i < WOBBLE_STRIPS; i++) {
    const sy = Math.round(i * sh);
    const sh2 = Math.round((i + 1) * sh) - sy;
    const off = Math.round(Math.sin((i + 0.5) * lh * 0.13 + ph) * amp);
    if (off !== 0) ctx.drawImage(wCan, 0, sy, wd, sh2, off, sy, wd, sh2);
  }

  // Chromatic fringe — rationed to wobble events only: double-blit at ±2px, 'lighter', low alpha.
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = 0.1 * k;
  const fr = Math.max(1, Math.round(2 * dpr));
  ctx.drawImage(wCan, 0, 0, wd, hd, fr, 0, wd, hd);
  ctx.drawImage(wCan, 0, 0, wd, hd, -fr, 0, wd, hd);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.setTransform(m);
}

/** Translate by the current shake offset — INTEGER pixels only (no subpixel smear). */
export function applyShake(ctx) {
  if (shakeX !== 0 || shakeY !== 0) ctx.translate(shakeX, shakeY);
}
