// OWNER: content agent. The ~3.5-4 min run: opening calm -> building waves -> MIDBOSS ->
// climbing waves -> BREATHER -> warning -> THE BURN-IN -> tube-death calm -> win.
// Owns G.stageT / G.intensity (0..1, drives music layers + background energy) / G.section.
// Wave pulses snap to conductor.bar where it's cheap (never hard-depends on audio unlock).

import { PF_W } from './constants.js';
import { G } from './state.js';
import { music, sfx, conductor } from './audio.js';
import {
  spawnDroneSwoop, spawnDroneDart, spawnFairy, spawnElite,
} from './enemies.js';
import { spawnMidboss, midbossOver, spawnBoss, bossOver, resetBoss } from './boss.js';
import { spawnItem } from './items.js';
import { curtainRain, latticeWalls } from './patterns.js';
import { SP } from './bullets.js';

let si = 0;        // step index
let st = 0;        // time inside current step
let dtv = 0;       // current dt (for one-shot crossing checks)
let t1 = 0, t2 = 0, t3 = 0; // per-step spawn timers
let wc = 0;        // wave counter
let lastBar = -1;

// true exactly on the tick where step-time crosses `at`
function cross(at) { return st >= at && st - dtv < at; }

// snap an imminent spawn pulse to the bar line when the conductor is running
function barSnap() {
  if (conductor.bar !== lastBar) {
    lastBar = conductor.bar;
    if (t1 > 0 && t1 < 0.45) t1 = 0;
  }
}

// ---- step behaviors (named module fns — no closures) ----

function tickOpening() {
  if (cross(5.2)) {
    spawnDroneSwoop(true, 90, 1.7, 3);
    spawnDroneSwoop(false, 140, 1.7, 3);
  }
}

function tickWave1(dt) {
  barSnap();
  t1 -= dt;
  if (t1 <= 0) {
    t1 = 2.3;
    wc++;
    const L = (wc & 1) === 1;
    const y = 50 + (wc % 3) * 36;
    spawnDroneSwoop(L, y, 1.5, 2 + (wc % 3));
    spawnDroneSwoop(L, y + 44, 1.5, 3);
    spawnDroneSwoop(L, y + 88, 1.6, 3);
  }
  t2 -= dt;
  if (t2 <= 0) {
    t2 = 5.5;
    spawnDroneDart(120 + Math.random() * 360, 130 + Math.random() * 90, (wc & 1) === 0);
  }
}

function tickWave2(dt) {
  barSnap();
  t1 -= dt;
  if (t1 <= 0) {
    t1 = 7;
    wc++;
    spawnFairy((wc & 1) === 1 ? 170 : 430, 95, 1.1, Math.random() * 6);
  }
  t2 -= dt;
  if (t2 <= 0) {
    t2 = 2.7;
    spawnDroneSwoop((G.frame & 1) === 0, 56 + Math.random() * 130, 1.6, 3);
  }
  t3 -= dt;
  if (t3 <= 0) {
    t3 = 6.2;
    spawnDroneDart(100 + Math.random() * 400, 150 + Math.random() * 100, true);
  }
}

// set-piece: amber curtain pulsing on the kick + green popcorn darts underneath
function tickCurtain(dt) {
  t1 -= dt;
  if (t1 <= 0) {
    t1 = 0.13;
    curtainRain(conductor.beatPhase < 0.18 ? 9 : 4, 115, SP.geoRice, 4);
  }
  t2 -= dt;
  if (t2 <= 0) {
    t2 = 1.7;
    spawnDroneDart(80 + Math.random() * 440, 150 + Math.random() * 120, true);
  }
}

