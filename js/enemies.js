// OWNER: content agent. Enemy types, movement/firing scripts, deaths/drops.
// Types: acid-green diamond drones (popcorn), mirrored glitch-fairies (mid, amber geometry),
// violet gear hexagons (elite). Boss/midboss are entries in G.enemies (boss=true) whose
// brains live in boss.js — boss.js registers custom renderers via registerRenderer().
// All sprites cached at init; spawn-in = 6 scanline strips expanding from a 1px line.

import { PF_W, PF_H, CULL_MARGIN, CAPS, PALETTE } from './constants.js';
import { offCanvas, withAlpha, makeGlow } from './sprites.js';
import { G, addScore } from './state.js';
import { burst, sparks, addShake } from './vfx.js';
import { sfx } from './audio.js';
import { floater } from './ui.js';
import { spawnItem } from './items.js';
import { SP } from './bullets.js';
import {
  aimedShot, aimedFan, scatterPop, ring, spiral, polygonRing,
} from './patterns.js';

const TAU = Math.PI * 2;

/** Type ids (also used by boss.js / stage.js). */
export const ET = { drone: 0, fairy: 1, elite: 2, mid: 3, boss: 4 };

// custom renderers (boss.js registers ET.mid / ET.boss at its module init)
const customDraw = [null, null, null, null, null, null];
export function registerRenderer(type, fn) { customDraw[type] = fn; }

// ---- position history (fairy lag-split halves, elite afterimages) ----
const HIST = 10;
const histX = new Float32Array(CAPS.enemies * HIST);
const histY = new Float32Array(CAPS.enemies * HIST);
const histHead = new Uint8Array(CAPS.enemies);

function histLag(e, lag, out) {
  const idx = (histHead[e._i] - lag + HIST * 2) % HIST;
  out.x = histX[e._i * HIST + idx];
  out.y = histY[e._i * HIST + idx];
}
const LAG = { x: 0, y: 0 }; // scratch

// ---- sprite baking (wireframe stroke + additive glow underlay, white flash variants) ----

function bakeDrone(color, coreColor) {
  const size = 40;
  const c = offCanvas(size, size);
  const g = c.getContext('2d');
  const cx = size / 2;
  const glow = makeGlow(size * 0.3, color);
  g.drawImage(glow, cx - glow.width / 2, cx - glow.height / 2);
  const R = size * 0.42, hw = R * 0.68;
  g.strokeStyle = color;
  g.lineWidth = 2.2;
  g.beginPath();
  g.moveTo(cx, cx - R); g.lineTo(cx + hw, cx); g.lineTo(cx, cx + R); g.lineTo(cx - hw, cx);
  g.closePath(); g.stroke();
  g.strokeStyle = withAlpha(coreColor, 0.9);
  g.lineWidth = 1.2;
  g.beginPath();
  g.moveTo(cx, cx - R * 0.45); g.lineTo(cx + hw * 0.45, cx);
  g.lineTo(cx, cx + R * 0.45); g.lineTo(cx - hw * 0.45, cx);
  g.closePath(); g.stroke();
  g.fillStyle = coreColor;
  g.beginPath(); g.arc(cx, cx, 1.8, 0, TAU); g.fill();
  return c;
}

