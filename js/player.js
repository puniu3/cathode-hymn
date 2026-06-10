// OWNER: player agent. Player ship + player shots. Items live in items.js (also yours).
// Consumes: input keys/pressed, G, sprites helpers, vfx, audio, ui.floater,
// enemies.damageAllEnemies + bullets.clearBullets (bomb), items.spawnItem (death power drop).
//
// Look (DESIGN.md): white-hot delta arrowhead (~22px, glow pre-baked, 3 banking frames),
// engine plume from a 12-sample position ring buffer as shrinking additive triangles,
// two option satellites orbiting at 2Hz that tighten into forward cannons under focus,
// focus reveals the 3px white hitbox dot + a slowly rotating pre-baked dashed ring
// (the ONE place a canvas rotate transform is used per frame). Graze charge is visible:
// ship glow halo scales 1.0 -> 1.6x on a decaying envelope. Camping >2s burns a ghost in.
// Performance law: all sprites baked at init, zero allocations in update/draw loops.

import { PF_W, PF_H, CULL_MARGIN, PLAYER, PALETTE } from './constants.js';
import { offCanvas, withAlpha, makeGlow } from './sprites.js';
import { G } from './state.js';
import { keys, pressed } from './input.js';
import { stampGlow, burst, flash, shockwave, addShake } from './vfx.js';
import { sfx } from './audio.js';
import { floater } from './ui.js';
import { spawnItem } from './items.js';
import { clearBullets } from './bullets.js';
import { damageAllEnemies } from './enemies.js';

// ---------------------------------------------------------------- tunables
const FIRE_INTERVAL = 1 / 13.5;   // ~13.5 volleys/s (contract: 12-15)
const SHOT_SPEED = 950;           // px/s (contract: 900+)
const NEEDLE_SPEED = 1050;
const MARGIN = 12;                // playfield clamp margin
const BOMB_LOCK_T = 0.22;         // input-locked recoil after bombing
const BOMB_INVULN = 3.0;
const BOMB_DAMAGE = 65;           // wipes popcorn + most mids, dents the boss
const DEATH_T = 1.2;              // death sequence length
const ENTRY_T = 0.55;             // fly-in from below on spawn/respawn
const ENTRY_Y0 = PF_H + 40;
const ORBIT_R = 24;               // option orbit radius (unfocused)
const ORBIT_W = Math.PI * 4;      // 2 Hz orbit
const PLUME_N = 12;               // trail ring buffer length
const GHOST_N = 4;                // burn-in ghost pool
const GHOST_ARM_T = 2.0;          // seconds motionless before first ghost
const GHOST_REARM_T = 1.7;
const STILL_SPEED = 30;           // px/s — "nearly motionless" threshold

// ---------------------------------------------------------------- baked sprites
function bakeShip(bank) {
  const S = 72;
  const c = offCanvas(S, S);
  const g = c.getContext('2d');
  const cx = S / 2, cy = S / 2 + 1;
  // pre-baked halo (round even when banking — it's light, not hull)
  const halo = g.createRadialGradient(cx, cy, 0, cx, cy, 26);
  halo.addColorStop(0, withAlpha(PALETTE.player, 0.5));
  halo.addColorStop(0.45, withAlpha(PALETTE.playerTrail, 0.18));
  halo.addColorStop(1, withAlpha(PALETTE.playerTrail, 0));
  g.fillStyle = halo;
  g.fillRect(0, 0, S, S);
  g.translate(cx, cy);
  g.rotate(bank * 0.16);
  g.scale(1 - Math.abs(bank) * 0.24, 1);
  // delta hull with notched trailing edge
  const body = g.createLinearGradient(0, -15, 0, 11);
  body.addColorStop(0, PALETTE.white);
  body.addColorStop(0.35, PALETTE.player);
  body.addColorStop(1, PALETTE.playerTrail);
  g.beginPath();
  g.moveTo(0, -15);
  g.lineTo(11, 9); g.lineTo(5, 6); g.lineTo(0, 10); g.lineTo(-5, 6); g.lineTo(-11, 9);
  g.closePath();
  g.fillStyle = body;
  g.fill();
  g.strokeStyle = withAlpha(PALETTE.bgDeep, 0.85);
  g.lineWidth = 1.2;
  g.stroke();
  // white-hot core delta
  g.beginPath();
  g.moveTo(0, -11); g.lineTo(4.5, 4); g.lineTo(0, 2); g.lineTo(-4.5, 4);
  g.closePath();
  g.fillStyle = withAlpha(PALETTE.white, 0.95);
  g.fill();
  // cockpit
  g.fillStyle = PALETTE.playerTrail;
  g.beginPath(); g.arc(0, -3.5, 1.6, 0, Math.PI * 2); g.fill();
  // wingtip lights
  g.fillStyle = withAlpha(PALETTE.white, 0.9);
  g.beginPath(); g.arc(10, 8, 1.1, 0, Math.PI * 2); g.fill();
  g.beginPath(); g.arc(-10, 8, 1.1, 0, Math.PI * 2); g.fill();
  // engine nozzle
  g.fillStyle = withAlpha(PALETTE.playerTrail, 0.9);
  g.fillRect(-2.5, 8.5, 5, 2.5);
  return c;
}

