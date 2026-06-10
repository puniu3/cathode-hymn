// OWNER: audio agent. All sound: synthesized SFX + procedural multi-track soundtrack.
// Pure Web Audio (oscillators / noise buffers / biquads / delays / waveshaper). No samples.
//
// HARD RULES (see CONTRACTS.md "Audio"):
// - AudioContext created lazily in ensureAudio(), never at module load.
// - Master chain: layerGains -> masterGain -> DynamicsCompressor brick-wall limiter
//   (threshold -6dB, knee 0, ratio 20, attack 0.003, release 0.1) -> destination.
// - Mute = ctx.suspend() (kills scheduled tails immediately); persist mute in localStorage('bh.muted').
// - Music: two-clock lookahead scheduler (~25ms tick, ~0.12s lookahead) driven from updateAudio.
// - Music intensity layers follow G.intensity each frame (smoothly).
// - Throttle spammy sfx internally (player shot fires ~12-15/s; don't stack 15 full-gain voices).

/**
 * Conductor: beat broadcast for music-synced visuals (see DESIGN.md). Updated every
 * updateAudio tick. beatPhase ramps 0..1 each beat. Before audio unlock, synthesize
 * beatPhase from G.time at the current track's BPM so visuals still breathe.
 * Other modules import { conductor } and READ it only.
 */
export const conductor = {
  bpm: 100, bar: 0, beat: 0, sixteenth: 0, beatPhase: 0, section: 'title',
  // 64-sample time-domain waveform from an AnalyserNode on the music bus, refreshed each
  // updateAudio tick (zeros before unlock) — background.js strokes this as the oscilloscope ribbon.
  wave: new Float32Array(64),
};

/**
 * Idempotent. Called by main on every keydown — create/resume the AudioContext on first call,
 * then start whatever music() was last requested.
 */
export function ensureAudio() {
  // TODO IMPLEMENT (audio agent)
}

/**
 * One-shot synthesized cue. Canonical names (implement ALL; consumers use ONLY these):
 * 'shot','enemyHit','enemyDie','bigDie','playerDie','bomb','graze','item','power',
 * 'extend','phaseBreak','bossWarn','select','pause','cancel'
 * 'graze' is pitch-quantized to key + snapped to the next 16th (DESIGN.md).
 * 'cancel' is the rising in-key gliss for bullet->gem cascades (call once per cascade).
 */
export function sfx(name) {
  // TODO IMPLEMENT (audio agent)
}

/**
 * Switch soundtrack: 'title' | 'stage' | 'boss' | 'win' | 'gameover' | null (stop).
 * If audio is not yet unlocked, remember the request and start it on unlock.
 * Crossfade or quick duck between tracks.
 */
export function music(name) {
  // TODO IMPLEMENT (audio agent)
}

/** Pause menu: duck/halt music + sfx while true (game keeps drawing). */
export function setPaused(b) {
  // TODO IMPLEMENT (audio agent)
}

/** M key. Mute = ctx.suspend(), unmute = resume. Persist across reloads. */
export function toggleMute() {
  // TODO IMPLEMENT (audio agent)
}

/** Scheduler tick — called every update step (60Hz), all modes. Reads G.intensity. */
export function updateAudio(dt) {
  // TODO IMPLEMENT (audio agent)
}
