// Offscreen sprite pre-rendering. HARD RULE: no ctx.shadowBlur / ctx.filter in per-frame
// draw code anywhere in this project — bake all glow into sprites here, at init time.
// All factories return a canvas; draw centered:
//   ctx.drawImage(spr, x - spr.width / 2, y - spr.height / 2)

export function offCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(w));
  c.height = Math.max(1, Math.ceil(h));
  return c;
}

export function withAlpha(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

// Soft radial puff (particles, trails, ambient glow).
export function makeGlow(r, color) {
  const size = Math.ceil(r * 4);
  const c = offCanvas(size, size);
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, r * 2);
  grad.addColorStop(0, withAlpha(color, 0.95));
  grad.addColorStop(0.35, withAlpha(color, 0.5));
  grad.addColorStop(1, withAlpha(color, 0));
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return c;
}

// Classic readable danmaku bullet: soft colored halo, saturated rim, white-hot core.
// r is the COLLISION radius; the sprite is larger (halo).
export function makeBullet(r, color) {
  const size = Math.ceil(r * 5);
  const c = offCanvas(size, size);
  const g = c.getContext('2d');
  const cx = size / 2, cy = size / 2;
  const halo = g.createRadialGradient(cx, cy, 0, cx, cy, r * 2.4);
  halo.addColorStop(0, withAlpha(color, 0.85));
  halo.addColorStop(0.5, withAlpha(color, 0.35));
  halo.addColorStop(1, withAlpha(color, 0));
  g.fillStyle = halo;
  g.fillRect(0, 0, size, size);
  g.fillStyle = color;
  g.beginPath();
  g.arc(cx, cy, r * 1.05, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#fff';
  g.beginPath();
  g.arc(cx, cy, r * 0.55, 0, Math.PI * 2);
  g.fill();
  return c;
}

// Glowing ring (shockwaves, boss telegraphs, magic circles).
export function makeRing(r, color, lineW = 3) {
  const size = Math.ceil((r + lineW * 3) * 2.4);
  const c = offCanvas(size, size);
  const g = c.getContext('2d');
  const cx = size / 2, cy = size / 2;
  g.strokeStyle = withAlpha(color, 0.25);
  g.lineWidth = lineW * 3;
  g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.stroke();
  g.strokeStyle = color;
  g.lineWidth = lineW;
  g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.stroke();
  g.strokeStyle = withAlpha('#ffffff', 0.9);
  g.lineWidth = Math.max(1, lineW * 0.4);
  g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.stroke();
  return c;
}
