# Differential testing against the original cart

The port in `src/game` is meant to behave exactly like the original
`celeste.p8`. These tests check that directly. They run the original cart and
the port side by side on the same button presses, and after every tick they
compare the whole game state and every sound call. They fail at the first
tick where the two differ, and show what differs.

## Running it

You need the cart at `reference/celeste.p8`. To prepare it, see
"Development tools" in `CLAUDE.md`. `reference/` is gitignored, so the suite
skips wherever the cart is missing, CI included.

```sh
npm test                                  # includes tests/differential.test.ts
DIFF_FUZZ=12 npx vitest run tests/differential.test.ts   # more random input
npm run diff -- --room 4 --seed 7         # one random-input case; shrinks a failure
npm run diff -- --room 4 --route          # the room's recorded route
npm run diff -- --boot --input '[[0,120],[16,4]]'        # your own input
npm run diff -- --dump-lua                # write out the translated cart
npm run fetch-tas                         # download the any% TAS into reference/tas/
npm run build-oracle                      # build the fixed-point oracle (see below)
DIFF_ORACLE=z8 npx vitest run tests/differential.test.ts  # use it
```

Inputs are written as runs of `[buttons, frames]`, the same format the
title-race routes use. Bit _n_ of `buttons` is the cart's button _n_: 0 left,
1 right, 2 up, 3 down, 4 jump, 5 dash.

## How it works

```
 reference/celeste.p8 (only read)
        │  cart-lua.ts: respell 3 PICO-8 shortcuts, in memory
        ▼
 ┌─────────────────────────┐            ┌─────────────────────────┐
 │ Lua 5.4 VM (wasmoon)    │            │ World (src/game)        │
 │ + pico8-shim.lua        │            │                         │
 │ = the original cart     │            │ = the port              │
 └───────────┬─────────────┘            └────────────┬────────────┘
             │ same seed, same buttons, every tick   │
             ▼                                       ▼
        __dump() text                         portState(world)
             └──────────► state.ts: same flat shape ◄┘
                                 │
                   compareStates + known-divergences.ts
                                 │
                runner.ts: stop at the first differing tick
                                 │
       ../differential.test.ts (the suite) / tools/diff-cart.ts (one case)
```

### 1. The cart, unedited: `cart-lua.ts`

PICO-8's Lua has three shortcuts that standard Lua 5.4 can't read. They are
rewritten in memory into the standard spelling of the same thing:

| PICO-8           | Lua 5.4                   |
| ---------------- | ------------------------- |
| `a+=b` (and `-=`, `*=`, `/=`, `%=`) | `a=a+(b)` |
| `a!=b`           | `a~=b`                    |
| `if (cond) stmt` | `if cond then stmt end`   |

Nothing is added, removed or reordered, and every line keeps its line
number, so a Lua error points at the same line as in the original. The file
itself is never written to. `../diff-translate.test.ts` undoes each rule with
separately written code and checks that all 81 changed lines match the
original, so the rewrite can only ever change syntax.

### 2. The PICO-8 functions: `pico8-shim.lua`

The cart calls PICO-8's built-in functions, so the shim provides the ones it
uses:

- **Maths:** `flr`, `abs`, `min`, `max`, `mid`, `sgn` (where `sgn(0)` is 1),
  and `sin`/`cos`, which take turns rather than radians, with `sin` inverted.
  These are written from the PICO-8 manual rather than copied from
  `src/engine/p8math.ts`, so `p8math.ts` gets tested too. The underlying
  `Math.sin`/`Math.cos` come from the host, so both sides share one maths
  library and can't differ in the last bit.
- **Random numbers:** `rnd` and `srand` call the same seeded `Rng` that the
  port's `World` uses. If either side draws a random number at a different
  moment, everything after it differs, so the order of `rnd` calls is tested
  too.
