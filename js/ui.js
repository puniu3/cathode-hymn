// OWNER: ui agent. HUD side panel (x in [PF_W, CANVAS_W)), boss health bar (over playfield),
// score floaters, title / pause / game-over / win screens, and the CRT dressing overlay
// (scanlines + vignette) over the playfield. Reads G; never writes gameplay state.
// Fonts: monospace stack only — no webfonts. All glow pre-baked at init; no shadowBlur/filter.

import { PF_W, PF_H, HUD_W, CANVAS_W, CANVAS_H, PLAYER, PALETTE } from './constants.js';
import { offCanvas, withAlpha } from './sprites.js';
import { G } from './state.js';
import { conductor } from './audio.js';

// ---------------------------------------------------------------------------
// fonts / letterspacing (constant strings — never built per frame)
// ---------------------------------------------------------------------------
const MONO = '"Courier New", monospace';
const F_TINY  = '10px ' + MONO;
const F_LABEL = 'bold 11px ' + MONO;
const F_TEXT  = '13px ' + MONO;
const F_NUM   = 'bold 16px ' + MONO;
const F_SECT  = 'bold 14px ' + MONO;
const F_SPELL = 'bold 15px ' + MONO;
const F_FLOAT = 'bold 13px ' + MONO;
const F_MID   = 'bold 20px ' + MONO;
const F_BIG   = 'bold 34px ' + MONO;
const F_SCORE = 'bold 26px ' + MONO;

const LS0 = '0px', LS2 = '2px', LS3 = '3px', LS4 = '4px', LS6 = '6px';

// ---------------------------------------------------------------------------
// layout constants
// ---------------------------------------------------------------------------
const SL = PF_W + 28;            // panel left text x (screen)
const SR = PF_W + HUD_W - 28;    // panel right text x (screen)
const ICON_X0 = PF_W + 27;       // first life/bomb icon top-left x (20px icons, 26px step)
const LIVES_Y = 236, BOMBS_Y = 308; // icon top-left y
const GAUGE_X0 = PF_W + 30, GAUGE_Y = 380, GAUGE_W = 53, GAUGE_H = 12, GAUGE_STEP = 62;

// boss bar geometry (playfield space)
const BBX = 16, BBY = 10, BBW = PF_W - 32, BBH = 11;
const SPELL_Y = 58;
const SPELL_ADV = 9;             // 0.6em advance of 15px Courier (monospace, no letterspacing)

// pre-mixed rgba strings (never call withAlpha per frame)
const C_TUBE_BG     = withAlpha(PALETTE.uiDim, 0.22);
const C_TUBE_GHOST  = withAlpha(PALETTE.uiDim, 0.6);
const C_TUBE_EDGE   = withAlpha(PALETTE.uiDim, 0.85);
const C_PIP_OFF     = withAlpha(PALETTE.uiDim, 0.8);
const C_TIMER       = withAlpha(PALETTE.graze, 0.85);
const C_SPELL_GHOST = withAlpha(PALETTE.uiDim, 0.45);
const C_FLOAT_SHADOW= withAlpha(PALETTE.bgDeep, 0.85);
const C_DIM_TITLE   = withAlpha(PALETTE.bgDeep, 0.5);
const C_DIM_PAUSE   = withAlpha(PALETTE.bgDeep, 0.62);
const C_DIM_OVER    = withAlpha(PALETTE.bgDeep, 0.78);
const C_DIM_WIN     = withAlpha(PALETTE.bgDeep, 0.6);
const C_RULE        = withAlpha(PALETTE.uiDim, 0.7);

const FLAVOR = [
  'INSERT COIN',
  'FREE PLAY — PHOSPHOR AT 12%',
  'ATTRACT MODE: 14,610 HOURS',
  'LAST SERVICE 1991-03-22',
  'THE TUBE REMEMBERS',
];

// ---------------------------------------------------------------------------
// module state
// ---------------------------------------------------------------------------
const FLOATER_CAP = 64;
const floaters = new Array(FLOATER_CAP);
for (let i = 0; i < FLOATER_CAP; i++) {
  floaters[i] = { active: false, x: 0, y: 0, t: 0, life: 1, text: '', color: '' };
}
let floaterCount = 0;

let dispScore = 0;           // eased display score
let scorePop = 0;            // 0..1 pop envelope on big jumps
let grazePop = 0;
let lastScore = 0, lastGraze = 0;
let scoreVal = -1, scoreStr = '00000000';
let hiVal = -1, hiStr = '00000000';
let grazeVal = -1, grazeStr = '0';
let lastSection = null, sectionStr = '';

