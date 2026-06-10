// OWNER: content agent. Boss brains: THE BURN-IN (3 phases) + the midboss gear.
// Both are entries in G.enemies (boss=true) — collision stays uniform; damageEnemy only
// subtracts hp for boss-flagged entries, the brains here (e.fn) handle breaks/death.
// Keeps G.boss { name, hp, maxHp, phase, phaseCount, timer, spell } in sync; null on death.

import { PF_W, PALETTE } from './constants.js';
import { offCanvas, withAlpha, makeGlow } from './sprites.js';
import { G, addScore } from './state.js';
import { burst, sparks, addShake, flash, shockwave, stampGlow } from './vfx.js';
import { sfx, conductor } from './audio.js';
import { floater } from './ui.js';
import { spawnItem } from './items.js';
import { SP, clearBullets } from './bullets.js';
import {
  aimedFan, spiral, kunaiVolley, accelRing, polygonRing,
  curtainRain, wallSheet, scatterPop, mandalaStep,
} from './patterns.js';
import { spawnEnemy, registerRenderer, ET } from './enemies.js';

const TAU = Math.PI * 2;
const CX = PF_W / 2;

// ---------------------------------------------------------------- sprites

// Mandala ring: concentric arc segments / dashed circle, glow underlay baked in.
function bakeRing(R, color, dashed, arcs, lw) {
  const size = Math.ceil(R * 2 + lw * 6 + 8);
  const c = offCanvas(size, size);
  const g = c.getContext('2d');
  const cx = size / 2;
  g.strokeStyle = withAlpha(color, 0.22);
  g.lineWidth = lw * 3;
  if (dashed) g.setLineDash([7, 9]);
  if (arcs === 0) {
    g.beginPath(); g.arc(cx, cx, R, 0, TAU); g.stroke();
    g.strokeStyle = color; g.lineWidth = lw;
    g.beginPath(); g.arc(cx, cx, R, 0, TAU); g.stroke();
    g.strokeStyle = withAlpha(PALETTE.white, 0.8); g.lineWidth = Math.max(1, lw * 0.35);
    g.beginPath(); g.arc(cx, cx, R, 0, TAU); g.stroke();
  } else {
    const span = (TAU / arcs) * 0.62;
    for (let pass = 0; pass < 3; pass++) {
      if (pass === 1) { g.strokeStyle = color; g.lineWidth = lw; }
      if (pass === 2) { g.strokeStyle = withAlpha(PALETTE.white, 0.8); g.lineWidth = Math.max(1, lw * 0.35); }
      for (let i = 0; i < arcs; i++) {
        const a0 = (i / arcs) * TAU;
        g.beginPath(); g.arc(cx, cx, R, a0, a0 + span); g.stroke();
      }
    }
  }
  return c;
}

function bakeRingSet(color) {
  return [
    bakeRing(26, color, true, 0, 2.6),   // inner dashed
    bakeRing(40, color, false, 3, 4),    // 3-arc ring
    bakeRing(54, color, false, 5, 2.2),  // outer 5-arc ring
  ];
}

const RINGS_GOLD = bakeRingSet(PALETTE.boss);
const RINGS_RAGE = bakeRingSet(PALETTE.bossAccent);

// crack overlay for P3 — the mandala visibly fractures
const CRACK = (function bakeCrack() {
  const size = 132;
  const c = offCanvas(size, size);
  const g = c.getContext('2d');
  const cx = size / 2;
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * TAU + 0.41 * i;
    let x = cx + Math.cos(a) * 6, y = cx + Math.sin(a) * 6;
    g.strokeStyle = withAlpha(PALETTE.bgDeep, 0.95);
    g.lineWidth = 2.6;
    g.beginPath();
    g.moveTo(x, y);
    let ang = a;
    for (let s = 0; s < 4; s++) {
      ang += (((i * 7 + s * 13) % 11) / 11 - 0.5) * 1.1;
      const len = 9 + ((i * 5 + s * 3) % 7);
      x += Math.cos(ang) * len; y += Math.sin(ang) * len;
      g.lineTo(x, y);
    }
    g.stroke();
  }
  return c;
})();

