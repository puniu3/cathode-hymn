# CATHODE HYMN — Requiem for a Dying Arcade

Winning direction from a 3-concept, 3-judge panel, plus grafts the judges voted in.
**Where this document and CONTRACTS.md disagree about architecture, CONTRACTS.md wins**
(object pools not SoA typed arrays; one canvas not three; the look stays).

## Theme

You are the last electron beam inside a 40-year-old arcade cabinet on the night its tube
finally dies. The playfield is the phosphor layer itself: enemies are corrupted sprite-ghosts
of forgotten games, bullets are motes of stuck charge, and the stage scrolls up the raster
toward the anode. The final boss is **THE BURN-IN** — the attract-mode deity seared into the
glass over four decades, now self-aware and refusing to fade. Mood: *neon liturgy* — the
arcade as cathedral, phosphor bloom as stained glass. Risk literally makes you glow.

## Palette (mirrors PALETTE in js/constants.js — reference by key)

| key | hex | role |
|---|---|---|
| bgDeep | #04060F | CRT glass black, 4% blue bias — never pure #000, bloom needs somewhere to sink |
| bgMid | #140B2E | nebula violet — mid parallax wash, drifting wireframe debris |
| bgNear | #1F3A5F | far structure indigo — raster grid / perspective floor lines |
| bgAccent | #35608F | brighter indigo for grid pulses / refresh band tint |
| player | #AEF7FF | electron white-cyan delta ship — hottest non-bullet element |
| playerTrail | #00E5FF | trail/options/shots — cyan is owned EXCLUSIVELY by the player |
| shot | #00E5FF | player shots (same family, never used by enemies) |
| bullets[0] | #FF2D95 | magenta orbs — AIMED at you |
| bullets[1] | #FFB300 | amber rice/tracers — STATIC geometry (rings, walls, lattices) |
| bullets[2] | #FF4D29 | red kunai — ACCELERATING / rage |
| bullets[3] | #B6FF3C | acid green orbs — bouncing / popcorn fire |
| bullets[4] | #7C4DFF | violet — elite/midboss patterns |
| bullets[5] | #FFD24A | gold — boss mandala patterns, score gems |
| enemyA | #B6FF3C | popcorn drones (acid wireframe diamonds) |
| enemyB | #7C4DFF | elites / midboss (counter-rotating gear hexagons) |
| boss | #FFD24A | THE BURN-IN's gold mandala |
| bossAccent | #FF4D29 | boss rage phase / suicide shots |
| itemPower | #FF4D29 | power chip |
| itemPoint | #FFD24A | gold score gem |
| itemLife | #33FF77 | extend |
| itemBomb | #7C4DFF | degauss charge |
| ui | #33FF77 | P1-phosphor green HUD text, spell titles, score popups |
| uiBright | #EAFFEE | hot phosphor white-green |
| uiDim | #1E7A44 | dim phosphor (labels, exhausted bar chunks) |
| danger | #FF4D29 | warnings |
| graze | #FFD24A | graze glint — feels like a coin |

**Bullet color = behavior contract.** Magenta is aimed, amber is static geometry, red
accelerates, green bounces/pops, violet is elite, gold is boss. Never mix roles.

## Visuals

