# CONTRACTS — module ownership & integration law

This document + the skeleton files' export signatures are binding. DESIGN.md sets look/sound;
where DESIGN.md suggests *architecture* that conflicts with this file, **this file wins**.

## Ownership

| files | owner |
|---|---|
| index.html, js/constants.js, js/pool.js, js/sprites.js, js/state.js, js/input.js, js/main.js | core (already implemented — DO NOT EDIT) |
| js/player.js, js/items.js | player agent |
| js/bullets.js, js/patterns.js, js/enemies.js, js/boss.js, js/stage.js | content agent |
| js/vfx.js, js/background.js | vfx agent |
| js/audio.js | audio agent |
| js/ui.js | ui agent |

Rules for agents:
- Implement **every exported function** in your skeleton(s) with the exact signatures. You may
  add additional exports only if only your own files consume them.
- Never edit files you don't own. Never edit constants.js — module-local tunables go in your file.
- You may **read** everything (main.js shows exactly how/when you are called).
- No build step, no external assets, no network. ES modules served statically.
- Syntax-check each file you write: `cat js/yourfile.js | node --check --input-type=module -`

## Import DAG (binding — these are the ONLY allowed imports; cycles are forbidden)

```
constants, pool, sprites, input : import nothing
state      : constants, pool
audio      : constants, state
vfx        : constants, sprites, state
background : constants, sprites, state, audio (conductor only)
ui         : constants, sprites, state, audio (conductor + sfx)
items      : constants, sprites, state, vfx, audio, ui (floater)
bullets    : constants, sprites, state, vfx, audio
patterns   : constants, state, bullets
enemies    : constants, sprites, state, vfx, audio, ui, items, bullets, patterns
boss       : everything enemies may + enemies
player     : constants, sprites, state, input, vfx, audio, ui, items, bullets (clearBullets), enemies (damageAllEnemies)
stage      : anything above except player/main
main       : everything (already written)
```
If you need an import not listed here, you are probably putting logic in the wrong module —
read `G` instead, or report it as a deviation in your final summary.

## Coordinates, time, pools

- Playfield = (0,0)–(PF_W,PF_H) = 600×800. HUD panel = x ∈ [600,900). World draws are clipped
  to the playfield and pre-translated by screen shake; draw in plain world px.
- `update*(dt)` always receives dt = 1/60 (fixed step). Time units: seconds. Speeds: px/s.
- Shared pools live in `G` (state.js): `bullets`, `shots`, `enemies`, `items` — fixed caps,
  `spawn()` may return null (always check). Entity field shapes are defined by the factories
  in state.js; **reset every field you use** after spawn (objects are recycled dirty).
- Bullets/enemies/shots cull themselves at CULL_MARGIN outside the playfield (owner does it).
- Private pools (particles, floaters) live inside their owning module, preallocated.

## Frame order (from main.js — the wiring is already written)

Update (play mode): `updateStage → updateEnemies → updatePlayer → updateShots → updateBullets
→ updateItems → collide() [main] → updateBackground → updateVfx → updateUI → updateAudio`.
All modes call the last four every tick (title/gameover/win included; paused skips world updates
but still runs background/vfx/ui/audio).

Draw (play): clip to playfield → `applyShake → drawBackground → drawShots → drawItems →
drawEnemies → drawPlayer → drawFxUnder → drawBullets → drawFxOver` → unclip → `drawHUD` →
mode overlays (`drawPause`/`drawGameOver`/`drawWin`).
Title: `drawBackground → drawFxUnder → drawFxOver` (clipped) → `drawHUD → drawTitle`.

## Collision (already in main.js — what your module must do)

- main detects shot↔enemy hits → calls `enemies.damageEnemy(e, dmg)` and releases the shot.
- main detects bullet/body↔player → calls `player.killPlayer()` (idempotent per frame).
- main detects graze (once per bullet, `b.grazed`) → score + `vfx.grazeFx` + `sfx('graze')`.
- main detects item pickup → calls `player.collectItem(item)` (item applies effect AND releases itself).
- Boss = an entry in `G.enemies` with `boss=true` (so collision is uniform). Boss brain in
  boss.js keeps `G.boss = { name, hp, maxHp, phase, phaseCount, timer, spell }` in sync for
  the UI (spell = current attack name or null); set `G.boss = null` when it dies.

