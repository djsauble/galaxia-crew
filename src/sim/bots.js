// Bot crew: plays all three stations. Used by the headless balance tests and the title-screen demo.
import { angDiff } from './util.js';
import { WEAPONS, SUN } from './data.js';
import { blankControls } from './crew.js';
import { questPoint } from './campaign.js';

export const SKILLS = {
  // aimLag: seconds the gunner's aim trails the target. duty: fraction of time actually shooting.
  kid: { aimLag: 0.45, aimErr: 0.22, duty: 0.6, strafe: 0.5, eng: 0.4, range: 330 },
  ok: { aimLag: 0.2, aimErr: 0.1, duty: 0.85, strafe: 0.85, eng: 0.8, range: 380 },
  ace: { aimLag: 0.05, aimErr: 0.03, duty: 1, strafe: 1, eng: 1, range: 400 },
};

export function makeBot(skill = 'ok', seed = 1) {
  return { k: SKILLS[skill], aim: 0, dir: 1, t: 0, seed, engT: 0, fireOn: true, fireT: 0, noise: 0, noiseT: 0 };
}

export function botControls(w, bot, dt) {
  const c = blankControls();
  const s = w.player;
  if (!s || !s.alive) return c;
  const k = bot.k, rng = w.rng;
  bot.t += dt;

  // nearest hostile
  let tgt = null, best = 2600;
  for (const o of w.ships) {
    if (!o.alive || o.team !== 'E') continue;
    const d = Math.hypot(o.x - s.x, o.y - s.y);
    if (d < best) { best = d; tgt = o; }
  }
  // prefer quest objectives when they are close enough
  for (const o of w.ships) {
    if (o.alive && o.team === 'E' && o.tag === 'obj' && Math.hypot(o.x - s.x, o.y - s.y) < 900 && (!tgt || tgt.type === 'scout' ? false : true)) tgt = o;
  }

  // ---- helm
  let hx = 0, hy = 0, mag = 1;
  if (tgt) {
    const dx = tgt.x - s.x, dy = tgt.y - s.y, d = Math.hypot(dx, dy) || 1;
    const to = Math.atan2(dy, dx);
    if (rng.chance(dt * (1.2 - k.strafe))) bot.dir = -bot.dir;
    let h;
    if (d > k.range * 1.3) h = to;
    else if (d < k.range * 0.6) h = to + Math.PI + bot.dir * 0.6;
    else h = to + bot.dir * (Math.PI / 2) * k.strafe;
    hx = Math.cos(h); hy = Math.sin(h);
  } else {
    const q = w.c && w.c.quest;
    const pt = bot.goal || (q ? questPoint(w, q) : null);
    if (pt) {
      const dx = pt.x - s.x, dy = pt.y - s.y, d = Math.hypot(dx, dy) || 1;
      let h = Math.atan2(dy, dx);
      const sp = Math.hypot(s.vx, s.vy);
      const stop = bot.goal ? bot.goalR || 420 : 250;
      if (d < stop) { mag = 0; c.helm.brake = 1; } else if (d - stop < sp * 1.6) { mag = 0.3; c.helm.brake = 0.8; }
      // go around the sun
      const ds = Math.hypot(s.x, s.y);
      if (ds < SUN.heatR + 900) {
        const away = Math.atan2(s.y, s.x);
        const side = angDiff(away, h) > 0 ? 1 : -1;
        if (Math.abs(angDiff(away + Math.PI, h)) < 1.2) h = away + side * 1.3;
      }
      hx = Math.cos(h); hy = Math.sin(h);
    } else mag = 0;
  }
  c.helm.sx = hx * mag; c.helm.sy = hy * mag;

  // ---- weapons
  if (tgt) {
    const to = Math.atan2(tgt.y - s.y, tgt.x - s.x);
    bot.noiseT -= dt;
    if (bot.noiseT <= 0) { bot.noiseT = 0.5; bot.noise = rng.range(-1, 1) * k.aimErr; }
    const want = to + bot.noise;
    const rate = Math.min(1, dt / Math.max(0.02, k.aimLag));
    bot.aim += angDiff(bot.aim, want) * rate;
    c.weapons.ax = Math.cos(bot.aim); c.weapons.ay = Math.sin(bot.aim);
    bot.fireT -= dt;
    if (bot.fireT <= 0) { bot.fireT = 0.8; bot.fireOn = rng.chance(k.duty); }
    // weapon choice
    const have = (id) => s.slots.findIndex((sl) => sl.weapon === id);
    let wantSlot = have('plasma');
    const dis = have('disint'), mis = have('missile'), nano = have('nano'), ram = have('ram');
    const sh = tgt.shield / Math.max(1, tgt.maxShield);
    if (mis >= 0 && s.ammo.missile > 0 && tgt.type !== 'scout' && best > 300 && s.slots[mis].cd <= 0 && (tgt.shieldMode === 'E' || sh < 0.3)) wantSlot = mis;
    else if (dis >= 0 && sh < 0.25 && best < 580 && s.energy > 25) wantSlot = dis;
    else if (wantSlot < 0) wantSlot = dis >= 0 ? dis : nano >= 0 ? nano : mis;
    if (ram >= 0 && best < 260 && s.slots[ram].cd <= 0 && s.energy > 30 && Math.abs(angDiff(s.a, to)) < 0.35 && k.strafe > 0.6) wantSlot = ram;
    if (bot.forceSlot != null && s.slots[bot.forceSlot]?.weapon) wantSlot = bot.forceSlot; // test hook: fire one particular station
    if (wantSlot >= 0 && wantSlot !== s.ctl.slot) c.weapons.next = true;
    const wd = WEAPONS[s.slots[s.ctl.slot]?.weapon];
    const range = wd ? (wd.range || 300) : 0;
    c.weapons.fire = bot.fireOn && best < range * 0.95 && wantSlot === s.ctl.slot;
  }

  // ---- engineering
  c.eng.repair = rng.chance(k.eng) || s.eng?.holdRepair;
  bot.engT -= dt;
  if (bot.engT <= 0 && rng.chance(k.eng)) {
    bot.engT = 1.5;
    // desired power: fight -> guns+shields, cruise -> engines
    const want = tgt ? { guns: 3, engines: 2, shields: 2, radar: 0 } : { guns: 0, engines: 4, shields: 1, radar: 2 };
    let spare = s.pips - 7; // extra pips from reactor upgrades go to shields then guns
    while (spare > 0 && tgt) { if (want.shields < 4) want.shields++; else if (want.guns < 4) want.guns++; spare--; }
    if (s.pips < 7 && tgt) want.engines = 1;
    const q = w.c && w.c.quest;
    if (q && q.type === 'recon') { want.radar = Math.max(2, want.radar); if (tgt) want.engines = Math.max(0, want.engines - 1); }
    Object.assign(s.power, { guns: 0, engines: 0, shields: 0, radar: 0 });
    let left = s.pips;
    for (const sys of (q && q.type === 'recon' ? ['radar', 'guns', 'shields', 'engines'] : ['guns', 'shields', 'engines', 'radar'])) { const n = Math.min(left, want[sys]); s.power[sys] = n; left -= n; }
    // match shields to whatever hit us last
    if (s.lastHitType && s.lastHitType !== 'N' && w.t - s.lastHitT < 2 && s.shieldMode !== s.lastHitType && k.eng > 0.7) c.eng.shield = true;
    if (w.c && w.c.cells > 1 && s.shield < s.maxShield * 0.1 && s.hp < s.maxHp * 0.45 && k.eng > 0.7) c.eng.cell = true;
  }
  return c;
}
