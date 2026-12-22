#!/usr/bin/env node
// Headless check of the ship kit (art track AT1): `node dev/kit-check.mjs`. Exit code 1 on any failure.
// Bakes every model in HULL_RECIPES at both LODs, stock and with the heaviest Mk III loadouts, and checks:
// triangle caps (50 §1), finite vertex data, index ranges, node and fx channel ranges, the engine() calls of each recipe
// against ANCHORS[id].engines (50 §5: "must match"), the emblem and tech-icon data (50 4.3), modelIdFor (D37),
// builderFor against each recipe's builder, and the appendix C call form of buildShip.
// It lives under dev/ because tests/ never imports src/render (90 10.1).
import { Bake, NODE_MAX, FX_MAX } from '../src/render/shipkit.js';
import { buildShip, HULL_RECIPES, PLAYER_HULLS, NPC_MODELS } from '../src/render/hulls.js';
import { EMBLEMS, TECH_ICONS, BUILDER, LIVERY, modelIdFor, builderFor, shipColors } from '../src/render/shipdata.js';
import { ANCHORS } from '../src/sim/anchors.js';

let fails = 0;
const fail = (msg) => { fails++; console.log('FAIL', msg); };
const ok = (cond, msg) => { if (!cond) fail(msg); };

const CAP = (id) => { const A = ANCHORS[id]; return id === 'outpost' ? 8000 : A.cls ? [14000, 21000, 30000][A.cls - 1] : 6500; };
const FULL = [ // the heaviest Mk III combinations, one item per line
  { gun: 'bubble', heavy: 'kegs', defense: 'plate', drive: 'ram' },
  { gun: 'disint', heavy: 'swarm', defense: 'nanostitch', drive: 'springy' },
  { gun: 'scrap', heavy: 'dragonfire', defense: 'smoke', drive: 'boosters' },
  { gun: 'storm', heavy: 'singularity', defense: 'aegis', drive: 'blink' },
].map((t) => Object.fromEntries(Object.entries(t).map(([k, v]) => [k, { id: v, mk: 3 }])));
const GUNS = ['plasma', 'disint', 'bubble', 'storm', 'scrap'];

function checkBake(id, o, tag) {
  const out = buildShip(id, o);
  const P = out.body.attributes.position.array, D = out.body.attributes.aData.array, I = out.body.index.array, nv = P.length / 3;
  ok(!out.missing, `${tag}: recipe missing`);
  ok(P.every(Number.isFinite), `${tag}: non-finite body position`);
  ok(out.body.attributes.normal.array.every(Number.isFinite), `${tag}: non-finite normal`);
  ok(I.every((i) => i < nv), `${tag}: body index out of range`);
  for (let i = 0; i < D.length; i += 4) if (D[i] >= NODE_MAX || D[i + 1] >= FX_MAX) { fail(`${tag}: node ${D[i]} / channel ${D[i + 1]} out of range`); break; }
  const G = out.glow.attributes.position.array, GD = out.glow.attributes.aData.array, GI = out.glow.index.array;
  ok(G.every(Number.isFinite) && out.glow.attributes.aStretch.array.every(Number.isFinite), `${tag}: non-finite glow data`);
  ok(GI.every((i) => i < G.length / 3), `${tag}: glow index out of range`);
  for (let i = 0; i < GD.length; i += 4) if (GD[i] >= NODE_MAX || GD[i + 1] >= FX_MAX || GD[i + 2] < 1 || GD[i + 2] > 3) { fail(`${tag}: bad glow data`); break; }
  out.body.dispose(); out.glow.dispose();
  return out;
}

// ---- every model, both LODs: stock, the heaviest loadouts (player hulls) or every gun at Mk I and Mk III (npcs)
const rows = [];
for (const id of Object.keys(HULL_RECIPES)) {
  ok(ANCHORS[id], `${id}: no ANCHORS entry`);
  if (!ANCHORS[id]) continue;
  for (const lod of ['play', 'close']) {
    const cap = CAP(id) * (lod === 'close' ? 2.2 : 1);
    const stock = checkBake(id, { lod }, `${id}/${lod}/stock`);
    let worst = 0, worstMs = stock.ms;
    const player = PLAYER_HULLS.includes(id);
    // structures dress in the ship's faction, so bake them in every livery; the crown only rides the crew's ship (close)
    const liveries = HULL_RECIPES[id].builder === 'faction' ? Object.keys(LIVERY) : [undefined];
    const loads = player ? FULL.map((tech) => ({ tech, emblem: true, crown: lod === 'close' }))
      : liveries.flatMap((livery) => GUNS.map((g) => ({ livery, tech: { gun: { id: g, mk: 1 } } })));
    for (const L of loads) {
      const o = checkBake(id, { lod, ...L }, `${id}/${lod}/${L.livery || ''}${JSON.stringify(L.tech)}`);
      worst = Math.max(worst, o.tris + o.glowTris); worstMs = Math.max(worstMs, o.ms);
    }
    ok(worst <= cap, `${id}/${lod}: ${worst} triangles over the cap of ${cap}`);
    rows.push(`${id.padEnd(18)} ${lod.padEnd(5)} stock ${String(stock.tris + stock.glowTris).padStart(6)}  worst ${String(worst).padStart(6)} / ${String(Math.round(cap)).padStart(5)}  bake <= ${worstMs.toFixed(1)} ms`);
  }
}

