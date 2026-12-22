// Bindings (70-ux 1.1 to 1.6): every device x station combination in one data table, BINDINGS[deviceType][combo].
// crewControls (input.js), the dock chips, the chips in messages and coach cards, the role cards and the pause
// screen's "How to play" card are all generated from it, so the words on screen can never drift from what the
// buttons do. Pure data and pure lookups: no DOM at import (90 1.1 rule 6), no three.js, no imports at all.
// Every table is frozen and built once at load, so the lookups below allocate nothing (hintList excepted).
//
// NAMES
//   Device types 'pad' | 'kb1' (WASD + mouse) | 'kb2' (arrow keys). A device object ({ type }) works anywhere a type does.
//   Combos (70 1.1): 'captain' (helm+weapons+eng), 'pilotGunner' (helm+weapons), 'helm', 'weapons', 'eng', 'helmEng',
//     'weaponsEng'. comboOf(roles) maps a seat's roles to one; every lookup takes a roles array or a combo id.
//   Physical inputs use input.js's names: pad buttons a b x y lb rb lt rt back start ls rs up down left right and the
//     sticks 'lstick' 'rstick' ('lstick.up' etc. for one stick direction in menus); keyboards KeyboardEvent.code
//     ('KeyW', 'Space', 'ShiftLeft', 'Digit1', ...) and the mouse as 'Mouse0' (click), 'Mouse2' (right click),
//     'MouseMove' (the pointer, for aim).
//   Verbs: fly thrust brake maneuver warp hail | aim fire heavy sub | power (row cursor) push (direct +1 keys)
//     pick (repair target on the cursor) repair focusAft focusFore focusCycle gadget cell | pause crew (swap stations).
//
// TWO VIEWS. The classic tables are what they always were. 3D mode has its own set, made from the same rows: the helm
//   turns left and right and pushes up to go ('lstick.x', 'lstick.up', 'lstick.down' name the two axes of one stick), the
//   gunner turns the sight, and `sub` means "change sight" (its chip shows once a heavy weapon is fitted). One switch,
//   setControlView, moves every lookup below to the other set, so controls, chips, hints and cards change together.
//   Whoever keeps a lookup (chipLookup) builds a new one after the switch.
//
// EXPORTS
//   DEVICES, COMBOS, COMBO_ROLES, COMBO_NAME, ROLES, SYSTEMS, VERBS (verb -> { role, out, how, tech }), TOKENS, HOLD
//   comboOf(roles) -> combo | 'none';  devType(dev) -> 'pad' | 'kb1' | 'kb2'
//   BINDINGS[dev][combo] = { dev, combo, name, roles, smart, dedicated, all: [binding], verbs: { verb: binding },
//                            list: [template hint item], unused: [input] }
//     binding = { verb, role, out, how, in: [input], chips: [label], word, ring, hold, list, dock, share, global, push, tech }
//       out    the control-struct field it drives ('helm.stick', 'weapons.fire', 'eng.cursor', 'act.warp', ...); two
//              bindings on one input conflict unless their out matches or one declares `share` (one gesture, two
//              effects by design: the L-stick pushed far thrusts, kb2's guns follow the arrows)
//       how    'axis' | 'held' | 'press' | 'hold' (a 0.5 s one-button hold) | 'cursor' | 'row' (a cursor row)
//       in     every input that triggers it; chips: the labels printed for it (the first is the main one)
//       ring   drawn as a hold chip (repair, energy cell); hold: seconds before it fires (cell 0.5, else 0)
//       list / dock   shown in the hint list / on the dock panel; share: the verb whose input it rides
//       global owned by no device (Esc, P, Tab); push: SYSTEMS in the order of `in` (direct power keys)
//       tech   'drive' | 'heavy' | 'defense': reserved, but its chip shows only when that line is fitted (1.1 rule 4)
//     view 'classic' | '3d'; free: 3D only, the seat steers and aims with the same keys, so the sim finds the target
//   BINDINGS_3D                the same shape for 3D mode
//   setControlView(view), controlView()   which set the lookups read: 'classic' (at load) or '3d'
//   bindingsFor(dev, roles, view = controlView()) -> the table or null;  bindingOf(dev, roles, verb) -> binding or null
//   inputsFor(dev, roles, verb) -> [input] (empty when unbound): what input.js reads for that verb
//   hintList(dev, roles, { tech, solo, names }) -> [{ key, verbs, role, chips, word, ring }] (70 1.6, in order). Items in
//     the spec's [ ] need that tech line fitted (tech = ship.tech; true shows every one); {maneuver} {heavy} {gadget}
//     become the item's lower-case name (HINT_NAME, or names(id, line)); solo: the last item says "add a player".
//   hintText(items) -> '`L-stick` fly · `RT` fire · ...';  templateText(dev, roles) -> the 70 1.6 line, [ ] and tokens kept
//   roleHints(dev, roles, role, opts, n = 3) -> the first n hint items of one station (role cards, 2.7)
//   panelChips(dev, roles) -> { helm, weapons, eng } chip sets for the dock (dock.js DOCK_CHIPS shape); null where the
//     seat does not hold that station
//   tokenChips(dev, roles, token) -> [label] | null: the chip for a verb token of 70 3.11 ({hail} ... {cell}, {crew})
//   chipLookup(crew, devs) -> (token) => [label] | null for the whole crew: the device of whichever seat holds that
//     token's station (crew = seats.js model, devs[i] = device of seat i). '{crew}' and 'pause' give one chip per
//     device type aboard. Build a new one after every swap (hud.js fr.chips)
//   MENU_VERBS, MENU[dev | 'global'][verb] -> [input], MENU_CHIPS[dev | 'global'][verb | 'nav'] -> label,
//     menuChip(dev, verb) -> the device's chip, else the global key's (70 1.5)
//   GLOBAL_KEYS, KB1_BORROW (kb1's extras while no kb2 player has joined, 70 1.2), JOIN (2.4), SWAP_CHIP, PAUSE_CHIP,
//     DEVICE_LABEL, deviceLabel(dev), KEYSETS (70 1.3.3's physical key sets), HINT_NAME
//   chipLabel(dev, input) -> label;  chipInputs(dev, label) -> [input] (group labels: D-pad, Stick, WASD, Arrows, 1-4, 7-0)
//   bindingProblems() -> [string]: the 70 11.2 table test (empty = pass): required verbs, conflicts, global keys, chips
//     that match their inputs, kb1 / kb2 disjoint, the menu table. tableProblems(t) runs the per-table part on any
//     table of the BINDINGS shape (tests feed it a broken copy to prove it bites)
//
// Choices the contract left open: role cards take the first three items of that station from the hint list; {power}
// is the direct-keys chip on keyboards and the cursor chip on pads (3.11); {thrust} for a pilot who also aims on a
// pad is the L-stick (push far), on kb2 the arrows; the pause chip is Esc on both keyboards (the rail, 3.3).

