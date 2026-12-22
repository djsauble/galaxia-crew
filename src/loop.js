// Fixed-step loop with the press latch (70 1.4). Pure: no DOM, so the Node tests can drive it.
// feed(c) once per frame; run(dt, step, canStep, held) steps the sim in DT slices. A press (one-step verb)
// is OR-ed into the pending struct and cleared only after the first step that actually ran, so a press on a
// frame with no step (fast display, hit-stop) is neither lost nor repeated.

// Pressed fields per role (70 1.4, 90 5.1). push keeps the latest non-null value, focusStep the latest non-zero.
export const PRESSES = Object.freeze({
  helm: Object.freeze(['maneuver']),
  weapons: Object.freeze(['heavy', 'sub']),
  eng: Object.freeze(['up', 'down', 'left', 'right', 'push', 'focusStep', 'focusCycle', 'gadget', 'cell']),
  fp: Object.freeze([]),
});
const ROLES = ['helm', 'weapons', 'eng', 'fp']; // fp: 3D mode's angles (fpview.js), absent in the classic view
const isPress = (role, k) => PRESSES[role].includes(k);
const neutral = (v) => (v === null ? null : typeof v === 'number' ? 0 : typeof v === 'boolean' ? false : v);

export function makeLoop(DT, maxSteps = 8) {
  const loop = {
    DT, acc: 0, pending: null, steps: 0, ran: 0,
    // Held and analog fields overwrite; pressed fields accumulate until a step consumes them.
    feed(c) {
      if (!c) return;
      if (!loop.pending) loop.pending = { helm: {}, weapons: {}, eng: {} };
      const P = loop.pending;
      for (const role of ROLES) {
        const src = c[role], dst = P[role] || (P[role] = {});
        if (!src) continue;
        for (const k in src) {
          const v = src[k];
          if (!isPress(role, k)) dst[k] = v;
          else if (k === 'push') { if (v != null) dst[k] = v; else if (!(k in dst)) dst[k] = null; }
          else if (k === 'focusStep') { if (v) dst[k] = v; else if (!(k in dst)) dst[k] = 0; }
          else dst[k] = !!dst[k] || !!v;
        }
      }
    },
    // Drop every pending press (a menu opened over the flight: nothing queued behind it should fire later).
    clearPresses() {
      const P = loop.pending;
      if (!P) return;
      for (const role of ROLES) {
        const d = P[role];
        if (!d) continue;
        for (const k of PRESSES[role]) if (k in d) d[k] = k === 'push' ? null : neutral(d[k]);
      }
    },
    // if (!held) acc += dt; while (acc >= DT && canStep()) { acc -= DT; step(pending); clear presses after the first }
    run(dt, step, canStep = () => true, held = false) {
      if (!held) loop.acc += dt;
      let n = 0;
      while (loop.acc >= DT && canStep()) {
        loop.acc -= DT;
        step(loop.pending);
        if (n === 0) loop.clearPresses();
        n++;
        if (n >= maxSteps) { loop.acc = 0; break; } // a long stall (tab hidden): drop the backlog instead of racing
      }
      // A stop that is not a hit-stop (dialog, pause, swap screen): do not bank time behind it.
      if (!held && loop.acc >= DT && !canStep()) loop.acc = 0;
      loop.steps += n; loop.ran = n;
      return n;
    },
    reset() { loop.acc = 0; loop.pending = null; loop.ran = 0; },
  };
  return loop;
}
