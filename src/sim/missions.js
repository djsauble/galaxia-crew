// Mission framework public API (30 1.2): offers, the live instance, stages, completion, retry, save helpers.
// Phase 0 stubs: no missions run yet (the v1 quests in campaign.js still do). Phase 3 builds this.

export function offersFor() { return []; }
export function acceptMission() { return false; }
export function abandonMission() {}
export function updateMission() {}
export function missionHint() { return null; }
export function missionPoint() { return null; }
export function missionOnHail() { return null; } // → dialog node | null
export function missionOnRespawn() {}
export function missionWarpBlock() { return null; }
export function missionBusy() { return false; }
export function missionIntel() { return null; }
export function storyInit() {}
export function stripMission() { return null; }
export function reviveMission() { return null; }
export const effectiveLevel = (w, m) => (m && m.level) || 1;