export const DEVICES = Object.freeze(['pad', 'kb1', 'kb2']);
export const ROLES = Object.freeze(['helm', 'weapons', 'eng']);
export const SYSTEMS = Object.freeze(['guns', 'engines', 'shields', 'radar']);
export const COMBOS = Object.freeze(['captain', 'pilotGunner', 'helm', 'weapons', 'eng', 'helmEng', 'weaponsEng']);
const fz = (a) => Object.freeze(a);
export const COMBO_ROLES = Object.freeze({
  captain: fz(['helm', 'weapons', 'eng']), pilotGunner: fz(['helm', 'weapons']), helm: fz(['helm']), weapons: fz(['weapons']),
  eng: fz(['eng']), helmEng: fz(['helm', 'eng']), weaponsEng: fz(['weapons', 'eng']),
});
export const COMBO_NAME = Object.freeze({
  captain: 'CAPTAIN', pilotGunner: 'PILOT + GUNNER', helm: 'HELM', weapons: 'WEAPONS', eng: 'ENGINEERING',
  helmEng: 'HELM + ENG', weaponsEng: 'WEAPONS + ENG',
});
// Seconds: one-button energy cell, trigger safety (70 1.4), leave the crew, a back tap (2.4).
export const HOLD = Object.freeze({ cell: 0.5, safety: 0.6, leave: 1.0, backTap: 0.35 });

export function comboOf(roles) {
  if (typeof roles === 'string') return COMBO_ROLES[roles] ? roles : 'none';
  if (!roles) return 'none';
  const h = roles.includes('helm'), w = roles.includes('weapons'), e = roles.includes('eng');
  return h && w && e ? 'captain' : h && w ? 'pilotGunner' : h && e ? 'helmEng' : w && e ? 'weaponsEng' : h ? 'helm' : w ? 'weapons' : e ? 'eng' : 'none';
}
export const devType = (d) => {
  const t = typeof d === 'string' ? d : d && d.type;
  return t === 'kb1' || t === 'kb2' ? t : 'pad';
};

// ------------------------------------------------------------------ verbs

const V = (role, out, how, tech = null) => Object.freeze({ role, out, how, tech });
export const VERBS = Object.freeze({
  fly: V('helm', 'helm.stick', 'axis'), thrust: V('helm', 'helm.boost', 'held'), brake: V('helm', 'helm.brake', 'held'),
  maneuver: V('helm', 'helm.maneuver', 'press', 'drive'), warp: V('helm', 'act.warp', 'press'), hail: V('helm', 'act.hail', 'press'),
  aim: V('weapons', 'weapons.aim', 'axis'), fire: V('weapons', 'weapons.fire', 'held'),
  heavy: V('weapons', 'weapons.heavy', 'press', 'heavy'), sub: V('weapons', 'weapons.sub', 'press'),
  power: V('eng', 'eng.cursor', 'cursor'), push: V('eng', 'eng.push', 'press'), pick: V('eng', 'eng.cursor', 'cursor'),
  repair: V('eng', 'eng.repair', 'held'), focusAft: V('eng', 'eng.focusStep-', 'press'), focusFore: V('eng', 'eng.focusStep+', 'press'),
  focusCycle: V('eng', 'eng.focusCycle', 'press'), gadget: V('eng', 'eng.gadget', 'press', 'defense'), cell: V('eng', 'eng.cell', 'hold'),
  pause: V(null, 'act.pause', 'press'), crew: V(null, 'act.crew', 'press'),
});
// The verb tokens of 70 3.11 (plus pause) and the station each one belongs to.
export const TOKENS = Object.freeze(['hail', 'thrust', 'brake', 'maneuver', 'warp', 'fire', 'heavy', 'sub', 'power', 'repair',
  'focusFore', 'focusAft', 'gadget', 'cell', 'crew', 'pause']);
const TOKEN_ROLE = { hail: 'helm', thrust: 'helm', brake: 'helm', maneuver: 'helm', warp: 'helm', fire: 'weapons', heavy: 'weapons',
  sub: 'weapons', power: 'eng', repair: 'eng', focusFore: 'eng', focusAft: 'eng', gadget: 'eng', cell: 'eng', crew: null, pause: null };

// The fitted item's word in hint lists (70 1.6), by tech id.
export const HINT_NAME = Object.freeze({
  blink: 'blink', springy: 'boing', ram: 'ramming speed', boosters: 'afterburn',
  singularity: 'torpedo', swarm: 'swarm', dragonfire: 'dragonfire', kegs: 'kegs',
  aegis: 'overcharge', nanostitch: 'patch-up', plate: 'brace', smoke: 'smoke',
});
const TOKEN_LINE = { maneuver: 'drive', heavy: 'heavy', gadget: 'defense' };

// ------------------------------------------------------------------ physical inputs and chip labels

