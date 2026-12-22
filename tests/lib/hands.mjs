// A family on two pads in 3D mode, headless. The bot crew decides what to do (sim/bots.js), but its hands are a person's:
// the ship is steered with left, right and thrust, and the gun sight is pushed about with a stick through the game's own
// view state (src/fpview.js), seeing everything a moment late and with a wobble. The bots aim with a direction and never
// miss a height, so 3D mode's balance is judged with these (tests/balance.mjs --hands, tests/fp.test.mjs).
//
//   HANDS                     { kid, ok, ace }: late (s before a hand reacts), gain (stick per radian), wobble, slack
//                             (how far beside a hull still looks good enough to hold the trigger, rad), duty
//   makeHands(skill, seed)    the crew
//   handsControls(w, H, dt)   → the controls of one step; call it once per sim step, like botControls
//   H.on, H.near              seconds with a ship under the crosshair, seconds with one in reach to aim at
import { makeBot, botControls } from '../../src/sim/bots.js';
import { angDiff, clamp, makeRng } from '../../src/sim/util.js';
import { eyeOf, partPoint } from '../../src/sim/fp.js';
import { gunReach } from '../../src/sim/weapons.js';
import { isThreat } from '../../src/sim/core.js';
import { missionHint } from '../../src/sim/missions.js';
import { makeView3, stepView3 } from '../../src/fpview.js';

export const HANDS = Object.freeze({
  kid: Object.freeze({ late: 0.35, gain: 2.6, wobble: 0.34, slack: 0.08, duty: 0.75, steer: 1.6 }),
  ok: Object.freeze({ late: 0.25, gain: 3.2, wobble: 0.2, slack: 0.05, duty: 0.9, steer: 2.2 }),
  ace: Object.freeze({ late: 0.18, gain: 4, wobble: 0.1, slack: 0.03, duty: 1, steer: 3 }),
});

const LAG = 32; // frames of memory, more than any `late`
export function makeHands(skill = 'ok', seed = 1) {
  return {
    k: HANDS[skill] || HANDS.ok, bot: makeBot(skill, seed), V: makeView3(), rng: makeRng((seed >>> 0) * 4 + 77),
    ex: new Float32Array(LAG), ey: new Float32Array(LAG), eh: new Float32Array(LAG), i: 0, id: 0, wx: 0, wy: 0, wt: 0, trig: true, trigT: 0,
    look: { turn: 0, turnKeys: false, x: 0, y: 0, keys: false, mouse: false, free: false, sight: false, pilot: true, gunner: true, fov: 38, aspect: 1.23, ptr: null },
    on: 0, near: 0,
  };
}

const E = { x: 0, y: 0, z: 0 }, PT = { x: 0, y: 0, z: 0 };
// What the gunner is after: the bot crew's target, else (a sneak, a sentry to mark) whatever ship its guns point at.
function mark(w, H, s, g) {
  const o = H.bot.tgtId != null ? w.byId.get(H.bot.tgtId) : null;
  if (o && o.alive) return o;
  const a = Math.atan2(g.ay, g.ax);
  let best = null, off = 0.3;
  for (const q of w.ships) {
    if (q === s || !q.alive || !(isThreat(q) || w.lookable.includes(q.id))) continue;
    const d = Math.abs(angDiff(a, Math.atan2(q.y - s.y, q.x - s.x)));
    if (d < off) { off = d; best = q; }
  }
  return best;
}

// Nothing to do: people do not coast off into the dark, they go back to the fight, or stop.
function homeIn(w, s, h) {
  let best = 9000, a = null;
  for (const o of w.ships) {
    if (!isThreat(o)) continue;
    const d = Math.hypot(o.x - s.x, o.y - s.y);
    if (d < best) { best = d; a = Math.atan2(o.y - s.y, o.x - s.x); }
  }
  if (a == null) h.brake = 1; else { h.sx = Math.cos(a); h.sy = Math.sin(a); }
}

export function handsControls(w, H, dt) {
  const c = botControls(w, H.bot, dt), s = w.player, k = H.k, L = H.look;
  if (!w.fp || !s || !s.alive) return c;
  // the helm: turn the nose where the bot would fly, thrust once it points roughly there
  const h = c.helm;
  if (H.bot.tgtId == null && !h.sx && !h.sy && !h.brake && !h.boost) homeIn(w, s, h); // the bots lose sight of a foe that has flown off
  const mag = Math.hypot(h.sx, h.sy);
  L.turn = 0;
  if (mag > 0.25) {
    const off = angDiff(s.a, Math.atan2(h.sy, h.sx));
    L.turn = Math.abs(off) < 0.06 ? 0 : clamp(off * k.steer, -1, 1);
    const go = mag > 0.5 ? Math.min(1, (mag - 0.5) / 0.4) : 0; // what a stick pushed this far asks of the engines (crew.js)
    h.boost = Math.abs(off) < 1 ? Math.max(h.boost, go) : 0;
    h.sx = h.sy = 0;
  }
  // the gunner: a stick pushed toward where the target was a moment ago
  const g = c.weapons, o = mark(w, H, s, g), V = H.V, n = Math.min(LAG - 1, Math.round(k.late / dt));
  L.x = L.y = 0;
  if (o) {
    eyeOf(s, 'gun', E);
    // a part is wanted (the mission's card, or a runner's engine) and shows: aim at it, else at the middle of the hull
    const q = w.partRequest, want = q && q.id === o.id ? q.part : H.bot.fp.part, P = want && partPoint(o, want, E.x, E.y, E.z, PT) ? PT : o;
    const dx = P.x - E.x, dy = P.y - E.y, d = Math.hypot(o.x - E.x, o.y - E.y);
    const hint = H.bot.hint !== undefined ? H.bot.hint : missionHint(w);
    const free = o.id === H.bot.tgtId && !(hint && hint.holdFire) && !(o.capture && want && P === o); // sneaking, a ceasefire, a prize whose part is out of sight: no
    H.i = (H.i + 1) % LAG;
    if (H.id !== o.id) { H.id = o.id; H.ex.fill(0); H.ey.fill(0); H.eh.fill(0); } // a new target: a moment to notice it
    H.ex[H.i] = angDiff(V.yaw, Math.atan2(dy, dx)); H.ey[H.i] = Math.atan2((P.z || 0) - E.z, d) - V.pitch; H.eh[H.i] = Math.atan2(o.radius, d);
    const j = (H.i - n + LAG) % LAG;
    H.wt -= dt;
    if (H.wt <= 0) { H.wt = 0.2; H.wx = (H.rng() - 0.5) * k.wobble; H.wy = (H.rng() - 0.5) * k.wobble * 0.6; }
    L.x = clamp(H.ex[j] * k.gain + H.wx, -1, 1); L.y = clamp(H.ey[j] * k.gain + H.wy, -1, 1);
    if (Math.hypot(L.x, L.y) < 0.15) L.x = L.y = 0; // the dead zone of a pad
    if (d - o.radius < gunReach(s)) { H.near += dt; if (w.fp.hit.ship) H.on += dt; }
    H.trigT -= dt;
    if (H.trigT <= 0) { H.trigT = 0.8; H.trig = H.rng() < k.duty; }
    const beside = Math.hypot(H.ex[j], H.ey[j]) < H.eh[j] + k.slack;
    g.fire = g.fire || (free && beside && d - o.radius < gunReach(s) * 0.95); // the bot's own duty may have paused it
    g.fire = g.fire && H.trig && (beside || !!w.fp.hit.ship);
  }
  g.sub = false;
  c.fp = stepView3(V, w, L, dt);
  return c;
}