function bakeGear(size, color, coreColor, toothPhase, innerPhase) {
  const c = offCanvas(size, size);
  const g = c.getContext('2d');
  const cx = size / 2;
  const glow = makeGlow(size * 0.27, color);
  g.drawImage(glow, cx - glow.width / 2, cx - glow.height / 2);
  const R0 = size * 0.46, R1 = size * 0.37;
  g.strokeStyle = color;
  g.lineWidth = size > 90 ? 3 : 2.4;
  g.beginPath();
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * TAU + toothPhase;
    const r = ((i >> 1) & 1) ? R1 : R0;
    const px = cx + Math.cos(a) * r, py = cx + Math.sin(a) * r;
    if (i === 0) g.moveTo(px, py); else g.lineTo(px, py);
  }
  g.closePath(); g.stroke();
  // counter-rotating inner hex
  g.strokeStyle = withAlpha(color, 0.85);
  g.lineWidth = 1.6;
  g.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TAU + innerPhase;
    const px = cx + Math.cos(a) * R1 * 0.6, py = cx + Math.sin(a) * R1 * 0.6;
    if (i === 0) g.moveTo(px, py); else g.lineTo(px, py);
  }
  g.closePath(); g.stroke();
  g.strokeStyle = withAlpha(coreColor, 0.9);
  g.lineWidth = 1.2;
  g.beginPath(); g.arc(cx, cx, R1 * 0.28, 0, TAU); g.stroke();
  g.fillStyle = coreColor;
  g.beginPath(); g.arc(cx, cx, 2.2, 0, TAU); g.fill();
  return c;
}

function bakeFairy(color, coreColor) {
  const size = 38;
  const c = offCanvas(size, size);
  const g = c.getContext('2d');
  const cx = size / 2;
  const glow = makeGlow(size * 0.28, color);
  g.drawImage(glow, cx - glow.width / 2, cx - glow.height / 2);
  g.strokeStyle = color;
  g.lineWidth = 1.8;
  // wings: two chevron arcs per side
  for (let s = -1; s <= 1; s += 2) {
    g.beginPath();
    g.moveTo(cx + s * 4, cx - 6);
    g.quadraticCurveTo(cx + s * 16, cx - 12, cx + s * 15, cx + 2);
    g.quadraticCurveTo(cx + s * 10, cx + 1, cx + s * 5, cx + 3);
    g.stroke();
    g.beginPath();
    g.moveTo(cx + s * 4, cx + 2);
    g.quadraticCurveTo(cx + s * 13, cx + 4, cx + s * 10, cx + 12);
    g.quadraticCurveTo(cx + s * 6, cx + 8, cx + s * 3, cx + 7);
    g.stroke();
  }
  // body diamond
  g.strokeStyle = withAlpha(coreColor, 0.95);
  g.lineWidth = 1.6;
  g.beginPath();
  g.moveTo(cx, cx - 9); g.lineTo(cx + 3.5, cx); g.lineTo(cx, cx + 10); g.lineTo(cx - 3.5, cx);
  g.closePath(); g.stroke();
  g.fillStyle = coreColor;
  g.beginPath(); g.arc(cx, cx - 2, 1.6, 0, TAU); g.fill();
  return c;
}

function halfOf(img, left) {
  const w = img.width, h = img.height, hw = Math.ceil(w / 2);
  const c = offCanvas(hw, h);
  const g = c.getContext('2d');
  g.drawImage(img, left ? 0 : w - hw, 0, hw, h, 0, 0, hw, h);
  return c;
}

const sprDrone = bakeDrone(PALETTE.enemyA, PALETTE.uiBright);
const sprDroneW = bakeDrone(PALETTE.white, PALETTE.white);
const sprFairy = bakeFairy(PALETTE.bullets[1], PALETTE.uiBright);
const sprFairyW = bakeFairy(PALETTE.white, PALETTE.white);
const sprFairyL = halfOf(sprFairy, true);
const sprFairyR = halfOf(sprFairy, false);
const sprGearA = bakeGear(58, PALETTE.enemyB, PALETTE.uiBright, 0, Math.PI / 6);
const sprGearB = bakeGear(58, PALETTE.enemyB, PALETTE.uiBright, Math.PI / 12, 0);
const sprGearW = bakeGear(58, PALETTE.white, PALETTE.white, 0, Math.PI / 6);

const TYPE_COLOR = [PALETTE.enemyA, PALETTE.bullets[1], PALETTE.enemyB, PALETTE.enemyB, PALETTE.boss];

// score text cache (avoid per-death string allocation churn)
const SCORE_STR = {};
function scoreStr(n) {
  let s = SCORE_STR[n];
  if (s === undefined) { s = String(n); SCORE_STR[n] = s; }
  return s;
}