const CORE_GLOW = makeGlow(26, PALETTE.boss);
const CORE_HOT = makeGlow(11, PALETTE.white);
const POD_SPR = [makeGlow(7, PALETTE.bossAccent), makeGlow(7, PALETTE.itemLife), makeGlow(7, PALETTE.bgAccent)];

// midboss: giant violet gear, two counter-rotation frames + white flash variant
function bakeBigGear(color, coreColor, toothPhase, innerPhase) {
  const size = 120;
  const c = offCanvas(size, size);
  const g = c.getContext('2d');
  const cx = size / 2;
  const glow = makeGlow(size * 0.26, color);
  g.drawImage(glow, cx - glow.width / 2, cx - glow.height / 2);
  const R0 = size * 0.46, R1 = size * 0.37;
  g.strokeStyle = color;
  g.lineWidth = 3.2;
  g.beginPath();
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * TAU + toothPhase;
    const r = ((i >> 1) & 1) ? R1 : R0;
    const px = cx + Math.cos(a) * r, py = cx + Math.sin(a) * r;
    if (i === 0) g.moveTo(px, py); else g.lineTo(px, py);
  }
  g.closePath(); g.stroke();
  g.strokeStyle = withAlpha(color, 0.85);
  g.lineWidth = 2;
  g.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TAU + innerPhase;
    const px = cx + Math.cos(a) * R1 * 0.58, py = cx + Math.sin(a) * R1 * 0.58;
    if (i === 0) g.moveTo(px, py); else g.lineTo(px, py);
  }
  g.closePath(); g.stroke();
  g.strokeStyle = withAlpha(coreColor, 0.9);
  g.lineWidth = 1.6;
  g.beginPath(); g.arc(cx, cx, R1 * 0.26, 0, TAU); g.stroke();
  g.fillStyle = coreColor;
  g.beginPath(); g.arc(cx, cx, 3, 0, TAU); g.fill();
  return c;
}

const MGEAR_A = bakeBigGear(PALETTE.enemyB, PALETTE.uiBright, 0, Math.PI / 6);
const MGEAR_B = bakeBigGear(PALETTE.enemyB, PALETTE.uiBright, Math.PI / 12, 0);
const MGEAR_W = bakeBigGear(PALETTE.white, PALETTE.white, 0, Math.PI / 6);

// ---------------------------------------------------------------- THE BURN-IN

const PHASES = [
  { hp: 900, time: 35, spell: 'Burn-In Sign 「Persistence of Vision」' },
  { hp: 1050, time: 35, spell: 'Raster Sign 「15.7 kHz Lament」' },
  { hp: 1250, time: 35, spell: 'Terminal Sign 「Requiem for the Last Frame」' },
];
const INVULN_HP = 999999;

const B = {
  st: 'idle', t: 0, phase: 0, timer: 0,
  fT1: 0, fT2: 0, fT3: 0, fT4: 0,
  emA: 0, podA: 0, podI: 0,
  mph: [0, 0, 0],          // mandala arm phases (advanced at incommensurate rates)
  lives0: 0, bombs0: 0,    // capture-bonus tracking
};

export function resetBoss() {
  B.st = 'idle';
  M.st = 'idle';
}

export function spawnBoss() {
  const e = spawnEnemy({
    type: ET.boss, boss: true,
    x: CX, y: -90, r: 46, hp: INVULN_HP, score: 0,
    fn: fnBoss,
  });
  if (e === null) return null;
  B.st = 'enter'; B.t = 0; B.phase = 0; B.timer = 0;
  B.fT1 = 0; B.fT2 = 0; B.fT3 = 0; B.fT4 = 0;
  B.emA = 0; B.podA = 0; B.podI = 0;
  B.mph[0] = 0; B.mph[1] = 2.1; B.mph[2] = 4.2;
  G.boss = {
    name: 'THE BURN-IN', hp: PHASES[0].hp, maxHp: PHASES[0].hp,
    phase: 1, phaseCount: 3, timer: PHASES[0].time, spell: null,
  };
  return e;
}

