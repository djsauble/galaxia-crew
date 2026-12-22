// Seat model (70-ux 2.2): who holds HELM, WEAPONS and ENGINEERING for 1 to 3 players. Pure: no DOM, no three.js,
// no randomness, nothing at import time, so main.js, the swap screen, the title picker and the Node tests share it.
//
// A seat is a fixed slot (P1, P2, P3) with its own number, colour and shape (70 0.5); a player keeps their seat
// until they leave, so nobody's tag changes when somebody else joins or leaves. `owner` maps each station to a
// single seat, so "exactly one owner per station" holds by construction. Players' roles are DERIVED from
// `owner` (roles(), syncPlayers()); nothing else ever writes them.
//
// Invariants in a running game: (I1) every station has exactly one owner and it is a taken seat; (I2) every
// taken seat holds at least one station; (I3) 1 <= n <= 3. In the lobby (title screen) the crew may be empty,
// and then every owner is -1.
//
// EXPORTS
//   STATIONS                    ['helm', 'weapons', 'eng']: display order, and the order roles() lists them in
//   SEATS                       3
//   makeCrew()                  -> crew { on: [bool x 3], owner: { helm, weapons, eng } (seat or -1), manual: bool }
//   seats(crew, out = [])       -> the taken seat indices, ascending (out is cleared and filled)
//   count(crew)                 -> n, the number of taken seats
//   roles(crew, i, out = [])    -> the stations seat i holds, in STATIONS order
//   ownerOf(crew, s)            -> the seat holding station s, or -1
//   freeSeat(crew)              -> the lowest free seat, or -1
//   deal(crew)                  v1 line-ups: n=1 all to S[0]; n=2 helm + weapons to S[0], eng to S[1]; n=3 one each.
//                               In 3D mode (crew.fp) n=2 is helm + eng to S[0], weapons to S[1]
//   setView(crew, on, lobby = false) -> true when stations moved. 3D mode on or off (crew.fp): each person has one
//                               window, so the cockpit and the gun sight go to two people whenever two can take them
//   join(crew, lobby = false)   -> the newcomer's seat, or -1 when full. lobby && !manual: deal(). Else an empty crew
//                               gives the newcomer all three; otherwise the busiest seat (lowest index on a tie)
//                               hands over its LAST station (eng before weapons before helm).
//   leave(crew, i, lobby = false) -> { seat, moved: [[station, toSeat], ...] } or null when refused (seat i is free,
//                               or it is the last player of a running game). lobby && !manual: free it, deal().
//                               Else each of its stations, in order, goes to the remaining seat with the fewest
//                               (lowest index on a tie), then the seat is freed.
//   take(crew, i, s)            -> { seat: i, station: s, from: j, gave } or null (deny: already yours, seat i not
//                               taken, unknown station). If seat j is left with nothing it gets i's first station
//                               (`gave`, else null). Sets manual.
//   rotate(crew)                -> true when stations moved (n >= 2): every station goes to the next taken seat.
//                               Sets manual.
//   problems(crew, lobby = false) -> null when the invariants hold, else a short reason (tests, dev pages)
//   snapshot(crew, out = {})    -> { helm, weapons, eng } owner copy;  changed(snap, crew) -> line-up differs
//   syncPlayers(crew, players)  for players [{ seat, ... }]: pl.roles = roles(crew, pl.seat), pl.crewSize = n
//
// Choices the contract left open (documented here): the functions mutate `crew` in place and return small
// result records so the swap screen can write its result line ("P1● takes WEAPONS. P2▲ gets HELM."); when the
// last seat leaves in the lobby, every owner goes to -1 and `manual` resets, so the next crew starts fresh.
// In 3D mode join() and leave() keep the cockpit and the gun sight apart where the rules leave a choice; a crew that wants
// them together can still take them by hand.

export const STATIONS = Object.freeze(['helm', 'weapons', 'eng']);
export const SEATS = 3;

const isStation = (s) => s === 'helm' || s === 'weapons' || s === 'eng';
const taken = (crew, i) => i >= 0 && i < SEATS && !!crew.on[i];

export function makeCrew() {
  return { on: [false, false, false], owner: { helm: -1, weapons: -1, eng: -1 }, manual: false, fp: false };
}

export function seats(crew, out = []) {
  out.length = 0;
  for (let i = 0; i < SEATS; i++) if (crew.on[i]) out.push(i);
  return out;
}

export function count(crew) {
  let n = 0;
  for (let i = 0; i < SEATS; i++) if (crew.on[i]) n++;
  return n;
}

export function roles(crew, i, out = []) {
  out.length = 0;
  for (const s of STATIONS) if (crew.owner[s] === i) out.push(s);
  return out;
}

export const ownerOf = (crew, s) => (isStation(s) ? crew.owner[s] : -1);

export function freeSeat(crew) {
  for (let i = 0; i < SEATS; i++) if (!crew.on[i]) return i;
  return -1;
}

// Stations held by seat i (a count, no allocation).
function held(crew, i) {
  let n = 0;
  for (const s of STATIONS) if (crew.owner[s] === i) n++;
  return n;
}

export function deal(crew) {
  const S = seats(crew), o = crew.owner;
  if (S.length === 0) { o.helm = o.weapons = o.eng = -1; return; }
  if (S.length === 1) { o.helm = o.weapons = o.eng = S[0]; return; }
  if (S.length === 2) { o.helm = S[0]; o.weapons = S[crew.fp ? 1 : 0]; o.eng = S[crew.fp ? 0 : 1]; return; }
  o.helm = S[0]; o.weapons = S[1]; o.eng = S[2];
}