function bakeGhost(src) {
  // flat phosphor-cyan tint of the ship — what the tube remembers of you
  const c = offCanvas(src.width, src.height);
  const g = c.getContext('2d');
  g.drawImage(src, 0, 0);
  g.globalCompositeOperation = 'source-atop';
  g.fillStyle = withAlpha(PALETTE.playerTrail, 0.9);
  g.fillRect(0, 0, c.width, c.height);
  return c;
}

function bakeFocusRing() {
  const S = 44, r = 15;
  const c = offCanvas(S, S);
  const g = c.getContext('2d');
  g.translate(S / 2, S / 2);
  g.setLineDash([4.2, 4.6]);
  g.strokeStyle = withAlpha(PALETTE.player, 0.35);
  g.lineWidth = 4;
  g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.stroke();
  g.strokeStyle = withAlpha(PALETTE.white, 0.95);
  g.lineWidth = 1.4;
  g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.stroke();
  return c;
}

function bakeHitDot() {
  const S = 18;
  const c = offCanvas(S, S);
  const g = c.getContext('2d');
  const m = S / 2;
  const halo = g.createRadialGradient(m, m, 0, m, m, 8);
  halo.addColorStop(0, withAlpha(PALETTE.white, 0.85));
  halo.addColorStop(1, withAlpha(PALETTE.white, 0));
  g.fillStyle = halo;
  g.fillRect(0, 0, S, S);
  g.strokeStyle = withAlpha(PALETTE.bgDeep, 0.9);
  g.lineWidth = 1.2;
  g.beginPath(); g.arc(m, m, 3.3, 0, Math.PI * 2); g.stroke();
  g.fillStyle = PALETTE.white;
  g.beginPath(); g.arc(m, m, 2.7, 0, Math.PI * 2); g.fill();
  return c;
}

function bakeOption() {
  const S = 22;
  const c = offCanvas(S, S);
  const g = c.getContext('2d');
  const m = S / 2;
  const halo = g.createRadialGradient(m, m, 0, m, m, 9);
  halo.addColorStop(0, withAlpha(PALETTE.playerTrail, 0.6));
  halo.addColorStop(1, withAlpha(PALETTE.playerTrail, 0));
  g.fillStyle = halo;
  g.fillRect(0, 0, S, S);
  g.translate(m, m);
  g.beginPath();
  g.moveTo(0, -5); g.lineTo(4.2, 0); g.lineTo(0, 5); g.lineTo(-4.2, 0);
  g.closePath();
  g.fillStyle = PALETTE.playerTrail;
  g.fill();
  g.strokeStyle = withAlpha(PALETTE.bgDeep, 0.8);
  g.lineWidth = 1;
  g.stroke();
  g.fillStyle = withAlpha(PALETTE.white, 0.95);
  g.beginPath(); g.arc(0, 0, 1.7, 0, Math.PI * 2); g.fill();
  return c;
}

function capsule(g, cx, y0, y1, r) {
  g.beginPath();
  g.arc(cx, y0, r, Math.PI, 0);
  g.lineTo(cx + r, y1);
  g.arc(cx, y1, r, 0, Math.PI);
  g.closePath();
}

