// OWNER: vfx agent. Particles (private pool), explosions, sparks, shockwaves, screen shake,
// full-screen flashes. Pre-rendered glow sprites only (sprites.makeGlow etc.) — no shadowBlur
// in draw loops. Additive ('lighter') set per batch, not per particle.

/** Clear all live effects (run start). */
export function resetVfx() {
  // TODO IMPLEMENT (vfx agent)
}

/**
 * Stamp a glow sprite into the phosphor persistence buffer (the signature CATHODE HYMN
 * effect — full-res offscreen faded by destination-out ~0.12/frame, drawn in drawFxUnder).
 * Called by player trail, explosions, and bullets' glow twins. Must be allocation-free
 * and cheap enough for ~hundreds of stamps/frame.
 */
export function stampGlow(sprite, x, y, scale) {
  // TODO IMPLEMENT (vfx agent)
}

/**
 * Explosion burst. opts (all optional): { color, count, speed, size, life, kind }.
 * kind lets the agent offer variants ('soft' | 'explosion' | 'bossDeath' | ...).
 */
export function burst(x, y, opts) {
  // TODO IMPLEMENT (vfx agent)
}

/** Small directional sparks (bullet kills, item pops). */
export function sparks(x, y, count, color) {
  // TODO IMPLEMENT (vfx agent)
}

/** Tiny glint at graze point + audio-visual reward feel. Called per graze by main.js. */
export function grazeFx(x, y) {
  // TODO IMPLEMENT (vfx agent)
}

/** Kick screen shake; amount is px-scale impulse, decays internally. Stacks with cap. */
export function addShake(amount) {
  // TODO IMPLEMENT (vfx agent)
}

/** Full-playfield color flash (bombs, phase breaks, player death). strength 0..1, decays. */
export function flash(color, strength) {
  // TODO IMPLEMENT (vfx agent)
}

/** Expanding glowing ring (bomb edge, boss phase break telegraph). */
export function shockwave(x, y, color, maxR) {
  // TODO IMPLEMENT (vfx agent)
}

export function updateVfx(dt) {
  // TODO IMPLEMENT (vfx agent)
}

/** Layer below enemy bullets: explosions, debris, trails. Called after drawPlayer. */
export function drawFxUnder(ctx) {
  // TODO IMPLEMENT (vfx agent)
}

/** Layer above enemy bullets: graze glints, flashes, shockwaves. Last world-space layer. */
export function drawFxOver(ctx) {
  // TODO IMPLEMENT (vfx agent)
}

/** ctx.translate by current shake offset. Called inside the clipped world transform. */
export function applyShake(ctx) {
  // TODO IMPLEMENT (vfx agent)
}
