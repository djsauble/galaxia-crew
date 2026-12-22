// Mission props in w.props: pickups, beacons, rocks, zones (30 2.2). Phase 0 stubs; phase 3 fills them in.

export function addProp(w, o) {
  const p = { id: w.nextId++, kind: 'pickup', x: 0, y: 0, vx: 0, vy: 0, anchor: null, ox: 0, oy: 0, missionId: null, stage: null, tag: null, tags: [], ...o };
  w.props.push(p);
  return p;
}

export function updateProps() {}

export function removeMissionProps(w, missionId, stage = null) {
  w.props = w.props.filter((p) => p.missionId !== missionId || (stage != null && p.stage !== stage));
}