## Cross-module responsibilities

- **Enemy death** (enemies.js): vfx.burst + sfx('enemyDie'|'bigDie') + drops via
  items.spawnItem + addScore. Spawn-in materialize effect is enemies.js's own draw.
- **Bomb** (player.js, on pressed.bomb, costs 1 of G.bombs): the DEGAUSS — invuln ~3s,
  `bullets.clearBullets(true)`, `enemies.damageAllEnemies(dmg)`, vfx.flash + shockwave +
  addShake, sfx('bomb'). The strip-displacement wobble is vfx's job (flash/shockwave kinds).
- **clearBullets(asSparks)** (bullets.js): release all; if asSparks → +100/bullet via addScore,
  gold spark via vfx.sparks (subsample for perf), one sfx('cancel') per cascade.
- **Player death** (player.js killPlayer): sfx('playerDie'), vfx (burst/flash/shockwave/shake),
  drop 2–3 power items, lose life, respawn at start with PLAYER.respawnInvuln, restore bombs to
  startBombs, halve-ish power; when out of lives set `G.mode='gameover'` (main handles music).
  While `G.player.deathT > 0`, background/vfx freeze ambient motion ("the tube holds its breath").
- **Stage** (stage.js): owns G.stageT/G.intensity/G.section; calls music('boss') etc. at section
  transitions; midboss + breather + boss per DESIGN.md; sets `G.mode='win'` ~4s after boss death
  (let the tube-powering-down moment play out).
- **Extends** (main): score thresholds → sfx('extend') + ui.floater. Item-based extends go
  through collectItem.
- **conductor** (audio.js export): `{ bpm, bar, beat, sixteenth, beatPhase, section }` —
  read-only for everyone else; drives beat-synced pulsing in background/bullets/ui.

## SFX names (canonical, complete)

`shot, enemyHit, enemyDie, bigDie, playerDie, bomb, graze, item, power, extend, phaseBreak,
bossWarn, select, pause, cancel`. Audio implements all; consumers use only these. Audio
throttles spammy cues internally (shot ~15/s, graze bursts, enemyHit).

## Music tracks

`music(name)`: `title, stage, boss, win, gameover`, or null. Queued if called before unlock;
starts on unlock. stage→boss handled by stage.js; mode-transition tracks handled by main.

## Item types

`'power' | 'point' | 'life' | 'bomb'`. Effects in collectItem: power +1 (max PLAYER.maxPower;
at max, +5000 score instead), point +1000 base (more when collected high on screen), life +1
(sfx 'extend'), bomb +1. Magnet to player within ~110px, or ALL items when player y < PLAYER.itemLineY.

## Difficulty / feel targets

- Enemy bullet speeds 60–240 px/s (focus speed 145 must always suffice with planning).
- Popcorn hp 2–6, mid enemies 30–80, midboss ~900, boss phases 800–1500 hp with ~35s timeout
  each (timeout → phase advances anyway, no capture bonus).
- Player shot dmg ~1/hit at 12–15 shots/s/stream, power adds streams (0: 2 streams → 4: 5
  streams + options).
- Run length ≈ 3.5–4 min. A first-time player should die ~2–4 times but reach the boss;
  graze should feel constantly available.
- Bullet count: showpiece moments 800–2000 live bullets; NEVER unreadable — bullet color
  families per DESIGN.md, white cores always.

## Performance law (repeat of DESIGN.md, binding)

shadowBlur/ctx.filter banned; all glow pre-baked via sprites.js helpers (or your own baked
canvases). No allocations in hot loops. No per-entity save/restore. Composite-mode switches
at layer granularity. Target 60fps @ 2000 bullets + persistence buffer + bloom.
