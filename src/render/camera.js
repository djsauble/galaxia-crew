// The one shared camera (70 3.0, 90 8.8): centred on the crew's ship, with a look-ahead that blends where the ship is
// going (helm) and where the guns point or are locked (weapons), an automatic zoom that keeps the fight or the
// objective in frame without making the ship tiny, snaps on warp / respawn / launch / load, and a quick glide after a
// BLINK. Plain math on plain objects: no three.js import, no DOM, nothing allocated per frame (Node can test it).
//
// Exports
//   makeCamera() -> cam
//     focus {x, y}     the point on the flight plane the camera looks at; it is drawn at the middle of the free view
//     ppu              zoom: HUD units per world unit at the focus, across the screen. 0.5 (floor) to 1.6, cruise 1.25.
//                      Up or down the screen a world unit covers 0.85 x ppu (the camera looks down at 58 degrees)
//     pxPerUnit        ppu x k: CSS px per world unit this frame (light.setView, FxLayer, ShipLayer)
//     fov              46 (vertical, degrees)
//     h                camera height = Hu / (0.9989 x ppu) (BodyLayer culls with it); the pose multiplies it by 1 + punch
//     aspect           Wu / Hu (= the canvas W / H)
//     snap()           the next updateCamera puts focus and zoom straight on their targets (no easing). Call it on launch
//                      and load; cameraEvent calls it on warp and respawn. It also happens by itself when w or w.player is
//                      a different object than last frame, or the ship moved more than 1500 wu in one frame
//     blinkEase()      the focus eases at 10 per second instead of 4 for the next 0.4 s (cameraEvent: the crew's BLINK)
//     aimX, aimY       INPUT that main.js writes before updateCamera: the gunner's aim vector this frame
//                      (controls.weapons.ax / ay) when WEAPONS is held on a pad or keys, and 0, 0 with mouse aim (mouse
//                      aim never drags the view it is aimed through). The bot's aim counts as a stick
//     orbit            null in flight. An angle (rad) gives the title screen's orbiting demo pose (applyPose); main then
//                      writes focus and h itself and does not call updateCamera
//     want, calm, inT  diagnostics: this frame's zoom target, the calm flag, seconds that want has stayed above ppu
//     zin, moveDir, moveT  the zoom-in under way, the direction of the last move (1 in, -1 out) and seconds since it began
//     why              diagnostics: what set want ('lock' 'hostile' 'protect' 'point' 'avoid' 'ship', '' = cruise or calm)
//     update(w, hint, dt[, k, Wu, Hu])   90 8.1's method form of updateCamera; without units it reuses the last ones
//   updateCamera(cam, w, hint, dt, k, Wu, Hu)
//                      once per rendered frame, after the sim steps and the events are drained, before the world is drawn.
//                      hint = crewHint(w) or null; k, Wu, Hu are the HUD's units (70 0.1); dt the frame's dt (0 holds).
//                      Look-ahead A (velocity x 0.35 s, cap 140) + B (lock: (lockPoint - ship) x 0.45, cap 260; else a
//                      stick past 0.3: aim x 100), clamped so the ship stays in the middle 45% of the free view; the
//                      focus eases at 4/s (10/s after BLINK). Zoom: the points of interest (see "Retuned" below) give
//                      `want`; out at up to 0.8/s once want is 0.03 below ppu, in at up to 0.6/s once want has stayed
//                      0.08 above ppu for 1.5 s, and a move the other way only 2.25 s after this one started (70 11.10:
//                      never back and forth twice in 2 s). The zoom speed itself eases (a time constant of 1/8 s) and
//                      slows near the target, so the view never lurches.
//                      While the crew's ship is dead the camera holds (no look-ahead, zoom kept).
//   cameraEvent(cam, ev)   hand it every event in main's fan-out: `warp` and `respawn` snap, `maneuver` with id 'blink'
//                      and player true starts the BLINK glide. Everything else is ignored.
//   applyPose(camera, cam, off, W, H, k)
//                      writes a THREE.PerspectiveCamera (duck-typed: fov, aspect, position, up, lookAt, setViewOffset,
//                      clearViewOffset, updateProjectionMatrix, updateMatrixWorld): v1's pose, position (fx, h, fy + 0.62 h)
//                      looking at (fx, 0, fy), and setViewOffset(W, H, 0, 49 k, W, H) so the focus sits at the middle of
//                      the free view. off = screenfx.cameraOffsets(out) = { shake, kickX, kickY, punch } or null: shake (a
//                      jitter of +-shake / 2 world units) and kick move the pose, punch multiplies h; none of them feed
//                      back into focus or ppu. With cam.orbit set: the title's orbit pose and no view offset. The
//                      projection matrix is rebuilt only when fov, aspect or the view offset changed (call
//                      updateProjectionMatrix yourself after touching near, far or zoom); lookAt goes through a scratch
//                      Vector3 kept in camera.userData.camLook, so a frame allocates nothing here.
//                      scene.applyCamera(cam, offsets) is this call; scene.project / unproject and mouse aim then go
//                      through the same camera, so they agree with the picture.
//   CAM                the numbers of 70 3.0 as retuned below (frozen), and VIEW_K = 2 tan(23 deg) hypot(1, 0.62) = 0.99888.
//     offX, offY       diagnostics: the look-ahead offset of the last update (the zoom fits the frame around ship + off)
//
// Choices the contract left open: a hard clamp keeps the ship inside the middle 60% of the free view even when the
// focus lags at top speed (off during the BLINK glide and while dead); a snap also puts ppu straight on want; the hostile
// test for the zoom and for `calm` is core.isThreat (alive team E ships that are not harmless, asleep, disabled or
// yielded); hint.avoid distances are measured to the entry's centre.
//
// Retuned in the wiring phase (the owner asked for a larger ship now that everyone shares one view; 70 3.0's numbers
// sat at the 0.5 floor in almost every fight, a class 1 hull 26 px across against v1's 42):
//   - cruise 1.25 (was 1.0); calm stays 1.6, the range stays 0.5 to 1.6
//   - the fight that is framed: the lock within 1000 wu (the plasma's 950 range; was anywhere), the 3 nearest threats
//     within 650 wu (was 6 within 1500); a lock farther than 700 wu zooms out to 0.7 at most, like an objective.
//     The objective: protected ships within 600 (was 1500), hint.point within 600 (was 1800), the 3 nearest hint.avoid
//     within 600 (was 900), none of them past cruise (D44 below); calm still means no threat within 1500 wu
//   - the fit is measured from the frame's real centre (last frame's look-ahead offset) instead of from the ship, with
//     0.46 of the free view and a 90 wu pad (was 0.42 and 150 from the ship); the ship itself is kept in the fit
//   - a lock leads the view by 0.45 of the way (cap 260 wu; was 0.3, cap 200), so the ship and its target share the frame
//   - zooming in runs at up to 0.6 per second (was 0.25), so the view is back at cruise soon after a fight (the
//     integration pass: at 0.4/s the ship spent long stretches still zoomed out after the fight had gone); zooming out
//     is unchanged (0.8/s). Integration round III (70 11.10; a raid had ppu reverse 21 times, 3 in 2 s): the 1.5 s wait
//     is back, with a 0.08 band it holds inside, out only past 0.03, and no move against the last one within 2.25 s of
//     its start. Ten bot raids of 60 s (levels 1 to 8, Node): reversals of 0.02 or more down from 134 to 98, at most
//     one in any 2 s (was 3), median ppu 0.81 to 1.6 as before (tests/camera.test.mjs, smoke p4 cam-pump)
//   Worked values at 1280 x 720: a lock 300 wu up the screen gives about 1.07, 500 wu up about 0.71, 600 wu to the side
//   1.25 (the cruise cap); an unlocked hostile 400 wu up 0.57; a ring of scouts 400 wu around 0.66; a lock 900 wu away
//   0.7. In the game with the autopilot (?auto=1 seed 5 and ?auto=3 seed 9, 60 s, sampled every 0.5 s) ppu averaged
//   0.96 and 0.97 and was under 0.7 for 4% and 2% of the time; with 70 3.0's numbers it averaged 0.63 and 0.69, sat at
//   the 0.5 floor for half the time and was under 0.7 for 70% and 58%.
// D44 (the crew's ship stays large; integration round II): objective and escort framing (hint.point, hint.protect,
//   hint.avoid) zoom out no further than cruise: OBJ_MIN and PROTECT_MIN are CRUISE (were 0.7 and 0.8), so they only
//   pull a calm 1.6 back to 1.25 and everything past the frame gets its edge arrow; only a fight (the lock, hostiles)
//   goes below cruise, a lock past 700 wu to LOCK_FAR_MIN 0.7 and a close one or hostiles down to the 0.5 floor.
//   Measured headless (the autopilot as in ?auto, 300 s, seeds 5, 7, 9, sampled every 0.25 s in flight, a Tri-Cannon of
//   radius 26): the ship's median size went from 46 px (p25 37) to 65 px (p25 47) at 1280 x 720, objective framing from
//   24% of the time to 4%, ppu still 0.5 to 1.6 and under 0.7 for 9 to 14% of the time (fights).
import { isThreat } from '../sim/core.js';