let lastHitSfxT = 0;

export function resetEnemies() {
  G.enemies.clear();
  lastHitSfxT = 0;
}

/** Spawn an enemy. opts: { type,x,y,vx,vy,hp,r,fn,score,fireT,p0..p3,boss,dropPower,dropPoint,dropLife,dropBomb }. */
export function spawnEnemy(opts) {
  const e = G.enemies.spawn();
  if (e === null) return null;
  e.x = opts.x || 0; e.y = opts.y || 0;
  e.vx = opts.vx || 0; e.vy = opts.vy || 0;
  e.r = opts.r || 14;
  e.hp = opts.hp || 1; e.maxHp = e.hp;
  e.type = opts.type || 0;
  e.boss = !!opts.boss;
  e.t = 0; e.fireT = opts.fireT || 0; e.flash = 0;
  e.fn = opts.fn || null;
  e.p0 = opts.p0 || 0; e.p1 = opts.p1 || 0; e.p2 = opts.p2 || 0; e.p3 = opts.p3 || 0;
  e.dropPower = opts.dropPower || 0; e.dropPoint = opts.dropPoint || 0;
  e.dropLife = opts.dropLife || 0; e.dropBomb = opts.dropBomb || 0;
  e.score = opts.score || 100;
  // seed position history
  const base = e._i * HIST;
  for (let k = 0; k < HIST; k++) { histX[base + k] = e.x; histY[base + k] = e.y; }
  histHead[e._i] = 0;
  return e;
}

// ---- movement / firing scripts (module-level fns, zero closures) ----

// swooping drone: crosses the screen on a sine, aimed magenta singles
// p0=sway freq, p1=sway amp, p2=base vy, p3=fire cadence
function fnDroneSwoop(e, dt) {
  e.vy = e.p2 + Math.sin(e.t * e.p0) * e.p1;
  if (e.fireT <= 0 && e.t > 0.5 && e.t < 3.8) {
    e.fireT = e.p3;
    aimedShot(e.x, e.y, 150 + G.intensity * 70, SP.aimedOrb, 4.5);
  }
}

// darting drone: drops to a hold y, fires (aimed fan / green popcorn), dives away
// p0=hold y, p1=mode (0 aimed, 1 popcorn), p2=exit drift vx
function fnDroneDart(e, dt) {
  if (e.t < 1.0) {
    e.vy = (e.p0 - e.y) * 4.2;
    e.vx = 0;
  } else if (e.t < 2.3) {
    e.vy = (e.p0 - e.y) * 4.2;
    if (e.fireT <= 0 && e.t > 1.05) {
      e.fireT = 0.55;
      if (e.p1 < 0.5) aimedFan(e.x, e.y, 3, 0.34, 168, SP.aimedOrb, 4.5);
      else scatterPop(e.x, e.y, 5, 80, 165);
    }
  } else {
    e.vy += 620 * dt;
    e.vx += e.p2 * dt;
  }
}

// glitch fairy: sine weave, amber geometry (expanding polygons / rice rings)
// p0=anchor x, p1=weave freq, p2=weave amp, p3=weave phase
function fnFairyWeave(e, dt) {
  e.x = e.p0 + Math.sin(e.t * e.p1 + e.p3) * e.p2;
  if (e.t < 7.2) e.vy = Math.max(26, 170 - e.t * 120);
  else e.vy = -(e.t - 7.2) * 170;
  if (e.fireT <= 0 && e.t > 1.2 && e.t < 6.8) {
    e.fireT = 1.8;
    if ((Math.floor(e.t / 1.8) & 1) === 0) {
      polygonRing(e.x, e.y, 4, 5, 84, SP.geoRice, 4, e.t * 0.4);
    } else {
      ring(e.x, e.y, 12, 96, SP.geoOrb, 4.5, e.t * 0.7);
      polygonRing(e.x, e.y, 3, 4, 70, SP.geoRice, 4, -e.t * 0.5);
    }
  }
}