function bakeShot(w, h, bodyR, coreR) {
  const c = offCanvas(w, h);
  const g = c.getContext('2d');
  const cx = w / 2;
  // vertically stretched halo
  g.save();
  g.translate(cx, h * 0.42);
  g.scale(1, (h / w) * 0.9);
  const halo = g.createRadialGradient(0, 0, 0, 0, 0, w * 0.6);
  halo.addColorStop(0, withAlpha(PALETTE.shot, 0.55));
  halo.addColorStop(1, withAlpha(PALETTE.shot, 0));
  g.fillStyle = halo;
  g.fillRect(-w, -h, w * 2, h * 2);
  g.restore();
  // bolt body, hot at the tip, fading tail
  const grad = g.createLinearGradient(0, 2, 0, h - 4);
  grad.addColorStop(0, PALETTE.white);
  grad.addColorStop(0.3, PALETTE.shot);
  grad.addColorStop(1, withAlpha(PALETTE.shot, 0.05));
  capsule(g, cx, 2 + bodyR, h - 6 - bodyR, bodyR);
  g.fillStyle = grad;
  g.fill();
  // white core
  capsule(g, cx, 3 + coreR, h * 0.55, coreR);
  g.fillStyle = withAlpha(PALETTE.white, 0.95);
  g.fill();
  return c;
}

const shipL = bakeShip(-1);
const shipC = bakeShip(0);
const shipR = bakeShip(1);
const ghostSpr = bakeGhost(shipC);
const ringSpr = bakeFocusRing();
const dotSpr = bakeHitDot();
const optSpr = bakeOption();
const shipGlow = makeGlow(15, PALETTE.player);
const trailGlow = makeGlow(9, PALETTE.playerTrail);
const muzzleGlow = makeGlow(7, PALETTE.player);

const SHIP_HW = shipC.width / 2, SHIP_HH = shipC.height / 2;
const OPT_H2 = optSpr.width / 2;
const DOT_H2 = dotSpr.width / 2;

const SHOT_SPRS = [bakeShot(18, 34, 4.4, 1.8), bakeShot(12, 26, 2.6, 1.1)];
const SHOT_HW = [SHOT_SPRS[0].width / 2, SHOT_SPRS[1].width / 2];
const SHOT_HH = [SHOT_SPRS[0].height / 2, SHOT_SPRS[1].height / 2];

// plume colors precomputed (no string building per frame)
const PLUME_COL = [];
const PLUME_CORE = [];
for (let i = 0; i < PLUME_N; i++) {
  PLUME_COL.push(withAlpha(PALETTE.playerTrail, 0.5 * (1 - i / PLUME_N)));
  PLUME_CORE.push(withAlpha(PALETTE.white, i < 4 ? 0.5 * (1 - i / 4) : 0));
}

// stream tables per power level: flat [dxOffset, angleRad, ...] — precomputed
const D2R = Math.PI / 180;
const STREAM_U = [
  [-5, -2.5 * D2R, 5, 2.5 * D2R],
  [0, 0, -8, -5 * D2R, 8, 5 * D2R],
  [-4, -2 * D2R, 4, 2 * D2R, -11, -7 * D2R, 11, 7 * D2R],
  [0, 0, -5, -3.5 * D2R, 5, 3.5 * D2R, -12, -8 * D2R, 12, 8 * D2R],
  [0, 0, -5, -3.5 * D2R, 5, 3.5 * D2R, -12, -8 * D2R, 12, 8 * D2R],
];
const STREAM_F = [
  [-4, 0, 4, 0],
  [0, 0, -6, -1 * D2R, 6, 1 * D2R],
  [-3, 0, 3, 0, -8, -1.5 * D2R, 8, 1.5 * D2R],
  [0, 0, -4, -0.8 * D2R, 4, 0.8 * D2R, -9, -2 * D2R, 9, 2 * D2R],
  [0, 0, -4, -0.8 * D2R, 4, 0.8 * D2R, -9, -2 * D2R, 9, 2 * D2R],
];

const DEATH_BURST = { color: PALETTE.player, count: 38, speed: 360, size: 6, life: 0.9, kind: 'explosion' };