export function bossOver() { return B.st === 'dead'; }

function startPhase(e, p) {
  const ph = PHASES[p];
  B.phase = p; B.st = 'fight'; B.t = 0;
  B.timer = ph.time;
  B.fT1 = 0.8; B.fT2 = 1.4; B.fT3 = 1.0; B.fT4 = 0.6;
  B.lives0 = G.lives; B.bombs0 = G.bombs;
  e.hp = ph.hp; e.maxHp = ph.hp;
  G.boss.hp = ph.hp; G.boss.maxHp = ph.hp;
  G.boss.phase = p + 1; G.boss.timer = ph.time; G.boss.spell = ph.spell;
}

function phaseBreak(e) {
  // capture bonus: phase killed by damage without losing a life or bombing
  if (e.hp <= 0 && G.lives === B.lives0 && G.bombs === B.bombs0) {
    const bonus = 20000 * (B.phase + 1);
    addScore(bonus);
    G.captures++;
    floater(e.x, e.y - 64, 'CAPTURE!', PALETTE.graze);
  }
  clearBullets(true);
  sfx('phaseBreak');
  flash(PALETTE.boss, 0.8);
  shockwave(e.x, e.y, PALETTE.boss, 380);
  addShake(11);
  e.hp = INVULN_HP;             // invulnerable through the break pause
  G.boss.hp = 0; G.boss.spell = null; G.boss.timer = 0;
  B.t = 0;
  // boss-death music handling is stage.js's job (section change after bossOver())
  B.st = B.phase >= 2 ? 'dying' : 'break';
}

function bossAttacks(e, dt) {
  const p = B.phase;
  if (p === 0) {
    // P1 — 3-fold: gold mandala arms + magenta aimed fans from 3 orbit emitters
    B.mph[0] += 0.31 * 2.4 * dt;
    B.mph[1] -= 0.47 * 2.4 * dt;
    B.mph[2] += 0.73 * 2.4 * dt;
    B.fT1 -= dt;
    if (B.fT1 <= 0) {
      B.fT1 = 0.12;
      mandalaStep(e.x, e.y, B.mph, 3, 108, SP.bossRice, 4);
    }
    B.emA += 0.5 * dt;
    B.fT2 -= dt;
    if (B.fT2 <= 0) {
      B.fT2 = 1.5;
      for (let k = 0; k < 3; k++) {
        const a = B.emA + (k / 3) * TAU;
        aimedFan(e.x + Math.cos(a) * 46, e.y + Math.sin(a) * 46, 5, 0.5, 168, SP.aimedOrb, 4.5);
      }
    }
  } else if (p === 1) {
    // P2 — 5-fold: amber lattice walls + red accelerating kunai; pods detached as emitters
    B.mph[0] += 0.31 * 1.6 * dt;
    B.fT1 -= dt;
    if (B.fT1 <= 0) {
      B.fT1 = 2.6;
      polygonRing(e.x, e.y, 5, 6, 92, SP.geoRice, 4, B.mph[0]);
      polygonRing(e.x, e.y, 5, 6, 68, SP.geoRice, 4, B.mph[0] + TAU / 10);
    }
    B.fT2 -= dt;
    if (B.fT2 <= 0) {
      B.fT2 = 1.7;
      kunaiVolley(e.x, e.y, 5, 0.42, 80, 240);
    }
    B.fT4 -= dt;
    if (B.fT4 <= 0) {
      B.fT4 = 0.24;
      spiral(e.x, e.y, B.mph[0] * 2.2, 5, 84, SP.bossOrb, 4.5);
    }
    // detached R/G/B pods orbit and snipe
    B.podA += 1.1 * dt;
    B.fT3 -= dt;
    if (B.fT3 <= 0) {
      B.fT3 = 1.15;
      const a = B.podA + (B.podI / 3) * TAU;
      const px = e.x + Math.cos(a) * 100, py = e.y + Math.sin(a) * 100;
      aimedFan(px, py, 3, 0.3, 152, SP.aimedOrb, 4.5);
      B.podI = (B.podI + 1) % 3;
    }
  } else {
    // P3 — 7-fold rage: faster counter-rotating gold/red mandala, densest
    const m = 1.8;
    B.mph[0] += 0.31 * 2.4 * m * dt;
    B.mph[1] -= 0.47 * 2.4 * m * dt;
    B.mph[2] += 0.73 * 2.4 * m * dt;
    B.podA += 2.0 * dt;
    B.fT1 -= dt;
    if (B.fT1 <= 0) {
      B.fT1 = 0.09;
      spiral(e.x, e.y, B.mph[0], 7, 138, SP.bossRice, 4);
      spiral(e.x, e.y, B.mph[1], 7, 118, SP.accelKunai, 4);
    }
    B.fT2 -= dt;
    if (B.fT2 <= 0) {
      B.fT2 = 2.3;
      accelRing(e.x, e.y, 14, 60, 175, SP.redOrb, 4.5, B.mph[2]);
    }
    B.fT3 -= dt;
    if (B.fT3 <= 0) {
      B.fT3 = 3.1;
      curtainRain(8, 120, SP.bossOrb, 4.5);
    }
  }
}

