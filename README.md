# Galaxia Crew

A local co-op space game for 1 to 3 players on one screen. You all fly the **same ship**,
each from your own station, across a galaxia of fluffy animal planets.

- **Helm** steers, manages speed, plots the trajectory through gravity, and runs the warp map.
- **Weapons** aims, switches between weapon stations, and picks which enemy part to knock out.
- **Engineering** moves reactor power around, repairs stations and hull, and tunes the shields.

With 2 players, one person flies and fights while the other runs engineering.
With 3 players, everyone gets a station. Playing solo, you are the captain of everything.

It is a static site: no build step, no server code, no downloads at runtime.
3D is drawn with a vendored copy of three.js, and the soundtrack and sound effects are
synthesised live with WebAudio.

## Play locally

Browsers will not load JavaScript modules from `file://`, so serve the folder:

```sh
npm start            # same as: python3 -m http.server 8080
```

Then open <http://localhost:8080>. Chrome or Edge give the best controller support.

## Host on GitHub Pages

1. Push this folder to a GitHub repository.
2. In the repository, open **Settings → Pages**.
3. Under **Build and deployment**, choose **Deploy from a branch**, pick `main` and `/ (root)`.

That's it. Every path in the game is relative, so it works from `https://<you>.github.io/<repo>/`.
The empty `.nojekyll` file tells Pages to serve the files as they are.

## Controls

Controllers are the intended way to play (any pad the browser sees as a standard gamepad:
Xbox, PlayStation, Switch Pro). Press **A** on the title screen to join. Two people can also
share a keyboard: **Space** joins the WASD + mouse player, **Right Shift** joins the arrow-keys player.

The bottom of each player's view always shows the controls for the station they hold.

| Station | Controller | Keyboard 1 (WASD + mouse) | Keyboard 2 (arrows) |
| --- | --- | --- | --- |
| **Helm** | Left stick steers (push further to thrust), RT thrust, LT brake, Y warp map, A hail planet | WASD, Space thrust, Shift brake, M warp map, F hail | Arrows, Enter thrust, `/` brake, `,` warp map |
| **Weapons** | Left stick aims, LT (or A) fires, LB/RB switch weapon, X pick target part | Mouse aims, click or Space fires, Q/E switch, R target part | Arrows aim, Enter fires, `[` `]` switch, `.` target part |
| **Engineering** | Stick or D-pad: up/down picks a row, left/right moves power. Hold A to repair, X shield type, Y energy cell | WASD, hold Space to repair, R shield type, M energy cell | Arrows, hold Enter to repair, `.` shield type, `,` energy cell |
| **Pilot + gunner** (2 players) | Left stick flies, right stick aims, RT fires, LT brakes, LB/RB weapon, X target part, Y warp map, A hail | WASD flies, mouse aims and fires, Shift brakes, Q/E, R, M, F | |
| **Solo captain** | As pilot + gunner, plus D-pad for power, hold B to repair, click left stick for shield type, Back for energy cell | As pilot + gunner, plus arrow keys for power, hold Z to repair, V shield type, G energy cell | |

Start / Esc pauses. The pause menu can swap stations between players, so everyone gets a turn at everything.

## How the game works

- **Start as Adventurers or Pirates.** It decides your ship, your gold, and how the three factions
  (the Men, the Plushies, the Fantasy) and the pirates feel about you.
- **Hail planets** to take missions (raids, recon, fleet battles, deliveries, bounties), buy
  upgrades, equip weapons to your weapon stations, restock, and chat.
- **Reputation** rises with the faction you work for and falls with the one you work against.
  Fall too far and their patrols attack on sight. Become ALLIED and finish six missions for one
  faction to unlock the final battle against a rival dreadnought.
- **Shields absorb certain fire.** Energy shields (blue) stop plasma and rays; kinetic shields
  (orange) stop missiles and rams. The wrong type lets half the damage through. That goes for
  enemy ships too, so the gunner should pick weapons to match.
- **Stations can be knocked offline** for a few seconds by hitting them: no engine, no thrust.
  It works on enemies, and it works on you. The engineer can speed up repairs.
- **Gravity** bends your path, Kerbal-style. The dashed line is where you will coast. More
  radar power draws it further ahead.
- **Getting destroyed** is not the end: a tow truck brings you back to the last planet you
  visited for a cut of your gold, and the mission you failed gets a notch easier.

The game saves in the browser (localStorage) whenever you dock or finish a mission.

## Project layout

```
index.html            page shell
src/main.js           game loop, split-screen layout, event routing
src/input.js          gamepads + keyboard, mapped to stations
src/audio.js          procedural music and sound effects
src/sim/              the simulation (no DOM): ships, weapons, AI, campaign, quests, bot crew
src/render/           three.js scene, models, 2D HUD, portraits
src/ui/menus.js       lobby, dialogs, warp map, pause
vendor/               three.js (MIT)
tests/                headless tests and balance tools
```

## Tests and balance tools

The simulation runs without a browser, so a bot crew can playtest it:

```sh
npm test                               # sanity tests, including a full bot campaign per origin
npm run balance                        # win rate / hull left / time for every mission type and level
node tests/campaign.mjs kid pirates 4  # full campaigns: skill (kid|ok|ace), origin, number of runs
```

Balance numbers live in `src/sim/data.js` (weapons, hulls, prices, the `TUNE` block) and the
enemy presets at the top of `src/sim/world.js`.

Adding `?auto=3` to the URL starts a 3-player game flown by the bot crew, which is handy for
watching a battle or checking the layout (`?auto=1` and `?auto=2` work too).

## Credits

Game design from a hand-drawn brainstorm: three stations, three factions, cute fluffy animal
planets, and one pirate who would like you to gimme gold.
three.js is © its authors, MIT licensed (see `vendor/THREE-LICENSE`).
