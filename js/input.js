// Keyboard state. `keys` = held, `pressed` = edge-triggered (true for exactly one tick;
// main.js calls updateInput() at end of each tick to clear).

const map = {
  ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down',
  KeyZ: 'shot', Space: 'shot',
  KeyX: 'bomb',
  ShiftLeft: 'focus', ShiftRight: 'focus',
  Enter: 'start',
  Escape: 'pause', KeyP: 'pause',
  KeyM: 'mute',
  KeyR: 'restart',
};

export const keys = {
  left: false, right: false, up: false, down: false,
  shot: false, bomb: false, focus: false,
  start: false, pause: false, mute: false, restart: false,
};

export const pressed = {
  left: false, right: false, up: false, down: false,
  shot: false, bomb: false, focus: false,
  start: false, pause: false, mute: false, restart: false,
};

export function initInput(onAnyKeyDown) {
  window.addEventListener('keydown', (e) => {
    if (onAnyKeyDown) onAnyKeyDown();
    const k = map[e.code];
    if (k === undefined) return;
    e.preventDefault();
    if (e.repeat) return;
    if (!keys[k]) pressed[k] = true;
    keys[k] = true;
  });
  window.addEventListener('keyup', (e) => {
    const k = map[e.code];
    if (k === undefined) return;
    keys[k] = false;
  });
  // Lid-closed WSL + SSH dev: tab/window blur must not leave keys stuck held.
  window.addEventListener('blur', () => {
    for (const k in keys) keys[k] = false;
  });
}

export function updateInput() {
  for (const k in pressed) pressed[k] = false;
}