function fnBoss(e, dt) {
  B.t += dt;
  e.vx = 0; e.vy = 0;
  if (B.st === 'enter') {
    e.y += (152 - e.y) * Math.min(1, dt * 1.7);
    if (B.t > 2.4) startPhase(e, 0);
  } else if (B.st === 'fight') {
    B.timer -= dt;
    const tx = Math.min(PF_W - 130, Math.max(130, G.player.x));
    e.x += (tx - e.x) * Math.min(1, dt * (0.35 + 0.2 * B.phase));
    e.y = 152 + Math.sin(B.t * 0.7) * 13;
    bossAttacks(e, dt);
    G.boss.hp = Math.max(0, e.hp);
    G.boss.timer = Math.max(0, B.timer);
    if (e.hp <= 0 || B.timer <= 0) phaseBreak(e);
  } else if (B.st === 'break') {
    e.x += (CX - e.x) * Math.min(1, dt * 0.8);
    if (B.t > 1.6) startPhase(e, B.phase + 1);
  } else if (B.st === 'dying') {
    // huge cascade: rolling bursts, shockwaves, shake — then the tube lets go
    B.fT1 -= dt;
    if (B.fT1 <= 0) {
      B.fT1 = 0.12;
      const ox = (Math.random() - 0.5) * 110, oy = (Math.random() - 0.5) * 110;
      burst(e.x + ox, e.y + oy, { color: PALETTE.boss, count: 12, kind: 'explosion', speed: 240, size: 9 });
      sparks(e.x + ox, e.y + oy, 6, PALETTE.bossAccent);
      addShake(3);
    }
    if (B.t > 0.8 && B.t - dt <= 0.8) shockwave(e.x, e.y, PALETTE.boss, 320);
    if (B.t > 1.6 && B.t - dt <= 1.6) shockwave(e.x, e.y, PALETTE.bossAccent, 420);
    if (B.t > 2.4) {
      clearBullets(true);
      sfx('bigDie');
      flash(PALETTE.white, 0.9);
      shockwave(e.x, e.y, PALETTE.boss, 560);
      burst(e.x, e.y, { color: PALETTE.boss, count: 40, kind: 'bossDeath', speed: 380, size: 14 });
      addShake(16);
      addScore(150000);
      floater(e.x, e.y, '150000', PALETTE.ui);
      for (let k = 0; k < 22; k++) {
        spawnItem(e.x + (Math.random() - 0.5) * 180, e.y + (Math.random() - 0.5) * 120, 'point');
      }
      spawnItem(e.x, e.y, 'life');
      G.boss = null;
      G.enemies.release(e);
      B.st = 'dead';
    }
  }
}

