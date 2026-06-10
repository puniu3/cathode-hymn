// OWNER: content agent. Enemy bullet pool driver + bullet sprite atlas.
// All sprites pre-baked at init (orbs with a 1px near-black rim between halo and body for
// readability over bloom; pre-rotated 16-frame strips for rice/kunai — frame from velocity
// angle, never ctx.rotate). Zero allocations in update/draw loops.

import { PF_W, PF_H, CULL_MARGIN, PALETTE } from './constants.js';
import { offCanvas, withAlpha, makeGlow } from './sprites.js';
import { G, addScore } from './state.js';
import { stampGlow, sparks } from './vfx.js';
import { sfx, conductor } from './audio.js';

/** Named sprite ids — color families per DESIGN.md behavior contract:
 *  magenta=aimed, amber=static geometry, red=accelerating, green=popcorn/bounce,
 *  violet=elite, gold=boss. */
export const SP = {};

// ---- atlas registry (parallel arrays — hot-loop friendly) ----
const IMG = [];    // canvas (strips: 16 frames laid out horizontally)
const FW = [];     // frame width
const FH = [];     // frame height
const HFW = [];    // half frame width
const HFH = [];    // half frame height
const STRIP = [];  // 1 = 16-frame directional strip
const GLOW = [];   // small glow twin sprite for the persistence buffer

function reg(name, img, fw, fh, strip, glow) {
  const id = IMG.length;
  IMG.push(img); FW.push(fw); FH.push(fh);
  HFW.push(fw / 2); HFH.push(fh / 2);
  STRIP.push(strip ? 1 : 0); GLOW.push(glow);
  SP[name] = id;
  return id;
}

// Orb: soft halo -> 1px+ near-black rim -> saturated body -> white-hot core.
function bakeOrb(r, color) {
  const size = Math.ceil(r * 5) + 4;
  const c = offCanvas(size, size);
  const g = c.getContext('2d');
  const cx = size / 2, cy = size / 2;
  const halo = g.createRadialGradient(cx, cy, 0, cx, cy, r * 2.4);
  halo.addColorStop(0, withAlpha(color, 0.9));
  halo.addColorStop(0.45, withAlpha(color, 0.36));
  halo.addColorStop(1, withAlpha(color, 0));
  g.fillStyle = halo;
  g.fillRect(0, 0, size, size);
  // near-black rim (judge graft: keeps cores readable over heavy bloom)
  g.fillStyle = PALETTE.bgDeep;
  g.beginPath(); g.arc(cx, cy, r * 1.05 + 1.4, 0, Math.PI * 2); g.fill();
  g.fillStyle = color;
  g.beginPath(); g.arc(cx, cy, r * 1.05, 0, Math.PI * 2); g.fill();
  g.fillStyle = PALETTE.white;
  g.beginPath(); g.arc(cx, cy, r * 0.55, 0, Math.PI * 2); g.fill();
  return c;
}

function traceShape(g, L, w, kunai) {
  g.beginPath();
  if (kunai) {
    g.moveTo(L, 0);
    g.lineTo(-L * 0.5, w);
    g.lineTo(-L * 0.82, 0);
    g.lineTo(-L * 0.5, -w);
  } else { // rice: pointed both ends
    g.moveTo(L, 0);
    g.quadraticCurveTo(0, w * 1.6, -L, 0);
    g.quadraticCurveTo(0, -w * 1.6, L, 0);
  }
  g.closePath();
}

// 16-frame pre-rotated strip for slender pointed shapes. r = collision radius.
function bakeStrip(r, color, kunai) {
  const L = r * (kunai ? 2.9 : 2.5);
  const w = r * (kunai ? 0.85 : 0.95);
  const fs = Math.ceil(L * 2 + 10);
  const c = offCanvas(fs * 16, fs);
  const g = c.getContext('2d');
  for (let f = 0; f < 16; f++) {
    const ang = (f * Math.PI * 2) / 16;
    g.save();
    g.translate(f * fs + fs / 2, fs / 2);
    g.rotate(ang);
    // elliptical halo
    g.save();
    g.scale(1, 0.55);
    const halo = g.createRadialGradient(0, 0, 0, 0, 0, L * 1.55);
    halo.addColorStop(0, withAlpha(color, 0.8));
    halo.addColorStop(0.5, withAlpha(color, 0.3));
    halo.addColorStop(1, withAlpha(color, 0));
    g.fillStyle = halo;
    g.fillRect(-L * 1.6, -L * 1.6, L * 3.2, L * 3.2);
    g.restore();
    // near-black rim
    g.strokeStyle = PALETTE.bgDeep;
    g.lineWidth = 2.6;
    traceShape(g, L, w, kunai);
    g.stroke();
    // body
    g.fillStyle = color;
    traceShape(g, L, w, kunai);
    g.fill();
    // white-hot core
    g.fillStyle = PALETTE.white;
    traceShape(g, L * 0.55, w * 0.45, kunai);
    g.fill();
    g.restore();
  }
  return { c, fs };
}