// ---------------------------------------------------------------- module state
const trailX = new Float32Array(PLUME_N);
const trailY = new Float32Array(PLUME_N);
let trailHead = 0;

const GHOSTS = [];
for (let i = 0; i < GHOST_N; i++) GHOSTS.push({ x: 0, y: 0, a: 0 });

const optX = new Float32Array(2);
const optY = new Float32Array(2);

let lean = 0;          // -1..1 smoothed banking
let optAngle = 0;      // option orbit phase
let focusLerp = 0;     // 0 = free orbit, 1 = forward cannons + hitbox shown
let ringAngle = 0;     // dashed ring rotation
let grazeEnv = 0;      // decaying graze-charge envelope (drives glow scale)
let lastGraze = 0;
let stillT = 0;        // seconds nearly motionless
let ghostArm = GHOST_ARM_T;
let fireFlash = 0;     // muzzle glow timer
let bombLock = 0;      // post-bomb recoil input lock
let respawnT = 0;      // fly-in timer

// ---------------------------------------------------------------- helpers
function fillTrail(x, y) {
  for (let i = 0; i < PLUME_N; i++) { trailX[i] = x; trailY[i] = y; }
  trailHead = 0;
}

function spawnGhost(x, y) {
  let g = GHOSTS[0];
  for (let i = 1; i < GHOST_N; i++) if (GHOSTS[i].a < g.a) g = GHOSTS[i];
  g.x = x; g.y = y; g.a = 0.6;
  stampGlow(trailGlow, x, y, 2.4);
}

function spawnShot(x, y, ang, spd, sprite, dmg, r) {
  const s = G.shots.spawn();
  if (!s) return;
  s.x = x; s.y = y;
  s.vx = Math.sin(ang) * spd;
  s.vy = -Math.cos(ang) * spd;
  s.dmg = dmg; s.r = r; s.sprite = sprite; s.t = 0;
}

function fireVolley(p) {
  const focused = focusLerp > 0.5;
  const pw = G.power < 0 ? 0 : G.power > PLAYER.maxPower ? PLAYER.maxPower : G.power;
  const tab = focused ? STREAM_F[pw] : STREAM_U[pw];
  const ny = p.y - 14;
  for (let i = 0; i < tab.length; i += 2) {
    spawnShot(p.x + tab[i], ny, tab[i + 1], SHOT_SPEED, 0, 1, 6);
  }
  if (pw >= PLAYER.maxPower) {
    const oa = focused ? 0 : 0.10;
    spawnShot(optX[0], optY[0] - 6, -oa, NEEDLE_SPEED, 1, 0.5, 4);
    spawnShot(optX[1], optY[1] - 6, oa, NEEDLE_SPEED, 1, 0.5, 4);
  }
  fireFlash = 0.07;
  sfx('shot');
}

function doBomb(p) {
  G.bombs--;
  p.invuln = Math.max(p.invuln, BOMB_INVULN);
  bombLock = BOMB_LOCK_T;
  clearBullets(true);                 // bullets -> gold sparks + score (+ sfx 'cancel')
  damageAllEnemies(BOMB_DAMAGE);
  flash(PALETTE.white, 0.8);
  shockwave(p.x, p.y, PALETTE.white, 420);
  shockwave(p.x, p.y, PALETTE.playerTrail, 760);
  addShake(12);
  sfx('bomb');
  floater(p.x, p.y - 46, 'DEGAUSS', PALETTE.playerTrail);
  stampGlow(trailGlow, p.x, p.y, 5);  // big smear into the persistence buffer
}

function respawn(p) {
  p.x = PLAYER.startX;
  p.y = ENTRY_Y0;
  p.invuln = PLAYER.respawnInvuln;
  p.focus = false;
  p.fireT = 0;
  G.bombs = PLAYER.startBombs;
  respawnT = ENTRY_T;
  bombLock = 0;
  lean = 0;
  fireFlash = 0;
  stillT = 0;
  ghostArm = GHOST_ARM_T;
  fillTrail(p.x, p.y);
}

// ---------------------------------------------------------------- API