// boss bar trackers
let bossGhost = 0;           // burn-in ghost hp fraction (lags current)
let lastBossPhase = -1;
let timerMax = 0.001;
let lastSpell;               // sentinel undefined => first compare always fires
let spellText = '', spellSub = '', spellLen = 0, spellChars = 0, spellShown = 0, spellX = 0;
let lastBossName, bossNameStr = '';

// overlay (gameover/win) reveal clock + cached stat lines
let overlayT = 0;
let lastMode = 'title';
const goLines = ['', '', '']; let goCount = 0;
const winLines = ['', '', '', '']; let winCount = 0;

// baked canvases
let inited = false;
let panelC, crtC, logoC, bandC, goC, winC, shipIcon, coilIcon;

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------
function clamp01(v) { return v < 0 ? 0 : (v > 1 ? 1 : v); }

function pad8(n) {
  let s = String(n | 0);
  while (s.length < 8) s = '0' + s;
  return s;
}

function cornerTick(g, x, y, sx, sy) {
  g.beginPath();
  g.moveTo(x + sx * 12, y);
  g.lineTo(x, y);
  g.lineTo(x, y + sy * 12);
  g.stroke();
}

// ---------------------------------------------------------------------------
// bakes (init-time only)
// ---------------------------------------------------------------------------
function bakeIcons() {
  // life: white-cyan delta ship
  shipIcon = offCanvas(20, 20);
  let g = shipIcon.getContext('2d');
  let grad = g.createRadialGradient(10, 10, 1, 10, 10, 10);
  grad.addColorStop(0, withAlpha(PALETTE.playerTrail, 0.45));
  grad.addColorStop(1, withAlpha(PALETTE.playerTrail, 0));
  g.fillStyle = grad;
  g.fillRect(0, 0, 20, 20);
  g.beginPath();
  g.moveTo(10, 2.5); g.lineTo(16.5, 16.5); g.lineTo(10, 12.5); g.lineTo(3.5, 16.5);
  g.closePath();
  g.fillStyle = PALETTE.player;
  g.fill();
  g.strokeStyle = withAlpha(PALETTE.white, 0.8);
  g.lineWidth = 1;
  g.stroke();

  // bomb: violet degauss coil
  coilIcon = offCanvas(20, 20);
  g = coilIcon.getContext('2d');
  grad = g.createRadialGradient(10, 10, 1, 10, 10, 10);
  grad.addColorStop(0, withAlpha(PALETTE.itemBomb, 0.5));
  grad.addColorStop(1, withAlpha(PALETTE.itemBomb, 0));
  g.fillStyle = grad;
  g.fillRect(0, 0, 20, 20);
  g.strokeStyle = PALETTE.itemBomb;
  g.lineWidth = 2;
  g.beginPath(); g.arc(10, 10, 6, 0, Math.PI * 2); g.stroke();
  g.strokeStyle = withAlpha(PALETTE.uiBright, 0.9);
  g.lineWidth = 1.2;
  g.beginPath();
  g.moveTo(6, 12.5); g.lineTo(14, 8.5);
  g.moveTo(6.5, 9.5); g.lineTo(13.5, 5.8);
  g.stroke();
  g.fillStyle = PALETTE.white;
  g.fillRect(9, 9, 2, 2);
}

