// Architecture rules (90 §1): sim purity, the import graph and its two allowed cycles, no import called while a
// module evaluates, data files import only data, tests never reach render/ui/audio, the section 4 export
// contract, and the browser's sim imports all resolve. Run: node tests/arch.test.mjs
import { readFileSync, readdirSync, statSync, existsSync, mkdtempSync, symlinkSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, relative, resolve, basename } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { test, assert } from './lib/harness.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const SIM = join(ROOT, 'src/sim');
const rel = (f) => relative(ROOT, f);

const walkDir = (d, ext) => readdirSync(d).flatMap((n) => {
  const p = join(d, n);
  return statSync(p).isDirectory() ? walkDir(p, ext) : ext.some((e) => n.endsWith(e)) ? [p] : [];
});
const SIM_FILES = walkDir(SIM, ['.js']).sort();

// ---------------------------------------------------------------- a small lexer

// code: comments blanked. bare: comments and literal text blanked; a string or regex becomes 0, a template
// becomes ( expr , expr , ) so its ${} code stays visible and balanced. Both keep every character offset.
export function lex(src) {
  let code = '', bare = '';
  const n = src.length;
  const blank = (s) => s.replace(/[^\n]/g, ' ');
  const out = (c, b = c) => { code += c; bare += b; };
  const tpl = []; // brace depth at which each open ${ started
  let depth = 0, prev = '', word = '';
  const REGEX_AFTER = '(,=:[!&|?{};+-*%<>~^';
  const REGEX_WORDS = new Set(['return', 'typeof', 'case', 'do', 'else', 'in', 'of', 'new', 'delete', 'void', 'throw', 'yield', 'await']);
  const template = (i) => { // i is just past ` or the } closing a ${; scan literal text
    let j = i;
    while (j < n && src[j] !== '`' && !(src[j] === '$' && src[j + 1] === '{')) j += src[j] === '\\' ? 2 : 1;
    out(src.slice(i, j), blank(src.slice(i, j)));
    if (src[j] === '`') { out('`', ')'); prev = ')'; word = ''; return j + 1; }
    out('${', '  '); depth++; tpl.push(depth); prev = '('; word = '';
    return j + 2;
  };
  let i = 0;
  while (i < n) {
    const ch = src[i], nx = src[i + 1];
    if (ch === '/' && nx === '/') { let e = src.indexOf('\n', i); if (e < 0) e = n; out(blank(src.slice(i, e))); i = e; continue; }
    if (ch === '/' && nx === '*') { let e = src.indexOf('*/', i + 2); e = e < 0 ? n : e + 2; out(blank(src.slice(i, e))); i = e; continue; }
    if (ch === '"' || ch === "'") {
      let j = i + 1;
      while (j < n && src[j] !== ch && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1;
      j++;
      out(src.slice(i, j), '0' + blank(src.slice(i + 1, j)));
      prev = '0'; word = ''; i = j; continue;
    }
    if (ch === '`') { out('`', '('); i = template(i + 1); continue; }
    if (ch === '}' && tpl.length && tpl[tpl.length - 1] === depth) { tpl.pop(); depth--; out('}', ','); i = template(i + 1); continue; }
    if (ch === '/' && (prev === '' || REGEX_AFTER.includes(prev) || REGEX_WORDS.has(word))) {
      let j = i + 1, cls = false;
      while (j < n && src[j] !== '\n') {
        if (src[j] === '\\') { j += 2; continue; }
        if (src[j] === '[') cls = true; else if (src[j] === ']') cls = false; else if (src[j] === '/' && !cls) break;
        j++;
      }
      j++;
      while (j < n && /[a-z]/i.test(src[j])) j++;
      out(src.slice(i, j), '0' + blank(src.slice(i + 1, j)));
      prev = '0'; word = ''; i = j; continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      let j = i + 1;
      while (j < n && /[\w$]/.test(src[j])) j++;
      word = src.slice(i, j); prev = 'a';
      out(word); i = j; continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}') depth--;
    if (!/\s/.test(ch)) { prev = ch; word = ''; }
    out(ch); i++;
  }
  return { code, bare };
}

function tokenize(bare) {
  const toks = [];
  const re = /([A-Za-z_$][\w$]*)|(\d[\w.]*)|(=>|\?\.|\.\.\.)|(\S)/g;
  let m;
  while ((m = re.exec(bare))) toks.push({ v: m[0], id: !!m[1], i: m.index });
  return toks;
}

const STATEMENTS = new Set(['if', 'for', 'while', 'switch', 'catch', 'with', 'function', 'return', 'typeof', 'new', 'await', 'yield', 'void', 'delete', 'in', 'of']);

// Calls to the given imported names made while the module evaluates: outside any function body, inside a
// function expression that runs at once (an IIFE, or a callback handed to a call such as map or forEach), or
// through a top-level local function that is called at load ("name via local"). A function body that only
// runs when something calls it later does not count.
export function evalTimeCalls(bare, names, namespaces = new Set()) {
  const toks = tokenize(bare);
  const match = new Array(toks.length).fill(-1), parent = new Array(toks.length).fill(-1);
  const stack = [];
  toks.forEach((t, i) => {
    parent[i] = stack.length ? stack[stack.length - 1] : -1;
    if ('([{'.includes(t.v)) stack.push(i);
    else if (')]}'.includes(t.v)) { const j = stack.pop(); if (j != null) { match[j] = i; match[i] = j; parent[i] = parent[j]; } }
  });
  // Does the function expression spanning tokens start..end run while the module evaluates?
  const callOpen = (p) => p > 0 && toks[p].v === '(' && (toks[p - 1].id ? !STATEMENTS.has(toks[p - 1].v) : ')]'.includes(toks[p - 1].v));
  const runsNow = (start, end) => {
    const before = toks[start - 1]?.v;
    if (before === '(' && match[start - 1] === end + 1 && toks[end + 2]?.v === '(') return true; // (fn)()
    if (toks[start].v === 'function' && toks[end + 1]?.v === '(' && before && !';{}'.includes(before) && before !== 'export' && before !== 'default') return true; // (function () {}())
    return callOpen(parent[start]); // f(..., fn, ...)
  };
  const ranges = [], fns = [], methods = new Set();
  const span = (a) => [a, toks[a].v === '{' || toks[a].v === '(' ? match[a] : a];
  for (let i = 0; i < toks.length; i++) {
    const v = toks[i].v;
    if (v === 'function') {
      let j = i + 1;
      while (j < toks.length && toks[j].v !== '(') j++;
      if (j >= toks.length || match[j] < 0 || toks[match[j] + 1]?.v !== '{') continue;
      const open = match[j] + 1, start = toks[i - 1]?.v === 'async' ? i - 1 : i;
      if (runsNow(start, match[open])) continue;
      ranges.push(span(j), span(open));
      fns.push({ start, from: open, to: match[open], arrow: -1, name: toks[i + 1]?.id ? toks[i + 1].v : null });
    } else if (v === '=>') {
      let start = toks[i - 1]?.v === ')' && match[i - 1] >= 0 ? match[i - 1] : i - 1;
      if (toks[start - 1]?.v === 'async') start--;
      const j = i + 1;
      let end;
      if (toks[j]?.v === '{') end = match[j];
      else {
        let k = j;
        for (; k < toks.length; k++) {
          const t = toks[k].v;
          if ('([{'.includes(t) && match[k] >= 0) { k = match[k]; continue; }
          if (',;)]}'.includes(t)) break;
        }
        end = k - 1;
      }
      if (runsNow(start, end)) continue;
      if (toks[i - 1]?.v === ')') ranges.push([match[i - 1], i - 1]); // parameters
      ranges.push([j, end]);
      fns.push({ start, from: j, to: end, arrow: i, name: null });
    } else if (toks[i].id && toks[i - 1]?.v !== 'function' && toks[i + 1]?.v === '(' && !STATEMENTS.has(v) && match[i + 1] >= 0 && toks[match[i + 1] + 1]?.v === '{') {
      methods.add(i); ranges.push(span(i + 1), span(match[i + 1] + 1)); // method shorthand: name(params) { body }
    }
  }
  const inside = new Int32Array(toks.length + 1);
  for (const [a, b] of ranges) if (b >= a) { inside[a]++; inside[b + 1]--; }
  const depth = new Int32Array(toks.length);
  for (let i = 0, d = 0; i < toks.length; i++) depth[i] = d += inside[i];

  // A call at token i: an identifier (not a property, not a declaration's name) followed by ( or ?.(
  const callAt = (i) => {
    const t = toks[i], before = toks[i - 1]?.v, next = toks[i + 1]?.v;
    if (!t.id || before === '.' || before === '?.' || before === 'function') return null;
    if (next === '(' || (next === '?.' && toks[i + 2]?.v === '(')) return t.v;
    if (namespaces.has(t.v) && next === '.' && toks[i + 3]?.v === '(') return `${t.v}.${toks[i + 2].v}`;
    return null;
  };
  const imported = (c) => names.has(c) || (c.includes('.') && namespaces.has(c.split('.')[0]));

  // Top-level local functions (function f() {} or const f = (...) => ...) and what they call directly.
  const locals = new Map();
  for (const f of fns) {
    if (depth[f.arrow >= 0 ? f.arrow : f.start] !== 0) continue; // the => and function tokens sit outside their own ranges
    const named = f.name || (toks[f.start - 1]?.v === '=' && toks[f.start - 2]?.id && toks[f.start - 3]?.v !== '.' ? toks[f.start - 2].v : null);
    if (!named) continue;
    const own = f.arrow >= 0 ? depth[f.arrow] + 1 : depth[f.from];
    const calls = new Set();
    for (let i = f.from; i <= f.to; i++) if (depth[i] === own && !methods.has(i)) { const c = callAt(i); if (c) calls.add(c); }
    locals.set(named, calls);
  }
  // local name -> every imported name it ends up calling, through other locals too (a fixed point)
  const reach = new Map([...locals].map(([n, calls]) => [n, new Set([...calls].filter(imported))]));
  for (let changed = true; changed;) {
    changed = false;
    for (const [n, calls] of locals) {
      for (const c of calls) {
        if (!locals.has(c)) continue;
        for (const x of reach.get(c)) if (!reach.get(n).has(x)) { reach.get(n).add(x); changed = true; }
      }
    }
  }

  const found = [];
  for (let i = 0; i < toks.length; i++) {
    if (depth[i] > 0 || methods.has(i)) continue;
    const c = callAt(i);
    if (!c) continue;
    if (imported(c)) found.push(c);
    else if (locals.has(c)) for (const x of reach.get(c)) found.push(`${x} via ${c}`);
  }
  return found;
}

// ---------------------------------------------------------------- imports

const IMPORT_RE = /(?:^|;)\s*(import|export)\s+([\w$\s{},*]*?)\s*\bfrom\s*['"]([^'"]+)['"]/gm;
const BARE_IMPORT_RE = /(?:^|;)\s*import\s*['"]([^'"]+)['"]/gm;

function importsOf(file) {
  const { code } = lex(readFileSync(file, 'utf8'));
  const list = [];
  for (const m of code.matchAll(IMPORT_RE)) {
    // names: local bindings an import creates; imported: the names it asks the other module for
    const names = new Set(), namespaces = new Set(), imported = [];
    const clause = m[2].trim();
    const braces = clause.match(/\{([^}]*)\}/);
    if (braces) {
      for (const part of braces[1].split(',')) {
        const p = part.trim().split(/\s+as\s+/).map((q) => q.trim());
        if (!p[0]) continue;
        imported.push(p[0]);
        if (m[1] === 'import') names.add(p[1] || p[0]);
      }
    }
    if (m[1] === 'import') {
      const ns = clause.match(/\*\s*as\s+([\w$]+)/);
      if (ns) namespaces.add(ns[1]);
      const def = clause.match(/^([\w$]+)\s*(,|$)/);
      if (def) { names.add(def[1]); imported.push('default'); }
    }
    list.push({ spec: m[3], kind: m[1], names, namespaces, imported });
  }
  for (const m of code.matchAll(BARE_IMPORT_RE)) list.push({ spec: m[1], kind: 'import', names: new Set(), namespaces: new Set(), imported: [] });
  return list;
}