// ---- engine() calls must sit on ANCHORS[id].engines (exhaust, ribbons and the sim read the anchors)
const orig = Bake.prototype.engine;
for (const id of Object.keys(HULL_RECIPES)) {
  const A = ANCHORS[id]; if (!A) continue;
  const seen = [];
  Bake.prototype.engine = function (x, y, z, r, ...rest) { const v = { x, y, z }; const e = this.M.elements; seen.push([e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14], r * Math.hypot(e[0], e[1], e[2])]); void v; return orig.call(this, x, y, z, r, ...rest); };
  try { buildShip(id, { lod: 'play' }); } finally { Bake.prototype.engine = orig; }
  const want = A.engines || [];
  ok(seen.length === want.length, `${id}: ${seen.length} engine() calls, ANCHORS lists ${want.length}`);
  for (const w of want) ok(seen.some((s) => Math.hypot(s[0] - w[0], s[1] - w[1], s[2] - w[2]) < 0.05 && Math.abs(s[3] - w[3]) < 0.05), `${id}: no engine() at anchor ${JSON.stringify(w)}`);
}

// ---- emblems and tech icons (50 4.3)
const HEX = /^#[0-9a-f]{6}$/i;
const layerOk = (l) => ({ poly: () => Array.isArray(l.pts) && l.pts.length >= 3, disc: () => l.at && l.r > 0, ring: () => l.at && l.r > 0 && l.w > 0, line: () => Array.isArray(l.pts) && l.pts.length >= 2 && l.w > 0 }[l.kind] || (() => false))();
for (const f of ['men', 'plush', 'fantasy', 'pirates', 'adv']) {
  ok(Array.isArray(EMBLEMS[f]), `EMBLEMS.${f} missing`);
  for (const l of EMBLEMS[f] || []) ok(layerOk(l) && HEX.test(l.colour) && l.color === l.colour, `EMBLEMS.${f}: bad layer ${JSON.stringify(l)}`);
}
ok(EMBLEMS.adv.length === 0, 'EMBLEMS.adv should be empty');
const TECH_IDS = ['plasma', 'disint', 'bubble', 'storm', 'scrap', 'singularity', 'swarm', 'dragonfire', 'kegs', 'aegis', 'nanostitch', 'plate', 'smoke', 'blink', 'springy', 'ram', 'boosters'];
ok(Object.keys(TECH_ICONS).length === 17, 'TECH_ICONS should hold 17 ids');
for (const id of TECH_IDS) {
  const T = TECH_ICONS[id];
  ok(T && HEX.test(T.plate) && T.layers.length, `TECH_ICONS.${id} missing or bad plate`);
  for (const l of (T && T.layers) || []) {
    ok(layerOk(l) && HEX.test(l.colour), `TECH_ICONS.${id}: bad layer ${JSON.stringify(l)}`);
    ok(!(l.w < 4) && !(l.r < 4), `TECH_ICONS.${id}: a layer thinner than 4 grid units`);
    const pts = l.pts || [l.at];
    ok(pts.every(([x, y]) => Math.abs(x) <= 50 && Math.abs(y) <= 50), `TECH_ICONS.${id}: a point off the 100 grid`);
  }
}

// ---- model ids (D37) and palettes
const cases = [
  [{ model: 'men2', type: 'frigate', faction: 'men' }, 'men2'], [{ type: 'player', hullId: 'tricannon', faction: null }, 'tricannon'],
  [{ type: 'frigate', faction: 'plush' }, 'plush2'], [{ type: 'flagship', faction: 'fantasy' }, 'fantasy3'], [{ model: 'class3', type: 'flagship', faction: 'men' }, 'men3'],
  [{ type: 'gen', faction: 'men' }, 'shieldgen'], [{ type: 'turret', faction: 'pirates' }, 'turret'], [{ type: 'outpost', faction: 'plush' }, 'outpost'],
  [{ model: 'small', type: 'scout', faction: 'fantasy' }, 'scout_fantasy'], [{ type: 'fighter', faction: 'adv' }, 'fighter_pirates'],
  [{ model: 'bulwark_adv', type: 'bulwark', faction: 'adv' }, 'bulwark_pirates'], [{ type: 'frigate', faction: null }, 'pirates2'],
];
for (const [ship, want] of cases) ok(modelIdFor(ship) === want, `modelIdFor(${JSON.stringify(ship)}) = ${modelIdFor(ship)}, want ${want}`);
for (const id of Object.keys(HULL_RECIPES)) {
  const R = HULL_RECIPES[id];
  for (const lv of Object.keys(LIVERY)) {
    const b = builderFor(id, lv);
    ok(BUILDER[b], `builderFor(${id}, ${lv}) = ${b}`);
    if (R.builder !== 'faction') ok(b === R.builder, `builderFor(${id}) = ${b}, recipe says ${R.builder}`);
    const c = shipColors(id, lv); ok(HEX.test(c.main) && HEX.test(c.trim), `shipColors(${id}, ${lv})`);
  }
}
ok(NPC_MODELS.every((id) => HULL_RECIPES[id]) && PLAYER_HULLS.every((id) => HULL_RECIPES[id]), 'model lists and recipes disagree');
ok(Object.keys(ANCHORS).every((id) => HULL_RECIPES[id]), 'an ANCHORS model has no recipe');

// ---- odd calls never throw
ok(buildShip('nobody_built_me', {}).missing === true, 'an unknown id should bake the magenta placeholder');
const appendix = buildShip(Bake, 'men2', 'plush', 'play', { gun: 'disint', heavy: 'swarm' }, 2, undefined, true);
ok(appendix.tris > 0 && !appendix.missing, 'appendix C call form');
ok(buildShip('men2', { livery: 'nope', tech: { gun: 'zzz', heavy: { id: 'nope', mk: 9 } } }).tris > 0, 'bad livery or tech ids should fall back');

console.log(rows.join('\n'));
console.log(fails ? `\n${fails} check(s) FAILED` : `\nship kit: all checks passed (${Object.keys(HULL_RECIPES).length} models)`);
process.exit(fails ? 1 : 0);