function bakePanel() {
  panelC = offCanvas(HUD_W, CANVAS_H);
  const g = panelC.getContext('2d');
  g.fillStyle = PALETTE.bgDeep;
  g.fillRect(0, 0, HUD_W, CANVAS_H);

  // baked phosphor glow wash behind the readouts
  let grad = g.createRadialGradient(150, 260, 20, 150, 260, 420);
  grad.addColorStop(0, withAlpha(PALETTE.ui, 0.07));
  grad.addColorStop(1, withAlpha(PALETTE.ui, 0));
  g.fillStyle = grad;
  g.fillRect(0, 0, HUD_W, CANVAS_H);
  grad = g.createLinearGradient(0, 0, 0, CANVAS_H);
  grad.addColorStop(0, withAlpha(PALETTE.bgNear, 0.10));
  grad.addColorStop(0.5, withAlpha(PALETTE.bgNear, 0));
  grad.addColorStop(1, withAlpha(PALETTE.bgMid, 0.14));
  g.fillStyle = grad;
  g.fillRect(0, 0, HUD_W, CANVAS_H);

  // bezel frames + corner ticks (CRT cabinet)
  g.strokeStyle = withAlpha(PALETTE.ui, 0.4);
  g.lineWidth = 2;
  g.strokeRect(7, 7, HUD_W - 14, CANVAS_H - 14);
  g.strokeStyle = withAlpha(PALETTE.uiDim, 0.9);
  g.lineWidth = 1;
  g.strokeRect(12.5, 12.5, HUD_W - 25, CANVAS_H - 25);
  g.strokeStyle = withAlpha(PALETTE.uiBright, 0.5);
  g.lineWidth = 2;
  cornerTick(g, 7, 7, 1, 1);
  cornerTick(g, HUD_W - 7, 7, -1, 1);
  cornerTick(g, 7, CANVAS_H - 7, 1, -1);
  cornerTick(g, HUD_W - 7, CANVAS_H - 7, -1, -1);
  // divider against playfield
  g.fillStyle = withAlpha(PALETTE.uiDim, 0.6);
  g.fillRect(0, 0, 2, CANVAS_H);

  // title block
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  g.letterSpacing = LS3;
  g.font = 'bold 17px ' + MONO;
  g.fillStyle = withAlpha(PALETTE.ui, 0.25);
  g.fillText('CATHODE HYMN', 151, 46);
  g.fillText('CATHODE HYMN', 149, 44);
  g.fillStyle = PALETTE.uiBright;
  g.fillText('CATHODE HYMN', 150, 45);
  g.letterSpacing = LS0;
  g.font = F_TINY;
  g.fillStyle = withAlpha(PALETTE.uiDim, 0.95);
  g.fillText('MODEL CH-86 · P1 PHOSPHOR', 150, 66);
  g.fillStyle = C_RULE;
  g.fillRect(28, 80, 244, 1);

  // static labels (values drawn per frame)
  g.textAlign = 'left';
  g.font = F_LABEL;
  g.fillStyle = PALETTE.uiDim;
  g.letterSpacing = LS2;
  g.fillText('HI-SCORE', 28, 108);
  g.fillText('SCORE', 28, 146);
  g.fillText('LIVES', 28, 222);
  g.fillText('DEGAUSS', 28, 294);
  g.fillText('POWER', 28, 366);
  g.fillText('GRAZE', 28, 438);
  g.fillText('SECTION', 28, 482);
  g.letterSpacing = LS0;

  // empty slot dots for lives / bombs rows (6 each)
  g.fillStyle = withAlpha(PALETTE.uiDim, 0.5);
  for (let i = 0; i < 6; i++) {
    const cx = 37 + i * 26;
    g.fillRect(cx - 1.5, 246 - 1.5, 3, 3);
    g.fillRect(cx - 1.5, 318 - 1.5, 3, 3);
  }

  // empty power gauge segments (lit fill drawn per frame)
  for (let i = 0; i < PLAYER.maxPower; i++) {
    const x = 28 + i * 62;
    g.fillStyle = withAlpha(PALETTE.ui, 0.07);
    g.fillRect(x, 378, 57, 16);
    g.strokeStyle = withAlpha(PALETTE.uiDim, 0.9);
    g.lineWidth = 1;
    g.strokeRect(x + 0.5, 378.5, 56, 15);
  }

  // controls hint block
  g.fillStyle = C_RULE;
  g.fillRect(28, 668, 244, 1);
  g.font = '12px ' + MONO;
  g.fillStyle = withAlpha(PALETTE.uiDim, 0.95);
  g.fillText('Z ............ SHOT', 28, 696);
  g.fillText('X ......... DEGAUSS', 28, 713);
  g.fillText('SHIFT ....... FOCUS', 28, 730);
  g.fillText('P ........... PAUSE', 28, 747);
  g.fillText('M ............ MUTE', 28, 764);
  g.font = F_TINY;
  g.textAlign = 'center';
  g.fillText('CREDIT 00 — FREE PLAY', 150, 783);
}

function bakeCrt() {
  // ONE static overlay: 2px-period scanlines (~7%) + corner vignette. Never repainted.
  crtC = offCanvas(PF_W, PF_H);
  const g = crtC.getContext('2d');
  g.fillStyle = withAlpha(PALETTE.bgDeep, 0.07);
  for (let y = 1; y < PF_H; y += 2) g.fillRect(0, y, PF_W, 1);
  const grad = g.createRadialGradient(PF_W / 2, PF_H / 2, 240, PF_W / 2, PF_H / 2, 580);
  grad.addColorStop(0, withAlpha(PALETTE.bgDeep, 0));
  grad.addColorStop(1, withAlpha(PALETTE.bgDeep, 0.34));
  g.fillStyle = grad;
  g.fillRect(0, 0, PF_W, PF_H);
}

