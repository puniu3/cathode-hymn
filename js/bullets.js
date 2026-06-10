// OWNER: content agent. Enemy bullet pool driver + bullet sprite atlas.
// Sprite ids are module-internal; expose named ids via SP for patterns/enemies/boss.

import { G } from './state.js';

/** Named sprite ids (fill in at init: pre-rendered via sprites.makeBullet, multiple colors/sizes). */
export const SP = {};

/**
 * Spawn an enemy bullet. Returns the bullet (set ax/ay/spin/fn/p0..p2 on it afterwards) or null if pool full.
 * Resets ALL bullet fields.
 */
export function spawnBullet(x, y, vx, vy, sprite, r) {
  // TODO IMPLEMENT (content agent)
  return null;
}

/** Integrate all bullets (vel += acc, dir += spin, pos += vel, fn hook), cull at CULL_MARGIN. */
export function updateBullets(dt) {
  // TODO IMPLEMENT (content agent)
}

/**
 * drawImage per bullet from pre-rendered atlas. No shadowBlur, no per-bullet save/restore;
 * pre-rotated 16-frame strips for directional shapes (frame from velocity angle).
 * Optionally stamp glow twins into vfx.stampGlow (subsampled) for the phosphor-river look.
 * Beat pulse: scale halos ~4% by conductor.beatPhase.
 */
export function drawBullets(ctx) {
  // TODO IMPLEMENT (content agent)
}

/**
 * Release every enemy bullet; when asSparks, each releases a small vfx spark + 100 pts.
 * Used by bombs and on boss phase break.
 */
export function clearBullets(asSparks) {
  // TODO IMPLEMENT (content agent)
}
