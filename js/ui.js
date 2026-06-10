// OWNER: ui agent. HUD side panel (x in [PF_W, CANVAS_W)), boss health bar (over playfield),
// score floaters, title / pause / game-over / win screens. Reads G (score, hiScore, lives,
// bombs, power, graze, boss, mode...). Fonts: canvas-stack fonts only (no webfont loading);
// pick something with character via font stacks + letterspacing + procedural ornament.

/** Reset transient UI state (floaters, animations) at run start. */
export function resetUI() {
  // TODO IMPLEMENT (ui agent)
}

export function updateUI(dt) {
  // TODO IMPLEMENT (ui agent)
}

/** Rising score/text popup in world space. */
export function floater(x, y, text, color) {
  // TODO IMPLEMENT (ui agent)
}

/**
 * Side panel: score/hi-score (animated count-up), lives & bombs as icons, power gauge,
 * graze counter, controls hint. ALSO draws the boss bar + boss timer over the playfield
 * top when G.boss is non-null. Drawn every non-title frame, unclipped.
 */
export function drawHUD(ctx) {
  // TODO IMPLEMENT (ui agent)
}

/** Full-canvas title screen over the animated background: logo, 'PRESS ENTER', controls, hi-score. */
export function drawTitle(ctx) {
  // TODO IMPLEMENT (ui agent)
}

export function drawPause(ctx) {
  // TODO IMPLEMENT (ui agent)
}

export function drawGameOver(ctx) {
  // TODO IMPLEMENT (ui agent)
}

/** Victory: stats (score, graze, lives left), 'ENTER to return'. */
export function drawWin(ctx) {
  // TODO IMPLEMENT (ui agent)
}