// elite gear: slides to a post, violet 2-arm spiral bursts + aimed 5-ways, exits down
// p0=target x, p1=target y, p2=hold seconds, p3=spiral angle accumulator
function fnEliteHold(e, dt) {
  const fightEnd = 1.3 + e.p2;
  if (e.t < fightEnd) {
    e.x += (e.p0 - e.x) * Math.min(1, dt * 2.1);
    e.y += (e.p1 - e.y) * Math.min(1, dt * 2.1) + Math.sin(e.t * 0.8) * 9 * dt;
    if (e.t > 1.3) {
      if (Math.sin(e.t * 1.45) > 0.1 && e.fireT <= 0) {
        e.fireT = 0.085;
        spiral(e.x, e.y, e.p3, 2, 132, SP.eliteOrb, 4.5);
        e.p3 += 0.43;
      }
      if (Math.floor(e.t / 2.4) !== Math.floor((e.t - dt) / 2.4)) {
        aimedFan(e.x, e.y, 5, 0.58, 178, SP.eliteBig, 7);
      }
    }
  } else {
    e.vy = (e.t - fightEnd) * 320;
  }
}

// ---- spawn wrappers for stage.js (reused scratch opts: no per-spawn literals) ----

const OPT = {
  type: 0, x: 0, y: 0, vx: 0, vy: 0, r: 14, hp: 1, fn: null, score: 100, fireT: 0,
  p0: 0, p1: 0, p2: 0, p3: 0, boss: false,
  dropPower: 0, dropPoint: 0, dropLife: 0, dropBomb: 0,
};
function clr() {
  OPT.type = 0; OPT.x = 0; OPT.y = 0; OPT.vx = 0; OPT.vy = 0; OPT.r = 14; OPT.hp = 1;
  OPT.fn = null; OPT.score = 100; OPT.fireT = 0;
  OPT.p0 = 0; OPT.p1 = 0; OPT.p2 = 0; OPT.p3 = 0; OPT.boss = false;
  OPT.dropPower = 0; OPT.dropPoint = 0; OPT.dropLife = 0; OPT.dropBomb = 0;
}

export function spawnDroneSwoop(fromLeft, y, cadence, hp) {
  clr();
  OPT.type = ET.drone;
  OPT.x = fromLeft ? -24 : PF_W + 24;
  OPT.y = y;
  OPT.vx = (fromLeft ? 1 : -1) * (160 + G.intensity * 60);
  OPT.r = 12; OPT.hp = hp;
  OPT.fn = fnDroneSwoop;
  OPT.p0 = 2.1; OPT.p1 = 58; OPT.p2 = 34; OPT.p3 = cadence;
  OPT.fireT = 0.4 + Math.random() * 0.4;
  OPT.score = 300; OPT.dropPoint = 1;
  if (Math.random() < 0.16) OPT.dropPower = 1;
  return spawnEnemy(OPT);
}

export function spawnDroneDart(x, holdY, popcorn) {
  clr();
  OPT.type = ET.drone;
  OPT.x = x; OPT.y = -22;
  OPT.r = 12; OPT.hp = 5;
  OPT.fn = fnDroneDart;
  OPT.p0 = holdY; OPT.p1 = popcorn ? 1 : 0;
  OPT.p2 = (x < PF_W / 2 ? -1 : 1) * 220;
  OPT.score = 400; OPT.dropPoint = 1;
  if (Math.random() < 0.22) OPT.dropPower = 1;
  return spawnEnemy(OPT);
}

export function spawnFairy(anchorX, amp, freq, phase) {
  clr();
  OPT.type = ET.fairy;
  OPT.x = anchorX; OPT.y = -26;
  OPT.r = 15; OPT.hp = 38;
  OPT.fn = fnFairyWeave;
  OPT.p0 = anchorX; OPT.p1 = freq; OPT.p2 = amp; OPT.p3 = phase;
  OPT.fireT = 1.2;
  OPT.score = 2000; OPT.dropPoint = 3; OPT.dropPower = 1;
  return spawnEnemy(OPT);
}