const target = (file, spec) => (spec.startsWith('.') ? resolve(dirname(file), spec) : null);

// ---------------------------------------------------------------- 1. purity

test('src/sim is pure: no Math.random, wall clock, DOM, timers or three.js', () => {
  const BAD = [
    [/\bMath\s*\.\s*random\b/, 'Math.random (use w.rng)'],
    [/(?<![.\w$])Date\b/, 'Date (no wall clock)'],
    [/(?<![.\w$])(document|window|localStorage|sessionStorage|navigator|performance|requestAnimationFrame|setTimeout|setInterval|globalThis|process)\b/, 'browser/host global'],
    [/(?<![.\w$])import\s*\(/, 'dynamic import'],
  ];
  const problems = [];
  for (const f of SIM_FILES) {
    const { bare } = lex(readFileSync(f, 'utf8'));
    for (const [re, why] of BAD) { const m = bare.match(re); if (m) problems.push(`${rel(f)}: ${why} ("${m[0]}")`); }
    for (const im of importsOf(f)) {
      if (!im.spec.startsWith('./') || !im.spec.endsWith('.js')) problems.push(`${rel(f)}: import '${im.spec}' must be relative to src/sim with a .js extension`);
      else if (!existsSync(target(f, im.spec))) problems.push(`${rel(f)}: import '${im.spec}' does not exist`);
    }
  }
  assert.deepEqual(problems, []);
});

// ---------------------------------------------------------------- 2. the import graph

// The only cycles 1.3 allows: campaign <-> missions (and its helpers), campaign <-> dialogs, shopnodes, tips,
// encounters. Removing these back edges must leave the graph acyclic.
const BACK_EDGES = new Set([
  ...['missions', 'spawns', 'objectives', 'complications', 'hint', 'dialogs', 'shopnodes', 'tips', 'encounters', 'wilds', 'planetevents'].map((f) => `${f}.js>campaign.js`),
  ...['spawns', 'objectives', 'complications', 'hint'].map((f) => `${f}.js>missions.js`),
]);

function simGraph() {
  const g = new Map();
  for (const f of SIM_FILES) g.set(f, importsOf(f).map((im) => target(f, im.spec)).filter(Boolean));
  return g;
}

test('no import cycles in src/sim except the allowed campaign <-> missions / dialogs ones', () => {
  const g = simGraph();
  const state = new Map(), cycles = [];
  const visit = (f, path) => {
    state.set(f, 1);
    for (const t of g.get(f) || []) {
      if (BACK_EDGES.has(`${basename(f)}>${basename(t)}`)) continue;
      if (state.get(t) === 1) cycles.push([...path.slice(path.indexOf(t)), t].map((p) => basename(p)).join(' -> '));
      else if (!state.has(t)) visit(t, [...path, t]);
    }
    state.set(f, 2);
  };
  for (const f of SIM_FILES) if (!state.has(f)) visit(f, [f]);
  assert.deepEqual([...new Set(cycles)], []);
});

test('data files import only data files', () => {
  const DATA = (f) => /data\.js$/.test(f) || ['anchors.js', 'mtemplates.js', 'mstory.js', 'camptext.js'].includes(basename(f));
  const problems = [];
  for (const f of SIM_FILES.filter(DATA)) {
    for (const im of importsOf(f)) { const t = target(f, im.spec); if (!t || !DATA(t)) problems.push(`${rel(f)} imports ${im.spec}`); }
  }
  assert.deepEqual(problems, []);
});

// Imported functions a module may call while it evaluates (file:name). Keep this short; a lead agrees each one.
// hulldata.js attaches the derived part fields to HULLS at load (90 2.3, 20 1.5) from anchors.js, a data file
// with no imports, so no cycle can reach it half-evaluated (P0 lead).
const EVAL_CALL_OK = new Set(['hulldata.js:stationsOf via partsOf']);

test('no module calls an imported function while it is being evaluated', () => {
  const problems = [];
  for (const f of SIM_FILES) {
    const ims = importsOf(f);
    const names = new Set(ims.flatMap((im) => [...im.names]));
    const namespaces = new Set(ims.flatMap((im) => [...im.namespaces]));
    for (const name of evalTimeCalls(lex(readFileSync(f, 'utf8')).bare, names, namespaces)) {
      if (!EVAL_CALL_OK.has(`${basename(f)}:${name}`)) problems.push(`${rel(f)} calls ${name}() at load`);
    }
  }
  assert.deepEqual(problems, []);
});

test('the evaluation-time scan tells top-level calls from calls inside functions', () => {
  const src = [
    "import { a, b, c, d, e, f, g, h } from './x.js';",
    'const x = a(1);',
    'export const y = (q) => b(q), z = 2;',
    'export function k(p = c()) { return d(p); }',
    'const o = { m() { return e(); }, n: (v) => f(v), s: `t${g()}u` };',
    'if (x) { h(); }',
    "const r = /a(b)/g; const str = 'h()';",
  ].join('\n');
  const found = evalTimeCalls(lex(src).bare, new Set(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']));
  assert.deepEqual(found.sort(), ['a', 'g', 'h']);
});

test('the evaluation-time scan sees IIFEs, load-time callbacks and local functions called at load', () => {
  const src = [
    "import { p1, p2, p3, p4, p5, p6, p7, p8, m } from './x.js';",
    '(() => { p1(); })();',
    '(function () { p2(); }());',
    'const arr = [1, 2].map((v) => p3(v));',
    'function local() { return helper(); }',
    'const helper = () => p4();',
    'const v = local();',
    'const lazy = () => p5();',
    'const o2 = { q: () => p6(), m() { return p7(); } };',
    'export function later() { return [1].map((w) => p8(w)); }',
  ].join('\n');
  const found = evalTimeCalls(lex(src).bare, new Set(['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8', 'm']));
  assert.deepEqual(found.sort(), ['p1', 'p2', 'p3', 'p4 via local'].sort());
});

test('every sim module loads on its own (no cycle needs a particular import order)', () => {
  const problems = [];
  for (const f of SIM_FILES) {
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(pathToFileURL(f).href)});`], { encoding: 'utf8' });
    if (r.status !== 0) problems.push(`${rel(f)}: ${(r.stderr || '').trim().split('\n').slice(0, 6).join(' | ')}`);
  }
  assert.deepEqual(problems, []);
});

// ---------------------------------------------------------------- 3. tests never reach presentation code

test('no test reaches src/render, src/ui, src/audio or three.js', () => {
  const entries = [...walkDir(join(ROOT, 'tests'), ['.mjs', '.js'])].filter((f) => !f.includes(`${join('tests', 'smoke')}`));
  const seen = new Set(), problems = [];
  const banned = (f) => /\/src\/(render|ui|audio)(\/|\.js$)/.test(f) || f.includes('/vendor/');
  const go = (f, from) => {
    if (seen.has(f)) return;
    seen.add(f);
    if (banned(f)) { problems.push(`${rel(from)} -> ${rel(f)}`); return; }
    if (!existsSync(f)) return;
    for (const im of importsOf(f)) { const t = target(f, im.spec); if (t) go(t, f); }
  };
  for (const e of entries) go(e, e);
  assert.deepEqual(problems, []);
});

// ---------------------------------------------------------------- 4. the export contract (90 §2, §4)

const CONTRACT = {
  'game.js': 'DT newWorld newGame loadGame simStep canStep',
  'util.js': 'TAU clamp lerp angDiff dist makeRng localToWorld lvl',
  'core.js': 'DT emit say floatText hostile canAffect isThreat arcOf stationOf stationOff radarPips K heft shipById anchorPos',
  'data.js': 'FACTIONS WAR_FACTIONS FACTION_IDS PLANETS SUN WORLD_R BELT PLANET_G PLANET_SPEED SOI_MULT POWER TUNE ROLES STATION_IDS LINES SUB_CYCLE',
  'anchors.js': 'ANCHORS stationsOf',
  'hulldata.js': 'HULLS CLASS partsOf defaultPower',
  'fleetdata.js': 'ARCH FLEET LEVEL FLEET_TECH THREAT fleetTech',
  'techdata.js': 'TECH TECH_GRID techMk TECH_PRICE CLASS_PRICE ORDNANCE techPrice ordnanceCap FOCUS_SHARE COMBAT_LINES',
  'world.js': 'createWorld stepWorld updateBodies bodyPosAt bodyVel planetById gravityAt predictPath clearTransients addToWorld removeShip',
  'ships.js': 'makeShip refreshStats resetPower readyAll updateShip gunsRegen gunsDmgMul thrustMul topSpeed shieldPowerMul shieldRegenRate shieldDelayFor radarRange lockRange warpRate maneuverRate gadgetRate pathSeconds hullRepairRate hullPerRation',
  'damage.js': 'damageShip killShip wearStation stationsTick shieldTick fillShields dropShields knockOut applyStatus statusTick clearStatuses addKick runYield isBump',
  'weapons.js': 'fireGun gunReach gunLeadSpeed updateShots updateBubbles beamRec rayCircle',
  'heavies.js': 'fireHeavy updateRockets updateTorps updateKegs updateFlames addMine strikeEntry popRocket wellPull removeMissionMines',
  'gadgets.js': 'techPassives useGadget useManeuver gadgetTick blinkDest updatePuffs updateClouds updateDecoys hiddenInSmoke',
  'collide.js': 'collideShips collideBodies pushOutOfBodies',
  'enemies.js': 'spawnShip spawnGroup buildSquad squadThreat',
  'ai.js': 'updateAI setMode startTelegraph tokenFree takeToken releaseToken initFlagship',
  'crew.js': 'blankControls applyCrew adjustPower pushPower powerDonor shrinkPower engRows repairPicks autoRepairTarget setFocus burnCell SUB_LABEL',
  'bots.js': 'SKILLS makeBot botControls',
  'botmission.js': 'missionBehaviour',
  'autopilot.js': 'makeAutopilot autopilotStep shopAt',
  'scenarios.js': 'buildScenario LOADOUT applyLoadout',
  'missions.js': 'offersFor acceptMission abandonMission updateMission missionHint missionPoint missionOnHail missionOnRespawn missionWarpBlock missionBusy missionIntel storyInit stripMission reviveMission effectiveLevel',
  'spawns.js': 'resolveVars missionAnchor safeOffset spawnSpecs placeStructures fillTokens',
  'objectives.js': 'OBJECTIVES BONUSES',
  'complications.js': 'COMPS stealthTick raiseAlarm noiseOf',
  'hint.js': 'buildHint',
  'props.js': 'addProp updateProps removeMissionProps',
  'missiondata.js': 'MT SQUADS picket MISSIONS HELLO FAIL_LINES EASE_LINES OBJ_TIPS',
  'mtemplates.js': 'TEMPLATES',
  'mstory.js': 'STORY',
  'campaign.js': 'newCampaign startCampaign updateCampaign missionLevel tierOf addRep setRep rivalsOf storyEnemy storyOpen storyNeed storyReady boardRules settleMission dropMission pledge win applyCrewPerks allegianceView makePlayerShip parkInOrbit priceAt refitRate rationCap cellCap hail canHail warpBlocked warpTo towDestination swapNudgeSeen',
  'campdata.js': 'TIERS REP PRICE_TIER STORE TOW REFIT STORY_GAP TIP ORIGINS PLANET_INFO NPC_NAMES PIRATE_NAMES CARGO ENC_SQUADS PATROL_ROWS',
  'camptext.js': 'COUNTER',
  'tips.js': 'tip tipPaced tipsTick nudgeSwap tipsNote',
  'dialogs.js': 'choose walk hubNode opt boardNode briefNode abandonConfirmNode storesNode serviceNode allegianceNode chatNode fineNode pledgeNode victoryNode welcomeNode',
  'shopnodes.js': 'techNode techConfirmNode yardNode yardConfirmNode refitNode refitConfirmNode techCell',
  'encounters.js': 'startEncounter encounterKinds',
  'save.js': 'serialize deserialize sanitize migrateV1',
};

test('every sim file of 90 1.2 exists and exports its section 4 names', async () => {
  const missing = [];
  for (const [file, names] of Object.entries(CONTRACT)) {
    const p = join(SIM, file);
    if (!existsSync(p)) { missing.push(`${file} (no file)`); continue; }
    const mod = await import(pathToFileURL(p).href);
    for (const n of names.split(' ')) if (!(n in mod) || mod[n] === undefined) missing.push(`${file}: ${n}`);
  }
  assert.deepEqual(missing, []);
});

// ---------------------------------------------------------------- 4b. static data (90 §2, 2.3)

const V2_DATA = ['hulldata.js', 'fleetdata.js', 'techdata.js', 'campdata.js', 'missiondata.js', 'mtemplates.js', 'mstory.js', 'camptext.js'];

test('every table the v2 data files export is frozen (90 §2)', async () => {
  const loose = [];
  for (const file of V2_DATA) {
    const mod = await import(pathToFileURL(join(SIM, file)).href);
    for (const [k, v] of Object.entries(mod)) if (v && typeof v === 'object' && !Object.isFrozen(v)) loose.push(`${file}: ${k}`);
  }
  assert.deepEqual(loose, []);
});

test('every HULLS record carries its derived parts, read-only and shared with partsOf (90 2.3, 20 1.5)', async () => {
  const { HULLS, partsOf } = await import(pathToFileURL(join(SIM, 'hulldata.js')).href);
  const { STATION_IDS } = await import(pathToFileURL(join(SIM, 'data.js')).href);
  for (const h of Object.values(HULLS)) {
    assert.ok(Object.isFrozen(h), `${h.id} frozen`);
    assert.equal(h.gunMounts.length, h.K, `${h.id}: one gun mount per barrel`);
    assert.deepEqual(h.stations.map((s) => s.id).sort(), [...STATION_IDS].sort(), h.id);
    assert.ok(h.heavyMount && h.sternMount, h.id);
    assert.equal(!!h.fanMounts, h.fan, h.id);
    const p = partsOf(h.id, h.radius);
    assert.equal(h.stations, p.stations, `${h.id}: the cached parts`);
    for (const v of [p, p.stations, ...p.stations, p.gunMounts, ...p.gunMounts, p.heavyMount, p.sternMount]) assert.ok(Object.isFrozen(v), h.id);
  }
  assert.throws(() => { HULLS.men2.stations[0].lx = 1; }, TypeError);
});

// ---------------------------------------------------------------- 4c. the CLI harnesses know when they are the main script

test('no test harness compares import.meta.url with a hand-built file URL', () => {
  const FRAGILE = /import\.meta\.url\s*===?\s*`file:\/\//;
  const bad = walkDir(join(ROOT, 'tests'), ['.mjs', '.js']).filter((f) => !f.includes(`${join('smoke', 'out')}`) && FRAGILE.test(lex(readFileSync(f, 'utf8')).code));
  assert.deepEqual(bad.map(rel), [], 'use isMain(import.meta.url) from tests/lib/cli.mjs');
});

test('a harness started through a symlinked path with a space in it still runs its CLI', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'gc-arch-'));
  const link = join(tmp, 'the repo');
  symlinkSync(ROOT, link, 'dir');
  try {
    const r = spawnSync(process.execPath, [join(link, 'tests', 'missions.mjs'), '--quick'], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^missions\b/m);
  } finally {
    unlinkSync(link);
    rmdirSync(tmp);
  }
});

// ---------------------------------------------------------------- 5. the browser's sim imports resolve

test('every name the browser code imports from src/sim exists', async () => {
  const files = walkDir(join(ROOT, 'src'), ['.js']).filter((f) => !f.startsWith(SIM + '/'));
  const missing = [];
  for (const f of files) {
    for (const im of importsOf(f)) {
      const t = target(f, im.spec);
      if (!t || !t.startsWith(SIM + '/')) continue;
      if (!existsSync(t)) { missing.push(`${rel(f)}: ${im.spec} (no file)`); continue; }
      const mod = await import(pathToFileURL(t).href);
      for (const n of im.imported) if (!(n in mod)) missing.push(`${rel(f)}: ${n} from ${im.spec}`);
    }
  }
  assert.deepEqual(missing, []);
});