function tickWave3(dt) {
  if (cross(0.5)) {
    spawnElite(150, 185, 8, false, false);
    spawnElite(450, 185, 8, false, false);
  }
  if (cross(12.5)) {
    spawnElite(110, 150, 9, true, false);  // drops a degauss charge
    spawnElite(490, 225, 9, false, false);
  }
  if (cross(24)) {
    spawnElite(300, 170, 9, false, true);  // drops an extend
  }
  if (cross(19) || cross(22.5)) latticeWalls(-10, 9, 92);
  t1 -= dt;
  if (t1 <= 0) {
    t1 = st > 26 ? 1.3 : 2.1;
    wc++;
    spawnDroneSwoop((wc & 1) === 1, 46 + (wc % 4) * 34, 1.5, 3);
  }
  t2 -= dt;
  if (t2 <= 0) {
    t2 = 8.5;
    spawnFairy((G.frame & 1) === 0 ? 210 : 390, 80, 1.3, Math.random() * 6);
  }
  t3 -= dt;
  if (t3 <= 0) {
    t3 = 5.4;
    spawnDroneDart(120 + Math.random() * 360, 140 + Math.random() * 110, (wc & 1) === 1);
  }
}

// the judges' lull: no enemies, gold raining, the persistence buffer breathing out
function tickBreather(dt) {
  t1 -= dt;
  if (t1 <= 0) {
    t1 = 0.38;
    spawnItem(28 + Math.random() * (PF_W - 56), -12, 'point');
  }
  if (cross(2.5)) spawnItem(200, -12, 'power');
  if (cross(7.5)) spawnItem(400, -12, 'power');
}

function enterMidboss() { spawnMidboss(); }
function enterBossWarn() { sfx('bossWarn'); }
function enterBoss() { music('boss'); spawnBoss(); }
function enterTube() { music(null); } // hard cut — the tube powers down
function winNow() { G.mode = 'win'; }

// ---- timeline ----

const STEPS = [
  { name: 'opening', dur: 8, i0: 0.15, i1: 0.15, tick: tickOpening },
  { name: 'wave1', dur: 26, i0: 0.3, i1: 0.45, tick: tickWave1 },
  { name: 'wave2', dur: 26, i0: 0.45, i1: 0.6, tick: tickWave2 },
  { name: 'curtain', dur: 11, i0: 0.65, i1: 0.7, tick: tickCurtain },
  { name: 'midbossIn', dur: 2.5, i0: 0.45, i1: 0.45 },
  { name: 'midboss', dur: 45, i0: 0.6, i1: 0.6, enter: enterMidboss, until: midbossOver },
  { name: 'wave3', dur: 33, i0: 0.7, i1: 0.85, tick: tickWave3 },
  { name: 'breather', dur: 15, i0: 0.25, i1: 0.25, tick: tickBreather },
  { name: 'bosswarn', dur: 3.2, i0: 0.4, i1: 0.55, enter: enterBossWarn },
  { name: 'boss', dur: 130, i0: 0.9, i1: 0.95, enter: enterBoss, until: bossOver },
  { name: 'tubedeath', dur: 4.2, i0: 0.05, i1: 0.05, enter: enterTube, exit: winNow },
  { name: 'end', dur: Infinity, i0: 0.05, i1: 0.05 },
];

function enterStep(i) {
  si = i;
  st = 0; t1 = 0; t2 = 0; t3 = 0; wc = 0;
  const s = STEPS[i];
  G.section = s.name;
  if (s.enter) s.enter();
}

export function resetStage() {
  G.stageT = 0;
  G.intensity = 0.1;
  lastBar = -1;
  dtv = 0;
  resetBoss();
  enterStep(0);
  // Integration debug hook: #skip=<stepname> jumps the timeline (e.g. #god&skip=boss).
  const m = /(?:^|[#&])skip=([a-z0-9]+)/.exec(window.location.hash);
  if (m) {
    for (let i = 0; i < STEPS.length; i++) {
      if (STEPS[i].name === m[1]) { enterStep(i); break; }
    }
  }
}

export function updateStage(dt) {
  dtv = dt;
  G.stageT += dt;
  st += dt;
  const s = STEPS[si];
  // ease intensity toward the step's ramp
  const f = s.dur === Infinity ? 1 : Math.min(1, st / s.dur);
  const target = s.i0 + (s.i1 - s.i0) * f;
  G.intensity += (target - G.intensity) * Math.min(1, dt * 1.3);
  if (s.tick) s.tick(dt);
  const done = (s.until !== undefined && s.until()) || st >= s.dur;
  if (done && si < STEPS.length - 1) {
    if (s.exit) s.exit();
    enterStep(si + 1);
  }
}