// baked display text with cheap glow + chromatic fringe + scanline punch
function bakeBigText(text, w, h, px, color, fringe) {
  const c = offCanvas(w, h);
  const g = c.getContext('2d');
  const cx = w / 2, cy = h / 2;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.letterSpacing = LS6;
  g.font = 'bold ' + px + 'px ' + MONO;
  // soft baked glow: ring of low-alpha stamps
  g.fillStyle = withAlpha(color, 0.09);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    g.fillText(text, cx + Math.cos(a) * 3, cy + Math.sin(a) * 3);
  }
  if (fringe) {
    // chromatic fringe: red left, cyan right, low alpha — baked once
    g.fillStyle = withAlpha(PALETTE.danger, 0.55);
    g.fillText(text, cx - 2, cy);
    g.fillStyle = withAlpha(PALETTE.playerTrail, 0.55);
    g.fillText(text, cx + 2, cy);
  }
  g.fillStyle = color;
  g.fillText(text, cx, cy);
  g.letterSpacing = LS0;
  // scanline punch (destination-out rows) for tube texture
  g.globalCompositeOperation = 'destination-out';
  g.fillStyle = withAlpha(PALETTE.bgDeep, 0.16);
  for (let y = 1; y < h; y += 2) g.fillRect(0, y, w, 1);
  g.globalCompositeOperation = 'source-over';
  return c;
}

function bakeTitleArt() {
  logoC = bakeBigText('CATHODE HYMN', 580, 110, 54, PALETTE.uiBright, true);
  goC   = bakeBigText('GAME OVER', 460, 96, 52, PALETTE.danger, true);
  winC  = bakeBigText('THE TUBE FADES', 500, 80, 38, PALETTE.uiBright, false);
  // attract shimmer band (drawn 'lighter' sweeping over the logo)
  bandC = offCanvas(580, 28);
  const g = bandC.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, 28);
  grad.addColorStop(0, withAlpha(PALETTE.uiBright, 0));
  grad.addColorStop(0.5, withAlpha(PALETTE.uiBright, 0.5));
  grad.addColorStop(1, withAlpha(PALETTE.uiBright, 0));
  g.fillStyle = grad;
  g.fillRect(0, 0, 580, 28);
}

function initUI() {
  if (inited) return;
  inited = true;
  bakeIcons();
  bakePanel();
  bakeCrt();
  bakeTitleArt();
}

// ---------------------------------------------------------------------------
// public API
// ---------------------------------------------------------------------------

/** Reset transient UI state (floaters, animations) at run start. */
export function resetUI() {
  initUI();
  for (let i = 0; i < FLOATER_CAP; i++) floaters[i].active = false;
  floaterCount = 0;
  dispScore = 0;
  scorePop = 0;
  grazePop = 0;
  lastScore = 0;
  lastGraze = 0;
  scoreVal = -1;
  grazeVal = -1;
  lastSection = null;
  bossGhost = 0;
  lastBossPhase = -1;
  timerMax = 0.001;
  lastSpell = undefined;
  spellText = ''; spellSub = ''; spellLen = 0; spellChars = 0; spellShown = 0;
  lastBossName = undefined;
  bossNameStr = '';
  overlayT = 0;
  lastMode = G.mode;
}

/** Rising score/text popup in world space. Reuses given strings; skips when pool full. */
export function floater(x, y, text, color) {
  if (floaterCount >= FLOATER_CAP) return;
  for (let i = 0; i < FLOATER_CAP; i++) {
    const f = floaters[i];
    if (f.active) continue;
    f.active = true;
    f.x = x < 30 ? 30 : (x > PF_W - 30 ? PF_W - 30 : x);
    f.y = y;
    f.t = 0;
    f.life = 1.15;
    f.text = text;
    f.color = color || PALETTE.ui;
    floaterCount++;
    return;
  }
}

function buildGameOverStats() {
  goLines[0] = 'SCORE   ' + pad8(G.score);
  goLines[1] = 'GRAZE   ' + G.graze;
  goLines[2] = 'SIGNAL LOST AT ' + String(G.section).toUpperCase();
  goCount = 3;
}

function buildWinStats() {
  winCount = 0;
  winLines[winCount++] = 'SCORE   ' + pad8(G.score);
  winLines[winCount++] = 'GRAZE   ' + G.graze;
  winLines[winCount++] = 'LIVES   ' + G.lives;
  // defensive: only show captures if some module exposes a numeric count on G
  let caps = null;
  if (typeof G.captures === 'number') caps = G.captures;
  else if (typeof G.spellsCaptured === 'number') caps = G.spellsCaptured;
  else if (typeof G.captured === 'number') caps = G.captured;
  if (caps !== null) winLines[winCount++] = 'SPELLS  ' + caps + ' CAPTURED';
}

