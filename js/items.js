// OWNER: player agent. Pickup items (uses shared G.items pool).
// Spawned by enemies/boss on death; collected via main.js collision -> collectItem.
//
// Look (DESIGN.md): power = red chip, point = gold gem, life = green phosphor heart,
// bomb = violet degauss coil. All bodies carry a near-black rim + thin white core for
// readability over bloom. Soft additive glow drawn in a separate batched pass.
// Performance law: all sprites pre-baked at init; zero allocations in update/draw loops.

import { PF_W, PF_H, PLAYER, PALETTE } from './constants.js';
import { offCanvas, withAlpha, makeGlow } from './sprites.js';
import { G, addScore } from './state.js';
import { sparks, flash } from './vfx.js';
import { sfx } from './audio.js';
import { floater } from './ui.js';

// ---------------------------------------------------------------- tunables
const MAG_R2 = 110 * 110;          // magnet trigger radius^2 (px^2)
const MAG_SPEED = 520;             // homing speed, px/s
const MAG_TURN = 14;               // velocity blend rate toward homing vector
const FALL_ACCEL = 420;            // gravity, px/s^2
const TERMINAL_VY = 140;           // falling terminal velocity
const EDGE = 10;                   // soft wall margin
const POINT_BASE = 1000;
const POINT_REF_LOW = PF_H - 160;  // 1x value at/below here; 2x at PLAYER.itemLineY

// ---------------------------------------------------------------- baked sprites
function bakePower() {
  const S = 36, c = offCanvas(S, S), g = c.getContext('2d');
  g.translate(S / 2, S / 2);
  // chip pins
  g.strokeStyle = withAlpha(PALETTE.itemPower, 0.9);
  g.lineWidth = 2;
  for (let i = -1; i <= 1; i++) {
    const o = i * 4.6;
    g.beginPath();
    g.moveTo(o, -8.5); g.lineTo(o, -12);
    g.moveTo(o, 8.5); g.lineTo(o, 12);
    g.moveTo(-8.5, o); g.lineTo(-12, o);
    g.moveTo(8.5, o); g.lineTo(12, o);
    g.stroke();
  }
  // body + dark rim + white die window
  g.fillStyle = PALETTE.itemPower;
  g.fillRect(-8, -8, 16, 16);
  g.strokeStyle = withAlpha(PALETTE.bgDeep, 0.9);
  g.lineWidth = 1.5;
  g.strokeRect(-8, -8, 16, 16);
  g.fillStyle = withAlpha(PALETTE.white, 0.95);
  g.fillRect(-3.5, -3.5, 7, 7);
  return c;
}

function bakePoint() {
  const S = 36, c = offCanvas(S, S), g = c.getContext('2d');
  g.translate(S / 2, S / 2);
  g.beginPath();
  g.moveTo(0, -10); g.lineTo(8, 0); g.lineTo(0, 10); g.lineTo(-8, 0);
  g.closePath();
  g.fillStyle = PALETTE.itemPoint;
  g.fill();
  g.strokeStyle = withAlpha(PALETTE.bgDeep, 0.9);
  g.lineWidth = 1.5;
  g.stroke();
  // facet lines
  g.strokeStyle = withAlpha(PALETTE.white, 0.55);
  g.lineWidth = 1;
  g.beginPath();
  g.moveTo(-4.6, 0); g.lineTo(0, -5.4); g.lineTo(4.6, 0);
  g.stroke();
  // white core facet
  g.beginPath();
  g.moveTo(0, -4); g.lineTo(3.2, 0); g.lineTo(0, 4); g.lineTo(-3.2, 0);
  g.closePath();
  g.fillStyle = withAlpha(PALETTE.white, 0.95);
  g.fill();
  return c;
}

function fillHeart(g, s, style) {
  g.fillStyle = style;
  g.beginPath(); g.arc(-3.9 * s, -3 * s, 4.6 * s, 0, Math.PI * 2); g.fill();
  g.beginPath(); g.arc(3.9 * s, -3 * s, 4.6 * s, 0, Math.PI * 2); g.fill();
  g.beginPath();
  g.moveTo(-8.3 * s, -1.2 * s); g.lineTo(8.3 * s, -1.2 * s); g.lineTo(0, 9.8 * s);
  g.closePath();
  g.fill();
}

function bakeLife() {
  const S = 36, c = offCanvas(S, S), g = c.getContext('2d');
  g.translate(S / 2, S / 2);
  fillHeart(g, 1.16, withAlpha(PALETTE.bgDeep, 0.9));   // dark silhouette rim
  fillHeart(g, 1.0, PALETTE.itemLife);
  fillHeart(g, 0.42, withAlpha(PALETTE.white, 0.95));   // hot core
  return c;
}

