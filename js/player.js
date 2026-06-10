// OWNER: player agent. Player ship + player shots. Items live in items.js (also yours).
// Consumes: input keys/pressed, G, sprites helpers, vfx, audio, ui.floater,
// enemies.damageAllEnemies + bullets.clearBullets (bomb), items.spawnItem (death power drop).

import { G } from './state.js';

/** Reset player to start position (alive, brief invuln, clear trail/shots module state). */
export function resetPlayer() {
  // TODO IMPLEMENT (player agent)
  G.player.alive = true;
}

/**
 * Movement (arrows, Shift focus), firing (Z/Space hold, power 0-4 streams), bombing (X,
 * the DEGAUSS — see CONTRACTS.md), death/respawn state machine, burn-in ghost when camping.
 * Runs only in play mode, not paused.
 */
export function updatePlayer(dt) {
  // TODO IMPLEMENT (player agent)
}

/** Ship + engine plume trail + orbiting options + focus hitbox indicator + graze-charge glow. */
export function drawPlayer(ctx) {
  // TODO IMPLEMENT (player agent)
}

/**
 * Called by main.js collision when a bullet/body touches the hitbox. Must be idempotent
 * within a frame. Death slow-mo/world-hold via G.player.deathT, vfx/sfx, drop power items,
 * lose life, respawn with PLAYER.respawnInvuln, restore bombs; out of lives -> G.mode='gameover'.
 */
export function killPlayer() {
  // TODO IMPLEMENT (player agent)
}

/** Integrate player shots, cull offscreen. */
export function updateShots(dt) {
  // TODO IMPLEMENT (player agent)
}

export function drawShots(ctx) {
  // TODO IMPLEMENT (player agent)
}