const DPAD = ['up', 'down', 'left', 'right'];
const WASD = ['KeyW', 'KeyA', 'KeyS', 'KeyD'];
const ARROWS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
const K1234 = ['Digit1', 'Digit2', 'Digit3', 'Digit4'];
const K7890 = ['Digit7', 'Digit8', 'Digit9', 'Digit0'];
export const GLOBAL_KEYS = Object.freeze(['Escape', 'KeyP', 'Tab']);
const GLOBAL = new Set(GLOBAL_KEYS);
// 70 1.3.3's physical key sets: kb1 and kb2 never share one (the mouse rides on kb1).
export const KEYSETS = Object.freeze({
  kb1: fz([...WASD, 'KeyQ', 'KeyE', 'KeyR', 'KeyT', 'KeyF', 'KeyG', 'KeyZ', 'KeyX', 'KeyC', 'KeyV', ...K1234, 'Space', 'ShiftLeft',
    'Mouse0', 'Mouse2', 'MouseMove']),
  kb2: fz([...ARROWS, 'Enter', 'ShiftRight', 'Slash', 'Comma', 'Period', 'KeyM', 'KeyH', 'KeyK', 'KeyL', 'Semicolon', 'Quote', 'KeyO',
    ...K7890, 'Backspace', 'Backslash', 'BracketLeft', 'BracketRight']),
  pad: fz(['a', 'b', 'x', 'y', 'lb', 'rb', 'lt', 'rt', 'back', 'start', 'ls', 'rs', ...DPAD, 'lstick', 'rstick']),
});

const PAD_LABEL = { a: 'A', b: 'B', x: 'X', y: 'Y', lb: 'LB', rb: 'RB', lt: 'LT', rt: 'RT', back: 'Back', start: 'Start', ls: 'L3', rs: 'R3',
  up: 'D-pad', down: 'D-pad', left: 'D-pad', right: 'D-pad', lstick: 'L-stick', rstick: 'R-stick' };
