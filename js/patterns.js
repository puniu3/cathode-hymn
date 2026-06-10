// OWNER: content agent. Bullet pattern library — parameterized, composable, closure-free.
// All angles in radians, speeds px/s. Spawns through bullets.spawnBullet (may return null
// when the pool is full — every helper tolerates that). Aim helpers read G.player.
// Consumed only by enemies.js / boss.js / stage.js.

import { PF_W } from './constants.js';
import { G } from './state.js';
import { spawnBullet, SP } from './bullets.js';

const TAU = Math.PI * 2;

/** Angle from (x,y) to the player. */
export function aimAt(x, y) {
  return Math.atan2(G.player.y - y, G.player.x - x);
}

/** Single bullet along an angle. Returns the bullet or null. */
export function shot(x, y, ang, speed, sprite, r) {
  return spawnBullet(x, y, Math.cos(ang) * speed, Math.sin(ang) * speed, sprite, r);
}

/** Single bullet aimed at the player. */
export function aimedShot(x, y, speed, sprite, r) {
  return shot(x, y, aimAt(x, y), speed, sprite, r);
}

/** Evenly spaced ring of n bullets. */
export function ring(x, y, n, speed, sprite, r, ang0) {
  const step = TAU / n;
  for (let i = 0; i < n; i++) shot(x, y, ang0 + i * step, speed, sprite, r);
}

/** n-way fan centered on `center`, total angular width `spread`. */
export function nWay(x, y, center, n, spread, speed, sprite, r) {
  if (n === 1) { shot(x, y, center, speed, sprite, r); return; }
  const step = spread / (n - 1);
  const a0 = center - spread / 2;
  for (let i = 0; i < n; i++) shot(x, y, a0 + i * step, speed, sprite, r);
}

/** n-way fan aimed at the player. */
export function aimedFan(x, y, n, spread, speed, sprite, r) {
  nWay(x, y, aimAt(x, y), n, spread, speed, sprite, r);
}

/**
 * One step of a continuous spiral: `arms` bullets at ang0 + k*TAU/arms.
 * Caller owns and advances ang0 (e.g. in an enemy p-slot or boss module state) —
 * counter-rotating multi-arm mandalas come from running several at incommensurate rates.
 */
export function spiral(x, y, ang0, arms, speed, sprite, r) {
  const step = TAU / arms;
  for (let k = 0; k < arms; k++) shot(x, y, ang0 + k * step, speed, sprite, r);
}

/** Flower: ring of petal bullets that curve via spin (rad/s applied to velocity). */
export function flower(x, y, petals, speed, spin, sprite, r, ang0) {
  const step = TAU / petals;
  for (let i = 0; i < petals; i++) {
    const b = shot(x, y, ang0 + i * step, speed, sprite, r);
    if (b !== null) b.spin = spin;
  }
}

/** Aimed volley of accelerating red kunai (slow launch, accel along heading). */
export function kunaiVolley(x, y, n, spread, speed0, accel) {
  const center = aimAt(x, y);
  const step = n > 1 ? spread / (n - 1) : 0;
  const a0 = n > 1 ? center - spread / 2 : center;
  for (let i = 0; i < n; i++) {
    const a = a0 + i * step;
    const ca = Math.cos(a), sa = Math.sin(a);
    const b = spawnBullet(x, y, ca * speed0, sa * speed0, SP.accelKunai, 4);
    if (b !== null) { b.ax = ca * accel; b.ay = sa * accel; }
  }
}

/** Ring of accelerating bullets (red family by contract). */
export function accelRing(x, y, n, speed0, accel, sprite, r, ang0) {
  const step = TAU / n;
  for (let i = 0; i < n; i++) {
    const a = ang0 + i * step;
    const ca = Math.cos(a), sa = Math.sin(a);
    const b = spawnBullet(x, y, ca * speed0, sa * speed0, sprite, r);
    if (b !== null) { b.ax = ca * accel; b.ay = sa * accel; }
  }
}

/** Green popcorn scatter — random directions/speeds, bounce-enabled (p2 left at 0). */
export function scatterPop(x, y, n, sMin, sMax) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * TAU;
    const s = sMin + Math.random() * (sMax - sMin);
    shot(x, y, a, s, SP.popOrb, 4.5);
  }
}

/**
 * Wall sheet: n bullets laid along direction (dx,dy) from (x0,y0), all moving (vx,vy).
 * Two mirrored calls make crossing walls; slow amber rice sheets read as geometry.
 */
export function wallSheet(x0, y0, n, dx, dy, vx, vy, sprite, r) {
  for (let i = 0; i < n; i++) {
    spawnBullet(x0 + dx * i, y0 + dy * i, vx, vy, sprite, r);
  }
}

/**
 * Expanding polygon outline of slow amber rice — bullets placed on the perimeter of a
 * regular polygon moving radially outward, so the lattice shape holds as it grows.
 */
export function polygonRing(x, y, sides, perSide, speed, sprite, r, ang0) {
  const step = TAU / sides;
  for (let s = 0; s < sides; s++) {
    const a0 = ang0 + s * step, a1 = a0 + step;
    const x0 = Math.cos(a0), y0 = Math.sin(a0);
    const x1 = Math.cos(a1), y1 = Math.sin(a1);
    for (let i = 0; i < perSide; i++) {
      const f = i / perSide;
      const px = x0 + (x1 - x0) * f;
      const py = y0 + (y1 - y0) * f;
      const inv = speed / Math.sqrt(px * px + py * py);
      spawnBullet(x, y, px * inv, py * inv, sprite, r);
    }
  }
}

/** Slow lattice of amber rice forming geometry: two crossing diagonal sheets from the top. */
export function latticeWalls(y, n, speed) {
  const gap = PF_W / n;
  for (let i = 0; i < n; i++) {
    const x = gap * (i + 0.5);
    spawnBullet(x, y, speed * 0.42, speed, SP.geoRice, 4);
    spawnBullet(x, y, -speed * 0.42, speed, SP.geoRice, 4);
  }
}

/** Curtain rain: n bullets across the top with downward drift + jitter. */
export function curtainRain(n, speed, sprite, r) {
  for (let i = 0; i < n; i++) {
    const x = 8 + Math.random() * (PF_W - 16);
    const vy = speed * (0.8 + Math.random() * 0.45);
    const vx = (Math.random() - 0.5) * speed * 0.22;
    spawnBullet(x, -12, vx, vy, sprite, r);
  }
}

/**
 * One step of a boss mandala: several counter-rotating multi-arm spirals.
 * phases = caller-owned array of current arm angles (advanced outside at incommensurate
 * rates, canonically 0.31 / -0.47 / 0.73 rad/s scaled), one spiral per phase entry.
 */
export function mandalaStep(x, y, phases, arms, speed, sprite, r) {
  for (let i = 0; i < phases.length; i++) {
    spiral(x, y, phases[i], arms, speed + i * 14, sprite, r);
  }
}

export const patterns = {
  aimAt, shot, aimedShot, ring, nWay, aimedFan, spiral, flower,
  kunaiVolley, accelRing, scatterPop, wallSheet, polygonRing,
  latticeWalls, curtainRain, mandalaStep,
};