export const CAM = Object.freeze({
  FOV: 46, TILT: 0.62, MIN: 0.5, MAX: 1.6, CRUISE: 1.25, CALM: 1.6,
  LEAD_V: 0.35, LEAD_V_CAP: 140, LEAD_LOCK: 0.45, LEAD_LOCK_CAP: 260, LEAD_STICK: 100, STICK_DEAD: 0.3,
  MID: 0.225, HOLD: 0.3, SQUASH: 0.85, EASE: 4, EASE_BLINK: 10, BLINK_T: 0.4,
  FIT: 0.46, PAD: 90, LOCK_R: 1000, LOCK_NEAR: 700, HOSTILE_R: 650, HOSTILES: 3, CALM_R: 1500, PROTECT_R: 600, POINT_R: 600, AVOID_R: 600, AVOIDS: 3,
  OBJ_MIN: 1.25, PROTECT_MIN: 1.25, LOCK_FAR_MIN: 0.7,
  CALM_SPEED: 120, OUT_RATE: 0.8, IN_RATE: 0.6, IN_WAIT: 1.5, IN_BAND: 0.08, OUT_BAND: 0.03, REV_GAP: 2.25, ZOOM_TAU: 8, ZOOM_GAIN: 3,
  OFFSET_U: 49, TOP_U: 52, DOCK_U: 150, JUMP: 1500,
});
export const VIEW_K = 2 * Math.tan((CAM.FOV / 2) * Math.PI / 180) * Math.sqrt(1 + CAM.TILT * CAM.TILT);