// ---- bake the atlas ----
(function init() {
  const B = PALETTE.bullets;
  const glows = [];
  for (let i = 0; i < 6; i++) glows.push(makeGlow(9, B[i]));
  // orbs: two sizes per family (collision r ~4.5 / ~7)
  const small = 4.5, big = 7;
  function orbPair(nameS, nameB, ci) {
    let img = bakeOrb(small, B[ci]);
    reg(nameS, img, img.width, img.height, false, glows[ci]);
    img = bakeOrb(big, B[ci]);
    reg(nameB, img, img.width, img.height, false, glows[ci]);
  }
  orbPair('aimedOrb', 'aimedBig', 0);   // magenta — aimed
  orbPair('geoOrb', 'geoBig', 1);       // amber — static geometry
  orbPair('redOrb', 'redBig', 2);       // red — accelerating
  orbPair('popOrb', 'popBig', 3);       // green — popcorn / bounce
  orbPair('eliteOrb', 'eliteBig', 4);   // violet — elite
  orbPair('bossOrb', 'bossBig', 5);     // gold — boss
  // directional strips
  let s = bakeStrip(4, B[1], false);
  reg('geoRice', s.c, s.fs, s.fs, true, glows[1]);
  s = bakeStrip(4, B[2], true);
  reg('accelKunai', s.c, s.fs, s.fs, true, glows[2]);
  s = bakeStrip(4, B[4], false);
  reg('eliteRice', s.c, s.fs, s.fs, true, glows[4]);
  s = bakeStrip(4, B[5], false);
  reg('bossRice', s.c, s.fs, s.fs, true, glows[5]);
})();

// green family ids (bounce once off side walls; b.p2 is the bounce-used flag)
const POP_A = SP.popOrb, POP_B = SP.popBig;

const F2A = 16 / (Math.PI * 2); // velocity angle -> strip frame

/**
 * Spawn an enemy bullet. Returns the bullet (set ax/ay/spin/fn/p0..p2 afterwards) or null.
 * Resets ALL fields (pool objects are recycled dirty).
 */
export function spawnBullet(x, y, vx, vy, sprite, r) {
  const b = G.bullets.spawn();
  if (b === null) return null;
  b.x = x; b.y = y; b.vx = vx; b.vy = vy;
  b.ax = 0; b.ay = 0; b.spin = 0;
  b.r = r;
  b.sprite = sprite;
  b.t = 0;
  b.grazed = false;
  b.fn = null;
  b.p0 = 0; b.p1 = 0; b.p2 = 0;
  return b;
}

/** Integrate all bullets (spin rotates velocity, acc, pos, fn hook, green bounce), cull. */
export function updateBullets(dt) {
  const arr = G.bullets.items;
  const pool = G.bullets;
  const xMin = -CULL_MARGIN, xMax = PF_W + CULL_MARGIN;
  const yMin = -CULL_MARGIN, yMax = PF_H + CULL_MARGIN;
  for (let i = 0; i < arr.length; i++) {
    const b = arr[i];
    if (!b.active) continue;
    b.t += dt;
    if (b.spin !== 0) {
      const a = b.spin * dt;
      const ca = Math.cos(a), sa = Math.sin(a);
      const vx = b.vx * ca - b.vy * sa;
      b.vy = b.vx * sa + b.vy * ca;
      b.vx = vx;
    }
    if (b.ax !== 0 || b.ay !== 0) {
      b.vx += b.ax * dt;
      b.vy += b.ay * dt;
      // accelerating (red) family caps at 380 px/s so rage stays dodgeable
      if (b.vx * b.vx + b.vy * b.vy > 144400) { b.ax = 0; b.ay = 0; }
    }
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    if (b.fn !== null) b.fn(b, dt);
    // green family: bounce once off the side walls (p2 = bounce-used flag)
    if ((b.sprite === POP_A || b.sprite === POP_B) && b.p2 < 1) {
      if ((b.x < b.r && b.vx < 0) || (b.x > PF_W - b.r && b.vx > 0)) {
        b.vx = -b.vx;
        b.p2 = 1;
      }
    }
    if (b.x < xMin || b.x > xMax || b.y < yMin || b.y > yMax) pool.release(b);
  }
}

/**
 * Tight draw loop from the pre-baked atlas. Orb halos scale-pulse ~4% on the beat
 * (shared phase from conductor). Every 4th bullet stamps a glow twin into the phosphor
 * persistence buffer (vfx.stampGlow) for the phosphor-river look.
 */
export function drawBullets(ctx) {
  const arr = G.bullets.items;
  // sharp on the kick, decaying over the beat
  const pulse = 1 + 0.04 * (1 - conductor.beatPhase);
  const frame = G.frame;
  for (let i = 0; i < arr.length; i++) {
    const b = arr[i];
    if (!b.active) continue;
    const id = b.sprite;
    if (((i + frame) & 3) === 0) stampGlow(GLOW[id], b.x, b.y, 1);
    if (STRIP[id] === 1) {
      const f = ((Math.atan2(b.vy, b.vx) * F2A + 16.5) | 0) & 15;
      const fw = FW[id];
      ctx.drawImage(IMG[id], f * fw, 0, fw, FH[id], b.x - HFW[id], b.y - HFH[id], fw, FH[id]);
    } else {
      const dw = FW[id] * pulse, dh = FH[id] * pulse;
      ctx.drawImage(IMG[id], b.x - dw * 0.5, b.y - dh * 0.5, dw, dh);
    }
  }
}

/**
 * Release every enemy bullet. asSparks: +100 each (one addScore), subsampled gold
 * sparks, ONE sfx('cancel') for the whole cascade.
 */
export function clearBullets(asSparks) {
  const arr = G.bullets.items;
  const pool = G.bullets;
  let n = 0;
  for (let i = 0; i < arr.length; i++) {
    const b = arr[i];
    if (!b.active) continue;
    if (asSparks && (n & 3) === 0) sparks(b.x, b.y, 2, PALETTE.bullets[5]);
    n++;
    pool.release(b);
  }
  if (asSparks && n > 0) {
    addScore(n * 100);
    sfx('cancel');
  }
}