export function spawnElite(tx, ty, hold, dropBomb, dropLife) {
  clr();
  OPT.type = ET.elite;
  OPT.x = tx < PF_W / 2 ? -30 : PF_W + 30;
  OPT.y = ty - 40;
  OPT.r = 21; OPT.hp = 70;
  OPT.fn = fnEliteHold;
  OPT.p0 = tx; OPT.p1 = ty; OPT.p2 = hold;
  OPT.p3 = Math.random() * TAU;
  OPT.score = 8000; OPT.dropPoint = 5; OPT.dropPower = 2;
  OPT.dropBomb = dropBomb ? 1 : 0; OPT.dropLife = dropLife ? 1 : 0;
  return spawnEnemy(OPT);
}

// ---- update / draw ----

export function updateEnemies(dt) {
  const arr = G.enemies.items;
  const pool = G.enemies;
  const xMin = -CULL_MARGIN, xMax = PF_W + CULL_MARGIN;
  const yMin = -CULL_MARGIN, yMax = PF_H + CULL_MARGIN;
  for (let i = 0; i < arr.length; i++) {
    const e = arr[i];
    if (!e.active) continue;
    e.t += dt;
    if (e.flash > 0) e.flash -= dt;
    e.fireT -= dt;
    if (e.fn !== null) e.fn(e, dt);
    if (!e.active) continue; // fn may release (boss death)
    e.x += e.vx * dt;
    e.y += e.vy * dt;
    // position history (fairy lag halves / elite ghosts)
    const hd = (histHead[e._i] + 1) % HIST;
    histHead[e._i] = hd;
    histX[e._i * HIST + hd] = e.x;
    histY[e._i * HIST + hd] = e.y;
    if (!e.boss && e.t > 1.2 &&
        (e.x < xMin || e.x > xMax || e.y < yMin || e.y > yMax)) {
      pool.release(e);
    }
  }
}

// 6 horizontal scanline strips expanding from a 1px line over ~12 frames
const MAT_T = 0.2;
function drawMaterialize(ctx, img, x, y, q) {
  const w = img.width, h = img.height, sh = h / 6;
  for (let s = 0; s < 6; s++) {
    const dy = (((s + 0.5) / 6) - 0.5) * h * q;
    ctx.drawImage(img, 0, s * sh, w, sh, x - w / 2, y + dy - sh / 2, w, sh);
  }
  ctx.globalAlpha = (1 - q) * 0.9;
  ctx.fillStyle = PALETTE.uiBright;
  const lw = w * Math.min(1, 0.3 + q * 1.4);
  ctx.fillRect(x - lw / 2, y - 1, lw, 2);
  ctx.globalAlpha = 1;
}