// scratch (no allocation per frame): the nearest hostiles and avoid entries as (d2, |dx|, |dy|) rows, and the look-ahead
const NH = new Float64Array(CAM.HOSTILES * 3), NA = new Float64Array(CAM.AVOIDS * 3), OFF = new Float64Array(2);

export function makeCamera() {
  const cam = {
    focus: { x: 0.5, y: 0.5 }, ppu: CAM.CRUISE, pxPerUnit: CAM.CRUISE, fov: CAM.FOV, h: 720.5, aspect: 16 / 9,
    k: 1.5, Wu: 1280.5, Hu: 720.5, Hf: 518.5,
    aimX: 0.5, aimY: 0.5, orbit: null,
    want: CAM.CRUISE, calm: false, why: '', inT: 0.5, zin: false, moveDir: 0, moveT: 0.5, zv: 0.5, fastT: 0.5, snapNext: true, offX: 0.5, offY: 0.5,
    world: null, ship: null, lastX: 0.5, lastY: 0.5, n: 0,
    snap() { this.snapNext = true; },
    blinkEase() { this.fastT = CAM.BLINK_T; },
    update(w, hint, dt, k = this.k, Wu = this.Wu, Hu = this.Hu) { return updateCamera(this, w, hint, dt, k, Wu, Hu); },
  };
  // the fields start as doubles so V8 keeps them unboxed in place; now set the real starting values
  cam.focus.x = 0; cam.focus.y = 0; cam.aimX = 0; cam.aimY = 0; cam.inT = 0; cam.zv = 0; cam.fastT = 0; cam.offX = 0; cam.offY = 0;
  cam.lastX = 0; cam.lastY = 0; cam.k = 1; cam.Wu = 1280; cam.Hu = 720; cam.Hf = 518; cam.h = 720 / (VIEW_K * CAM.CRUISE);
  return cam;
}