/** Reset player to start position (alive, brief invuln, clear trail/shots module state). */
export function resetPlayer() {
  const p = G.player;
  p.alive = true;
  p.deathT = 0;
  p.x = PLAYER.startX;
  p.y = ENTRY_Y0;
  p.focus = false;
  p.fireT = 0;
  p.invuln = 1.2;
  respawnT = ENTRY_T;          // fly in from below the glass at run start too
  lean = 0;
  optAngle = 0;
  focusLerp = 0;
  ringAngle = 0;
  grazeEnv = 0;
  lastGraze = 0;
  stillT = 0;
  ghostArm = GHOST_ARM_T;
  fireFlash = 0;
  bombLock = 0;
  for (let i = 0; i < GHOST_N; i++) GHOSTS[i].a = 0;
  fillTrail(p.x, p.y);
}

/**
 * Movement (arrows, Shift focus), firing (Z/Space hold, power 0-4 streams), bombing (X,
 * the DEGAUSS — see CONTRACTS.md), death/respawn state machine, burn-in ghost when camping.
 * Runs only in play mode, not paused.
 */
export function updatePlayer(dt) {
  const p = G.player;

  // burn-in ghosts fade regardless of player state
  for (let i = 0; i < GHOST_N; i++) {
    const g = GHOSTS[i];
    if (g.a > 0) g.a -= dt * 0.25;
  }
  if (fireFlash > 0) fireFlash -= dt;

  // death sequence — world holds its breath (background/vfx read deathT)
  if (p.deathT > 0) {
    p.deathT -= dt;
    if (p.deathT <= 0) {
      p.deathT = 0;
      if (G.lives <= 0) {
        p.alive = false;
        G.mode = 'gameover';
      } else {
        respawn(p);
      }
    }
    return;
  }
  if (!p.alive) return;

  if (p.invuln > 0) { p.invuln -= dt; if (p.invuln < 0) p.invuln = 0; }
  if (bombLock > 0) bombLock -= dt;

  const px0 = p.x, py0 = p.y;
  p.focus = keys.focus && respawnT <= 0;

  // ---- movement
  let dirX = 0;
  if (respawnT > 0) {
    // fly-in from below the glass, eased
    respawnT -= dt;
    const t01 = 1 - Math.max(respawnT, 0) / ENTRY_T;
    const inv = 1 - t01;
    const e = 1 - inv * inv * inv;
    p.x = PLAYER.startX;
    p.y = ENTRY_Y0 + (PLAYER.startY - ENTRY_Y0) * e;
  } else {
    if (bombLock > 0) {
      // degauss recoil: brief input-locked downward shove
      p.y += 70 * dt * (bombLock / BOMB_LOCK_T);
    } else {
      let dx = 0, dy = 0;
      if (keys.left) dx -= 1;
      if (keys.right) dx += 1;
      if (keys.up) dy -= 1;
      if (keys.down) dy += 1;
      dirX = dx;
      const spd = p.focus ? PLAYER.focusSpeed : PLAYER.speed;
      if (dx !== 0 && dy !== 0) {
        p.x += dx * spd * 0.70710678 * dt;
        p.y += dy * spd * 0.70710678 * dt;
      } else {
        p.x += dx * spd * dt;
        p.y += dy * spd * dt;
      }
    }
    if (p.x < MARGIN) p.x = MARGIN; else if (p.x > PF_W - MARGIN) p.x = PF_W - MARGIN;
    if (p.y < MARGIN) p.y = MARGIN; else if (p.y > PF_H - MARGIN) p.y = PF_H - MARGIN;
  }

  // ---- banking lean (drives 3-frame sprite pick)
  lean += (dirX - lean) * Math.min(1, dt * 10);

  // ---- engine plume ring buffer
  trailHead = (trailHead + 1) % PLUME_N;
  trailX[trailHead] = p.x;
  trailY[trailHead] = p.y;

  // ---- options: 2Hz orbit, tighten into forward cannons under focus
  optAngle += dt * ORBIT_W;
  focusLerp += ((p.focus ? 1 : 0) - focusLerp) * Math.min(1, dt * 12);
  ringAngle += dt * 0.9;
  for (let i = 0; i < 2; i++) {
    const a = optAngle + i * Math.PI;
    const ox = p.x + Math.cos(a) * ORBIT_R;
    const oy = p.y + Math.sin(a) * ORBIT_R;
    const fx = p.x + (i === 0 ? -13 : 13);
    const fy = p.y - 10;
    optX[i] = ox + (fx - ox) * focusLerp;
    optY[i] = oy + (fy - oy) * focusLerp;
  }

  // ---- graze charge envelope (banked recently, not raw count)
  if (G.graze > lastGraze) {
    grazeEnv += (G.graze - lastGraze) * 0.18;
    if (grazeEnv > 1) grazeEnv = 1;
  }
  lastGraze = G.graze;
  grazeEnv -= grazeEnv * Math.min(1, dt * 1.1);

  // ---- burn-in ghost when camping (the game gently mocks you)
  const mdx = p.x - px0, mdy = p.y - py0;
  const md2 = mdx * mdx + mdy * mdy;
  const still2 = STILL_SPEED * dt * STILL_SPEED * dt;
  if (respawnT <= 0 && md2 < still2) {
    stillT += dt;
    if (stillT >= ghostArm) {
      spawnGhost(p.x, p.y);
      ghostArm += GHOST_REARM_T;
    }
  } else {
    stillT = 0;
    ghostArm = GHOST_ARM_T;
  }

  // ---- firing
  if (p.fireT > 0) p.fireT -= dt;
  if (keys.shot && respawnT <= 0 && bombLock <= 0 && p.fireT <= 0) {
    fireVolley(p);
    p.fireT = FIRE_INTERVAL;
  }

  // ---- bomb: THE DEGAUSS
  if (pressed.bomb && G.bombs > 0 && bombLock <= 0 && respawnT <= 0) doBomb(p);

  // ---- phosphor persistence trail (smears into vfx buffer, drawn in drawFxUnder)
  const spd01 = Math.min(1, Math.sqrt(md2) / (PLAYER.speed * dt));
  stampGlow(trailGlow, p.x, p.y + 8, 0.8 + spd01 * 0.5);
}

