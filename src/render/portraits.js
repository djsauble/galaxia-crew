// Cartoon NPC portraits for transmissions, drawn with canvas 2D.
import { FACTIONS } from '../sim/data.js';

export function drawPortrait(ctx, cx, cy, r, sp, t) {
  const f = sp.faction, mood = sp.mood || 'neutral', v = sp.v || 0;
  const fc = FACTIONS[f];
  ctx.save();
  // backdrop
  ctx.beginPath(); ctx.roundRect(cx - r * 1.15, cy - r * 1.25, r * 2.3, r * 2.5, r * 0.18); ctx.clip();
  const g = ctx.createLinearGradient(0, cy - r, 0, cy + r);
  g.addColorStop(0, fc.dark); g.addColorStop(1, '#0b1026');
  ctx.fillStyle = g; ctx.fillRect(cx - r * 1.2, cy - r * 1.3, r * 2.4, r * 2.6);
  ctx.globalAlpha = 0.12; ctx.fillStyle = '#fff';
  for (let i = 0; i < 26; i++) ctx.fillRect(cx - r * 1.2, cy - r * 1.3 + ((i * r * 0.1 + t * 40) % (r * 2.6)), r * 2.4, 1.5);
  ctx.globalAlpha = 1;
  const bob = Math.sin(t * 3) * r * 0.03;
  ctx.translate(cx, cy + bob + r * 0.1);
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  const O = (w = 0.06) => { ctx.lineWidth = r * w; ctx.strokeStyle = '#1b1830'; ctx.stroke(); };
  const circle = (x, y, rad, fill, line = true) => { ctx.beginPath(); ctx.arc(x * r, y * r, rad * r, 0, 7); ctx.fillStyle = fill; ctx.fill(); if (line) O(); };
  const poly = (pts, fill) => { ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(p[0] * r, p[1] * r) : ctx.moveTo(p[0] * r, p[1] * r))); ctx.closePath(); ctx.fillStyle = fill; ctx.fill(); O(); };
  const eyes = (y, dx, size, iris = '#3a6cff', button = false) => {
    for (const s of [-1, 1]) {
      if (button) { circle(s * dx, y, size * 0.7, '#2a2233'); circle(s * dx - 0.02, y - 0.02, size * 0.15, '#fff', false); continue; }
      circle(s * dx, y, size, '#fff');
      circle(s * dx + Math.sin(t * 0.9) * 0.02, y + 0.02, size * 0.55, iris, false);
      circle(s * dx + Math.sin(t * 0.9) * 0.02, y + 0.02, size * 0.25, '#111', false);
      if (mood === 'angry') { ctx.beginPath(); ctx.moveTo((s * dx - s * size * 1.3) * r, (y - size * 1.5) * r); ctx.lineTo((s * dx + s * size * 0.6) * r, (y - size * 0.5) * r); ctx.lineWidth = r * 0.09; ctx.strokeStyle = '#1b1830'; ctx.stroke(); }
    }
  };
  const mouth = (y, w) => {
    ctx.beginPath();
    if (mood === 'angry') { ctx.rect(-w * r, y * r, 2 * w * r, 0.16 * r); ctx.fillStyle = '#fff'; ctx.fill(); O(0.05); for (let i = -2; i <= 2; i++) { ctx.beginPath(); ctx.moveTo(i * w * 0.4 * r, y * r); ctx.lineTo(i * w * 0.4 * r, (y + 0.16) * r); O(0.035); } } else if (mood === 'happy') { ctx.arc(0, y * r, w * r, 0.1, Math.PI - 0.1); ctx.closePath(); ctx.fillStyle = '#7a1f3a'; ctx.fill(); O(0.05); } else { ctx.moveTo(-w * r, (y + 0.05) * r); ctx.lineTo(w * r, (y + 0.05) * r); O(0.06); }
  };

  if (f === 'pirates') {
    // straight from the sketch: round head, spiky crown, angry eyes, little legs
    for (const s of [-1, 1]) { ctx.beginPath(); ctx.moveTo(s * 0.25 * r, 0.55 * r); ctx.lineTo(s * 0.3 * r, 1.0 * r); ctx.lineTo(s * 0.45 * r, 1.0 * r); O(0.08); }
    poly([[-0.5, -0.55], [-0.42, -1.0], [-0.22, -0.7], [0, -1.08], [0.22, -0.7], [0.42, -1.0], [0.5, -0.55]], '#ffd34d');
    circle(0, 0, 0.66, ['#ff8f6b', '#c9a0ff', '#8fd18a'][v]);
    eyes(-0.08, 0.26, 0.2, '#3a6cff');
    if (v === 1) { circle(0.26, -0.08, 0.22, '#1b1830'); ctx.beginPath(); ctx.moveTo(-0.6 * r, -0.35 * r); ctx.lineTo(0.62 * r, 0.05 * r); O(0.05); }
    mouth(0.25, 0.3);
  } else if (f === 'men') {
    poly([[-0.55, 0.9], [-0.7, 1.3], [0.7, 1.3], [0.55, 0.9]], fc.color);
    // helmet with (regulation) cat ears
    poly([[-0.58, -0.5], [-0.5, -1.05], [-0.2, -0.72]], '#dfe8f5'); poly([[0.58, -0.5], [0.5, -1.05], [0.2, -0.72]], '#dfe8f5');
    circle(0, -0.05, 0.72, '#dfe8f5');
    circle(0, 0.02, 0.55, ['#f2c9a0', '#c98f62', '#8a5a3c'][v]);
    eyes(-0.05, 0.22, 0.13, '#3b2a1a');
    mouth(0.25, 0.18);
    ctx.beginPath(); ctx.arc(0, -0.05 * r, 0.72 * r, Math.PI * 1.1, Math.PI * 1.9); ctx.lineWidth = r * 0.12; ctx.strokeStyle = fc.color; ctx.stroke();
    ctx.fillStyle = 'rgba(160,230,255,0.18)'; ctx.beginPath(); ctx.arc(0, 0.02 * r, 0.55 * r, 0, 7); ctx.fill();
  } else if (f === 'plush') {
    const col = ['#ffc4e6', '#c9a27a', '#bfe3ff'][v];
    if (v === 1) { circle(-0.52, -0.6, 0.24, col); circle(0.52, -0.6, 0.24, col); } else {
      for (const s of [-1, 1]) { ctx.beginPath(); ctx.ellipse(s * 0.3 * r, -0.95 * r, 0.16 * r, 0.5 * r, s * 0.15, 0, 7); ctx.fillStyle = col; ctx.fill(); O(); ctx.beginPath(); ctx.ellipse(s * 0.3 * r, -0.95 * r, 0.07 * r, 0.36 * r, s * 0.15, 0, 7); ctx.fillStyle = '#ff9db5'; ctx.fill(); }
    }
    circle(0, 0, 0.68, col);
    circle(0, 0.2, 0.3, '#fff', false);
    eyes(-0.1, 0.27, 0.16, '#000', true);
    circle(0, 0.12, 0.07, '#ff6f9c');
    ctx.setLineDash([r * 0.06, r * 0.06]); ctx.beginPath(); ctx.moveTo(0, -0.66 * r); ctx.lineTo(0, -0.3 * r); O(0.035); ctx.setLineDash([]);
    if (mood !== 'angry') { ctx.beginPath(); ctx.arc(-0.08 * r, 0.2 * r, 0.08 * r, 0, Math.PI); ctx.arc(0.08 * r, 0.2 * r, 0.08 * r, 0, Math.PI); O(0.04); } else mouth(0.3, 0.16);
    circle(-0.42, 0.18, 0.1, 'rgba(255,120,160,0.6)', false); circle(0.42, 0.18, 0.1, 'rgba(255,120,160,0.6)', false);
  } else {
    // fantasy: elf, dwarf, orc
    const skin = ['#f3d6b3', '#e9b48f', '#7fbf6a'][v];
    poly([[-0.55, 0.85], [-0.75, 1.3], [0.75, 1.3], [0.55, 0.85]], fc.dark);
    if (v === 0) { poly([[-0.6, -0.1], [-1.05, -0.45], [-0.55, 0.15]], skin); poly([[0.6, -0.1], [1.05, -0.45], [0.55, 0.15]], skin); }
    if (v === 2) { poly([[-0.6, -0.15], [-0.9, -0.3], [-0.58, 0.1]], skin); poly([[0.6, -0.15], [0.9, -0.3], [0.58, 0.1]], skin); }
    circle(0, 0, 0.64, skin);
    if (v === 0) { ctx.beginPath(); ctx.arc(0, -0.1 * r, 0.66 * r, Math.PI * 1.05, Math.PI * 1.95); ctx.lineWidth = r * 0.2; ctx.strokeStyle = '#f6e27a'; ctx.stroke(); circle(0, -0.62, 0.09, '#6fe36a'); }
    if (v === 1) { poly([[-0.7, -0.25], [-0.6, -0.8], [0, -0.98], [0.6, -0.8], [0.7, -0.25]], '#aab3c5'); poly([[-0.62, 0.1], [-0.5, 0.95], [0, 1.15], [0.5, 0.95], [0.62, 0.1], [0.25, 0.3], [0, 0.22], [-0.25, 0.3]], '#c9682e'); }
    eyes(-0.1, 0.24, 0.14, v === 2 ? '#a11' : '#2b7a4b');
    if (v !== 1) mouth(0.28, 0.22);
    if (v === 2) { poly([[-0.22, 0.34], [-0.16, 0.1], [-0.08, 0.34]], '#fff'); poly([[0.22, 0.34], [0.16, 0.1], [0.08, 0.34]], '#fff'); }
  }
  ctx.restore();
  ctx.lineWidth = Math.max(2, r * 0.05); ctx.strokeStyle = fc.color;
  ctx.beginPath(); ctx.roundRect(cx - r * 1.15, cy - r * 1.25, r * 2.3, r * 2.5, r * 0.18); ctx.stroke();
}