export function cameraEvent(cam, ev) {
  const t = ev.type;
  if (t === 'warp' || t === 'respawn') cam.snapNext = true;
  else if (t === 'maneuver' && ev.id === 'blink' && ev.player) cam.fastT = CAM.BLINK_T;
}

// Insert (d2, ax, ay) into a list of n rows kept nearest first; `len` rows are filled. Returns the new fill.
function insertNear(L, n, len, d2, ax, ay) {
  let i = len < n ? len : n - 1;
  if (len >= n && d2 >= L[i * 3]) return len;
  while (i > 0 && L[(i - 1) * 3] > d2) { L[i * 3] = L[(i - 1) * 3]; L[i * 3 + 1] = L[(i - 1) * 3 + 1]; L[i * 3 + 2] = L[(i - 1) * 3 + 2]; i--; }
  L[i * 3] = d2; L[i * 3 + 1] = ax; L[i * 3 + 2] = ay;
  return len < n ? len + 1 : n;
}

// The zoom this frame wants into cam.want (not returned: a returned double is boxed); sets cam.calm and cam.why (which
// point of interest set the zoom: 'lock', 'hostile', 'protect', 'point', 'avoid', or '' for the cruise / calm value).
// Every point of interest is measured from the frame's centre (the ship plus last frame's look-ahead offset), and so is
// the ship. need = 1 / the ppu a point allows: max((|dx| + pad) / (fit Wu), 0.85 (|dy| + pad) / (fit Hf)).
const WHY = ['', 'lock', 'hostile', 'protect', 'point', 'avoid', 'ship'];
function zoomWant(cam, w, s, hint) {
  const sx = s.x, sy = s.y, cx = sx + cam.offX, cy = sy + cam.offY;
  const iw = 1 / (CAM.FIT * cam.Wu), ih = CAM.SQUASH / (CAM.FIT * cam.Hf), P = CAM.PAD, ON = 1 / CAM.OBJ_MIN, PN = 1 / CAM.PROTECT_MIN, LF = 1 / CAM.LOCK_FAR_MIN;
  let need = 0, src = 0, n = 0, m = 0, dx = 0, dy = 0;
  // the locked target, within 1000 wu (farther ones get the edge arrow and the look-ahead lead); past 700 wu it only
  // zooms out to LOCK_FAR_MIN
  const lock = w.lock;
  if (lock && lock !== s && lock.alive !== false) {
    dx = lock.x - sx; dy = lock.y - sy;
    const d2 = dx * dx + dy * dy;
    if (d2 < CAM.LOCK_R * CAM.LOCK_R) {
      n = (Math.abs(lock.x - cx) + P) * iw; m = (Math.abs(lock.y - cy) + P) * ih; if (m > n) n = m;
      if (n > LF && d2 > CAM.LOCK_NEAR * CAM.LOCK_NEAR) n = LF;
      if (n > need) { need = n; src = 1; }
    }
  }
  // the 3 nearest live hostile ships within 650 wu; calm needs none within 1500
  const ships = w.ships;
  let nh = 0, near = false;
  const R2 = CAM.HOSTILE_R * CAM.HOSTILE_R, C2 = CAM.CALM_R * CAM.CALM_R;
  if (ships) for (let i = 0; i < ships.length; i++) {
    const o = ships[i];
    if (o === s || !isThreat(o)) continue;
    dx = o.x - sx; dy = o.y - sy;
    const d2 = dx * dx + dy * dy;
    if (d2 < C2) near = true;
    if (d2 < R2) nh = insertNear(NH, CAM.HOSTILES, nh, d2, Math.abs(o.x - cx), Math.abs(o.y - cy));
  }
  for (let i = 0; i < nh; i++) {
    n = (NH[i * 3 + 1] + P) * iw; m = (NH[i * 3 + 2] + P) * ih; if (m > n) n = m;
    if (n > need) { need = n; src = 2; }
  }
  if (hint) {
    // objective framing (protect, point, avoid) never zooms out past cruise (D44); only a fight goes below it
    // ships we protect, within 600 wu (a convoy's far floats get edge arrows instead)
    const prot = hint.protect, byId = w.byId;
    if (prot && byId) for (let i = 0; i < prot.length; i++) {
      const o = byId.get(prot[i]);
      if (!o || o === s || o.alive === false) continue;
      dx = o.x - sx; dy = o.y - sy;
      if (dx * dx + dy * dy < CAM.PROTECT_R * CAM.PROTECT_R) {
        n = (Math.abs(o.x - cx) + P) * iw; m = (Math.abs(o.y - cy) + P) * ih; if (m > n) n = m; if (n > PN) n = PN;
        if (n > need) { need = n; src = 3; }
      }
    }
    // the objective point, within 600 wu
    const pt = hint.point;
    if (pt) {
      dx = pt.x - sx; dy = pt.y - sy;
      if (dx * dx + dy * dy < CAM.POINT_R * CAM.POINT_R) {
        n = (Math.abs(pt.x - cx) + P) * iw; m = (Math.abs(pt.y - cy) + P) * ih; if (m > n) n = m; if (n > ON) n = ON;
        if (n > need) { need = n; src = 4; }
      }
    }
    // the 3 nearest avoid entries (sensor rings, mines) within 600 wu
    const av = hint.avoid;
    let na = 0;
    if (av) for (let i = 0; i < av.length; i++) {
      const a = av[i];
      dx = a.x - sx; dy = a.y - sy;
      const d2 = dx * dx + dy * dy;
      if (d2 < CAM.AVOID_R * CAM.AVOID_R) na = insertNear(NA, CAM.AVOIDS, na, d2, Math.abs(a.x - cx), Math.abs(a.y - cy));
    }
    for (let i = 0; i < na; i++) {
      n = (NA[i * 3 + 1] + P) * iw; m = (NA[i * 3 + 2] + P) * ih; if (m > n) n = m; if (n > ON) n = ON;
      if (n > need) { need = n; src = 5; }
    }
  }
  // the ship stays in the fit too (the look-ahead may have moved the centre away from it)
  if (src) { n = (Math.abs(cam.offX) + P) * iw; m = (Math.abs(cam.offY) + P) * ih; if (m > n) n = m; if (n > need) { need = n; src = 6; } }
  const sp2 = s.vx * s.vx + s.vy * s.vy;
  cam.calm = !near && sp2 < CAM.CALM_SPEED * CAM.CALM_SPEED;
  let want = cam.calm ? CAM.CALM : CAM.CRUISE;
  if (need * want > 1) want = 1 / need; else src = 0;
  cam.why = WHY[src];
  cam.want = want < CAM.MIN ? CAM.MIN : want > CAM.MAX ? CAM.MAX : want;
}