function bakeBomb() {
  const S = 36, c = offCanvas(S, S), g = c.getContext('2d');
  g.translate(S / 2, S / 2);
  // degauss coil = glowing torus with winding ticks
  g.strokeStyle = withAlpha(PALETTE.bgDeep, 0.9);
  g.lineWidth = 7.5;
  g.beginPath(); g.arc(0, 0, 7, 0, Math.PI * 2); g.stroke();
  g.strokeStyle = PALETTE.itemBomb;
  g.lineWidth = 5.5;
  g.beginPath(); g.arc(0, 0, 7, 0, Math.PI * 2); g.stroke();
  // winding marks
  g.strokeStyle = withAlpha(PALETTE.bgDeep, 0.55);
  g.lineWidth = 1.2;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + 0.3;
    const ca = Math.cos(a), sa = Math.sin(a);
    g.beginPath();
    g.moveTo(ca * 4.4, sa * 4.4); g.lineTo(ca * 9.6, sa * 9.6);
    g.stroke();
  }
  // thin white core ring
  g.strokeStyle = withAlpha(PALETTE.white, 0.9);
  g.lineWidth = 1.4;
  g.beginPath(); g.arc(0, 0, 7, 0, Math.PI * 2); g.stroke();
  return c;
}

// small 4-point glint star (gold gems sparkle)
function bakeGlint() {
  const S = 14, c = offCanvas(S, S), g = c.getContext('2d');
  g.translate(S / 2, S / 2);
  g.fillStyle = withAlpha(PALETTE.white, 0.95);
  g.beginPath();
  g.moveTo(0, -6); g.lineTo(1.3, -1.3); g.lineTo(6, 0); g.lineTo(1.3, 1.3);
  g.lineTo(0, 6); g.lineTo(-1.3, 1.3); g.lineTo(-6, 0); g.lineTo(-1.3, -1.3);
  g.closePath();
  g.fill();
  return c;
}

const BODY = { power: bakePower(), point: bakePoint(), life: bakeLife(), bomb: bakeBomb() };
const GLOW = {
  power: makeGlow(11, PALETTE.itemPower),
  point: makeGlow(11, PALETTE.itemPoint),
  life: makeGlow(11, PALETTE.itemLife),
  bomb: makeGlow(11, PALETTE.itemBomb),
};
const COLOR = {
  power: PALETTE.itemPower,
  point: PALETTE.itemPoint,
  life: PALETTE.itemLife,
  bomb: PALETTE.itemBomb,
};
const GLINT = bakeGlint();
const BODY_H2 = BODY.power.width / 2;   // all bodies share canvas size
const GLOW_W = GLOW.power.width;
const GLINT_H2 = GLINT.width / 2;

// ---------------------------------------------------------------- API

/** Clear module-local item state at run start (pool itself is cleared by resetRun). */
export function resetItems() {
  // no module-local mutable state beyond the shared pool — nothing to clear.
}

/**
 * Spawn a falling pickup. type: 'power' | 'point' | 'life' | 'bomb'.
 * Pops upward briefly, then falls; magnets to the player within ~110px, or always when
 * the player is above PLAYER.itemLineY (point-of-collection line).
 * Returns the item (caller may tweak vx/vy for scatter) or null when the pool is full.
 */
export function spawnItem(x, y, type) {
  const it = G.items.spawn();
  if (!it) return null;
  it.x = x < 14 ? 14 : (x > PF_W - 14 ? PF_W - 14 : x);
  it.y = y;
  it.vx = (Math.random() - 0.5) * 90;
  it.vy = -130 - Math.random() * 70;   // upward pop ~ -130..-200
  it.type = type;
  it.t = 0;
  it.magnet = false;
  return it;
}

