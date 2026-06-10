// OWNER: content agent. The stage script: a ~3.5-4 min timeline of waves -> midboss ->
// waves -> boss -> win. Owns G.stageT, G.intensity (0..1, drives music layers + background
// energy) and G.section. May call audio.music()/sfx() for section transitions (e.g. 'boss').
// Sets G.mode='win' (after a beat of calm) when the boss falls.

import { G } from './state.js';

export function resetStage() {
  // TODO IMPLEMENT (content agent)
  G.stageT = 0;
}

export function updateStage(dt) {
  // TODO IMPLEMENT (content agent)
}