// The look-ahead offset of 70 3.0 into OFF[0], OFF[1]. Helpers read Wu and Hf from cam: a double passed to a call
// V8 does not inline is boxed.
function lookAhead(cam, w, s, hint) {
  const Wu = cam.Wu, Hf = cam.Hf;
  let ax = s.vx * CAM.LEAD_V, ay = s.vy * CAM.LEAD_V;
  let l = Math.sqrt(ax * ax + ay * ay);
  if (l > CAM.LEAD_V_CAP) { ax *= CAM.LEAD_V_CAP / l; ay *= CAM.LEAD_V_CAP / l; }
  let bx = 0, by = 0;
  const lock = w.lock;
  if (lock && lock !== s && lock.alive !== false) {
    const lp = w.lockPoint || lock;
    bx = (lp.x - s.x) * CAM.LEAD_LOCK; by = (lp.y - s.y) * CAM.LEAD_LOCK;
    l = Math.sqrt(bx * bx + by * by);
    if (l > CAM.LEAD_LOCK_CAP) { bx *= CAM.LEAD_LOCK_CAP / l; by *= CAM.LEAD_LOCK_CAP / l; }
  } else {
    const sx = cam.aimX || 0, sy = cam.aimY || 0, body = hint && hint.hold ? hint.body : null;
    l = Math.sqrt(sx * sx + sy * sy);
    if (body) {   // over a place on a wild world: that world comes into the middle, not the empty space behind us
      bx = (body.x - s.x) * 0.55; by = (body.y - s.y) * 0.55;
      l = Math.sqrt(bx * bx + by * by);
      if (l > CAM.LEAD_LOCK_CAP) { bx *= CAM.LEAD_LOCK_CAP / l; by *= CAM.LEAD_LOCK_CAP / l; }
    } else if (l > CAM.STICK_DEAD) { bx = (sx / l) * CAM.LEAD_STICK; by = (sy / l) * CAM.LEAD_STICK; }
  }
  const limX = (CAM.MID * Wu) / cam.ppu, limY = (CAM.MID * Hf) / (CAM.SQUASH * cam.ppu);
  const ox = ax + bx, oy = ay + by;
  OFF[0] = ox < -limX ? -limX : ox > limX ? limX : ox;
  OFF[1] = oy < -limY ? -limY : oy > limY ? limY : oy;
}