- **Tables:** `add`, `del`, `count`, `all` and `foreach` follow PICO-8's real
  behaviour, after zepto8's copy of PICO-8's built-ins
  ([`bios.p8`](https://github.com/samhocevar/zepto8/blob/master/src/pico8/bios.p8)).
  `all` re-reads the length on every step, so items added during a loop are
  visited. When the current item is deleted, it doesn't skip the next one.
- **Input:** `btn(i)` reads a bitmask that the host sets before each tick.
- **Sound:** `sfx` and `music` are written to a log, which is compared with a
  recording `AudioSink` on the port's side.
- **Camera:** `camera()` is recorded, because the port keeps the screen-shake
  offset as state.
- **Drawing:** `spr`, `map`, `rectfill`, `print` and the rest do nothing.

One tick is `_update()` followed by `_draw()`, because the cart changes
state inside `_draw` (hair, clouds, particles, the message text). The port's
`World.update` does the same in `updateLate`.

### 3. The original side: `oracle.ts`

`CartOracle` loads the shim, the map and flags from `public/assets`, and the
translated cart into a fresh Lua VM. It can:

- run setup code, such as `_init()` or `load_room(3,0)`;
- advance one tick with a given set of buttons held;
- dump the cart's state;
- return the sound calls since it last asked.

The state is read straight from the cart's globals by `__dump` in the shim,
so the cart needs nothing added to it.

### 4. One shared format: `state.ts`

Both sides are turned into the same flat list of entries, each a path and a
value, with paths named the cart's way:

```
objects[3].type        "player"
objects[3].dash_time   7
objects[3].hair[2].x   19.5
got_fruit[4]           true
cam.x                  -1.25
```

Every field of every object is collected automatically. The port's camelCase
names become snake_case, and JS arrays are shifted to Lua's 1-based numbering,
so nobody has to keep a list of fields up to date. A reference to another
object is recorded by its place in `objects`.

Values must match exactly (`===`). Both sides use ordinary floating-point
numbers, so any difference at all is a real one.

### 5. Differences on purpose: `known-divergences.ts`

Some differences are deliberate. Each one is listed with its reason:

- **`PORT_ONLY`:** fields only the port has, such as caches like
  `big_chest.draw_state` that keep drawing free of side effects.
- **`CART_ONLY`:** fields only the cart has, such as `fall_floor.solid`, which
  the cart sets and never reads.
- **`NIL_IS_DEFAULT`, `GLOBAL_NIL_IS_DEFAULT`:** fields the cart leaves nil
  where the port starts them at 0 or false, such as `seconds` before the
  game starts.
- **`PORT_OBJECT_DROPPED`:** port objects the cart has already deleted. A
  collected orb stays in the port's list until its freeze ends, which draws
  exactly the same frames.
- **Dead particles:** the port deletes them a tick later, at `t<0` rather
  than `t<=0`, so its list is compared with those entries removed.

Any difference that isn't listed fails. So a new difference can't slip
through unnoticed, and every exception has a written reason.

### 6. Running both in step: `runner.ts`

`runDiff` builds both sides from the same seed, starting either from the
title screen (`boot`) or dropped straight into a level (`room`), the way
`roomWorld` in `src/ui/routes.ts` does. It compares the two after setup and
after every tick, and stops at the first difference. The report gives:

- the tick;
- each differing path, with both values;
- any difference in sound calls;
- the list of objects on each side;
- the last 30 inputs.

`fuzzInputs` makes random button presses, held for a few frames at a time,
with plenty of jumps and dashes, so deaths, respawns and dash freezes are
common. `fullRunInputs` chains the recorded routes into one run from the
title screen to the summit.

### 7. Tests: `../differential.test.ts`

- **Title screen:** boot, wait, press jump, and go into level 0.
- **Recorded routes:** every level's recorded route.
- **Whole run:** from the title screen to the summit, through `next_room`.
  This covers timers, fruit and the flag.
- **The any% TAS:** the community's tool-assisted run, from 100m to the
  summit. See "TAS runs" below. Skips until `npm run fetch-tas` has been run.
- **Random input:** 600 ticks in every room. `DIFF_FUZZ=n` runs n seeds per
  room instead of one.

### 8. TAS runs: `tas.ts`

The [Celeste Classic TAS database](https://github.com/CelesteClassic/tasdatabase)
keeps the community's tool-assisted runs, one input file per room. A TAS is
frame-perfect and leans on every quirk of the cart, which makes it the
hardest test there is. Each room has to clear in exactly the frame count the
database lists, and the cart and the port must match on every tick.

The files are made with
[UniversalClassicTas](https://github.com/CelesteClassic/UniversalClassicTas)
(Zlib), and `tas.ts` plays them back by its rules:

- A file is `[seed,seed,...]` followed by one button mask per frame.
- Input starts when the room's `player_spawn` has finished its descent
  (`state` 2, `delay` 0).
- Seeds replace randomness the cart would otherwise roll, one per balloon
  or chest, in `objects` order. A balloon's seed is its starting `offset`.
  A chest's seed only decides where its berry pops out, which any% never
  collects, so it is skipped.
- The rooms are played as one run, as the tool's full-game replay does: the
  run starts with `load_room(0,0)`, and each room's seeds are set right
  after the tick that enters it. This matters. Objects in a room entered
  from the previous one get one update in that same frame, and the 1100m TAS
  only clears with that update.

Only any% is tested. The 100% TAS clears 100m to 600m, then dies at 700m. Its
700m file was updated in 2026, probably with the newer tool
[Celia](https://github.com/gonengazit/celia), which emulates PICO-8's
fixed-point maths and lets TAS authors adjust the order in which a new room's
objects get that first update.

The database has no licence, so its files are not committed.
`npm run fetch-tas` downloads them into the gitignored `reference/tas/`,
pinned to one commit of the database (`TAS_COMMIT` in `tas.ts`), so a faster
TAS submitted later can't change what the tests replay.

### 9. Investigating a failure: `tools/diff-cart.ts`

`npm run diff` replays one case and then cuts the failing input down to the
shortest one that still fails. It repeatedly drops a run of button presses,
halves how long it's held, or lets go of one of its buttons, keeping each
change only while the test still fails. It prints the result as a command you
can paste, and as a route you can put in a regression test.

## When a test fails

1. Run the `npm run diff` command from the failure message to get a short
   input.
2. Read the cart's code for the fields that differ, in `reference/celeste.p8`
   or the output of `--dump-lua`.
3. If the port is wrong, fix `src/game`. The cart is the reference: see
   "Porting the game" in `CLAUDE.md`.
4. If the difference is deliberate and changes nothing the cart can observe,
   list it in `known-divergences.ts` with its reason.

A fix that changes the port's timing can stop recorded title-race routes from
clearing their rooms. `../ui-routes.test.ts` catches that. Check the routes
with `routeEnd` in `src/ui/routes.ts`, and retime a recording or search
again with `npm run routes`.

## What it found

The first run found two porting bugs, both fixed in `4073173`:

- **New objects waited a frame.** The cart updates an object created during
  its update loop (smoke, or the player appearing from its spawn point) in
  that same frame. The port looped over a copy of the list, so the new object
  waited a frame. `World` now loops with `foreachLive`.
- **`%` on negative numbers.** JavaScript gives `-2 % 8 == -2`, where PICO-8
  gives 6. So `spikes_at` killed a player past the left or top edge where the
  cart doesn't. It now uses `mod` from `p8math.ts`.

The community's any% TAS confirms the first fix independently: on the code
before it, the TAS dies in the first room.

## The fixed-point oracle: `z8/`

PICO-8 uses 16.16 fixed-point numbers, and the default oracle uses floating
point like the port. Some TAS runs depend on the fixed-point rounding: the
100% and minimum-dashes runs clear every room on fixed point and die on
floats (#27). A second oracle runs the cart the way PICO-8 does:

- **z8lua**, the Lua fork inside the [zepto8](https://github.com/samhocevar/zepto8)
  PICO-8 emulator, runs the cart exactly as written: PICO-8 syntax, 16.16
  numbers and PICO-8's maths library, so no translation and no maths shim.
- **zepto8's `bios.p8`** supplies the PICO-8 functions it writes in Lua
  (`all`, `foreach`, `add`, `del`, `count`, `rnd`), taken as written.
- **`z8/host.cpp`** is a small program that runs z8lua and adds PICO-8's
  random generator (`__rnd`, `srand`), after zepto8's C++.
- **`z8/harness.lua`** handles input, the map, sound and the camera, and writes
  the state after every tick, with numbers as their exact 16.16 values.
- **`z8/oracle.ts`** plays a whole case in one `z8host` process; the runner
  then compares the port with it tick by tick.

`npm run build-oracle` builds it into the gitignored `reference/zepto8/` from
pinned commits (it needs git and a C++ compiler). Choose it with
`DIFF_ORACLE=z8`. For now it is opt-in: the port still uses floats and its own
random generator, so every case differs from the first tick. Once the port
uses fixed point, it will replace the floating-point oracle.

## What it doesn't check

- **Fixed-point maths, by default:** the default oracle uses floating point
  like the port, so it shows that the port's logic matches the cart, not that
  its rounding matches real PICO-8. The z8lua oracle above checks that.
- **Pixels:** only game state and sound are compared. For visual problems,
  use `npm run capture`.
- **The shim itself:** the shim is our own reading of PICO-8's behaviour. An
  edge case it gets wrong would be wrong on both sides. Checking it against
  output from real PICO-8 would need a PICO-8 licence.
