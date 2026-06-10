// Game loop, mode machine, collision, and module wiring. Owner: core (do not reassign).
// Update and draw order here is the contract — see CONTRACTS.md.

import { CANVAS_W, CANVAS_H, PF_W, PF_H, STEP, PLAYER, EXTEND_SCORES, PALETTE } from './constants.js';
import { G, addScore, loadHiScore, saveHiScore, resetRun } from './state.js';
import { initInput, pressed, updateInput } from './input.js';
import {
  resetPlayer, updatePlayer, drawPlayer, killPlayer, updateShots, drawShots,
} from './player.js';
import { resetItems, updateItems, drawItems, collectItem } from './items.js';
import { updateBullets, drawBullets } from './bullets.js';
import { resetEnemies, updateEnemies, drawEnemies, damageEnemy } from './enemies.js';
import { resetStage, updateStage } from './stage.js';
import {
  resetVfx, updateVfx, drawFxUnder, drawFxOver, applyShake, grazeFx,
} from './vfx.js';
import { resetBackground, updateBackground, drawBackground } from './background.js';
import { ensureAudio, sfx, music, setPaused, toggleMute, updateAudio } from './audio.js';
import {
  resetUI, updateUI, drawHUD, drawTitle, drawPause, drawGameOver, drawWin, floater,
} from './ui.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d', { alpha: false });
let dpr = 1;

// Integration debug hooks (URL hash): #god = unkillable, #full = max power/bombs.
// Combine with stage.js's #skip=<section>. E.g. index.html#god&skip=boss
const DEBUG = window.location.hash.slice(1).split('&').reduce((m, kv) => {
  const [k, v] = kv.split('=');
  if (k) m[k] = v === undefined ? true : v;
  return m;
}, {});

function fit() {
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(CANVAS_W * dpr);
  canvas.height = Math.round(CANVAS_H * dpr);
  const s = Math.min(window.innerWidth / CANVAS_W, window.innerHeight / CANVAS_H);
  canvas.style.width = `${CANVAS_W * s}px`;
  canvas.style.height = `${CANVAS_H * s}px`;
}
window.addEventListener('resize', fit);

let prevMode = 'title';

function startRun() {
  resetRun();
  resetPlayer();
  resetItems();
  resetEnemies();
  resetStage();
  resetVfx();
  resetUI();
  G.mode = 'play';
  G.paused = false;
  setPaused(false);
  prevMode = 'play';
  if (DEBUG.full) { G.power = PLAYER.maxPower; G.bombs = 6; G.lives = 6; }
  sfx('select');
  music('stage');
}

function quitToTitle() {
  G.mode = 'title';
  G.paused = false;
  setPaused(false);
  prevMode = 'title';
  G.boss = null;
  G.bullets.clear();
  G.shots.clear();
  G.enemies.clear();
  G.items.clear();
  music('title');
}

function onModeChange(from, to) {
  if (from === 'play' && to === 'gameover') {
    saveHiScore();
    music('gameover');
  } else if (from === 'play' && to === 'win') {
    saveHiScore();
    music('win');
  }
}

function checkExtend() {
  if (G.extendsGiven >= EXTEND_SCORES.length) return;
  if (G.score < EXTEND_SCORES[G.extendsGiven]) return;
  G.extendsGiven++;
  G.lives++;
  sfx('extend');
  floater(G.player.x, G.player.y - 40, 'EXTEND!', PALETTE.itemLife);
}