**Bullets.** Pre-baked sprites: white-hot core (inner ~30% near #FFF), saturated body,
soft 2x halo — and a **1px near-black rim** baked around the body so cores stay readable
over heavy bloom (judge graft). Rice/kunai shapes use pre-rotated 16-frame strips, frame
picked from velocity angle — no per-bullet rotate transforms. Bullets scale-pulse ~4% on
the music beat via one shared phase from `conductor`.

**Background** (playfield only, 5 layers + graft, cheap to free):
1. static pre-rendered vignette: barrel-darkened corners + faint radial glass sheen;
2. dead-pixel starfield ~200 px dots in bgNear at 3 parallax speeds (0.2/0.5/1.0×);
3. drifting translucent wireframe polyhedra / broken sprite-sheet fragments (bgMid strokes, cached sprites, sine sway);
4. perspective raster floor in the bottom third — converging bgNear lines scrolling toward the player, alpha +15% on each kick;
5. rolling refresh band: 60px horizontal brightness band ('lighter', ~5% alpha) drifting down every ~6s;
+ **oscilloscope ribbon** (graft): AnalyserNode 64-sample waveform stroked as one polyline, drifting in the mid layer — the world drawn by the soundtrack.
Background may composite at half rate (30Hz) to its own offscreen, blitted at 60.
Scanlines (2px period, ~7% aperture-grille feel) + vignette live in ONE static pre-rendered
overlay canvas drawn as a single drawImage at frame end (ui agent owns drawing it over the playfield).

**Enemies.** Geometry-Wars-lineage wireframes as cached sprites: acid diamond drones,
violet counter-rotating gear hexagons (2 cached frames cross-faded), mirrored glitch-fairies
whose left half lags the right by 2 frames. Spawn-in = materialize from 6 horizontal scanline
strips expanding from a 1px line over ~12 frames. Death = 8–14 additive triangle shards
inheriting velocity + phosphor-green score number floating up. Elites leave violet afterimages
(3 ghost stamps at 40/25/12% alpha).

**Boss — THE BURN-IN.** Central gold mandala built live from concentric arcs + dashed rings
counter-rotating at incommensurate speeds (0.31 / −0.47 / 0.73 rad/s), with detachable R/G/B
subpixel pods. Three phases, three symmetries: P1 3-fold magenta aimed fans; P2 5-fold amber
lattice walls + red accelerators, pods detach and orbit; P3 7-fold rage — mandala cracks,
palette slams to bossAccent, background drops to near-grayscale wireframe so only bullets and
boss carry color. Phase break = full-screen **degauss**: 24-strip sine displacement wobble
(~400ms) + bloom flash + 2-frame hit-stop, bullets cancel to gold gems. Boss health bar =
phosphor tube across playfield top that leaves a dim **burn-in ghost** where depleted chunks
were (ui agent). Each phase announces a spell-card title in phosphor green
(`G.boss.spell`): *"Burn-In Sign 「Persistence of Vision」"*, *"Raster Sign 「15.7 kHz Lament」"*,
*"Terminal Sign 「Requiem for the Last Frame」"*.

**Player.** White-hot delta arrowhead (~22px) with engine plume from the last ~12 position
samples as shrinking additive cyan triangles. Two option satellites orbit at 2Hz; focus
(Shift) slows to ~40%, tightens options into forward cannons, reveals the 3px white hitbox
dot with a slow rotating dashed ring. **Graze charge is visible**: ship glow sprite scales
1.0→1.6× with banked graze. Death: ~200ms world slow-mo / hold (background scroll and
starfield freeze — "the tube holds its breath"), expanding white ring shockwave, full-screen
flash decaying over ~8 frames.

**VFX.** All brightness additive over the dark base. Signature: **phosphor persistence
buffer** — full-res offscreen faded each frame by destination-out fill at alpha ~0.12
(P31 decay), receiving glow stamps from trails/explosions/bullet glow-twins via
`vfx.stampGlow()`; plus a periodic stronger cleanup pass every Nth frame to kill the
residue floor (judge graft). Fake bloom: bright pass blitted into 1/4- and 1/8-res
offscreens, drawn back upscaled (smoothing on) at ~35%/20% additive. Bomb **DEGAUSS**:
screen-wide horizontal strip-displacement wobble (sin per strip, ~400ms), bullets flash
white → gold gems. Hit-stop: 2 frozen frames on midboss/phase kills. Chromatic fringe
RATIONED: bloom buffer double-blitted at ±2px horizontal only during bombs/phase kills.
Screenshake: integer-pixel translation.

## Soundtrack (pure Web Audio synthesis)

Style: **neon baroque** — FM-flavored Sega-arcade synthwave (Thunder Force / OutRun) fused
with modern hybrid trance; wide, loud, church-organ solemn underneath. All in-key SFX.

- **Title** (E minor, 100 BPM): attract-mode hymn — detuned triangle pad swelling
  i–VI–III–VII (Em–C–G–D), lone 1/8 arp drowning in delay, melody enters bar 9; 16-bar loop.
- **Stage** (E minor, 160 BPM): 8-bar blocks, four intensity layers on per-layer GainNodes
  ramped over one bar, driven by `G.intensity`: L0 kick+FM bass always; L1 hats+16th arp
  (1–5–♭7–8); L2 supersaw chord stabs; L3 harmonized lead for set-piece waves.
- **Midboss**: strip to bass + floor tom + tritone alarm motif (B–F oscillating); kill =
  instant full-stack drop with snare fill.
- **Breather** (graft): after midboss kill, strip to the title-hymn pad alone and let the
  persistence buffer decay — ~15s item-collection lull before the boss door. Silence is awe.
- **Boss** (E Phrygian dominant, 172 BPM): P1 riff hammering ♭2→1 (F→E); P2 half-time,
  synth-choir pad, chromatic mediant slams (E→G→B♭ majors); P3 modulates up a minor 3rd,
  lead harmonized in 3rds across two squares, double-time hats ("the tube overclocking").
- **Boss death**: hard cut to one decaying sine + falling noise sweep (tube powering down),
  ~2s of silence, then a major-key fanfare I–IV–V–I in E major on arpeggiated supersaw.

Instrument recipes: supersaw = 5 saws detuned ±8/±19 cents → lowpass (cutoff 900–4500Hz
ridden by intensity). FM bass = sine carrier + sine modulator (index 3–8) into
carrier.frequency, 16th pattern. Lead = square + triangle sub −1 oct, 5.5Hz LFO vibrato
(±12 cents). Kick = sine pitch-env 150→45Hz/80ms + 2ms highpassed noise click. Snare =
120ms noise through bandpass 1.8kHz Q2 + 180Hz sine thump. Hats = 30ms noise, highpass 8kHz.
Choir = 6 detuned saws, lowpass 1.2kHz, 0.3Hz cutoff LFO. Space = dotted-8th feedback delay
(281ms @160, fb 0.45, LP 3kHz in loop) + cheap FDN reverb (cross-fed delays 89/107/127/151ms).
Ambience bed (graft): two decorrelated looping noise buffers as 60Hz mains hum + cabinet fan
static, faded under everything. Karplus-Strong plucks + inharmonic bell stack
(1×/2.76×/5.40× partials) for score jingles and the extend cue. Sidechain pump faked on the
pad bus: dip to ~0.25 after each kick, recover over an 8th.

SFX (all tuned to E/B/G♯ so the mix sounds composed): player shot = 4ms square blip,
quiet (−24dB — felt, not heard, at 15/s). Enemy pop = 60ms bandpass noise + square chirp
E5→E4. **Graze = glassy ~2.6kHz ping, pitch-quantized to the current key and snapped to the
next 16th on the scheduler grid — graze chains improvise a melody over the track** (graft;
THE signature sound). Bomb = resonant LP sweep (Q12) saw 2kHz→60Hz + noise crash + 50Hz
thump. Boss hit = metallic FM clank. Phase transition = 1.5s noise riser through rising
bandpass. Cancel cascade = rising in-key gliss as bullets convert to gems. Extend = the
title-hymn motif's first 4 notes, dry, alone — a memory.

**Conductor** (graft): the lookahead scheduler publishes `{bpm, bar, beat, sixteenth,
beatPhase, section}` via `conductor` (audio.js export). Renderer pulses grid alpha, bullet
halo scale, raster-floor brightness on the kick. Before audio unlock, conductor synthesizes
beatPhase from G.time so visuals still breathe.

## Gameplay flavor

Graze = phosphor charge: chime + visible ship glow + score. Bomb = DEGAUSS: thunk, wobble,
all bullets → gold gems/score, brief invulnerability. Items auto-collect above the
point-of-collection line (PLAYER.itemLineY). Boss spell cards announced by name; surviving
one without dying/bombing shows a CAPTURE bonus. Hovering motionless >2s leaves a cosmetic
burn-in ghost of your own ship (the game gently mocks camping). Run arc ≈ 3.5–4 min:
waves → midboss → waves → breather → THE BURN-IN (3 phases) → tube-death → fanfare.

## Performance rules (absolute)

- **shadowBlur and ctx.filter are banned everywhere, always.** All glow baked at init.
- No allocations in per-frame hot loops (no closures/array literals/strings in bullet,
  particle, shot updates). Pools only.
- Pre-rotated sprite strips instead of per-entity save/rotate/restore.
- `globalCompositeOperation` switches at layer granularity (≤ ~6/frame), never per entity.
- fillText for HUD numbers is fine at HUD scale; never measureText in a loop.
- Steady-state target: 60fps with 2000+ live bullets + persistence + bloom on a midrange laptop.