/** Ship + engine plume trail + orbiting options + focus hitbox indicator + graze-charge glow. */
export function drawPlayer(ctx) {
  const p = G.player;

  // ---------- additive layer: ghosts, halo, plume, muzzle, options
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < GHOST_N; i++) {
    const g = GHOSTS[i];
    if (g.a <= 0) continue;
    ctx.globalAlpha = g.a * 0.55;
    ctx.drawImage(ghostSpr, g.x - SHIP_HW, g.y - SHIP_HH);
  }
  const shipVisible = p.alive && p.deathT <= 0;
  if (shipVisible) {
    // graze-charge halo: 1.0 -> 1.6x with banked graze, slow breathing on top
    const gs = (1 + 0.6 * grazeEnv) * (1 + 0.04 * Math.sin(G.time * 6));
    const gw = shipGlow.width * gs;
    ctx.globalAlpha = 0.4 + 0.5 * grazeEnv;
    ctx.drawImage(shipGlow, p.x - gw / 2, p.y - gw / 2, gw, gw);
    // engine plume: shrinking additive triangles along the position history
    ctx.globalAlpha = 1;
    for (let i = 0; i < PLUME_N; i++) {
      const idx = (trailHead - i + PLUME_N + PLUME_N) % PLUME_N;
      const f = 1 - i / PLUME_N;
      const x = trailX[idx];
      const y = trailY[idx] + 9 + i * 1.4;
      const w = 5.2 * f + 0.5;
      const len = (12 * f + 3) * (1 + 0.18 * Math.sin(G.time * 47 + i * 1.7));
      ctx.fillStyle = PLUME_COL[i];
      ctx.beginPath();
      ctx.moveTo(x - w, y);
      ctx.lineTo(x + w, y);
      ctx.lineTo(x, y + len);
      ctx.closePath();
      ctx.fill();
      if (i < 4) {
        ctx.fillStyle = PLUME_CORE[i];
        ctx.beginPath();
        ctx.moveTo(x - w * 0.45, y);
        ctx.lineTo(x + w * 0.45, y);
        ctx.lineTo(x, y + len * 0.6);
        ctx.closePath();
        ctx.fill();
      }
    }
    // muzzle flash
    if (fireFlash > 0) {
      const k = fireFlash / 0.07;
      const ms = 1.6 - 0.6 * k;
      const mw = muzzleGlow.width * ms;
      ctx.globalAlpha = 0.85 * k;
      ctx.drawImage(muzzleGlow, p.x - mw / 2, p.y - 16 - mw / 2, mw, mw);
    }
    // option satellites
    ctx.globalAlpha = 1;
    ctx.drawImage(optSpr, optX[0] - OPT_H2, optY[0] - OPT_H2);
    ctx.drawImage(optSpr, optX[1] - OPT_H2, optY[1] - OPT_H2);
  }

  // ---------- crisp layer: hull, focus ring, hitbox dot
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
  if (shipVisible) {
    if (p.invuln > 0 && ((G.frame >> 2) & 1) === 1) ctx.globalAlpha = 0.35; // respawn blink
    const spr = lean < -0.35 ? shipL : lean > 0.35 ? shipR : shipC;
    ctx.drawImage(spr, p.x - SHIP_HW, p.y - SHIP_HH);
    ctx.globalAlpha = 1;
    if (focusLerp > 0.02) {
      const a = focusLerp;
      const rs = 1 + (1 - a) * 0.9;            // ring eases inward as focus engages
      const rw = ringSpr.width * rs;
      ctx.save();                               // the ONE per-frame rotate (single sprite)
      ctx.translate(p.x, p.y);
      ctx.rotate(ringAngle);
      ctx.globalAlpha = a * 0.9;
      ctx.drawImage(ringSpr, -rw / 2, -rw / 2, rw, rw);
      ctx.restore();
      ctx.globalAlpha = a;
      ctx.drawImage(dotSpr, p.x - DOT_H2, p.y - DOT_H2);
      ctx.globalAlpha = 1;
    }
  }
}

