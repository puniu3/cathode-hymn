// Central mutable game state. Every module imports { G } from here.
// Layering rule: state.js imports only constants.js / pool.js — never gameplay modules.

import { makePool } from './pool.js';
import { CAPS, PLAYER } from './constants.js';

const HS_KEY = 'bh.hiScore';

function bulletFactory() {
  return {
    active: false, _i: 0,
    x: 0, y: 0, vx: 0, vy: 0, ax: 0, ay: 0,
    spin: 0,            // rad/s applied to velocity direction
    r: 5,               // collision radius
    sprite: 0,          // index into bullets.js sprite atlas
    t: 0,               // age, seconds
    grazed: false,
    fn: null,           // optional per-bullet update fn(b, dt) — runs after generic integration
    p0: 0, p1: 0, p2: 0, // numeric scratch for fn
  };
}

function shotFactory() {
  return { active: false, _i: 0, x: 0, y: 0, vx: 0, vy: 0, dmg: 1, r: 6, sprite: 0, t: 0 };
}

function enemyFactory() {
  return {
    active: false, _i: 0,
    x: 0, y: 0, vx: 0, vy: 0,
    r: 14, hp: 1, maxHp: 1,
    type: 0,            // content-agent-defined type id; type 'boss' entries also set G.boss
    boss: false,
    t: 0, fireT: 0, flash: 0,
    fn: null,           // movement/firing script fn(e, dt)
    p0: 0, p1: 0, p2: 0, p3: 0,
    dropPower: 0, dropPoint: 0, score: 100,
  };
}

function itemFactory() {
  return { active: false, _i: 0, x: 0, y: 0, vx: 0, vy: 0, type: 'point', t: 0, magnet: false };
}

export const G = {
  mode: 'title',        // 'title' | 'play' | 'gameover' | 'win'
  paused: false,
  frame: 0,
  time: 0,              // seconds since boot (never resets; safe for ambient animation)
  runT: 0,              // seconds since run start
  stageT: 0,            // stage-script clock, owned by stage.js
  intensity: 0,         // 0..1 set by stage.js — drives music layering + background energy
  section: 'title',     // free-form label set by stage.js ('wave1', 'midboss', 'boss', ...)

  score: 0, hiScore: 0,
  lives: 0, bombs: 0, power: 0, graze: 0,
  extendsGiven: 0,
  captures: 0,        // boss spells captured (no death/bomb during the phase)

  player: {
    x: PLAYER.startX, y: PLAYER.startY,
    alive: false, focus: false,
    invuln: 0,          // seconds of invulnerability remaining
    deathT: 0,          // >0 while death animation plays (no collisions)
    fireT: 0,
  },

  // null, or { name, hp, maxHp, phase, phaseCount, timer } — written by content modules, read by ui.
  boss: null,

  bullets: makePool(CAPS.bullets, bulletFactory),  // enemy bullets
  shots: makePool(CAPS.shots, shotFactory),        // player shots
  enemies: makePool(CAPS.enemies, enemyFactory),
  items: makePool(CAPS.items, itemFactory),
};

export function addScore(n) {
  G.score += n;
  if (G.score > G.hiScore) G.hiScore = G.score;
}

export function loadHiScore() {
  try { G.hiScore = parseInt(localStorage.getItem(HS_KEY) || '0', 10) || 0; } catch (e) { /* private mode */ }
}

export function saveHiScore() {
  try { localStorage.setItem(HS_KEY, String(G.hiScore)); } catch (e) { /* private mode */ }
}

export function resetRun() {
  G.score = 0;
  G.lives = PLAYER.startLives;
  G.bombs = PLAYER.startBombs;
  G.power = 0;
  G.graze = 0;
  G.extendsGiven = 0;
  G.captures = 0;
  G.runT = 0;
  G.stageT = 0;
  G.intensity = 0;
  G.section = 'start';
  G.boss = null;
  G.bullets.clear();
  G.shots.clear();
  G.enemies.clear();
  G.items.clear();
}
