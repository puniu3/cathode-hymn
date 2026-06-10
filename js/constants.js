// Shared tunables and palette. Module-local tuning belongs in the owning module, not here.
// PALETTE values are finalized from DESIGN.md — reference colors by key, never by literal hex.

export const PF_W = 600;            // playfield logical px
export const PF_H = 800;
export const HUD_W = 300;
export const CANVAS_W = PF_W + HUD_W;   // 900
export const CANVAS_H = PF_H;           // 800

export const STEP = 1 / 60;         // fixed update timestep, seconds
export const CULL_MARGIN = 48;      // bullets/enemies released this far outside the playfield

export const PLAYER = {
  speed: 330,                       // px/s
  focusSpeed: 145,
  hitR: 3,                          // true hitbox radius
  grazeR: 18,
  pickupR: 30,
  itemLineY: 200,                   // player above this y => all items magnet to player
  startX: PF_W / 2,
  startY: PF_H - 90,
  respawnInvuln: 3.0,               // seconds
  startLives: 3,
  startBombs: 3,
  maxPower: 4,
};

export const CAPS = {
  bullets: 4000,
  shots: 256,
  enemies: 96,
  items: 320,
};

export const EXTEND_SCORES = [1_500_000, 4_000_000, 8_000_000];

// CATHODE HYMN palette — see DESIGN.md for roles. Bullet color = behavior contract:
// [0] magenta aimed, [1] amber static geometry, [2] red accelerating, [3] green bounce/popcorn,
// [4] violet elite, [5] gold boss/gems. Cyan belongs to the player only.
export const PALETTE = {
  bgDeep:      '#04060F',
  bgMid:       '#140B2E',
  bgNear:      '#1F3A5F',
  bgAccent:    '#35608F',
  player:      '#AEF7FF',
  playerTrail: '#00E5FF',
  shot:        '#00E5FF',
  bullets:     ['#FF2D95', '#FFB300', '#FF4D29', '#B6FF3C', '#7C4DFF', '#FFD24A'],
  enemyA:      '#B6FF3C',
  enemyB:      '#7C4DFF',
  boss:        '#FFD24A',
  bossAccent:  '#FF4D29',
  itemPower:   '#FF4D29',
  itemPoint:   '#FFD24A',
  itemLife:    '#33FF77',
  itemBomb:    '#7C4DFF',
  ui:          '#33FF77',
  uiBright:    '#EAFFEE',
  uiDim:       '#1E7A44',
  danger:      '#FF4D29',
  graze:       '#FFD24A',
  white:       '#FFFFFF',
};