export function setView(crew, on, lobby = false) {
  if (!!crew.fp === !!on) return false;
  crew.fp = !!on;
  const S = seats(crew), o = crew.owner, was = snapshot(crew);
  if (S.length !== 2) return false;
  if (lobby && !crew.manual) deal(crew);
  else if (on ? o.helm === o.weapons : !crew.manual && o.helm === o.eng) { // the pilot trades weapons for engineering, or back
    const w = o.weapons; o.weapons = o.eng; o.eng = w;
  }
  return changed(was, crew);
}

export function join(crew, lobby = false) {
  const i = freeSeat(crew);
  if (i < 0) return -1;
  const before = count(crew);
  crew.on[i] = true;
  if (lobby && !crew.manual) { deal(crew); return i; }
  if (before === 0) { for (const s of STATIONS) crew.owner[s] = i; return i; }
  // The donor: most stations, lowest index on a tie. With n <= 2 it holds two or more, so it keeps one.
  let donor = -1, most = 0;
  for (let j = 0; j < SEATS; j++) {
    if (j === i || !crew.on[j]) continue;
    const h = held(crew, j);
    if (h > most) { most = h; donor = j; }
  }
  if (crew.fp && crew.owner.helm === donor && crew.owner.weapons === donor) { crew.owner.weapons = i; return i; } // 3D mode: the newcomer gets the gun sight
  for (let k = STATIONS.length - 1; k >= 0; k--) {
    const s = STATIONS[k];
    if (crew.owner[s] === donor) { crew.owner[s] = i; break; }
  }
  return i;
}

export function leave(crew, i, lobby = false) {
  if (!taken(crew, i)) return null;
  const n = count(crew);
  if (n <= 1 && !lobby) return null;   // somebody has to fly this thing
  const moved = [];
  if (n <= 1) {   // the last seat leaves the lobby: a fresh, empty crew
    crew.on[i] = false;
    for (const s of STATIONS) crew.owner[s] = -1;
    crew.manual = false;
    return { seat: i, moved };
  }
  if (lobby && !crew.manual) {
    const was = { helm: crew.owner.helm, weapons: crew.owner.weapons, eng: crew.owner.eng };
    crew.on[i] = false;
    deal(crew);
    for (const s of STATIONS) if (was[s] === i) moved.push([s, crew.owner[s]]);
    return { seat: i, moved };
  }
  for (const s of STATIONS) {
    if (crew.owner[s] !== i) continue;
    let to = -1, fewest = Infinity;
    for (let j = 0; j < SEATS; j++) {
      if (j === i || !crew.on[j]) continue;
      const h = held(crew, j) + (crew.fp && crew.owner[s === 'helm' ? 'weapons' : 'helm'] === j && s !== 'eng' ? 0.5 : 0); // 3D: not both windows
      if (h < fewest) { fewest = h; to = j; }
    }
    crew.owner[s] = to;
    moved.push([s, to]);
  }
  crew.on[i] = false;
  return { seat: i, moved };
}

export function take(crew, i, s) {
  if (!taken(crew, i) || !isStation(s)) return null;
  const j = crew.owner[s];
  if (j === i) return null;   // already yours: the deny blip
  const mine = roles(crew, i);
  crew.owner[s] = i;
  let gave = null;
  if (j >= 0 && held(crew, j) === 0 && mine.length) { gave = mine[0]; crew.owner[gave] = j; }
  crew.manual = true;
  return { seat: i, station: s, from: j, gave };
}

const _ring = [];
export function rotate(crew) {
  const S = seats(crew, _ring), n = S.length;
  if (n < 2) return false;
  for (const s of STATIONS) {
    const k = S.indexOf(crew.owner[s]);
    crew.owner[s] = S[(k + 1) % n];
  }
  crew.manual = true;
  return true;
}

export function problems(crew, lobby = false) {
  if (!crew || !Array.isArray(crew.on) || crew.on.length !== SEATS || !crew.owner) return 'not a crew';
  const n = count(crew);
  if (n === 0) {
    if (!lobby) return 'nobody is aboard';
    for (const s of STATIONS) if (crew.owner[s] !== -1) return `${s} is owned by an empty crew`;
    return null;
  }
  for (const s of STATIONS) {
    const o = crew.owner[s];
    if (!Number.isInteger(o) || o < 0 || o >= SEATS) return `${s} has no owner`;
    if (!crew.on[o]) return `${s} belongs to free seat ${o}`;
  }
  for (let i = 0; i < SEATS; i++) if (crew.on[i] && held(crew, i) === 0) return `seat ${i} holds nothing`;
  return null;
}

export function snapshot(crew, out = {}) {
  out.helm = crew.owner.helm; out.weapons = crew.owner.weapons; out.eng = crew.owner.eng;
  return out;
}

export const changed = (snap, crew) => snap.helm !== crew.owner.helm || snap.weapons !== crew.owner.weapons || snap.eng !== crew.owner.eng;

export function syncPlayers(crew, players) {
  const n = count(crew);
  for (const pl of players) { pl.roles = roles(crew, pl.seat); pl.crewSize = n; }   // a fresh array: never mutate a shared one
  return players;
}
