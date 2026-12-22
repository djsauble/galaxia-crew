// Little adventures at the seven planets (91 §5): now and then somebody stops the crew on the dock before the usual menu
// opens. Every event is a row of EVENTS in wilddata.js (text, two or three choices, a stated risk where there is one);
// this file decides when one starts and what a choice does.
//
//   planetEvent(w, pl)      called once per hail, after the docking: the event's first node, or null for the usual menu
//   eventNode(w, pl, e, name)   that node for a given event and speaker (tests, and planetEvent)
//   eventsFor(c, pl)        the events that fit this planet
//
// When: never while the planet is hostile, with a job in hand, in a proof run or on the first VISIT.after visits; then at
// most every VISIT.gap visits and by VISIT.chance. The least seen events come first, so a crew meets them all before one
// comes round again. The count is in c.wild (evAt, evSeen) and written before the docking is saved: loading the save
// again does not roll again. w.rng is drawn only once every gate has passed, and never while a node is built.
//
// Nodes: 'event' (kind 'enc' for the row icons, planet set so the dock's music plays on), then 'eventdone' with one row
// on to the hub, or straight into a fight (the crew launches, and the visitors are waiting outside).
import { NPC_NAMES } from './campdata.js';
import { VISIT, EVENTS, WT } from './wilddata.js';
import { fill } from './camptext.js';
import { emit } from './core.js';
import { mkNode, opt } from './shopnodes.js';
import { optionRow, payCost, tryLuck, giveLoot, startAmbush } from './wilds.js';
import { tierOf, hubNode, launch } from './campaign.js';

const PROOF = 1e6; // see wilds.js

export const eventsFor = (c, pl) => EVENTS.filter((e) => e.faction === null || e.faction === pl.faction);

export function planetEvent(w, pl) {
  const c = w.c, x = c.wild;
  if (!x || c.mission || c.encT > PROOF || tierOf(c, pl.faction) === 'HOSTILE') return null;
  if (c.visitsTotal <= VISIT.after || c.visitsTotal - x.evAt < VISIT.gap) return null;
  if (!w.rng.chance(VISIT.chance)) return null;
  const all = eventsFor(c, pl), least = Math.min(...all.map((e) => x.evSeen[e.id] || 0));
  const e = w.rng.pick(all.filter((q) => (x.evSeen[q.id] || 0) === least));
  x.evAt = c.visitsTotal;
  x.evSeen[e.id] = least + 1;
  const name = e.who === 'npc' ? w.rng.pick(NPC_NAMES[pl.faction]) : e.who.name;
  emit(w, { type: 'ui', name: 'transmission' });
  return eventNode(w, pl, e, name);
}

export function eventNode(w, pl, e, name) {
  const vars = { name, planet: pl.name };
  const speaker = { faction: pl.faction, name, mood: e.mood, v: e.who === 'npc' ? name.length % 3 : e.who.v };
  const title = fill(WT.eventTitle, { planet: pl.name, title: e.title });
  const node = (id, text, rows, back, mood) => mkNode(id, 'enc', pl, text, rows, { back, title, speaker: { ...speaker, mood }, data: { event: e.id } });
  const toHub = () => { w.dialog = hubNode(w, pl); };
  const pick = (o) => () => {
    if (!payCost(w, o.cost)) return;
    const ok = o.p == null || tryLuck(w, o.p), out = ok ? o.win : o.lose, text = fill(out.text, vars);
    const words = giveLoot(w, out, pl), said = words ? `${text}\n\n${words}` : text;
    if (out.fight) {
      const go = () => { launch(w); startAmbush(w, { faction: pl.faction, planet: pl }); };
      w.dialog = node('eventdone', said, [opt('ok', WT.okFight, { kind: 'fight', act: go })], 'ok', 'angry');
      return;
    }
    emit(w, { type: 'save' });
    w.dialog = node('eventdone', said, [opt('ok', WT.okDock, { act: toHub })], 'ok', ok ? 'happy' : 'neutral');
  };
  const rows = e.options.map((o) => ({ ...optionRow(w, o, vars), act: pick(o) }));
  rows.push(opt('skip', WT.skip, { kind: 'talk', sub: WT.skipSub, act: toHub }));
  return node('event', fill(e.text, vars), rows, 'skip', e.mood);
}