export function updateUI(dt) {
  // mode transition → restart overlay reveal clock, snapshot stats
  if (G.mode !== lastMode) {
    lastMode = G.mode;
    overlayT = 0;
    if (G.mode === 'gameover') buildGameOverStats();
    else if (G.mode === 'win') buildWinStats();
  }
  overlayT += dt;

  // score count-up (~8%/frame) + pop on big jumps
  if (G.score - lastScore >= 5000) scorePop = 1;
  lastScore = G.score;
  const d = G.score - dispScore;
  if (d > 0) {
    dispScore += d * 0.08;
    if (G.score - dispScore < 1) dispScore = G.score;
  } else if (d < 0) {
    dispScore = G.score; // run reset
  }
  if (scorePop > 0) { scorePop -= dt * 2.2; if (scorePop < 0) scorePop = 0; }

  // graze tick
  if (G.graze !== lastGraze) { grazePop = 1; lastGraze = G.graze; }
  if (grazePop > 0) { grazePop -= dt * 3.5; if (grazePop < 0) grazePop = 0; }

  // cached number strings (re-formatted only on change)
  const ds = dispScore | 0;
  if (ds !== scoreVal) { scoreVal = ds; scoreStr = pad8(ds); }
  if (G.hiScore !== hiVal) { hiVal = G.hiScore; hiStr = pad8(G.hiScore); }
  if (G.graze !== grazeVal) { grazeVal = G.graze; grazeStr = String(G.graze); }
  if (G.section !== lastSection) {
    lastSection = G.section;
    sectionStr = String(G.section).toUpperCase();
  }

  // boss bar trackers
  const b = G.boss;
  if (b) {
    const frac = b.maxHp > 0 ? clamp01(b.hp / b.maxHp) : 0;
    if (b.phase !== lastBossPhase) {
      lastBossPhase = b.phase;
      bossGhost = frac;                       // burn-in ghost resets per phase
      timerMax = b.timer > 0.001 ? b.timer : 0.001;
    }
    if (b.timer > timerMax) timerMax = b.timer;
    if (frac >= bossGhost) {
      bossGhost = frac;
    } else {
      bossGhost += (frac - bossGhost) * (dt * 2.2 > 1 ? 1 : dt * 2.2);
      if (bossGhost - frac < 0.002) bossGhost = frac;
    }
    if (b.spell !== lastSpell) {
      lastSpell = b.spell;
      spellText = b.spell ? String(b.spell) : '';
      spellLen = spellText.length;
      spellShown = 0;
      spellChars = 0;
      spellSub = '';
      spellX = (PF_W - spellLen * SPELL_ADV) / 2;
    }
    if (b.name !== lastBossName) {
      lastBossName = b.name;
      bossNameStr = b.name ? String(b.name).toUpperCase() : '';
    }
    if (spellShown < spellLen) {
      spellShown += dt * 18;                  // typewriter ~18 chars/s
      if (spellShown > spellLen) spellShown = spellLen;
      const c = spellShown | 0;
      if (c !== spellChars) { spellChars = c; spellSub = spellText.slice(0, c); }
    }
  } else {
    lastBossPhase = -1;
    lastSpell = undefined;
    lastBossName = undefined;
    bossNameStr = '';
    spellText = ''; spellSub = ''; spellLen = 0; spellChars = 0; spellShown = 0;
    bossGhost = 0;
  }

  // floaters
  for (let i = 0; i < FLOATER_CAP; i++) {
    const f = floaters[i];
    if (!f.active) continue;
    f.t += dt;
    if (f.t >= f.life) { f.active = false; floaterCount--; continue; }
    f.y -= dt * (26 + 64 * (1 - f.t / f.life));
  }
}

// ---------------------------------------------------------------------------
// drawing
// ---------------------------------------------------------------------------

