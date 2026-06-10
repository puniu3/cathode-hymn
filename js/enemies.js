// OWNER: content agent. Enemy types, movement/firing scripts, deaths/drops.
// The boss is ALSO an entry in G.enemies (boss=true) so main.js collision stays uniform;
// boss brain lives in boss.js, driven from stage.js.

import { G } from './state.js';

export function resetEnemies() {
  // TODO IMPLEMENT (content agent)
  G.enemies.clear();
}

/**
 * Spawn an enemy. opts: { type, x, y, hp, r, fn, score, dropPower, dropPoint, ... }.
 * Returns enemy or null. Callers: stage.js, boss.js.
 */
export function spawnEnemy(opts) {
  // TODO IMPLEMENT (content agent)
  return null;
}

export function updateEnemies(dt) {
  // TODO IMPLEMENT (content agent)
}

/** Includes boss rendering. Pre-rendered sprites; hit-flash via flash timer. */
export function drawEnemies(ctx) {
  // TODO IMPLEMENT (content agent)
}

/**
 * Apply damage. Handles hit flash/sfx; on death: vfx burst, sfx, item drops via items.spawnItem,
 * addScore. Boss entries route into boss.js phase logic instead of dying outright.
 */
export function damageEnemy(e, dmg) {
  // TODO IMPLEMENT (content agent)
}

/** Bomb support: damage every active enemy (boss takes reduced/full per content tuning). */
export function damageAllEnemies(dmg) {
  // TODO IMPLEMENT (content agent)
}
