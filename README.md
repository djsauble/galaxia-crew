# Galaxia Crew

A local co-op space game for 1 to 3 players on one screen. You all fly the **same ship**,
each from your own station, across a galaxia of fluffy animal planets, and a few wild ones nobody lives on.

There is one big shared view of your ship, the same for 1, 2 or 3 players. With 2 or 3 players you can also
climb inside: in [3D mode](#3d-mode) the pilot looks out of the cockpit and the gunner looks through the gun
sight. Along the bottom of the
screen sits the **station dock**: a HELM, a WEAPONS and an ENGINEERING panel, each tagged with the
number and colour of the player who holds it and showing that player's own buttons. Hull, shields,
the mission objective, gold and the radar are shown once, for everybody.

- **Helm** flies the ship, brakes, fires the drive's maneuver, plots a course through gravity, runs the
  warp map and hails planets.
- **Weapons** aims, fires the main gun and the heavy weapon, and picks which part of an enemy to knock out.
- **Engineering** shares power between guns, engines, shields and radar, repairs, points the shields
  fore or aft, fires the defense gadget and burns energy cells.

Playing solo, you are the captain of everything. With 2 players, one person flies and fights while the
other runs engineering, or split the stations any other way you like. With 3 players, everyone gets a
station. Swapping is one button away, so everybody gets a turn at everything.

It is a static site: no build step, no server code, no downloads at runtime, no dependencies.
3D is drawn with a vendored copy of three.js, all the art is made in code, and the music and sound
effects are synthesised live with WebAudio.

## Play locally

Browsers will not load JavaScript modules from `file://`, so serve the folder:

```sh
npm start                          # same as: python3 -m http.server 8080
node tests/smoke/serve.mjs . 8080  # or the same thing without Python
```

Then open <http://localhost:8080>. Chrome or Edge give the best controller support.
Sound starts after the first key press or click (browsers insist).

## Host on GitHub Pages

1. Push this folder to a GitHub repository.
2. In the repository, open **Settings → Pages**.
3. Under **Build and deployment**, choose **Deploy from a branch**, pick `main` and `/ (root)`.

That's it. Every path in the game is relative, so it works from `https://<you>.github.io/<repo>/`.
The empty `.nojekyll` file tells Pages to serve the files as they are.

## Getting started

On the title screen each player joins with their own device: **A** (or **Start**) on a controller,
**Space** on the WASD + mouse keyboard, **Right Shift** on the arrow-keys keyboard. Controllers are the
intended way to play (any pad the browser sees as a standard gamepad), and two people can share one
keyboard. Up to three players can join.

Everyone picks a station (or keeps the one they were dealt), then ticks READY. Pick **CONTINUE** or a
**NEW GAME** as Adventurers or Pirates, and when everybody is ready the ship launches. Role cards show
each player their job for a moment when the game starts and after a swap. With 2 or 3 players the title also
offers **CLASSIC** or **3D**.

- **Adventurers** start in a nimble Tri-Cannon with 100 gold at Hopperion. Everybody likes you a little.
  Pirates will pester you.
- **Pirates** start in a patched-up Rustbucket with Getaway Boosters and 250 gold at Scallywag Rock.
  Nobody trusts you (yet). The law will pester you.

## Controls

Every button below comes from one table, `src/bindings.js`, which also draws the key chips on the dock,
in messages and on the pause menu's **How to play** card. So the screen always shows the right buttons for
whoever holds each station. Pick your device's table and read the column for the station(s) you hold.

| Controller | Solo captain | Pilot + gunner | Helm | Weapons | Engineering | Helm + eng | Weapons + eng |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **HELM** | | | | | | | |
| Fly | `L-stick` | `L-stick` | `L-stick` |  |  | `L-stick` |  |
| Thrust | push `L-stick` far | push `L-stick` far | `RT` |  |  | `RT` |  |
| Brake | `LT` | `LT` | `LT` |  |  | `LT` |  |
| Maneuver * | `LB` | `LB` | `LB` |  |  | `LB` |  |
| Warp map | `Y` | `Y` | `Y` |  |  | `Y` |  |
| Hail a planet | `A` | `A` | `A` |  |  | `A` |  |
| **WEAPONS** | | | | | | | |
| Aim | `R-stick` | `R-stick` |  | either stick |  |  | either stick |
| Fire the main gun | `RT` | `RT` |  | `RT` or `LT` or `A` |  |  | `RT` |
| Heavy weapon * | `RB` | `RB` |  | `RB` or `B` |  |  | `RB` |
| Target part | `X` | `X` |  | `X` |  |  | `X` |
| **ENGINEERING** | | | | | | | |
| Move power | `D-pad` |  |  |  | `L-stick` or `D-pad` | `D-pad` | `D-pad` |
| Pick what to repair |  |  |  |  | `L-stick` or `D-pad` on the REPAIR row |  |  |
| Repair | hold `B` |  |  |  | hold `A` or `RT` | hold `B` | hold `B` |
| Shield focus | `R3` (cycles) |  |  |  | `LB` aft, `RB` fore | `R3` (cycles) | `R3` (cycles) |
| Gadget * | `L3` |  |  |  | `X` | `L3` | `L3` |
| Energy cell | `D-pad` to the CELL row, then right |  |  |  | hold `Y` | `D-pad` to the CELL row, then right | `D-pad` to the CELL row, then right |
| **EVERYONE** | | | | | | | |
| Swap stations | `Back` | `Back` | `Back` | `Back` | `Back` | `Back` | `Back` |
| Pause | `Start` | `Start` | `Start` | `Start` | `Start` | `Start` | `Start` |

| Keyboard: WASD + mouse | Solo captain | Pilot + gunner | Helm | Weapons | Engineering | Helm + eng | Weapons + eng |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **HELM** | | | | | | | |
| Fly | `WASD` | `WASD` | `WASD` |  |  | `WASD` |  |
| Thrust | `Space` | `Space` | `Space` |  |  | `Space` |  |
| Brake | `Shift` | `Shift` | `Shift` |  |  | `Shift` |  |
| Maneuver * | `Q` | `Q` | `Q` |  |  | `Q` |  |
| Warp map | `T` | `T` | `T` |  |  | `T` |  |
| Hail a planet | `F` | `F` | `F` |  |  | `F` |  |
| **WEAPONS** | | | | | | | |
| Aim | `Mouse` | `Mouse` |  | `Mouse`, or hold `WASD` |  |  | `Mouse`, or hold `WASD` |
| Fire the main gun | `Click` | `Click` |  | `Click` or `Space` |  |  | `Click` or `Space` |
| Heavy weapon * | `R-click` or `E` | `R-click` or `E` |  | `R-click` or `E` |  |  | `R-click` or `E` |
| Target part | `R` | `R` |  | `R` |  |  | `R` |
| **ENGINEERING** | | | | | | | |
| Move power | `1-4` |  |  |  | `WASD` or `1-4` | `1-4` | `1-4` |
| Pick what to repair |  |  |  |  | `A` or `D` on the REPAIR row |  |  |
| Repair | hold `Z` |  |  |  | hold `Space` or `Z` | hold `Z` | hold `Z` |
| Shield focus | `X` aft, `C` fore |  |  |  | `X` aft, `C` fore | `X` aft, `C` fore | `X` aft, `C` fore |
| Gadget * | `V` |  |  |  | `V` | `V` | `V` |
| Energy cell | hold `G` |  |  |  | hold `G` | hold `G` | hold `G` |
| **EVERYONE** | | | | | | | |
| Swap stations | `Tab` | `Tab` | `Tab` | `Tab` | `Tab` | `Tab` | `Tab` |
| Pause | `Esc` or `P` | `Esc` or `P` | `Esc` or `P` | `Esc` or `P` | `Esc` or `P` | `Esc` or `P` | `Esc` or `P` |

| Keyboard: arrow keys | Solo captain | Pilot + gunner | Helm | Weapons | Engineering | Helm + eng | Weapons + eng |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **HELM** | | | | | | | |
| Fly | `Arrows` | `Arrows` | `Arrows` |  |  | `Arrows` |  |
| Thrust | `Arrows` | `Arrows` | `Enter` |  |  | `Enter` |  |
| Brake | `/` | `/` | `/` |  |  | `/` |  |
| Maneuver * | `R-Shift` | `R-Shift` | `R-Shift` |  |  | `R-Shift` |  |
| Warp map | `M` | `M` | `M` |  |  | `M` |  |
| Hail a planet | `H` | `H` | `H` |  |  | `H` |  |
| **WEAPONS** | | | | | | | |
| Aim | `Arrows` (where you fly) | `Arrows` (where you fly) |  | `Arrows` |  |  | `Arrows` |
| Fire the main gun | `Enter` | `Enter` |  | `Enter` |  |  | `Enter` |
| Heavy weapon * | `,` | `,` |  | `,` |  |  | `,` |
| Target part | `.` | `.` |  | `.` |  |  | `.` |
| **ENGINEERING** | | | | | | | |
| Move power | `7-0` |  |  |  | `Arrows` or `7-0` | `7-0` | `7-0` |
| Pick what to repair |  |  |  |  | `Left` or `Right` on the REPAIR row |  |  |
| Repair | hold `K` |  |  |  | hold `Enter` or `K` | hold `K` | hold `K` |
| Shield focus | `;` aft, `'` fore |  |  |  | `;` aft, `'` fore | `;` aft, `'` fore | `;` aft, `'` fore |
| Gadget * | `L` |  |  |  | `L` | `L` | `L` |
| Energy cell | hold `O` |  |  |  | hold `O` | hold `O` | hold `O` |
| **EVERYONE** | | | | | | | |
| Swap stations | `\` or `Tab` | `\` or `Tab` | `\` or `Tab` | `\` or `Tab` | `\` or `Tab` | `\` or `Tab` | `\` or `Tab` |
| Pause | `Esc` or `P` | `Esc` or `P` | `Esc` or `P` | `Esc` or `P` | `Esc` or `P` | `Esc` or `P` | `Esc` or `P` |

- `*` The maneuver, heavy weapon and gadget buttons work once that tech line has an item fitted
  (see [the tech grid](#the-tech-grid)). Until then the dock leaves them out.
- **Flying.** The fly stick or keys point the ship's nose. Push the stick past halfway and the ship thrusts
  that way too (on a keyboard the fly keys always do). The thrust button pushes without turning. The
  dashed line ahead of the ship is where gravity will take you.
- **Aiming.** Point near an enemy and the guns lock on. **Target part** cycles HULL, ENGINE, WEAPONS, HELM
  and REACTOR, so the gunner can knock out one station at a time.
- **Power.** Up and down move the engineering cursor over its rows: GUNS, ENGINES, SHIELDS, RADAR, then
  REPAIR for an engineer with no other station, or CELL for an engineer who also flies or shoots. Left and
  right take a pip off that system or put one on. The number keys put a pip straight onto GUNS, ENGINES,
  SHIELDS and RADAR (`1` to `4`, or `7` `8` `9` `0`).
- **Repairs.** Hold repair to fix the worst problem first. On the REPAIR row, left and right pick a
  target instead: AUTO, HULL or one station. Hull repairs eat rations.
- **Shield focus** steps between AFT, EVEN and FORE. `R3` cycles EVEN, FORE, AFT.
- **Energy cell.** Hold the button half a second (a ring fills), or press right on the CELL row, to refill
  the shields and gun energy at once. Each warp jump uses a cell too.
- **Trigger safety.** While you are sneaking, fire and heavy need a 0.6 s hold, so nobody gives the crew
  away by accident.
- **Keyboard extras.** `Esc` or `P` pauses and `Tab` opens the swap screen, whoever presses them. Until an
  arrow-keys player joins, the WASD keyboard also gets `M` for the warp map and the arrow keys, `Enter` and
  `Backspace` in menus. With a mouse you can click the swap and pause buttons on the dock's rail.

Menus, the title and the swap screen use the same buttons for everyone:

| In menus | Controller | WASD + mouse | Arrow keys |
| --- | --- | --- | --- |
| Join the crew | `A` or `Start` | `Space` | `R-Shift` |
| Move | `L-stick` or `D-pad` | `WASD` | `Arrows` |
| OK | `A` | `Space` or `F` | `Enter` |
| Back | `B` | `C` or `Esc` | `Backspace` or `Esc` |
| Everybody rotate (swap screen) | `Y` | `R` | `.` |
| Ready (title), done (swap screen) | `Start` | `P` | `P` |
| Leave the crew | hold `B` for a second | hold `C` | hold `Backspace` |

Start / Esc pauses. The pause menu has Resume, Swap stations (Add a player when solo), How to play (every
player's buttons, and what each power pip does right now), View (classic or 3D, with 2 or 3 players), Music, Control hints, Swap reminders,
Fullscreen, and Save and quit to title. If a controller drops out the game pauses and offers to carry on
without it.

## 3D mode

Same ship, same campaign, same save, seen from the inside. The screen splits in two: the **cockpit** on the left
for the pilot and the **gun sight** on the right for the gunner, with the station dock below. It is
harder than the classic view, because nothing aims for you.

Pick **3D** on the title screen (2 or 3 players), or change the **View** on the pause menu whenever you like,
even in the middle of a mission. If somebody leaves and one player is left, the game goes back to the view from
above, and offers 3D again when a second player joins.

| In 3D | Controller | WASD + mouse | Arrow keys |
| --- | --- | --- | --- |
| Turn left and right | `L-stick` left, right | `A` `D` | `Left` `Right` |
| Thrust | `RT` or `L-stick` up (the pilot who also shoots: `L-stick` up) | `W` or `Space` | `Up` |
| Brake | `LT` or `L-stick` down | `S` or `Shift` | `Down` or `/` |
| Aim | `R-stick` (a gunner with no other job: either stick) | the mouse; `WASD` also turn the view for a gunner who does not fly | `Arrows` |
| Fire what you look through | as in the classic view | as in the classic view | as in the classic view |
| Change sight | `X` | `R` | `.` |
| Heavy weapon, without changing sight | as in the classic view | as in the classic view | as in the classic view |

Engineering, the menus and everything else keep their buttons. One player on the arrow keys who both flies and
shoots steers and aims with the same keys: the guns follow the nose and find the height by themselves.

- **No lock, no target part.** A shot goes where the crosshair is, and it hurts what it lands on. Put the
  crosshair on an engine to knock out the engine, on a gun to silence the gun. The target card names the part
  you are looking at (or HULL), and parts show their damage. You can only hit what you can see, so the pilot
  has to fly round to the side with the engines.
- **The guns help a little.** The sight slows down over a target, and a shot at a moving ship is aimed ahead of
  it for you. Ships weave up and down as well as left and right, so the gunner follows them both ways.
- **Two sights.** The heavy weapon has its own sight: change over, and the trigger fires the heavy weapon.
  Powder Kegs look out of the back.
- **Ships are bigger** in 3D, so there is something to aim at. Their hits hurt more, and at high levels their
  gunners aim better too. Parts that were aimed at break faster and take longer to mend.
- **Jammed** means the sight is scrambled: no target card and no aiming ahead, but the guns still fire straight.

## Swapping stations

Press your swap button (`Back`, `Tab` or `\`) at any time in flight, or pick **Swap stations** on the
pause menu or in any planet's menu. The game waits while the swap screen is open.

- Move your own cursor to a station and press OK to take it. Whoever had it gets yours.
- **Everybody rotate** shuffles every station along one seat.
- New players join right here (A, Space or Right Shift). A controller or keyboard that is not in the crew
  yet gets a little reminder of how to join when it presses something.
- Hold `B` (or `C`, or `Backspace`) for a second to leave the crew. Somebody has to stay and fly!
- When you go back to the ship, only the name tags on the dock move. Role cards remind everyone of their
  new job.
- After each mission, with 2 or more players, the game asks "Want a turn at another station?". Turn that
  off with **Swap reminders** on the pause menu.

## How the game works

### Hull, armor and shields

Every ship has **hull** (its health), **armor** (it shaves a share off every hit that reaches the hull,
always on) and **energy shields** on top. The shields come in two halves, **FORE** and **AFT**, and a hit
lands on the half facing it. When a half is empty, hits go to the hull (less armor).

The engineer sets the **shield focus**: EVEN splits the shields 50/50, FORE or AFT puts 80% on that side
(the charge slides across in a second or so). Point them FORE to charge in, AFT to run away. Enemies
have the same two halves. Most fly EVEN, but the Fantasy's fighters and frigates charge in strong at the
front, the Pirates' run strong at the back, bulwark escorts are nearly all fore, and flagships turn their
strong side toward you, so the helm can fly round to the soft side. The halves show as glowing domes around
every ship and as fore/aft bars on the HUD, for your ship and for the gunner's target.

Every ship also has five **stations**: helm, engine, reactor, main gun and heavy weapon. Hit one hard
enough and it goes OFFLINE for a while: no steering without the helm, no thrust or maneuver without the
engine, power and shield focus stuck without the reactor, and no firing without the gun stations. That
works on enemies (the gunner's target part) and on you (the engineer's repairs). Some
weapons add statuses too: **burning** (hold repair to put it out), **bubbled** (slowed; the helm's
maneuver pops it), **stunned** and **jammed** (no lock).

### Power

The engineer shares the reactor's pips (6 in a class 1 hull, 7 in class 2, 8 in class 3, at most 4 per
system):

- **GUNS**: gun energy and damage.
- **ENGINES**: thrust, warp charge and maneuver recharge.
- **SHIELDS**: shield size and recharge, and gadget recharge.
- **RADAR**: lock range, scan speed, how far ahead the gravity line reaches; from 2 pips the gunner sees
  every enemy part.

### The tech grid

A ship has four **tech lines** and each line holds one item, so there is nothing to switch between:

| Line | Who uses it | How | Stock |
| --- | --- | --- | --- |
| Main gun | Weapons | hold fire | Plasma Repeater |
| Heavy weapon | Weapons | press (it reloads) | none |
| Defense | Engineering | a passive bonus, plus a press **gadget** | none |
| Drive | Helm | a passive bonus, plus a press **maneuver** | none |

The items make a 4 × 4 grid, one column per faction:

| | The Men | The Plushies | The Fantasy | The Pirates |
| --- | --- | --- | --- | --- |
| **Main gun** | Disintegration Ray: a beam that melts hulls | Bubble Blaster: slow bubbles that trap ships and gobble shots | Stormcaller: lightning that hops between enemies | Scrap Cannon: a close-range blast that swats missiles |
| **Heavy weapon** | Singularity Torpedo: a hungry gravity well, then FWOOMP | Cuddle Swarm: little homing rockets that split up | Dragonfire: a cone of flame that keeps ships burning | Powder Kegs: barrels of boom rolled out the back |
| **Defense** | Aegis Lattice: bigger shields; OVERCHARGE | Nano-Stitch: self-repair; PATCH-UP | Dwarven Plate: more hull and armor; BRACE | Smoke & Mirrors: enemies aim worse; SMOKESCREEN |
| **Drive** | Blink Drive: faster warp; BLINK | Springy Thrusters: tighter turns, harmless bumps; BOING | Ram Prow: more thrust; RAMMING SPEED | Getaway Boosters: more speed; AFTERBURN |

- **One pick per line, per ship.** Buying Mk I of a faction's item locks the other three items on that
  line for that ship.
- **Marks.** Each item has Mk I, Mk II and Mk III. Marks are modest steps, and every Mk III adds a perk
  (Punch-Through, Bubble Trouble, Forked, Hot Scrap, Event Horizon, Hug Pile, Wildfire, Sticky Fuse, Surge,
  Double Stitch, Spiked, Sucker Punch, Double Blink, Return to Sender, Bull Rush, Kick-Start).
- **Where to buy.** Only at that faction's planets. The lab worlds and Scallywag Rock fit Mk I to III;
  the shipyard worlds fit Mk I only.
- **Reputation gates.** Mk I needs the faction at NEUTRAL or better, Mk II at FRIENDLY, and Mk III at ALLIED,
  which only your pledged ally can be. A finished ship carries Mk III of your ally's items and at most Mk II
  of anyone else's.
- **Refits.** Any shipyard can strip a line for half its price back (80% at Grizzelda's Great Forge), so a
  choice is costly but never a trap.
- **Ordnance** is the one ammo type. The Singularity Torpedo, the Cuddle Swarm and the Powder Kegs use
  it. Stores sell it, and while your heavy weapon needs it, every docking tops it up to 4 for free.
- **You can see it.** Every item bolts a part onto the ship, and marks make it bigger and fancier. The tech
  bay and the shipyard show a spinning 3D preview.

### Ships

There are three hull classes. Each class step roughly doubles hull and shields and carries more gun
barrels, so a brand-new class 2 ship beats a fully upgraded class 1 ship. Tech belongs to each ship: a new
ship starts with empty lines. Ships you own wait in the hangar with their tech, and any shipyard swaps you
between them for free.

| Class | Hull | Sold at | Needs | Perk |
| --- | --- | --- | --- | --- |
| 1 | Tri-Cannon (adventurers' starter) | Vulpina, Bambu, Grizzelda | NEUTRAL | Triple Spread: three cannons; stock plasma fires all three at once |
| 1 | Rustbucket (pirates' starter) | Scallywag Rock | NEUTRAL | Finders Keepers: one kill in three drops free supplies |
| 2 | Lancer (Men) | Vulpina | FRIENDLY | Clever Computer: RADAR acts one pip stronger |
| 2 | Snugglecraft (Plushies) | Bambu | FRIENDLY | Squishy: bumps, crashes and rams hurt half as much |
| 2 | Longship (Fantasy) | Grizzelda | FRIENDLY | Feast Hall: rations last twice as long |
| 2 | Marauder (Pirates) | Scallywag Rock | FRIENDLY | Finders Keepers |
| 3 | Destiny (Men) | Vulpina | ALLIED | Clever Computer |
| 3 | Big Hug (Plushies) | Bambu | ALLIED | Squishy |
| 3 | Mountain King (Fantasy) | Grizzelda | ALLIED | Feast Hall |
| 3 | Kraken (Pirates) | Scallywag Rock | ALLIED | Finders Keepers |

The class also caps how tough the jobs on offer get: up to level 5 in a class 1 hull, 7 in class 2, 8 in
class 3. Bigger ship, bigger jobs, bigger pay.

### Bumps, crashes and rams

- A plain **COLLISION** hurts both ships a little, more the faster you meet, and the smaller ship gets
  the worst of it. Hitting a planet or a rock is a **CRASH**, and the sun is hot.
- Springy Thrusters make bumps and crashes harmless: BOUNCE! Squishy hulls take half.
- The **Ram Prow** is a big pointy part bolted to your nose. Its **RAMMING SPEED** is a short burst: the
  first enemy you hit takes big damage that grows with your speed and goes through most armor, gets
  knocked back and stunned, and you take nothing. The HUD shouts **RAM!**
- Enemy rammers warn you before they charge. Dodge!

### Missions and story chapters

Hail a planet and open **Missions** for its board: up to four jobs, mixing the planet's own signature job,
its faction's jobs and common jobs anyone might offer. Once you have sworn an oath, your ally's boards also
post the next story chapter (★). You hold one mission at a time; abandoning one costs a little trust with
whoever gave it.

A mission is a list of stages: go somewhere, destroy, scan (hold still with radar power), escort, defend,
collect pickups, deliver (hail a planet), disable without destroying, evade, sneak past lookouts, or
survive. Stages come with surprises (ambushes, reinforcements, timers, solar flares, rocks, dust clouds,
mines, thieves), and many missions have a **bonus** objective for extra gold. Every station gets moments
to shine. The HUD's objective strip says what to do next and how far along you are, and markers or edge
arrows point the way.

There are 23 regular missions (a common pool, a pool for each faction, and one signature mission per
planet) and 12 story chapters, three per faction (all listed under [debug URL parameters](#debug-url-parameters)).
Finished missions raise the crew's level (1 to 8), and the boards offer jobs at that level, capped by your
hull class.

**The helping hand.** Nothing is a dead end. If an objective fails (the convoy is lost, the clock runs out)
or the ship is destroyed, that part of the mission simply starts again, and every failed try makes the
mission a notch easier, up to three notches: fewer and weaker enemies, more time on the clock, sturdier
friends to look after, shorter scans, slower chasers. A failed objective costs no gold. When a stage wants
something disabled, the HUD tells the gunner which part to hit.

### Reputation and the oath

There are four factions: **the Men** (smart, flimsy and determined), **the Plushies** (adorable and
mischievous), **the Fantasy** (elves, dwarves and orcs) and **the Pirates** (gimme gold). Each one sees
you as HOSTILE, WARY, NEUTRAL, FRIENDLY or ALLIED.

- Missions raise your standing with whoever gave them, and some lower it with whoever you flew against.
- WARY factions keep their tech bay closed and only have odd jobs. HOSTILE factions' patrols attack on
  sight and their planets want a fine before you can dock.
- When a faction trusts you enough (reputation 50 and 4 missions done for them), its planets offer the
  **oath**. Every player holds OK together to swear it.
- Allies get Mk III tech, the faction's flagship, an allegiance perk, their colours on your hull, a home
  port with free repairs, and the story chain. The perks: **Destiny Core** (the Men: +1 power pip),
  **Emergency Stuffing** (the Plushies: once per trip, a blow that would destroy you leaves you at 30%
  hull), **Fellowship Wingman** (the Fantasy: a brave fighter flies beside you), **Plunder** (the Pirates:
  double gold from every ship you defeat).
- Pledging has a price: your ally's rivals (the other two war factions, or all three for a Pirate ally)
  cool toward you, and everyone else tops out at 45 reputation and is slower to win over.
- Unpledged crews are free agents: they work for anyone and buy Mk I and Mk II wherever they are liked.

The **story chain** has three chapters from your ally, against the rival who likes you least. Chapter 1
is ready as soon as you swear; two regular jobs come between chapters. Chapter 3 is the final battle
against the enemy's flagship. Win it and there is peace, a crown on your ship, hero prices with your ally,
LEGEND jobs on every board, and a trophy on the title screen. You can keep flying afterwards.

### Planets

| Planet | Faction | Role | Tech bay | Shipyard | Signature service | Signature mission |
| --- | --- | --- | --- | --- | --- | --- |
| Whiskeron (cat) | the Men | The Whiskeron Institute (lab) | Mk I to III | | Reactor Overclock: +1 power pip until the next mission ends | Sunny Side Up |
| Vulpina (fox) | the Men | Vulpina Fleet Yards (shipyard) | Mk I | Tri-Cannon, Lancer, Destiny | Destiny Insurance: your next tow is free | The Fox Trot |
| Hopperion (bunny) | the Plushies | The Royal Toy Workshop (lab) | Mk I to III | | Glitter Wash: encounter tricks work more often | The Great Egg Hunt |
| Bambu (panda) | the Plushies | The Bambu Stuffing Yards (shipyard) | Mk I | Tri-Cannon, Snugglecraft, Big Hug | Bamboo Buffet: full rations, repairs 50% faster until the next mission ends | The Great Pillow Fight |
| Grizzelda (bear) | the Fantasy | The Great Forge (shipyard) | Mk I | Tri-Cannon, Longship, Mountain King | The Great Reforge: strip a tech line for 80% back | The Honey Run |
| Quillhaven (owl) | the Fantasy | The Owlery (lab) | Mk I to III | | The Owl Oracle: what your mission will throw at you | Keep the Lamp Lit |
| Scallywag Rock (raccoon) | the Pirates | The Rock Bazaar (port) | Mk I to III | Rustbucket, Marauder, Kraken | Honest Mabel's Slightly Forged Papers: a grumpy faction goes back to NEUTRAL | The Belt Run |

Every planet's menu also has **Stores** (repairs, rations, energy cells, ordnance), **Swap stations**,
**Allegiance** (what that faction offers its allies), a chat with its leader, and **Launch**. Prices
depend on the planet and on how much its faction likes you. Out in open space you may also be hailed by
travellers: pirate shakedowns, customs checks, hug taxes, a wandering bard, bounty hunters, recruiters,
care packages and more.

### Exploring wild planets

Five worlds have no shops, no docks and no manners. Each one hides three places to find:

| World | Looks like | Places |
| --- | --- | --- |
| Mossball | moss and mushrooms | Snoring Cave, Mushroom Choir, Lost Picnic |
| Puddle | one big ocean | Bubble Wreck, Bobbing Bottle, Giant Plughole |
| Crumble | desert | Robot Bakery, Tumbleweed Derby, Echo Crater |
| Brrr | ice | Penguin Vote, Ship in an Ice Cube, Ice Cream Geyser |
| Grumble | lava | Hiccup Volcano, Dragon Laundry, Wobbly Tooth |

Warp there or fly there like to any planet. A visit needs everybody:

- **Helm** flies low, into the scan ring just above a place, and slows down. Hovering, a low orbit and sitting on
  the ground all count.
- **Engineering** gives **RADAR** power. With 2 pips a scan takes 7 seconds, and more pips are faster. What you
  have scanned stays scanned if you have to leave.
- **Weapons** clears whatever guards the place first: old door locks, an old cannon, or somebody who got here
  before you.

When the scan is done you meet whoever lives there and choose what to do. Some choices always work and some
are a gamble, and the row says which. Every world has one **upgrade** (a mark for something on your ship), one
**treasure** (a small bonus that stays with your crew for good) and one place with **supplies**, which grow back after
a few missions. A bad choice costs a bit of gold or a knock to the hull, or somebody grumpy turns up for a fight.

Landing on an inhabited planet has surprises too. Now and then something is going on when you dock (a
birthday, a parrot, a very good queue), and some of these visits end with a rumour that marks a wild place on your map.

### The tow truck

Getting destroyed is not the end. A tow truck brings you back to the last planet you docked at (or, if
that planet is hostile, your home port or the nearest friendly planet), fully patched up, with at least
3 rations and an energy cell. The first tow is free. After that it costs 20% of your gold, at most 150
(10%, at most 75, once you have sworn an oath), and it is free with Destiny Insurance or when your ally
tows you home. A mission in progress rewinds to its last checkpoint, a notch easier. Boosts bought from
planet services wear off.

### Saves

The game saves in the browser (localStorage) whenever you dock, launch, finish or abandon a mission, get
towed or swear an oath, and when you save and quit. **CONTINUE** on the title screen picks it up, and a
new game asks before it replaces a save. Trophies are kept separately, so they survive a new crew.
`?auto` and `?scenario` runs never save.

Saves from the first version of the game still load. They are converted once: old upgrades, spare
weapons and ammo are traded in for gold; your hull becomes its nearest match (the Tri-Cannon stays a
Tri-Cannon, the old destroyer becomes a Rustbucket, and the old dreadnought becomes the flagship of the
faction you won with, or else the frigate of the faction that likes you best); reputation and progress
carry over; and a crew that had already won stays allied with its winning side. A quest in progress is
cancelled, with no penalty. A WELCOME BACK screen explains the changes, and the original save is kept
under a backup key.

| localStorage key | What |
| --- | --- |
| `galaxia-crew-save-v2` | the saved crew |
| `galaxia-crew-save-v1` | a first-version save, read once and converted |
| `galaxia-crew-save-v1-backup` | the original first-version save, kept after converting |
| `galaxia-crew-trophies` | the factions you have won with |

## Project layout

```
index.html              the page: the 3D canvas, the HUD canvas and src/main.js
package.json            npm scripts (no dependencies)
src/main.js             boot, the title / play / gallery modes, the frame loop, saves, swaps, debug URL parameters
src/bindings.js         every button for every device and station combination: controls, hints and chips
src/input.js            controllers, two keyboards and the mouse, turned into the crew's controls
src/seats.js            who holds which station: join, leave, take, rotate
src/loop.js             the fixed-step loop
src/fpview.js           3D mode: the gunner's sight and the pilot's wheel, from sticks, keys and mouse
src/storage.js          localStorage: saves, converting first-version saves, trophies
src/sim/                the simulation: pure and deterministic, no DOM or three.js, runs in Node
  game.js               simStep, the one step the browser, the bots and every test use
  world.js core.js util.js                       the world, gravity and the tick order; shared helpers
  ships.js damage.js crew.js                     ships and power; hull, armor, shields, stations; the crew's controls
  weapons.js heavies.js gadgets.js collide.js    main guns; heavy weapons; defense and drive items; bumps and rams
  fp.js                                          3D mode: heights, ship parts, what is under the crosshair, and its numbers
  enemies.js ai.js                               enemy ships and how they fly and fight
  missions.js spawns.js objectives.js complications.js hint.js props.js    the mission framework
  campaign.js dialogs.js shopnodes.js encounters.js tips.js save.js        campaign, planet menus, shops, encounters, tips, saves
  bots.js botmission.js autopilot.js scenarios.js                          the bot crew, debug starts and reference fights
  data.js hulldata.js techdata.js fleetdata.js anchors.js                  world, hull, tech and enemy tables
  wilds.js planetevents.js wilddata.js           wild worlds, what happens on a visit, and every word and number of both
  campdata.js camptext.js                        campaign numbers and every campaign line
  missiondata.js mtemplates.js mstory.js         mission tunables, the 23 missions and the 12 story chapters
src/render/             three.js and the 2D HUD
  scene.js camera.js light.js sky.js bodies.js   the one view and its camera, lighting, space, planets and the sun
  shipkit.js shipdata.js hulls.js npchulls.js modules.js   the ship kit, every hull and every tech part
  shipview.js preview.js                         ships in the world, and the 3D preview window in menus
  fx/ screenfx.js                                effect pools, shield domes, weapon / tech / world effects, screen shake
  wildview.js fpcams.js fphud.js                 wild worlds; 3D mode's two cameras, and its sights and cockpit
  propviews.js portraits.js                      mission props, and the faces in transmissions
  hud.js dock.js overlays.js hudkit.js           the HUD, the station dock, in-world markers, drawing pieces
  gallery.js                                     the ?gallery= modes
src/ui/                 full-screen screens: menus.js (router, planet talk, pause, warp map), title.js,
                        swap.js, techbay.js, shipyard.js, board.js (missions), pledge.js (the oath)
src/audio/              engine.js, sfx.js, music.js, router.js: synthesised sound and music
vendor/                 three.js r170 (MIT)
dev/                    preview pages for each piece (see below)
tests/                  Node tests, bot harnesses, balance sweeps and the browser smoke tests
```

## Tests and tools

The simulation runs without a browser, so a bot crew can playtest it. Every mission and story chapter is
proven completable by the bot.

```sh
npm test               # every tests/*.test.mjs, every mission by the bot, two full bot campaigns (a few minutes)
npm run test:full      # the long tier: every stage of every mission through save/load and retry,
                       # five full campaigns, every first-version save (up to half an hour)
npm run balance        # the fight sweep and the mission sweep: 12 seeds, kid / ok / ace bots (takes a while)
npm run smoke -- all   # every phase list (p0 to p6) and tests/smoke/ui.mjs in headless Chrome; screenshots in tests/smoke/out/
npm run smoke -- p6    # one phase list: p0 to p6 (p6 is p5 plus the ultrawide and 4:3 sizes and every tech item)
```

Handy one-offs:

```sh
node tests/run.mjs ui                              # only the test files whose name contains "ui" (add --full)
node tests/missions.mjs c_convoy 4 kid 7           # one verbose mission run: template, level, skill, seed, kit
node tests/missions.mjs sweep --tpl men_quiet      # the mission sweep for some templates (--seeds, --skills, --levels)
node tests/campaign.mjs pirates pirates 5          # one full campaign with a per-mission log: origin, loyal, seed, skill
node tests/balance.mjs --levels 3 --kits men       # part of the fight sweep (--seeds, --skills, --no-raid, --no-finale)
node tests/missions.mjs --fp                       # every mission once more, flown in 3D mode (npm test does this too)
node tests/missions.mjs sweep --fp --hands         # the mission sweep in 3D (--hands: with a family's thumbs, not a bot's aim)
node tests/balance.mjs --both                      # the fight sweep side by side: classic, 3D with bots, 3D with thumbs
npm run smoke -- 3d                                # only 3D mode's run in the browser
node tests/smoke/ui.mjs [filter] [--logic]         # the screen-by-screen UI run (the whole thing takes about 25 minutes)
node tests/smoke/serve.mjs . 8090                  # a static server on a port of your own
node dev/kit-check.mjs                             # headless checks of the ship kit
```

The tests need Node 20 or newer. The smoke tests also need Node's built-in WebSocket (Node 22 or newer)
and Chrome: `tests/smoke/shot.mjs` starts it from the usual macOS install path (`CHROME` at the top of that
file). They serve the repo on a free port of their own.

Balance numbers live in `src/sim/techdata.js` (items and prices), `src/sim/hulldata.js` (hulls),
`src/sim/fleetdata.js` (enemy ships and how they scale with level), `src/sim/missiondata.js` (mission
tunables and squads), `src/sim/mtemplates.js` and `src/sim/mstory.js` (per-mission tweaks),
`src/sim/campdata.js` (reputation, prices, the tow), the `TUNE` block in `src/sim/data.js`, the `FP` block in
`src/sim/fp.js` (everything about 3D mode) and `src/sim/wilddata.js` (exploring).

## Debug URL parameters

| Parameter | What it does |
| --- | --- |
| `?auto=1`, `2` or `3` | 1 to 3 bot players play the whole game: menus, shopping, missions, the oath. Nothing is saved |
| `?seed=<n>` | the world seed for a new game (and the bots' seed with `?auto`) |
| `?origin=adventurers` or `pirates` | the origin `?auto` and `?scenario` start with |
| `?skill=kid`, `ok` or `ace` | how well the `?auto` bots play (default `ok`) |
| `?loyal=men`, `plush`, `fantasy` or `pirates` | who the `?auto` bots swear the oath to |
| `?speed=<x>` | how fast the `?auto` game runs, 0.25 to 8 |
| `?view=3d` or `classic` | start in that view. `3d` works for one player and for the bots too |
| `?stats=1` | frames per second, draw calls, triangles, zoom and effect pools in a corner |
| `?hudboxes=1` | outline the HUD's reserved boxes, red where two overlap |
| `?scenario=raid`, `finale`, `range`, `tpl` or `wild` | start straight in a fight or a mission (below). Never saves |
| `?gallery=<mode>` | stage ships, tech and effects for a close look (below) |

**Scenarios.** Without `?auto` you fly it yourself as a keyboard captain (a controller can join from the
swap screen); add `&auto=1` to let the bot fly.

- `?scenario=raid&level=6&kit=plush` a reference fight at a level (1 to 8, default 3) with that faction's
  loadout (`men`, `plush`, `fantasy`, `pirates`; default `men`). `fleet=` picks the enemy.
- `?scenario=finale&cls=1` the final battle's core in a class 1, 2 or 3 hull (default 3).
- `?scenario=range&item=storm&mk=3` the firing range: your ship and three target dummies that never move or
  shoot back. `item` and `mk` fit one tech item.
- `?scenario=tpl&tpl=<id>` jumps straight into any mission or story chapter, accepted and ready to fly,
  with the reference ship for its level. Add `level=` (inside the mission's range; default its lowest),
  `kit=` (whose ship and tech; default the giver's, or the Men's for common jobs), `fleet=` (the target or
  story enemy) and `cls=` (the hull class for a final battle, default 3). Story chapters 1 and 2 start at
  level 4 and 5.
- `?scenario=wild&tpl=<world or place>` arrives at a wild world: `mossball`, `puddle`, `crumble`, `brrr`, `grumble`, or
  one of its places: `snore`, `choir`, `picnic`, `wreck`, `bottle`, `plug`, `bakery`, `derby`, `echo`, `penguins`,
  `icecube`, `geyser`, `volcano`, `laundry`, `tooth`. `level=` and `kit=` work as for a raid.
- Add `&view=3d` to any of them to fly it from the cockpit.
- Every scenario also takes `tech=full`, `ref` or `none` (default `full` for fights, `ref` for missions),
  `mk=` and `hull=<hull id>`.

Every mission id, by pool (for example `?scenario=tpl&tpl=c_convoy&level=4&auto=1`):

**Common pool** (8)

| Id | Mission | Levels | Offered at |
| --- | --- | --- | --- |
| `c_delivery` | Special Delivery | 1 to 8 | any planet |
| `c_patrol` | Buoy Patrol | 1 to 5 | any planet |
| `c_salvage` | Lost and Found | 1 to 6 | any planet |
| `c_convoy` | Convoy Duty | 2 to 8 | any planet |
| `c_distress` | Mayday! | 2 to 8 | any planet |
| `c_bounty` | Wanted: (a captain) | 3 to 8 | any planet |
| `c_battle` | Hold the Line | 2 to 8 | any planet but Scallywag Rock |
| `c_siege` | Knock Knock | 4 to 8 | any planet |

**Faction pools** (8)

| Id | Mission | Levels | Offered at |
| --- | --- | --- | --- |
| `men_inspect` | Routine Inspection | 2 to 8 | Whiskeron, Vulpina |
| `men_quiet` | Quiet, Please | 3 to 8 | Whiskeron, Vulpina (FRIENDLY crews) |
| `plush_parade` | The Parade Must Go On | 2 to 8 | Hopperion, Bambu |
| `plush_surprise` | Surprise Party | 3 to 8 | Hopperion, Bambu (FRIENDLY crews) |
| `fan_duel` | A Matter of Honour | 2 to 8 | Quillhaven, Grizzelda |
| `fan_rescue` | No One Left Behind | 3 to 8 | Quillhaven, Grizzelda (FRIENDLY crews) |
| `pir_heist` | Stick 'Em Up | 2 to 8 | Scallywag Rock |
| `pir_smuggle` | Nothing to Declare | 2 to 8 | Scallywag Rock |

**Planet signatures** (7)

| Id | Mission | Levels | Offered at |
| --- | --- | --- | --- |
| `men_survey` | Sunny Side Up | 2 to 8 | Whiskeron |
| `vul_trials` | The Fox Trot | 1 to 8 | Vulpina |
| `hop_egghunt` | The Great Egg Hunt | 1 to 6 | Hopperion |
| `bambu_pillow` | The Great Pillow Fight | 2 to 8 | Bambu |
| `griz_honey` | The Honey Run | 1 to 6 | Grizzelda |
| `quill_lamp` | Keep the Lamp Lit | 2 to 8 | Quillhaven |
| `scal_beltrun` | The Belt Run | 1 to 8 | Scallywag Rock |

**Story chapters** (12)

| Id | Mission | Chapter | Story of |
| --- | --- | --- | --- |
| `st_men_1` | Step One: Measure Everything | 1 | The Men |
| `st_men_2` | Step Two: Charge the Lens | 2 | The Men |
| `st_men_3` | Step Three: Destiny | 3, the final battle | The Men |
| `st_plush_1` | The Stuffing Drive | 1 | The Plushies |
| `st_plush_2` | Wrap It Up | 2 | The Plushies |
| `st_plush_3` | The Biggest Hug | 3, the final battle | The Plushies |
| `st_fan_1` | Call the Three Peoples | 1 | The Fantasy |
| `st_fan_2` | Storm the Keep | 2 | The Fantasy |
| `st_fan_3` | The Last Charge | 3, the final battle | The Fantasy |
| `st_pir_1` | Case the Joint | 1 | The Pirates |
| `st_pir_2` | The Key to the Vault | 2 | The Pirates |
| `st_pir_3` | The Biggest Score | 3, the final battle | The Pirates |

**Gallery modes** (`?gallery=<mode>`, in the game or at `dev/gallery.html`): `hulls`, `npc`, `fleet`, `tech`,
`marks`, `livery`, `matrix`, `one`, `grey`, plus `range` (one item on the real sim), `fx` (every effect) and
`sfx` (the sound test). They take options such as `hull=men3`, `item=storm&mk=3`, `drive=ram3`, `ppu=1.0`
and `stats=1`; the full list is at the top of `src/render/gallery.js`.

## Dev pages

Open `dev/index.html` (for example <http://localhost:8080/dev/>) for preview pages of every piece, each
with its own switches. Many have a `?check=1` self-check.

| Page | What |
| --- | --- |
| `gallery.html` | the ship gallery (`?gallery=` modes) on a page of its own |
| `kit.html`, `shipview.html` | the ship kit up close, and pretend ships flying, fighting, refitting and blowing up |
| `world.html`, `props.html` | the seven planets, the sun and the belt; pickups, beacons, weather, rocks and enemy bases |
| `fx.html`, `fxtech.html`, `weapons.html` | effects on a loop; gadget and maneuver effects; the firing range for all 17 items |
| `title.html`, `swap.html`, `techbay.html`, `board.html` | the title and station picker, swap stations, tech bay and shipyard, missions board and the oath |
| `bindings.html` | every button for every device and station, and the seat model |
| `hud.html`, `dock.html`, `portraits.html` | the in-flight HUD, the station dock in every state, every face in every mood |
| `audio.html`, `music.html`, `router.html` | every sound, every mood and fanfare, and which sound plays for what |
| `play.html` | the real sim and renderer flown by the autopilot (its switches are at the top of `dev/play.js`) |

## Credits

Game design from a hand-drawn brainstorm: three stations, three factions, cute fluffy animal
planets, and one pirate who would like you to gimme gold.
three.js is © its authors, MIT licensed (see `vendor/THREE-LICENSE`).