export function updateItems(dt) {
  const p = G.player;
  const arr = G.items.items;
  const canMag = p.alive && p.deathT <= 0;
  const allMag = canMag && p.y < PLAYER.itemLineY;
  const px = p.x, py = p.y;
  for (let i = 0; i < arr.length; i++) {
    const it = arr[i];
    if (!it.active) continue;
    it.t += dt;
    if (!canMag) {
      it.magnet = false;
    } else if (!it.magnet) {
      const dx = px - it.x, dy = py - it.y;
      if (allMag || dx * dx + dy * dy < MAG_R2) it.magnet = true;
    }
    if (it.magnet) {
      const dx = px - it.x, dy = py - it.y;
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      const k = Math.min(1, dt * MAG_TURN);
      it.vx += ((dx / d) * MAG_SPEED - it.vx) * k;
      it.vy += ((dy / d) * MAG_SPEED - it.vy) * k;
    } else {
      it.vy += FALL_ACCEL * dt;
      if (it.vy > TERMINAL_VY) it.vy = TERMINAL_VY;
      it.vx -= it.vx * Math.min(1, dt * 2.2);
    }
    it.x += it.vx * dt;
    it.y += it.vy * dt;
    if (it.x < EDGE) { it.x = EDGE; if (it.vx < 0) it.vx = -it.vx * 0.5; }
    else if (it.x > PF_W - EDGE) { it.x = PF_W - EDGE; if (it.vx > 0) it.vx = -it.vx * 0.5; }
    if (it.y > PF_H + 24) G.items.release(it);
  }
}

export function drawItems(ctx) {
  if (G.items.count === 0) return;
  const arr = G.items.items;
  // pass 1: additive halos (one composite switch for the whole layer)
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < arr.length; i++) {
    const it = arr[i];
    if (!it.active) continue;
    const spawnPop = it.t < 0.4 ? (1 - it.t * 2.5) : 0;
    const pulse = 1 + Math.sin(it.t * 5 + it._i) * 0.12 + spawnPop * 0.8;
    let a = 0.5 + Math.sin(it.t * 5 + it._i) * 0.12 + spawnPop * 0.5;
    if (it.magnet) a += 0.25;
    if (a > 1) a = 1;
    const w = GLOW_W * pulse;
    const bob = Math.sin(it.t * 4.2 + it._i * 0.7) * 2.2;
    ctx.globalAlpha = a;
    ctx.drawImage(GLOW[it.type], it.x - w / 2, it.y + bob - w / 2, w, w);
  }
  // pass 2: crisp bodies
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
  for (let i = 0; i < arr.length; i++) {
    const it = arr[i];
    if (!it.active) continue;
    const bob = Math.sin(it.t * 4.2 + it._i * 0.7) * 2.2;
    ctx.drawImage(BODY[it.type], it.x - BODY_H2, it.y + bob - BODY_H2);
    if (it.type === 'point') {
      // orbiting glint — gold gems sparkle like coins
      const ga = 0.35 + 0.65 * Math.abs(Math.sin(it.t * 3.1 + it._i));
      ctx.globalAlpha = ga;
      ctx.drawImage(
        GLINT,
        it.x + Math.sin(it.t * 2.3 + it._i) * 5 - GLINT_H2,
        it.y + bob - Math.cos(it.t * 2.3 + it._i) * 5 - GLINT_H2,
      );
      ctx.globalAlpha = 1;
    }
  }
}

/**
 * Apply item effect per CONTRACTS.md (power/point/life/bomb: sfx, floater, score...)
 * AND release the item from G.items. Called by main.js on pickup overlap.
 */
export function collectItem(item) {
  if (!item.active) return;
  const x = item.x, y = item.y, type = item.type;
  G.items.release(item);
  if (type === 'power') {
    if (G.power >= PLAYER.maxPower) {
      addScore(5000);
      sfx('item');
      floater(x, y, '+5000', COLOR.power);
    } else {
      G.power++;
      sfx('power');
      floater(x, y, G.power >= PLAYER.maxPower ? 'FULL POWER!' : 'POWER UP', COLOR.power);
    }
    sparks(x, y, 5, COLOR.power);
  } else if (type === 'point') {
    // worth more collected high: 1x at the lower field, up to 2x at itemLineY
    let f = (POINT_REF_LOW - y) / (POINT_REF_LOW - PLAYER.itemLineY);
    if (f < 0) f = 0; else if (f > 1) f = 1;
    let v = (POINT_BASE * (1 + f)) | 0;
    v = ((v / 10) | 0) * 10;
    addScore(v);
    sfx('item');
    floater(x, y, '+' + v, COLOR.point);
    sparks(x, y, 4, COLOR.point);
  } else if (type === 'life') {
    G.lives++;
    sfx('extend');
    floater(x, y, 'EXTEND!', COLOR.life);
    flash(COLOR.life, 0.18);
    sparks(x, y, 14, COLOR.life);
  } else if (type === 'bomb') {
    G.bombs++;
    sfx('item');
    floater(x, y, '+BOMB', COLOR.bomb);
    sparks(x, y, 8, COLOR.bomb);
  }
}