function drawBoss(ctx, e) {
  const rage = B.phase >= 2 && B.st !== 'enter';
  const rings = rage ? RINGS_RAGE : RINGS_GOLD;
  const m = rage ? 1.8 : 1;
  const t = G.time;
  const a1 = t * 0.31 * m, a2 = t * -0.47 * m, a3 = t * 0.73 * m;
  // phosphor river: boss core feeds the persistence buffer
  stampGlow(CORE_GLOW, e.x, e.y, 1.3);
  let alpha = 1;
  if (B.st === 'break') alpha = 0.55 + 0.4 * Math.sin(t * 30);
  else if (B.st === 'dying') alpha = 0.4 + 0.5 * Math.sin(t * 47);
  ctx.save();
  ctx.translate(e.x, e.y);
  ctx.globalAlpha = alpha;
  ctx.rotate(a1);
  ctx.drawImage(rings[0], -rings[0].width / 2, -rings[0].height / 2);
  ctx.rotate(a2 - a1);
  ctx.drawImage(rings[1], -rings[1].width / 2, -rings[1].height / 2);
  ctx.rotate(a3 - a2);
  ctx.drawImage(rings[2], -rings[2].width / 2, -rings[2].height / 2);
  ctx.restore();
  if (rage) {
    ctx.drawImage(CRACK, e.x - CRACK.width / 2, e.y - CRACK.height / 2);
  }
  // white-hot core, breathing on the kick
  const s = 1 + 0.14 * (1 - conductor.beatPhase);
  let w = CORE_GLOW.width * 0.9 * s;
  ctx.drawImage(CORE_GLOW, e.x - w / 2, e.y - w / 2, w, w);
  w = CORE_HOT.width * s;
  ctx.drawImage(CORE_HOT, e.x - w / 2, e.y - w / 2, w, w);
  // R/G/B subpixel pods: tucked in P1, detached satellites in P2+
  const detached = B.phase >= 1 && B.st !== 'enter';
  const pr = detached ? 100 : 24;
  const pa = detached ? B.podA : t * 1.3;
  for (let k = 0; k < 3; k++) {
    const a = pa + (k / 3) * TAU;
    const spr = POD_SPR[k];
    ctx.drawImage(spr, e.x + Math.cos(a) * pr - spr.width / 2, e.y + Math.sin(a) * pr - spr.height / 2);
  }
  if (e.flash > 0 && B.st === 'fight') {
    ctx.globalAlpha = Math.min(1, e.flash * 9);
    const fw = CORE_GLOW.width * 1.6;
    ctx.drawImage(CORE_GLOW, e.x - fw / 2, e.y - fw / 2, fw, fw);
    ctx.globalAlpha = 1;
  }
}

// ---------------------------------------------------------------- midboss

const M = {
  st: 'idle', t: 0, timer: 0, fT1: 0, fT2: 0, fT3: 0, sp: 0, row: 0,
  hx: new Float32Array(10), hy: new Float32Array(10), hh: 0,
};

export function spawnMidboss() {
  const e = spawnEnemy({
    type: ET.mid, boss: true,
    x: CX, y: -70, r: 34, hp: 900, score: 0,
    fn: fnMid,
  });
  if (e === null) return null;
  M.st = 'enter'; M.t = 0; M.timer = 30;
  M.fT1 = 1.2; M.fT2 = 2.0; M.fT3 = 0.9; M.sp = 0; M.row = 0;
  for (let k = 0; k < 10; k++) { M.hx[k] = e.x; M.hy[k] = e.y; }
  M.hh = 0;
  G.boss = {
    name: 'GLITCH GEAR MK·II', hp: 900, maxHp: 900,
    phase: 1, phaseCount: 1, timer: 30, spell: 'Interlace Sign 「Field Tear」',
  };
  return e;
}

export function midbossOver() { return M.st === 'dead' || M.st === 'fled'; }

function midDie(e) {
  clearBullets(true);
  sfx('bigDie');
  flash(PALETTE.enemyB, 0.6);
  shockwave(e.x, e.y, PALETTE.enemyB, 420);
  burst(e.x, e.y, { color: PALETTE.enemyB, count: 26, kind: 'explosion', speed: 320, size: 12 });
  sparks(e.x, e.y, 14, PALETTE.enemyB);
  addShake(12);
  addScore(30000);
  floater(e.x, e.y, '30000', PALETTE.ui);
  spawnItem(e.x, e.y - 10, 'bomb');
  for (let k = 0; k < 10; k++) {
    spawnItem(e.x + (Math.random() - 0.5) * 140, e.y + (Math.random() - 0.5) * 80, 'point');
  }
  G.boss = null;
  G.enemies.release(e);
  M.st = 'dead';
}