export function updateCamera(cam, w, hint, dt, k, Wu, Hu) {
  if (!(dt > 0)) dt = 0;
  const Hf = Hu - CAM.TOP_U - CAM.DOCK_U;
  cam.k = k; cam.Wu = Wu; cam.Hu = Hu; cam.Hf = Hf; cam.aspect = Wu / Hu;
  const s = w ? w.player : null;
  if (s) {
    if (w !== cam.world || s !== cam.ship) { cam.world = w; cam.ship = s; cam.snapNext = true; }
    const jx = s.x - cam.lastX, jy = s.y - cam.lastY;
    if (jx * jx + jy * jy > CAM.JUMP * CAM.JUMP) cam.snapNext = true;
    cam.lastX = s.x; cam.lastY = s.y;
    const alive = s.alive !== false, snap = cam.snapNext;
    cam.snapNext = false;
    // zoom first: the look-ahead clamp reads this frame's ppu
    if (alive) {
      zoomWant(cam, w, s, hint);
      const want = cam.want;
      if (snap) { cam.ppu = want; cam.zv = 0; cam.inT = 0; cam.zin = false; cam.moveDir = 0; }
      else {
        const d = want - cam.ppu;
        let vt = 0;
        // Fast out, slow in, never back and forth (70 3.0, 11.10): out once want is more than OUT_BAND below ppu (then
        // all the way to want), in once want has stayed more than IN_BAND above ppu for IN_WAIT (inside the band the
        // wait holds); a move the other way waits until REV_GAP after this one started, so a scout darting in and out,
        // or a lock circling at the edge of the fit, cannot pump the view (it holds; edge arrows show the rest).
        cam.moveT += dt;
        const out = d < -CAM.OUT_BAND || (d < -1e-4 && cam.zv < 0);
        if (out && (cam.moveDir !== 1 || cam.moveT >= CAM.REV_GAP)) {
          if (cam.moveDir !== -1) { cam.moveDir = -1; cam.moveT = 0; }
          cam.inT = 0; cam.zin = false; vt = -Math.min(CAM.OUT_RATE, -d * CAM.ZOOM_GAIN);
        } else if (d <= 1e-4) { cam.inT = 0; cam.zin = false; }
        else if (cam.zin) vt = Math.min(CAM.IN_RATE, d * CAM.ZOOM_GAIN);
        else if (d > CAM.IN_BAND && (cam.inT += dt) >= CAM.IN_WAIT && (cam.moveDir !== -1 || cam.moveT >= CAM.REV_GAP)) {
          cam.zin = true; cam.moveDir = 1; cam.moveT = 0; vt = Math.min(CAM.IN_RATE, d * CAM.ZOOM_GAIN);
        }
        cam.zv += (vt - cam.zv) * (1 - Math.exp(-CAM.ZOOM_TAU * dt));
        // neither way ever runs past want, nor on in while want is below (the zoom speed eases, so it would coast)
        let p = cam.ppu + cam.zv * dt;
        const hi = Math.max(cam.ppu, want), lo = Math.min(cam.ppu, want);
        if (cam.zv > 0 && p > hi) { p = hi; cam.zv = 0; } else if (cam.zv < 0 && p < lo) { p = lo; cam.zv = 0; }
        cam.ppu = p < CAM.MIN ? CAM.MIN : p > CAM.MAX ? CAM.MAX : p;
      }
      lookAhead(cam, w, s, hint);
    } else { cam.want = cam.ppu; cam.zv = 0; cam.inT = 0; OFF[0] = 0; OFF[1] = 0; }
    cam.offX = OFF[0]; cam.offY = OFF[1];
    // focus
    const tx = s.x + OFF[0], ty = s.y + OFF[1], f = cam.focus;
    if (snap) { f.x = tx; f.y = ty; cam.fastT = 0; }
    else {
      const e = 1 - Math.exp(-(cam.fastT > 0 ? CAM.EASE_BLINK : CAM.EASE) * dt);
      f.x += (tx - f.x) * e; f.y += (ty - f.y) * e;
      if (alive && cam.fastT <= 0) {   // the hard clamp: the ship never drifts out of the middle 60% of the free view
        const hx = (CAM.HOLD * Wu) / cam.ppu, hy = (CAM.HOLD * Hf) / (CAM.SQUASH * cam.ppu);
        const rx = f.x - s.x, ry = f.y - s.y;
        if (rx > hx) f.x = s.x + hx; else if (rx < -hx) f.x = s.x - hx;
        if (ry > hy) f.y = s.y + hy; else if (ry < -hy) f.y = s.y - hy;
      }
    }
    cam.fastT = cam.fastT > dt ? cam.fastT - dt : 0;
  }
  cam.h = Hu / (VIEW_K * cam.ppu);
  cam.pxPerUnit = cam.ppu * k;
  return cam;
}