function drawBossBar(ctx, beat) {
  const b = G.boss;
  if (!b || !(b.maxHp > 0)) return;
  const frac = clamp01(b.hp / b.maxHp);

  // phosphor tube background
  ctx.fillStyle = C_TUBE_BG;
  ctx.fillRect(BBX, BBY, BBW, BBH);
  // burn-in ghost: where depleted chunks were, at uiDim
  if (bossGhost > frac + 0.001) {
    ctx.fillStyle = C_TUBE_GHOST;
    ctx.fillRect(BBX + BBW * frac, BBY, BBW * (bossGhost - frac), BBH);
  }
  // live phosphor fill, breathing on the beat
  ctx.globalAlpha = 0.82 + 0.18 * beat;
  ctx.fillStyle = PALETTE.ui;
  ctx.fillRect(BBX, BBY, BBW * frac, BBH);
  ctx.globalAlpha = 1;
  if (frac > 0.005) {
    // white-hot leading edge + thin top sheen
    ctx.fillStyle = PALETTE.uiBright;
    ctx.fillRect(BBX + BBW * frac - 3, BBY, 3, BBH);
    ctx.globalAlpha = 0.35;
    ctx.fillRect(BBX, BBY, BBW * frac, 1);
    ctx.globalAlpha = 1;
  }
  ctx.strokeStyle = C_TUBE_EDGE;
  ctx.lineWidth = 1;
  ctx.strokeRect(BBX - 0.5, BBY - 0.5, BBW + 1, BBH + 1);

  // phase timer: thin draining line under the tube
  if (b.timer > 0 && timerMax > 0.001) {
    const tf = clamp01(b.timer / timerMax);
    ctx.fillStyle = C_TIMER;
    ctx.fillRect(BBX, BBY + BBH + 2, BBW * tf, 2);
  }

  // phase pips (diamonds, right-aligned; lit = phases remaining incl. current)
  const pc = b.phaseCount | 0;
  if (pc > 0) {
    const lit = Math.max(0, Math.min(pc, pc - (b.phase | 0) + 1));
    const py = BBY + BBH + 14;
    for (let i = 0; i < pc; i++) {
      const px = BBX + BBW - 6 - i * 15;
      ctx.beginPath();
      ctx.moveTo(px, py - 5);
      ctx.lineTo(px + 5, py);
      ctx.lineTo(px, py + 5);
      ctx.lineTo(px - 5, py);
      ctx.closePath();
      if (i < lit) { ctx.fillStyle = PALETTE.ui; ctx.fill(); }
      else { ctx.strokeStyle = C_PIP_OFF; ctx.lineWidth = 1; ctx.stroke(); }
    }
  }

  // boss name
  if (bossNameStr) {
    ctx.font = F_LABEL;
    ctx.textAlign = 'left';
    ctx.fillStyle = PALETTE.uiDim;
    ctx.fillText(bossNameStr, BBX, BBY + BBH + 18);
  }

  // spell-card title: dim full-ghost underlay + typewriter reveal + cursor
  if (spellLen > 0) {
    ctx.font = F_SPELL;
    ctx.textAlign = 'left';
    ctx.fillStyle = C_SPELL_GHOST;
    ctx.fillText(spellText, spellX, SPELL_Y);
    if (spellChars > 0) {
      ctx.fillStyle = PALETTE.ui;
      ctx.fillText(spellSub, spellX, SPELL_Y);
    }
    if (spellChars < spellLen && (((G.time * 4) | 0) & 1) === 0) {
      ctx.fillStyle = PALETTE.ui;
      ctx.fillRect(spellX + spellChars * SPELL_ADV + 1, SPELL_Y - 11, 8, 13);
    }
  }
}

function drawFloaters(ctx) {
  if (floaterCount <= 0) return;
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, PF_W, PF_H);
  ctx.clip();
  ctx.font = F_FLOAT;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  for (let i = 0; i < FLOATER_CAP; i++) {
    const f = floaters[i];
    if (!f.active) continue;
    let a = (f.life - f.t) / 0.35;
    if (a > 1) a = 1;
    const ain = f.t / 0.06;
    if (ain < a) a = ain;
    ctx.globalAlpha = a;
    ctx.fillStyle = C_FLOAT_SHADOW;
    ctx.fillText(f.text, f.x + 1, f.y + 1);
    ctx.fillStyle = f.color;
    ctx.fillText(f.text, f.x, f.y);
  }
  ctx.restore();
}

/**
 * Side panel + boss bar + floaters. Drawn every non-title frame, unclipped.
 * Starts with the CRT dressing overlay (scanlines + vignette) over the playfield.
 */