const KEY_LABEL = { Space: 'Space', ShiftLeft: 'Shift', ShiftRight: 'R-Shift', Enter: 'Enter', Backspace: 'Bksp', Escape: 'Esc', Tab: 'Tab',
  Backslash: '\\', Slash: '/', Comma: ',', Period: '.', Semicolon: ';', Quote: "'", BracketLeft: '[', BracketRight: ']',
  Mouse0: 'Click', Mouse2: 'R-click', MouseMove: 'Mouse', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right' };
const GROUPS = { pad: { 'D-pad': DPAD, Stick: ['lstick', 'rstick'] }, kb1: { WASD, '1-4': K1234, 'A D': ['KeyA', 'KeyD'] },
  kb2: { Arrows: ARROWS, '7-0': K7890, '\u2190 \u2192': ['ArrowLeft', 'ArrowRight'], '\u2191': ['ArrowUp'], '\u2193': ['ArrowDown'] } };
const baseOf = (i) => { const k = i.indexOf('.'); return k < 0 ? i : i.slice(0, k); }; // 'lstick.up' is the L-stick

export function chipLabel(dev, input) {
  const t = devType(dev), s = String(input).split('.')[0];
  if (t === 'pad') return PAD_LABEL[s] || s;
  if (KEY_LABEL[s]) return KEY_LABEL[s];
  if (s.startsWith('Key')) return s.slice(3);
  if (s.startsWith('Digit')) return s.slice(5);
  return s;
}
export function chipInputs(dev, label) {
  const t = devType(dev), g = GROUPS[t][label];
  if (g) return g;
  const out = [];
  for (const k of KEYSETS[t]) if (chipLabel(t, k) === label) out.push(k);
  for (const k of GLOBAL_KEYS) if (t !== 'pad' && chipLabel(t, k) === label) out.push(k);
  return out;
}

// ------------------------------------------------------------------ the tables (70 1.3)

function B(verb, inp, chips, word, o = {}) {
  const v = VERBS[verb];
  return Object.freeze({
    verb, role: v.role, out: o.out || v.out, how: o.how || v.how,
    in: fz(inp.slice()), chips: fz(chips.slice()), word,
    ring: !!o.ring, hold: o.hold || 0, list: o.list !== false, dock: o.dock !== false,
    share: o.share || null, global: !!o.global, push: o.push ? fz(o.push.slice()) : null,
    listChips: o.listChips ? fz(o.listChips.slice()) : null, tech: o.tech || v.tech,
  });
}
const CELL = { ring: true, hold: HOLD.cell };

// 1.3.1 Gamepad. Helm and weapons verbs sit on the same buttons in every combination; engineering is dedicated
// (engineering only) or shared (engineering plus anything else).
function padTable(H, W, E) {
  const L = [], ded = E && !H && !W, alone = W && !H && !E;
  if (H) {
    L.push(B('fly', ['lstick'], ['L-stick'], W ? 'fly' : 'steer'));
    L.push(W ? B('thrust', ['lstick'], ['L-stick'], 'push far: thrust', { out: 'helm.stick', share: 'fly', list: false })
      : B('thrust', ['rt'], ['RT'], 'thrust'));   // RT, or push the L-stick past halfway (the sim's stick rule)
    L.push(B('brake', ['lt'], ['LT'], 'brake'));
    L.push(B('maneuver', ['lb'], ['LB'], '{maneuver}'));
    L.push(B('warp', ['y'], ['Y'], 'warp map'));
    L.push(B('hail', ['a'], ['A'], 'hail'));
  }
  if (W) {
    L.push(H ? B('aim', ['rstick'], ['R-stick'], 'aim') : B('aim', ['lstick', 'rstick'], ['Stick'], 'aim'));   // either stick, the one pushed further
    L.push(B('fire', alone ? ['rt', 'lt', 'a'] : ['rt'], ['RT'], 'fire'));
    L.push(B('heavy', alone ? ['rb', 'b'] : ['rb'], ['RB'], '{heavy}'));
    L.push(B('sub', ['x'], ['X'], 'target part'));
  }
  if (ded) {
    L.push(B('power', ['lstick', ...DPAD], ['L-stick'], 'pick + power', { listChips: ['Stick'] }));
    L.push(B('pick', ['lstick', 'left', 'right'], [], 'repair pick', { list: false, dock: false }));
    L.push(B('repair', ['a', 'rt'], ['A'], 'hold: repair', { ring: true }));
    L.push(B('focusAft', ['lb'], ['LB'], 'shields aft'));
    L.push(B('focusFore', ['rb'], ['RB'], 'shields fore'));
    L.push(B('gadget', ['x'], ['X'], '{gadget}'));
    L.push(B('cell', ['y'], ['Y'], 'hold: energy cell', CELL));
  } else if (E) {
    L.push(B('power', DPAD, ['D-pad'], 'power'));
    L.push(B('repair', ['b'], ['B'], 'hold: repair', { ring: true }));
    L.push(B('focusCycle', ['rs'], ['R3'], 'shields fore/aft'));
    L.push(B('gadget', ['ls'], ['L3'], '{gadget}'));
    L.push(B('cell', DPAD, ['D-pad'], 'to CELL, then right: energy cell', { out: 'eng.cursor', how: 'row' }));
  }
  L.push(B('pause', ['start'], ['Start'], 'pause', { list: false }));
  L.push(B('crew', ['back'], ['Back'], 'swap stations'));
  return L;
}

// 1.3.2 Keyboard 1 (WASD + mouse). Space means thrust with helm, else fire with weapons, else repair.
function kb1Table(H, W, E) {
  const L = [], ded = E && !H && !W;
  if (H) {
    L.push(B('fly', WASD, ['WASD'], 'fly'));
    L.push(B('thrust', ['Space'], ['Space'], 'thrust', { list: !W }));
    L.push(B('brake', ['ShiftLeft'], ['Shift'], 'brake'));
    L.push(B('maneuver', ['KeyQ'], ['Q'], '{maneuver}'));
    L.push(B('warp', ['KeyT'], ['T'], 'warp map'));
    L.push(B('hail', ['KeyF'], ['F'], 'hail'));
  }
  if (W) {
    L.push(B('aim', H ? ['MouseMove'] : ['MouseMove', ...WASD], ['Mouse'], 'aim'));   // W A S D aim while held, without helm
    L.push(B('fire', H ? ['Mouse0'] : ['Mouse0', 'Space'], ['Click'], 'fire'));
    L.push(B('heavy', ['Mouse2', 'KeyE'], ['R-click'], '{heavy}'));   // E: right click is awkward on a trackpad
    L.push(B('sub', ['KeyR'], ['R'], 'target part'));
  }
  if (E) {
    if (ded) L.push(B('power', WASD, ['WASD'], 'pick + power'));
    L.push(B('push', K1234, ['1-4'], 'power', { list: !ded, push: SYSTEMS }));
    if (ded) L.push(B('pick', ['KeyA', 'KeyD'], [], 'repair pick', { list: false, dock: false }));
    L.push(ded ? B('repair', ['Space', 'KeyZ'], ['Space'], 'hold: repair', { ring: true }) : B('repair', ['KeyZ'], ['Z'], 'hold: repair', { ring: true }));
    L.push(B('focusAft', ['KeyX'], ['X'], 'shields aft'));
    L.push(B('focusFore', ['KeyC'], ['C'], 'shields fore'));
    L.push(B('gadget', ['KeyV'], ['V'], '{gadget}'));
    L.push(B('cell', ['KeyG'], ['G'], 'hold: energy cell', CELL));
  }
  L.push(B('pause', ['Escape', 'KeyP'], ['Esc'], 'pause', { global: true, list: false }));
  L.push(B('crew', ['Tab'], ['Tab'], 'swap stations', { global: true }));
  return L;
}

// 1.3.3 Keyboard 2 (arrow keys). Enter means fire with weapons, else thrust with helm, else repair.
function kb2Table(H, W, E) {
  const L = [], ded = E && !H && !W;
  if (H) {
    L.push(B('fly', ARROWS, ['Arrows'], W ? 'fly + aim' : 'fly'));
    L.push(W ? B('thrust', ARROWS, ['Arrows'], 'thrust', { out: 'helm.stick', share: 'fly', list: false, dock: false })   // the arrows thrust
      : B('thrust', ['Enter'], ['Enter'], 'thrust'));
    L.push(B('brake', ['Slash'], ['/'], 'brake'));
    L.push(B('maneuver', ['ShiftRight'], ['R-Shift'], '{maneuver}'));
    L.push(B('warp', ['KeyM'], ['M'], 'warp map'));
    L.push(B('hail', ['KeyH'], ['H'], 'hail'));
  }
  if (W) {
    L.push(H ? B('aim', ARROWS, ['Arrows'], 'aim', { share: 'fly', list: false, dock: false })   // the guns follow the arrows
      : B('aim', ARROWS, ['Arrows'], 'aim'));
    L.push(B('fire', ['Enter'], ['Enter'], 'fire'));
    L.push(B('heavy', ['Comma'], [','], '{heavy}'));
    L.push(B('sub', ['Period'], ['.'], 'target part'));
  }
  if (E) {
    if (ded) L.push(B('power', ARROWS, ['Arrows'], 'pick + power'));
    L.push(B('push', K7890, ['7-0'], 'power', { list: !ded, push: SYSTEMS }));
    if (ded) L.push(B('pick', ['ArrowLeft', 'ArrowRight'], [], 'repair pick', { list: false, dock: false }));
    L.push(ded ? B('repair', ['Enter', 'KeyK'], ['Enter'], 'hold: repair', { ring: true }) : B('repair', ['KeyK'], ['K'], 'hold: repair', { ring: true }));
    L.push(B('focusAft', ['Semicolon'], [';'], 'shields aft'));
    L.push(B('focusFore', ['Quote'], ["'"], 'shields fore'));
    L.push(B('gadget', ['KeyL'], ['L'], '{gadget}'));
    L.push(B('cell', ['KeyO'], ['O'], 'hold: energy cell', CELL));
  }
  L.push(B('pause', ['Escape', 'KeyP'], ['Esc'], 'pause', { global: true, list: false }));
  L.push(B('crew', ['Backslash'], ['\\'], 'swap stations'));   // Tab (global) works too
  return L;
}

// 3D mode. Engineering and the screens keep their rows; the cockpit and the gun sight get new ones. The stick or the
// keys turn the ship left and right (never "fly toward the top of the screen"), up is go and down is slow; the thrust and
// brake buttons still work. What the gunner's input means as an angle is fpview.js's business.
const LOOK = { out: 'weapons.look' }, TURN = { out: 'helm.turn' }, SIGHT = { tech: 'heavy' };
const ROWS_3D = {
  pad: (H, W) => ({
    fly: B('fly', ['lstick.x'], ['L-stick'], 'turn', TURN),
    thrust: W ? B('thrust', ['lstick.up'], ['L-stick'], 'up: thrust') : B('thrust', ['rt', 'lstick.up'], ['RT'], 'thrust'),
    brake: B('brake', ['lt', 'lstick.down'], ['LT'], 'brake'),
    aim: H ? B('aim', ['rstick'], ['R-stick'], 'aim', LOOK) : B('aim', ['lstick', 'rstick'], ['Stick'], 'aim', LOOK),
    sub: B('sub', ['x'], ['X'], 'change sight', SIGHT),
  }),
  kb1: (H) => ({
    fly: B('fly', ['KeyA', 'KeyD'], ['A D'], 'turn', TURN),
    thrust: B('thrust', ['KeyW', 'Space'], ['W'], 'thrust'),
    brake: B('brake', ['KeyS', 'ShiftLeft'], ['S'], 'brake'),
    aim: B('aim', H ? ['MouseMove'] : ['MouseMove', ...WASD], ['Mouse'], 'aim', LOOK), // the pointer is the crosshair; W A S D turn the view
    sub: B('sub', ['KeyR'], ['R'], 'change sight', SIGHT),
  }),
  kb2: (H, W) => ({
    fly: B('fly', ['ArrowLeft', 'ArrowRight'], ['\u2190 \u2192'], W ? 'turn + aim' : 'turn', TURN),
    thrust: B('thrust', W ? ['ArrowUp'] : ['ArrowUp', 'Enter'], ['\u2191'], 'thrust'),
    brake: B('brake', ['ArrowDown', 'Slash'], ['\u2193'], 'brake'),
    aim: H ? B('aim', ['ArrowLeft', 'ArrowRight'], ['\u2190 \u2192'], 'aim', { ...LOOK, share: 'fly', list: false, dock: false }) // the guns follow the nose
      : B('aim', ARROWS, ['Arrows'], 'aim', LOOK),
    sub: B('sub', ['Period'], ['.'], 'change sight', SIGHT),
  }),
};

// Hint-list order (70 1.6); 'focus' is the aft/fore pair or the cycle button. In 3D "change sight" comes before the heavy.
const LIST_ORDER = ['fly', 'aim', 'thrust', 'fire', 'brake', 'maneuver', 'heavy', 'sub', 'warp', 'hail', 'power', 'push', 'repair',
  'focus', 'gadget', 'cell', 'crew'];
const LIST_ORDER_3D = ['fly', 'thrust', 'aim', 'fire', 'brake', 'maneuver', 'sub', 'heavy', ...LIST_ORDER.slice(8)];

function listOf(verbs, order) {
  const out = [];
  for (const k of order) {
    if (k === 'focus') {
      const a = verbs.focusAft, f = verbs.focusFore, c = verbs.focusCycle;
      if (a && f) out.push(fz({ key: 'focus', verbs: fz(['focusAft', 'focusFore']), role: 'eng', chips: fz([a.chips[0], f.chips[0]]), word: 'shields aft/fore', ring: false, tech: null }));
      else if (c) out.push(fz({ key: 'focus', verbs: fz(['focusCycle']), role: 'eng', chips: c.chips, word: c.word, ring: false, tech: null }));
      continue;
    }
    const b = verbs[k];
    if (b && b.list) out.push(fz({ key: k, verbs: fz([k]), role: b.role, chips: b.listChips || b.chips, word: b.word, ring: b.ring, tech: b.tech }));
  }
  return fz(out);
}

const FLAGS = { captain: [1, 1, 1], pilotGunner: [1, 1, 0], helm: [1, 0, 0], weapons: [0, 1, 0], eng: [0, 0, 1], helmEng: [1, 0, 1], weaponsEng: [0, 1, 1] };
const MAKE = { pad: padTable, kb1: kb1Table, kb2: kb2Table };

function table(dev, combo, view = 'classic') {
  const [H, W, E] = FLAGS[combo].map(Boolean), fp = view === '3d', rows = MAKE[dev](H, W, E), R = fp ? ROWS_3D[dev](H, W) : null;
  const all = fz(fp ? rows.map((b) => R[b.verb] || b) : rows), verbs = {};
  for (const b of all) verbs[b.verb] = b;
  const used = new Set();
  for (const b of all) for (const i of b.in) used.add(baseOf(i));
  const unused = dev === 'pad' ? fz(KEYSETS.pad.filter((i) => !used.has(i))) : fz([]);
  const dedicated = E && !H && !W;
  return fz({ dev, combo, name: COMBO_NAME[combo], roles: COMBO_ROLES[combo], smart: !dedicated, dedicated, all, verbs: fz(verbs),
    list: listOf(verbs, fp ? LIST_ORDER_3D : LIST_ORDER), unused, view, free: fp && dev === 'kb2' && H && W });
}

const allTables = (view) => {
  const o = {};
  for (const d of DEVICES) { o[d] = {}; for (const c of COMBOS) o[d][c] = table(d, c, view); fz(o[d]); }
  return fz(o);
};
export const BINDINGS = allTables('classic');
export const BINDINGS_3D = allTables('3d');
const TABLES = fz({ classic: BINDINGS, '3d': BINDINGS_3D });

// Which set the crew is playing with. main.js moves it when the view changes, before anything is drawn or read.
let VIEW = 'classic';
export function setControlView(view) { VIEW = view === '3d' ? '3d' : 'classic'; return VIEW; }
export const controlView = () => VIEW;

export function bindingsFor(dev, roles, view = VIEW) {
  const c = comboOf(roles);
  return c === 'none' ? null : TABLES[view][devType(dev)][c];
}
export function bindingOf(dev, roles, verb) {
  const t = bindingsFor(dev, roles);
  return (t && t.verbs[verb]) || null;
}
const NONE = fz([]);
export const inputsFor = (dev, roles, verb) => { const b = bindingOf(dev, roles, verb); return b ? b.in : NONE; };

// ------------------------------------------------------------------ hint lists (70 1.6)

const nameOf = (names, id, line) => (names && names(id, line)) || HINT_NAME[id] || String(id).toLowerCase();
const fill = (word, names, tech) => word.replace(/\{(maneuver|heavy|gadget)\}/g, (m, tok) => {
  const line = TOKEN_LINE[tok], it = tech && tech !== true ? tech[line] : null;
  return it ? nameOf(names, it.id, line) : tok;
});
const HCACHE = new Map();

export function hintList(dev, roles, opts = {}) {
  const t = bindingsFor(dev, roles);
  if (!t) return NONE;
  const tech = opts.tech || null, solo = !!opts.solo, names = opts.names || null;
  const key = `${t.view}|${t.dev}|${t.combo}|${solo ? 1 : 0}|${tech === true ? '*' : tech ? ['heavy', 'defense', 'drive'].map((l) => (tech[l] ? tech[l].id : '')).join(',') : ''}`;
  if (!names && HCACHE.has(key)) return HCACHE.get(key);
  const out = [];
  for (const it of t.list) {
    if (it.tech && !(tech === true || (tech && tech[it.tech]))) continue;
    const word = it.key === 'crew' && solo ? 'add a player' : fill(it.word, names, tech);
    out.push(word === it.word ? it : fz({ ...it, word }));
  }
  const res = fz(out);
  if (!names && HCACHE.size < 400) HCACHE.set(key, res);
  return res;
}

export const hintText = (items) => items.map((it) => `${it.chips.map((c) => '`' + c + '`').join(' ')} ${it.word}`).join(' · ');

// The 70 1.6 line exactly as the spec writes it: tech items in [ ], tokens unresolved, "swap stations" at the end.
export function templateText(dev, roles) {
  const t = bindingsFor(dev, roles);
  if (!t) return '';
  return t.list.map((it) => {
    const s = `${it.chips.map((c) => '`' + c + '`').join(' ')} ${it.word}`;
    return it.tech ? `[${s}]` : s;
  }).join(' · ');
}

export function roleHints(dev, roles, role, opts = {}, n = 3) {
  const out = [];
  for (const it of hintList(dev, roles, opts)) if (it.role === role && out.length < n) out.push(it);
  return out;
}

// ------------------------------------------------------------------ dock panel chips (70 1.6 panel tables, dock.js shape)

function panels(t) {
  const v = t.verbs, chip = (b) => (b && b.dock && b.chips.length ? b.chips[0] : null);
  let helm = null, weapons = null, eng = null;
  if (v.fly) {
    const row = [];
    if (v.thrust && v.thrust.dock) row.push(fz([v.thrust.chips[0], v.thrust.word]));
    row.push(fz([v.brake.chips[0], v.brake.word]));
    helm = fz({ head: fz([v.fly.chips[0], v.fly.word]), row: fz(row), warp: chip(v.warp), man: chip(v.maneuver), hail: chip(v.hail) });
  }
  if (v.fire) {
    weapons = fz({ head: v.aim.dock ? fz([v.aim.chips[0], v.aim.word]) : null, fire: chip(v.fire), heavy: chip(v.heavy), sub: chip(v.sub) });
  }
  if (v.repair) {
    const keys = v.push ? fz(v.push.in.map((k) => chipLabel(t.dev, k))) : null;
    eng = fz({
      head: v.power ? fz([v.power.chips[0], v.power.word]) : null, keys, cursor: !!v.power, pick: !!v.pick,
      cell: v.cell.how === 'row' ? null : v.cell.chips[0], cellRow: v.cell.how === 'row',
      focus: v.focusAft ? fz([v.focusAft.chips[0], v.focusFore.chips[0]]) : fz([v.focusCycle.chips[0]]),
      repair: v.repair.chips[0], gadget: v.gadget.chips[0],
    });
  }
  return fz({ helm, weapons, eng });
}
const PANELS = (() => {
  const o = {};
  for (const v of ['classic', '3d']) { o[v] = {}; for (const d of DEVICES) { o[v][d] = {}; for (const c of COMBOS) o[v][d][c] = panels(TABLES[v][d][c]); } }
  return o;
})();
const NOPANEL = fz({ helm: null, weapons: null, eng: null });
export function panelChips(dev, roles) {
  const c = comboOf(roles);
  return c === 'none' ? NOPANEL : PANELS[VIEW][devType(dev)][c];
}

// ------------------------------------------------------------------ verb-token chips (70 3.11)

export const SWAP_CHIP = Object.freeze({ pad: 'Back', kb1: 'Tab', kb2: '\\' });
export const PAUSE_CHIP = Object.freeze({ pad: 'Start', kb1: 'Esc', kb2: 'Esc' });

function tokenOf(t, tok) {
  const v = t.verbs;
  const chips = (b) => (b && b.chips.length ? b.chips : null);
  switch (tok) {
    case 'power': return t.dev === 'pad' ? chips(v.power) : chips(v.push) || chips(v.power);
    case 'focusFore': return chips(v.focusFore) || chips(v.focusCycle);
    case 'focusAft': return chips(v.focusAft) || chips(v.focusCycle);
    case 'crew': return fz([SWAP_CHIP[t.dev]]);
    case 'pause': return fz([PAUSE_CHIP[t.dev]]);
    default: return chips(v[tok]);
  }
}
const TOKEN_CHIPS = (() => {
  const o = {};
  for (const v of ['classic', '3d']) {
    o[v] = {};
    for (const d of DEVICES) {
      o[v][d] = {};
      for (const c of COMBOS) { const m = {}; for (const tok of TOKENS) m[tok] = tokenOf(TABLES[v][d][c], tok); o[v][d][c] = fz(m); }
    }
  }
  return o;
})();

export function tokenChips(dev, roles, token) {
  const c = comboOf(roles);
  if (c === 'none') return null;
  return TOKEN_CHIPS[VIEW][devType(dev)][c][token] || null;
}

// The crew-wide lookup the HUD calls with a token (hud.js fr.chips). crew: { on, owner } (seats.js); devs[i]:
// the device (type or object) of seat i. Results are cached per token, so build a new lookup after every swap.
export function chipLookup(crew, devs) {
  const cache = new Map();
  const rolesOf = (i) => ROLES.filter((s) => crew.owner[s] === i);
  return (token) => {
    if (cache.has(token)) return cache.get(token);
    let res = null;
    if (token === 'crew' || token === 'pause') {
      const seen = [];
      for (let i = 0; i < 3; i++) {
        if (!crew.on[i] || !devs[i]) continue;
        const ch = (token === 'crew' ? SWAP_CHIP : PAUSE_CHIP)[devType(devs[i])];
        if (!seen.includes(ch)) seen.push(ch);
      }
      res = seen.length ? fz(seen) : null;
    } else if (token in TOKEN_ROLE) {
      const s = crew.owner[TOKEN_ROLE[token]];
      res = s >= 0 && devs[s] ? tokenChips(devs[s], rolesOf(s), token) : null;
    }
    cache.set(token, res);
    return res;
  };
}

// ------------------------------------------------------------------ menus (70 1.5) and the swap screen (2.4)

export const MENU_VERBS = Object.freeze(['up', 'down', 'left', 'right', 'ok', 'back', 'alt', 'alt2', 'prev', 'next', 'start', 'crew']);
export const MENU = Object.freeze({
  pad: fz({ up: fz(['up', 'lstick.up']), down: fz(['down', 'lstick.down']), left: fz(['left', 'lstick.left']), right: fz(['right', 'lstick.right']),
    ok: fz(['a']), back: fz(['b']), alt: fz(['y']), alt2: fz(['x']), prev: fz(['lb']), next: fz(['rb']), start: fz(['start']), crew: fz(['back']) }),
  kb1: fz({ up: fz(['KeyW']), down: fz(['KeyS']), left: fz(['KeyA']), right: fz(['KeyD']), ok: fz(['Space', 'KeyF']), back: fz(['KeyC']),
    alt: fz(['KeyR']), alt2: fz(['KeyT']), prev: fz(['KeyQ']), next: fz(['KeyE']), start: NONE, crew: NONE }),
  kb2: fz({ up: fz(['ArrowUp']), down: fz(['ArrowDown']), left: fz(['ArrowLeft']), right: fz(['ArrowRight']), ok: fz(['Enter']),
    back: fz(['Backspace']), alt: fz(['Period']), alt2: fz(['Comma']), prev: fz(['BracketLeft']), next: fz(['BracketRight']), start: NONE,
    crew: fz(['Backslash']) }),
  global: fz({ back: fz(['Escape']), start: fz(['KeyP']), crew: fz(['Tab']) }),
});
export const MENU_CHIPS = Object.freeze({
  pad: fz({ nav: 'Stick', ok: 'A', back: 'B', alt: 'Y', alt2: 'X', prev: 'LB', next: 'RB', start: 'Start', crew: 'Back' }),
  kb1: fz({ nav: 'WASD', ok: 'Space', back: 'C', alt: 'R', alt2: 'T', prev: 'Q', next: 'E' }),
  kb2: fz({ nav: 'Arrows', ok: 'Enter', back: 'Bksp', alt: '.', alt2: ',', prev: '[', next: ']', crew: '\\' }),
  global: fz({ back: 'Esc', start: 'P', crew: 'Tab' }),
});
export const menuChip = (dev, verb) => MENU_CHIPS[devType(dev)][verb] || MENU_CHIPS.global[verb] || null;

// kb1's extras while no arrow-keys player has joined (70 1.2); they leave kb1 the moment kb2 joins.
export const KB1_BORROW = Object.freeze({
  menu: fz({ up: fz(['ArrowUp']), down: fz(['ArrowDown']), left: fz(['ArrowLeft']), right: fz(['ArrowRight']), ok: fz(['Enter']), back: fz(['Backspace']) }),
  flight: fz({ warp: fz(['KeyM']) }),
});
// Joining (swap screen and title): pad A or Start, kb1 Space, kb2 Right Shift.
export const JOIN = Object.freeze({
  pad: fz({ in: fz(['a', 'start']), chip: 'A' }), kb1: fz({ in: fz(['Space']), chip: 'Space' }), kb2: fz({ in: fz(['ShiftRight']), chip: 'R-Shift' }),
});
export const DEVICE_LABEL = Object.freeze({ pad: 'Controller', kb1: 'Keyboard: WASD + mouse', kb2: 'Keyboard: arrow keys' });
export function deviceLabel(dev) {
  const t = devType(dev);
  return t === 'pad' && dev && typeof dev === 'object' && Number.isInteger(dev.index) ? `Controller ${dev.index + 1}` : DEVICE_LABEL[t];
}

// ------------------------------------------------------------------ the table test (70 11.2)

const REQUIRED = { helm: ['fly', 'thrust', 'brake', 'maneuver', 'warp', 'hail'], weapons: ['aim', 'fire', 'heavy', 'sub'], eng: ['repair', 'gadget', 'cell'] };

export function tableProblems(t) {
  const P = [], v = t.verbs, at = `${t.view === '3d' ? '3D ' : ''}${t.dev}/${t.combo}`;
  // every verb the combination needs, nothing for a station it does not hold
  for (const r of ROLES) {
    const has = t.roles.includes(r);
    for (const verb of REQUIRED[r]) if (has !== !!v[verb]) P.push(`${at}: ${verb} ${has ? 'missing' : 'bound without ' + r}`);
  }
  if (t.roles.includes('eng')) {
    if (!v.power && !v.push) P.push(`${at}: no power input`);
    if (!(v.focusAft && v.focusFore) && !v.focusCycle) P.push(`${at}: no shield focus`);
    if (t.dedicated && (!v.power || !v.pick)) P.push(`${at}: dedicated engineering needs the cursor and the repair pick`);
    if (t.smart === t.dedicated) P.push(`${at}: smart flag`);
  } else for (const verb of ['power', 'push', 'pick', 'focusAft', 'focusFore', 'focusCycle']) if (v[verb]) P.push(`${at}: ${verb} bound without eng`);
  if (!v.pause || !v.crew) P.push(`${at}: pause and swap stations must be bound`);
  // conflicts: one input, two different control fields, unless one verb rides the other's input on purpose
  const byIn = new Map();
  for (const b of t.all) for (const i of b.in) { if (!byIn.has(i)) byIn.set(i, []); byIn.get(i).push(b); }
  for (const [i, L] of byIn) {
    for (let a = 0; a < L.length; a++) for (let c = a + 1; c < L.length; c++) {
      const x = L[a], y = L[c];
      if (x.out === y.out || x.share === y.verb || y.share === x.verb || (x.share && x.share === y.share)) continue;
      P.push(`${at}: ${i} drives both ${x.verb} and ${y.verb}`);
    }
  }
  for (const b of t.all) {
    if (b.share && !(v[b.share] && b.in.every((i) => v[b.share].in.includes(i)))) P.push(`${at}: ${b.verb} shares ${b.share} but not its input`);
    // global keys belong to no device; a global binding uses only them
    for (const i of b.in) {
      if (b.global !== GLOBAL.has(i)) P.push(`${at}: ${b.verb} ${b.global ? 'is global but uses' : 'uses the global key'} ${i}`);
      else if (!b.global && !KEYSETS[t.dev].includes(t.view === '3d' ? baseOf(i) : i)) P.push(`${at}: ${b.verb} uses ${i}, not a ${t.dev} input`);
    }
    // every chip printed for a verb is one of that verb's inputs
    for (const ch of [...b.chips, ...(b.listChips || [])]) {
      if (!chipInputs(t.dev, ch).some((i) => b.in.some((k) => baseOf(k) === i))) P.push(`${at}: chip ${ch} is not an input of ${b.verb}`);
    }
    if (b.list && !b.chips.length) P.push(`${at}: ${b.verb} is listed without a chip`);
  }
  // the hint list: built from bound verbs only, a line for every station held, swap stations last
  if (!t.list.length || t.list[t.list.length - 1].key !== 'crew') P.push(`${at}: the hint list must end with swap stations`);
  for (const r of t.roles) if (!t.list.some((it) => it.role === r)) P.push(`${at}: no hint for ${r}`);
  for (const it of t.list) for (const verb of it.verbs) if (!v[verb]) P.push(`${at}: hint ${it.key} names unbound ${verb}`);
  return P;
}

function menuProblems() {
  const P = [];
  for (const d of [...DEVICES, 'global']) {
    const seen = new Map();
    for (const verb of MENU_VERBS) for (const i of MENU[d][verb] || NONE) {
      if (seen.has(i)) P.push(`menu ${d}: ${i} is both ${seen.get(i)} and ${verb}`);
      seen.set(i, verb);
      if (d !== 'global' && GLOBAL.has(i)) P.push(`menu ${d}: ${verb} uses the global key ${i}`);
      if (d !== 'global' && !KEYSETS[d].includes(i.split('.')[0])) P.push(`menu ${d}: ${verb} uses ${i}, not a ${d} input`);
    }
  }
  for (const [verb, L] of Object.entries(KB1_BORROW.menu)) for (const i of L) if (!(MENU.kb2[verb] || NONE).includes(i)) P.push(`kb1 borrows ${i} for ${verb}, which kb2 does not use for it`);
  return P;
}

function keyboardsDisjoint() {
  const P = [], use = { kb1: new Set(), kb2: new Set() };
  for (const d of ['kb1', 'kb2']) {
    for (const c of COMBOS) for (const T of [BINDINGS, BINDINGS_3D]) for (const b of T[d][c].all) if (!b.global) for (const i of b.in) use[d].add(i);
    for (const verb of MENU_VERBS) for (const i of MENU[d][verb]) use[d].add(i);
    for (const i of JOIN[d].in) use[d].add(i);
  }
  for (const i of use.kb1) if (use.kb2.has(i)) P.push(`kb1 and kb2 share ${i}`);
  for (const i of KEYSETS.kb1) if (KEYSETS.kb2.includes(i)) P.push(`kb1 and kb2 key sets share ${i}`);
  return P;
}

export function bindingProblems() {
  const P = [];
  for (const T of [BINDINGS, BINDINGS_3D]) for (const d of DEVICES) for (const c of COMBOS) P.push(...tableProblems(T[d][c]));
  P.push(...menuProblems(), ...keyboardsDisjoint());
  return P;
}