// a cheap integer hash -> [0, 1) for the shake jitter (render-only, repeatable)
function hash01(n) {
  let x = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  x ^= x >>> 13; x = Math.imul(x, 0xc2b2ae35); x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}

export function applyPose(camera, cam, off, W, H, k) {
  let fx = cam.focus.x, fy = cam.focus.y, h = cam.h;
  if (off) {
    const sh = off.shake || 0;
    cam.n = (cam.n + 1) & 0xfffff;
    if (sh > 0) { fx += (hash01(cam.n * 2) - 0.5) * sh; fy += (hash01(cam.n * 2 + 1) - 0.5) * sh; }
    fx += off.kickX || 0; fy += off.kickY || 0;
    h *= 1 + (off.punch || 0);
  }
  // the projection is rebuilt only when fov, aspect or the view offset changed (setViewOffset rebuilds it itself)
  let proj = false;
  if (camera.fov !== cam.fov) { camera.fov = cam.fov; proj = true; }
  const asp = W / H;
  if (camera.aspect !== asp) { camera.aspect = asp; proj = true; }
  const v = camera.view;
  if (cam.orbit != null) {
    camera.position.set(fx + Math.cos(cam.orbit) * h, h * CAM.TILT, fy + Math.sin(cam.orbit) * h);
    if (v && v.enabled) { camera.clearViewOffset(); proj = false; }
  } else {
    camera.position.set(fx, h, fy + CAM.TILT * h);
    const oy = CAM.OFFSET_U * k;
    if (!v || !v.enabled || v.fullWidth !== W || v.fullHeight !== H || v.offsetX !== 0 || v.offsetY !== oy || v.width !== W || v.height !== H) {
      camera.setViewOffset(W, H, 0, oy, W, H); proj = false;
    }
  }
  if (proj) camera.updateProjectionMatrix();
  // lookAt through a scratch vector kept on the camera (three's lookAt(x, y, z) would box the numbers)
  const t = camera.userData.camLook || (camera.userData.camLook = camera.position.clone());
  t.set(fx, 0, fy);
  camera.up.set(0, 1, 0);
  camera.lookAt(t);
  camera.updateMatrixWorld();
  return camera;
}
