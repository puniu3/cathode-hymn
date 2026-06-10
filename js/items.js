// OWNER: player agent. Pickup items (uses shared G.items pool).
// Spawned by enemies/boss on death; collected via main.js collision -> collectItem.

import { G } from './state.js';

/** Clear module-local item state at run start (pool itself is cleared by resetRun). */
export function resetItems() {
  // TODO IMPLEMENT (player agent)
}

/**
 * Spawn a falling pickup. type: 'power' | 'point' | 'life' | 'bomb'.
 * Pops upward briefly, then falls; magnets to the player within ~110px, or always when
 * the player is above PLAYER.itemLineY (point-of-collection line).
 */
export function spawnItem(x, y, type) {
  // TODO IMPLEMENT (player agent)
}

export function updateItems(dt) {
  // TODO IMPLEMENT (player agent)
}

export function drawItems(ctx) {
  // TODO IMPLEMENT (player agent)
}

/**
 * Apply item effect per CONTRACTS.md (power/point/life/bomb: sfx, floater, score...)
 * AND release the item from G.items. Called by main.js on pickup overlap.
 */
export function collectItem(item) {
  // TODO IMPLEMENT (player agent)
  G.items.release(item);
}