export function drawHUD(ctx) {
  initUI();
  const beat = 1 - conductor.beatPhase; // 1 on the beat, decaying to 0

  // CRT dressing over the world, before panel text
  ctx.drawImage(crtC, 0, 0);
  // static cabinet panel (bezel, glow, labels, gauge outlines, controls)
  ctx.drawImage(panelC, PF_W, 0);

  ctx.textBaseline = 'alphabetic';

  // hi-score
  ctx.textAlign = 'right';
  ctx.font = F_NUM;
  ctx.fillStyle = PALETTE.ui;
  ctx.fillText(hiStr, SR, 108);

  // score: animated count-up, pop scale on big jumps
  ctx.font = F_SCORE;
  ctx.fillStyle = PALETTE.uiBright;
  if (scorePop > 0.01) {
    const s = 1 + 0.22 * scorePop * scorePop;
    ctx.save();
    ctx.translate(SR, 176);
    ctx.scale(s, s);
    ctx.fillText(scoreStr, 0, 0);
    ctx.restore();
  } else {
    ctx.fillText(scoreStr, SR, 176);
  }

  // lives / bombs as icons (slots baked; display capped at 6)
  let n = G.lives < 6 ? G.lives : 6;
  for (let i = 0; i < n; i++) ctx.drawImage(shipIcon, ICON_X0 + i * 26, LIVES_Y);
  n = G.bombs < 6 ? G.bombs : 6;
  for (let i = 0; i < n; i++) ctx.drawImage(coilIcon, ICON_X0 + i * 26, BOMBS_Y);

  // power gauge fill
  const pw = G.power < PLAYER.maxPower ? G.power : PLAYER.maxPower;
  ctx.fillStyle = PALETTE.ui;
  for (let i = 0; i < pw; i++) ctx.fillRect(GAUGE_X0 + i * GAUGE_STEP, GAUGE_Y, GAUGE_W, GAUGE_H);
  if (G.power >= PLAYER.maxPower) {
    ctx.font = F_LABEL;
    ctx.textAlign = 'right';
    ctx.fillStyle = PALETTE.graze;
    ctx.globalAlpha = 0.35 + 0.65 * beat * beat; // MAX flashes on the beat
    ctx.fillText('MAX', SR, 366);
    ctx.globalAlpha = 1;
  }

  // graze (gold — feels like coins), ticks on change
  ctx.font = F_NUM;
  ctx.textAlign = 'right';
  ctx.fillStyle = PALETTE.graze;
  if (grazePop > 0.01) {
    const s = 1 + 0.3 * grazePop;
    ctx.save();
    ctx.translate(SR, 438);
    ctx.scale(s, s);
    ctx.fillText(grazeStr, 0, 0);
    ctx.restore();
  } else {
    ctx.fillText(grazeStr, SR, 438);
  }

  // current section label
  ctx.textAlign = 'left';
  ctx.font = F_SECT;
  ctx.fillStyle = PALETTE.ui;
  ctx.fillText(sectionStr, SL, 506);

  // boss tube + floaters over the playfield
  drawBossBar(ctx, beat);
  drawFloaters(ctx);
}