function collide() {
  const p = G.player;
  const en = G.enemies.items;
  const sh = G.shots.items;
  const bs = G.bullets.items;
  const its = G.items.items;

  // player shots vs enemies
  for (let i = 0; i < sh.length; i++) {
    const s = sh[i];
    if (!s.active) continue;
    for (let j = 0; j < en.length; j++) {
      const e = en[j];
      if (!e.active || e.hp <= 0) continue;
      const dx = s.x - e.x, dy = s.y - e.y, rr = s.r + e.r;
      if (dx * dx + dy * dy < rr * rr) {
        G.shots.release(s);
        damageEnemy(e, s.dmg);
        break;
      }
    }
  }

  if (!p.alive || p.deathT > 0) return;

  // enemy bullets vs player (hit + graze)
  for (let i = 0; i < bs.length; i++) {
    const b = bs[i];
    if (!b.active) continue;
    const dx = b.x - p.x, dy = b.y - p.y;
    const d2 = dx * dx + dy * dy;
    if (p.invuln <= 0) {
      const hr = b.r + PLAYER.hitR;
      if (d2 < hr * hr) {
        killPlayer();
        return;
      }
    }
    if (!b.grazed) {
      const gr = b.r + PLAYER.grazeR;
      if (d2 < gr * gr) {
        b.grazed = true;
        G.graze++;
        addScore(500 + Math.min(G.graze, 500) * 10);
        grazeFx(b.x, b.y);
        sfx('graze');
      }
    }
  }

  // enemy bodies vs player
  if (p.invuln <= 0) {
    for (let j = 0; j < en.length; j++) {
      const e = en[j];
      if (!e.active || e.hp <= 0) continue;
      const dx = e.x - p.x, dy = e.y - p.y;
      const rr = e.r * 0.6 + PLAYER.hitR;
      if (dx * dx + dy * dy < rr * rr) {
        killPlayer();
        return;
      }
    }
  }

  // items vs player
  for (let i = 0; i < its.length; i++) {
    const it = its[i];
    if (!it.active) continue;
    const dx = it.x - p.x, dy = it.y - p.y;
    const rr = PLAYER.pickupR;
    if (dx * dx + dy * dy < rr * rr) collectItem(it);
  }
}

function tick(dt) {
  G.frame++;
  G.time += dt;

  if (pressed.mute) toggleMute();

  switch (G.mode) {
    case 'title':
      if (pressed.start) startRun();
      break;
    case 'play':
      if (pressed.pause) {
        G.paused = !G.paused;
        sfx('pause');
        setPaused(G.paused);
      }
      if (G.paused) {
        if (pressed.restart) quitToTitle();
        break;
      }
      G.runT += dt;
      if (DEBUG.god) G.player.invuln = Math.max(G.player.invuln, 9);
      updateStage(dt);
      updateEnemies(dt);
      updatePlayer(dt);
      updateShots(dt);
      updateBullets(dt);
      updateItems(dt);
      collide();
      checkExtend();
      break;
    case 'gameover':
    case 'win':
      if (pressed.start || pressed.restart) quitToTitle();
      break;
  }

  updateBackground(dt);
  updateVfx(dt);
  updateUI(dt);
  updateAudio(dt);

  if (G.mode !== prevMode) {
    onModeChange(prevMode, G.mode);
    prevMode = G.mode;
  }

  updateInput();
}

function drawWorld() {
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, PF_W, PF_H);
  ctx.clip();
  applyShake(ctx);
  drawBackground(ctx);
  drawShots(ctx);
  drawItems(ctx);
  drawEnemies(ctx);
  drawPlayer(ctx);
  drawFxUnder(ctx);
  drawBullets(ctx);
  drawFxOver(ctx);
  ctx.restore();
}

function draw() {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

  if (G.mode === 'title') {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, PF_W, PF_H);
    ctx.clip();
    drawBackground(ctx);
    drawFxUnder(ctx);
    drawFxOver(ctx);
    ctx.restore();
    drawHUD(ctx);
    drawTitle(ctx);
    return;
  }

  drawWorld();
  drawHUD(ctx);
  if (G.mode === 'gameover') drawGameOver(ctx);
  else if (G.mode === 'win') drawWin(ctx);
  else if (G.paused) drawPause(ctx);
}

let last = performance.now();
let acc = 0;

function frame(now) {
  requestAnimationFrame(frame);
  let dt = (now - last) / 1000;
  last = now;
  if (dt > 0.25) dt = 0.25;
  acc += dt;
  let steps = 0;
  while (acc >= STEP && steps < 5) {
    tick(STEP);
    acc -= STEP;
    steps++;
  }
  if (steps === 5) acc = 0; // death-spiral guard on slow frames
  draw();
}

function boot() {
  fit();
  loadHiScore();
  initInput(ensureAudio);
  resetBackground();
  resetVfx();
  resetUI();
  music('title');
  requestAnimationFrame(frame);
}

boot();