export function drawEnemies(ctx) {
  const arr = G.enemies.items;
  for (let i = 0; i < arr.length; i++) {
    const e = arr[i];
    if (!e.active) continue;
    const cd = customDraw[e.type];
    if (cd !== null) { cd(ctx, e); continue; }
    const mat = e.t < MAT_T;
    const q = mat ? e.t / MAT_T : 1;
    if (e.type === ET.drone) {
      if (mat) drawMaterialize(ctx, sprDrone, e.x, e.y, q);
      else ctx.drawImage(sprDrone, e.x - 20, e.y - 20);
      if (e.flash > 0) {
        ctx.globalAlpha = Math.min(1, e.flash * 12);
        ctx.drawImage(sprDroneW, e.x - 20, e.y - 20);
        ctx.globalAlpha = 1;
      }
    } else if (e.type === ET.fairy) {
      if (mat) drawMaterialize(ctx, sprFairy, e.x, e.y, q);
      else {
        // mirrored glitch: left half lags the right by 2 frames
        histLag(e, 2, LAG);
        ctx.drawImage(sprFairyR, e.x, e.y - 19);
        ctx.drawImage(sprFairyL, LAG.x - 19, LAG.y - 19);
      }
      if (e.flash > 0) {
        ctx.globalAlpha = Math.min(1, e.flash * 12);
        ctx.drawImage(sprFairyW, e.x - 19, e.y - 19);
        ctx.globalAlpha = 1;
      }
    } else { // elite gear hexagon
      if (mat) drawMaterialize(ctx, sprGearA, e.x, e.y, q);
      else {
        // violet afterimages from position history (40/25/12%)
        histLag(e, 3, LAG);
        ctx.globalAlpha = 0.4;
        ctx.drawImage(sprGearA, LAG.x - 29, LAG.y - 29);
        histLag(e, 6, LAG);
        ctx.globalAlpha = 0.25;
        ctx.drawImage(sprGearA, LAG.x - 29, LAG.y - 29);
        histLag(e, 9, LAG);
        ctx.globalAlpha = 0.12;
        ctx.drawImage(sprGearA, LAG.x - 29, LAG.y - 29);
        // counter-rotating 2-frame crossfade
        ctx.globalAlpha = 1;
        ctx.drawImage(sprGearA, e.x - 29, e.y - 29);
        ctx.globalAlpha = 0.5 + 0.5 * Math.sin(e.t * 5.2);
        ctx.drawImage(sprGearB, e.x - 29, e.y - 29);
        ctx.globalAlpha = 1;
      }
      if (e.flash > 0) {
        ctx.globalAlpha = Math.min(1, e.flash * 12);
        ctx.drawImage(sprGearW, e.x - 29, e.y - 29);
        ctx.globalAlpha = 1;
      }
    }
  }
}

function killEnemy(e) {
  const big = e.r >= 18;
  const color = TYPE_COLOR[e.type];
  burst(e.x, e.y, { color, count: big ? 14 : 9, kind: big ? 'explosion' : 'soft', speed: big ? 260 : 170, size: big ? 10 : 6 });
  sparks(e.x, e.y, big ? 10 : 6, color);
  sfx(big ? 'bigDie' : 'enemyDie');
  if (big) addShake(4);
  addScore(e.score);
  floater(e.x, e.y - 8, scoreStr(e.score), PALETTE.ui);
  for (let k = 0; k < e.dropPower; k++) {
    spawnItem(e.x + (Math.random() - 0.5) * 30, e.y + (Math.random() - 0.5) * 18, 'power');
  }
  for (let k = 0; k < e.dropPoint; k++) {
    spawnItem(e.x + (Math.random() - 0.5) * 36, e.y + (Math.random() - 0.5) * 24, 'point');
  }
  if (e.dropLife) spawnItem(e.x, e.y, 'life');
  if (e.dropBomb) spawnItem(e.x, e.y - 6, 'bomb');
  G.enemies.release(e);
}

/** Apply damage. Boss entries only take hp + flash here — boss.js brain handles breaks/death. */
export function damageEnemy(e, dmg) {
  if (!e.active || e.hp <= 0) return;
  e.hp -= dmg;
  e.flash = 0.08;
  if (e.boss) {
    if (e.hp < 0) e.hp = 0;
    if (G.time - lastHitSfxT > 0.05) {
      lastHitSfxT = G.time;
      sfx('enemyHit');
    }
    return;
  }
  if (e.hp <= 0) {
    killEnemy(e);
    return;
  }
  if (G.time - lastHitSfxT > 0.045) {
    lastHitSfxT = G.time;
    sfx('enemyHit');
  }
}

/** Bomb support: hit everything; boss-flagged entries take ~30% bomb damage. */
export function damageAllEnemies(dmg) {
  const arr = G.enemies.items;
  for (let i = 0; i < arr.length; i++) {
    const e = arr[i];
    if (!e.active || e.hp <= 0) continue;
    damageEnemy(e, e.boss ? dmg * 0.3 : dmg);
  }
}