/**
 * Called by main.js collision when a bullet/body touches the hitbox. Must be idempotent
 * within a frame. Death slow-mo/world-hold via G.player.deathT, vfx/sfx, drop power items,
 * lose life, respawn with PLAYER.respawnInvuln, restore bombs; out of lives -> G.mode='gameover'.
 */
export function killPlayer() {
  const p = G.player;
  if (!p.alive || p.deathT > 0 || p.invuln > 0) return;
  p.deathT = DEATH_T;
  p.fireT = 0;
  p.focus = false;
  G.lives--;
  G.power = Math.max(0, G.power - 1);   // lose one power level...
  sfx('playerDie');
  flash(PALETTE.white, 0.85);
  shockwave(p.x, p.y, PALETTE.white, 300);
  shockwave(p.x, p.y, PALETTE.playerTrail, 560);
  burst(p.x, p.y, DEATH_BURST);
  addShake(15);
  stampGlow(trailGlow, p.x, p.y, 4);
  // ...which scatters back out as 2-3 power chips
  const n = 2 + ((Math.random() * 2) | 0);
  for (let i = 0; i < n; i++) {
    const it = spawnItem(p.x, p.y - 8, 'power');
    if (it) {
      it.vx = ((i + 0.5) / n - 0.5) * 260 + (Math.random() - 0.5) * 40;
      it.vy = -200 - Math.random() * 80;
    }
  }
}

/** Integrate player shots, cull offscreen. */
export function updateShots(dt) {
  const arr = G.shots.items;
  for (let i = 0; i < arr.length; i++) {
    const s = arr[i];
    if (!s.active) continue;
    s.x += s.vx * dt;
    s.y += s.vy * dt;
    s.t += dt;
    if (s.y < -CULL_MARGIN || s.x < -CULL_MARGIN || s.x > PF_W + CULL_MARGIN) {
      G.shots.release(s);
    }
  }
}

export function drawShots(ctx) {
  if (G.shots.count === 0) return;
  const arr = G.shots.items;
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = 0.95;
  for (let i = 0; i < arr.length; i++) {
    const s = arr[i];
    if (!s.active) continue;
    ctx.drawImage(SHOT_SPRS[s.sprite], s.x - SHOT_HW[s.sprite], s.y - SHOT_HH[s.sprite]);
  }
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
}