/** Full-canvas attract mode. Drawn after drawHUD in title mode. */
export function drawTitle(ctx) {
  initUI();
  const t = G.time;
  const beat = 1 - conductor.beatPhase;
  const cx = CANVAS_W / 2;

  // glass-dark wash over the whole cabinet
  ctx.fillStyle = C_DIM_TITLE;
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';

  // hi-score
  ctx.font = F_LABEL;
  ctx.fillStyle = PALETTE.uiDim;
  ctx.letterSpacing = LS2;
  ctx.fillText('HI-SCORE', cx, 64);
  ctx.letterSpacing = LS0;
  ctx.font = F_NUM;
  ctx.fillStyle = PALETTE.ui;
  ctx.fillText(hiStr, cx, 86);

  // logo with baked chromatic fringe + sweeping attract shimmer
  const lx = cx - logoC.width / 2;
  const ly = 208 - logoC.height / 2;
  ctx.drawImage(logoC, lx, ly);
  const sweep = ((t * 46) % (logoC.height + 150)) - 75;
  if (sweep > -bandC.height && sweep < logoC.height) {
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.35;
    ctx.drawImage(bandC, lx, ly + sweep);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  // subtitle
  ctx.font = F_TEXT;
  ctx.fillStyle = PALETTE.ui;
  ctx.letterSpacing = LS3;
  ctx.globalAlpha = 0.85;
  ctx.fillText('requiem for a dying arcade', cx, 286);
  ctx.globalAlpha = 1;
  ctx.letterSpacing = LS0;

  // PRESS ENTER — pulses ON the beat
  ctx.font = F_MID;
  ctx.fillStyle = PALETTE.uiBright;
  ctx.letterSpacing = LS4;
  ctx.globalAlpha = 0.30 + 0.70 * beat * beat;
  ctx.fillText('PRESS ENTER', cx, 430);
  ctx.globalAlpha = 1;
  ctx.letterSpacing = LS0;

  // controls
  ctx.font = F_TEXT;
  ctx.fillStyle = PALETTE.uiDim;
  ctx.fillText('Z — SHOT      X — DEGAUSS      SHIFT — FOCUS', cx, 518);
  ctx.fillText('P — PAUSE      M — MUTE', cx, 542);

  // cycling coin-op flavor line, blinking
  const fi = ((t / 3.4) | 0) % FLAVOR.length;
  if ((t % 1.1) < 0.78) {
    ctx.font = F_NUM;
    ctx.fillStyle = PALETTE.ui;
    ctx.fillText(FLAVOR[fi], cx, 638);
  }

  ctx.font = F_TINY;
  ctx.fillStyle = PALETTE.uiDim;
  ctx.fillText('© 1986 CRT DIVISION — TUBE SERIAL 00451 — ATTRACT MODE RUNNING', cx, 752);
}

export function drawPause(ctx) {
  initUI();
  const beat = 1 - conductor.beatPhase;
  ctx.fillStyle = C_DIM_PAUSE; // bgDeep, never pure black
  ctx.fillRect(0, 0, PF_W, PF_H);

  const cx = PF_W / 2;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = C_RULE;
  ctx.fillRect(cx - 120, 336, 240, 1);
  ctx.fillRect(cx - 120, 392, 240, 1);

  ctx.font = F_BIG;
  ctx.fillStyle = PALETTE.uiBright;
  ctx.letterSpacing = LS6;
  ctx.globalAlpha = 0.8 + 0.2 * beat;
  ctx.fillText('PAUSED', cx, 376);
  ctx.globalAlpha = 1;
  ctx.letterSpacing = LS0;

  ctx.font = F_TEXT;
  ctx.fillStyle = PALETTE.ui;
  ctx.fillText('P — RESUME', cx, 422);
  ctx.fillText('R — QUIT TO TITLE', cx, 444);
}

export function drawGameOver(ctx) {
  initUI();
  const beat = 1 - conductor.beatPhase;
  const cx = PF_W / 2, gy = 300;

  ctx.globalAlpha = Math.min(1, overlayT * 1.4);
  ctx.fillStyle = C_DIM_OVER;
  ctx.fillRect(0, 0, PF_W, PF_H);
  ctx.globalAlpha = 1;

  // phosphor-decay afterglow: enlarged low-alpha ghosts fading out over seconds
  const ga = Math.max(0, 0.4 - overlayT * 0.06) * (0.7 + 0.3 * Math.sin(G.time * 9));
  if (ga > 0.01) {
    const w = goC.width, h = goC.height;
    ctx.globalAlpha = ga;
    ctx.drawImage(goC, cx - w * 0.8, gy - h * 0.8, w * 1.6, h * 1.6);
    ctx.globalAlpha = Math.min(1, ga * 1.6);
    ctx.drawImage(goC, cx - w * 0.6, gy - h * 0.6, w * 1.2, h * 1.2);
    ctx.globalAlpha = 1;
  }
  ctx.drawImage(goC, cx - goC.width / 2, gy - goC.height / 2);

  // run stats, staggered reveal
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.font = F_SECT;
  ctx.fillStyle = PALETTE.ui;
  for (let i = 0; i < goCount; i++) {
    const a = clamp01((overlayT - 0.8 - i * 0.35) * 2.5);
    if (a <= 0) continue;
    ctx.globalAlpha = a;
    ctx.fillText(goLines[i], cx, 392 + i * 26);
  }
  ctx.globalAlpha = 1;

  if (overlayT > 2) {
    ctx.font = F_NUM;
    ctx.fillStyle = PALETTE.uiBright;
    ctx.globalAlpha = 0.35 + 0.65 * beat * beat;
    ctx.fillText('ENTER TO CONTINUE', cx, 520);
    ctx.globalAlpha = 1;
  }
}

/** Victory — solemn. The tube powers down; stats surface slowly. */
export function drawWin(ctx) {
  initUI();
  const beat = 1 - conductor.beatPhase;
  const cx = PF_W / 2;

  ctx.globalAlpha = Math.min(0.9, overlayT * 0.35); // slow dim, not a slam
  ctx.fillStyle = C_DIM_WIN;
  ctx.fillRect(0, 0, PF_W, PF_H);
  ctx.globalAlpha = 1;

  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';

  const a1 = clamp01((overlayT - 0.4) / 1.6);
  if (a1 > 0) {
    ctx.globalAlpha = a1;
    ctx.drawImage(winC, cx - winC.width / 2, 240 - winC.height / 2);
    ctx.globalAlpha = 1;
  }

  const a2 = clamp01((overlayT - 1.6) / 0.8);
  if (a2 > 0) {
    ctx.globalAlpha = a2;
    ctx.font = F_MID;
    ctx.fillStyle = PALETTE.ui;
    ctx.letterSpacing = LS4;
    ctx.fillText('STAGE CLEAR', cx, 304);
    ctx.letterSpacing = LS0;
    ctx.fillStyle = C_RULE;
    ctx.fillRect(cx - 110, 326, 220, 1);
    ctx.globalAlpha = 1;
  }

  ctx.font = F_SECT;
  ctx.fillStyle = PALETTE.ui;
  for (let i = 0; i < winCount; i++) {
    const a = clamp01((overlayT - 2.2 - i * 0.5) * 2);
    if (a <= 0) continue;
    ctx.globalAlpha = a;
    ctx.fillText(winLines[i], cx, 380 + i * 28);
  }
  ctx.globalAlpha = 1;

  if (overlayT > 4.2) {
    ctx.font = F_NUM;
    ctx.fillStyle = PALETTE.uiBright;
    ctx.globalAlpha = 0.35 + 0.65 * beat * beat;
    ctx.fillText('ENTER TO RETURN', cx, 560);
    ctx.globalAlpha = 1;
  }
}