function fnMid(e, dt) {
  M.t += dt;
  e.vx = 0; e.vy = 0;
  // history for afterimages
  M.hh = (M.hh + 1) % 10;
  M.hx[M.hh] = e.x; M.hy[M.hh] = e.y;
  if (M.st === 'enter') {
    e.y += (132 - e.y) * Math.min(1, dt * 1.8);
    if (M.t > 1.8) { M.st = 'fight'; M.t = 0; }
    return;
  }
  if (M.st === 'flee') {
    e.y -= 280 * dt;
    if (e.y < -70) { G.enemies.release(e); M.st = 'fled'; }
    return;
  }
  if (M.st !== 'fight') return;
  M.timer -= dt;
  G.boss.hp = Math.max(0, e.hp);
  G.boss.timer = Math.max(0, M.timer);
  e.x = CX + Math.sin(M.t * 0.45) * 150;
  e.y = 132 + Math.sin(M.t * 0.8) * 10;
  // Interlace Sign 「Field Tear」 — alternating horizontal violet sheets + spiral + pops
  M.fT1 -= dt;
  if (M.fT1 <= 0) {
    M.fT1 = 1.3;
    const fromLeft = (M.row & 1) === 0;
    const y0 = 60 + (M.row % 3) * 26;
    if (fromLeft) wallSheet(-14, y0, 10, 0, 72, 112, 14, SP.eliteRice, 4);
    else wallSheet(PF_W + 14, y0 + 36, 10, 0, 72, -112, 14, SP.eliteRice, 4);
    M.row++;
  }
  M.fT3 -= dt;
  if (M.fT3 <= 0) {
    M.fT3 = 0.17;
    spiral(e.x, e.y, M.sp, 3, 122, SP.eliteOrb, 4.5);
    M.sp += 0.5;
  }
  M.fT2 -= dt;
  if (M.fT2 <= 0) {
    M.fT2 = 2.1;
    if ((M.row & 1) === 0) scatterPop(e.x, e.y, 6, 80, 150);
    else aimedFan(e.x, e.y, 5, 0.5, 170, SP.eliteBig, 7);
  }
  if (e.hp <= 0) { midDie(e); return; }
  if (M.timer <= 0) {
    G.boss = null;
    M.st = 'flee';
  }
}

function drawMid(ctx, e) {
  // violet afterimages
  let idx = (M.hh - 3 + 20) % 10;
  ctx.globalAlpha = 0.4;
  ctx.drawImage(MGEAR_A, M.hx[idx] - 60, M.hy[idx] - 60);
  idx = (M.hh - 6 + 20) % 10;
  ctx.globalAlpha = 0.25;
  ctx.drawImage(MGEAR_A, M.hx[idx] - 60, M.hy[idx] - 60);
  idx = (M.hh - 9 + 20) % 10;
  ctx.globalAlpha = 0.12;
  ctx.drawImage(MGEAR_A, M.hx[idx] - 60, M.hy[idx] - 60);
  ctx.globalAlpha = 1;
  ctx.drawImage(MGEAR_A, e.x - 60, e.y - 60);
  ctx.globalAlpha = 0.5 + 0.5 * Math.sin(e.t * 4.6);
  ctx.drawImage(MGEAR_B, e.x - 60, e.y - 60);
  ctx.globalAlpha = 1;
  stampGlow(POD_SPR[0], e.x, e.y, 1.2);
  if (e.flash > 0) {
    ctx.globalAlpha = Math.min(1, e.flash * 10);
    ctx.drawImage(MGEAR_W, e.x - 60, e.y - 60);
    ctx.globalAlpha = 1;
  }
}

registerRenderer(ET.boss, drawBoss);
registerRenderer(ET.mid, drawMid);
