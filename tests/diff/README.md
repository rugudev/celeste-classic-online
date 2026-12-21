# Differential testing against the original cart

The port in `src/game` is meant to behave exactly like the original
`celeste.p8` on PICO-8. These tests check that directly. They run the
original cart, on PICO-8's own fixed-point maths, and the port side by side
on the same button presses, and after every tick they compare the whole game
state and every sound call. They fail at the first tick where the two differ,
and show what differs.

## Running it

You need the cart at `reference/celeste.p8` (to prepare it, see
"Development tools" in `CLAUDE.md`) and the oracle, built with
`npm run build-oracle`. `reference/` is gitignored, so the suite skips
wherever either is missing, CI included.

```sh
npm test                                  # includes tests/differential.test.ts
DIFF_FUZZ=12 npx vitest run tests/differential.test.ts   # more random input
npm run diff -- --room 4 --seed 7         # one random-input case; shrinks a failure
npm run diff -- --room 4 --route          # the room's recorded route
npm run diff -- --boot --input '[[0,120],[16,4]]'        # your own input
npm run build-oracle                      # build the oracle into reference/zepto8/
npm run fetch-tas                         # download the TAS runs into reference/tas/
```

Inputs are written as runs of `[buttons, frames]`, the same format the
title-race routes use. Bit _n_ of `buttons` is the cart's button _n_: 0 left,
1 right, 2 up, 3 down, 4 jump, 5 dash.

## How it works

```
 reference/celeste.p8 (only read, run as written)
        │
        ▼
 ┌─────────────────────────┐            ┌─────────────────────────┐
 │ z8lua (zepto8's Lua)    │            │ World (src/game)        │
 │ + zepto8's bios.p8      │            │                         │
 │ + host.cpp, harness.lua │            │                         │
 │ = the original cart     │            │ = the port              │
 └───────────┬─────────────┘            └────────────┬────────────┘
             │ same seed, same buttons, every tick   │
             ▼                                       ▼
        state dump text                       portState(world)
             └──────────► state.ts: same flat shape ◄┘
                                 │
                   compareStates + known-divergences.ts
                                 │
                runner.ts: stop at the first differing tick
                                 │
       ../differential.test.ts (the suite) / tools/diff-cart.ts (one case)
```

### 1. The cart, as PICO-8 runs it: z8lua

PICO-8 numbers are 16.16 fixed point, not floating point: 16 bits of integer
and 16 of fraction. `0.6` is really 0x0000.9999, a product is rounded down
to 16 fraction bits, and a quotient is cut towards zero. Frame-perfect play
depends on that rounding: the 100% and minimum-dashes TAS runs only play
through with it.

So the cart runs on [z8lua](https://github.com/samhocevar/z8lua), the Lua
fork inside the [zepto8](https://github.com/samhocevar/zepto8) PICO-8
emulator. It reads PICO-8's syntax (`+=`, `!=`, `if (cond) stmt`) and does
its arithmetic in 16.16, with PICO-8's own `flr`, `sin`, `cos` and the rest.
The cart's Lua is taken from `reference/celeste.p8` by `cart.ts` and run
exactly as written; the file is never written to.

`npm run build-oracle` (`tools/build-oracle.ts`) builds it into the
gitignored `reference/zepto8/`, from pinned commits (`Z8LUA_COMMIT` and
`ZEPTO8_COMMIT` in `oracle.ts`). It needs git and a C++ compiler.

### 2. The rest of PICO-8: `bios.p8`, `host.cpp`, `harness.lua`

- **zepto8's `bios.p8`** supplies the PICO-8 functions zepto8 writes in Lua,
  taken as written: `add`, `del`, `count`, `all`, `foreach` and `rnd`. `all`
  re-reads the length on every step, so items added during a loop are
  visited, and deleting the current item doesn't skip the next.
- **`host.cpp`** is a small program that runs z8lua and adds the two
  functions zepto8 writes in C++: PICO-8's random generator (`__rnd`, behind
  `rnd`, and `srand`). Both sides seed it the same way, so they roll the same
  clouds and particles, and if either side draws a random number at a
  different moment, everything after it differs.
- **`harness.lua`** stands in for the rest of the emulator: `btn` reads the
  buttons for the tick, `mget`/`fget` read the map from `public/assets`,
  `sfx` and `music` are logged and compared with a recording `AudioSink` on
  the port's side, `camera` is recorded (the port keeps the screen-shake
  offset as state), and drawing does nothing. After setup and after every
  tick it writes out the cart's globals and objects, with numbers as their
  exact 16.16 bits, so the cart needs nothing added to it.

One tick is `_update()` followed by `_draw()`, because the cart changes
state inside `_draw` (hair, clouds, particles, the message text). The port's
`World.update` does the same in `updateLate`.

### 3. The original side: `oracle.ts`

`runZ8` puts zepto8's functions, the case (map, setup, inputs), the harness
and the cart into one program and runs it in one `z8host` process. It
returns the cart's state after setup and after every tick, which the runner
then compares with the port.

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

Values must match exactly (`===`). The port does its arithmetic in 16.16
too (see `src/engine/p8math.ts`), so any difference at all is a real one.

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
- **TAS runs:** five of the community's tool-assisted runs, from 100m to the
  summit. See "TAS runs" below. They skip until `npm run fetch-tas` has been
  run.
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
  or chest, in `objects` order. They are written as decimals, which PICO-8
  reads as 16.16 numbers. A balloon's seed is its starting `offset`. A
  chest's seed decides where its berry pops out: on the chest's last frame,
  `rnd` returns the seed plus 1 and 1/65536, as in Celia's
  `vanilla_seeds.lua`.
- The rooms are played as one run, as the tool's full-game replay does: the
  run starts with `load_room(0,0)`, and each room's seeds are set right
  after the tick that enters it. This matters. Objects in a room entered
  from the previous one get one update in that same frame, and the 1100m TAS
  only clears with that update.

The five full-game categories are tested: any%, 100%, minimum dashes, no
diagonal dashes and minimum jumps. A category lists only the rooms where its
route differs from any%; the other rooms play the any% file. The 100% and
minimum-dashes runs die on floating-point maths and need PICO-8's 16.16
rounding to play through, so they check the port's arithmetic as well as its
logic.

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
2. Read the cart's code for the fields that differ, in `reference/celeste.p8`.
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

Moving the oracle to fixed point found the rest: the port did its arithmetic
in floating point and used its own random generator. It now does 16.16
arithmetic (`fx`, `mul`, `div`, `mod`), takes `sin`/`cos` from PICO-8's
table and rolls PICO-8's random numbers, all checked bit for bit against
z8lua.

## What it doesn't check

- **Overflow:** PICO-8 numbers wrap at ±32768. The port's `+` and `-` don't,
  and nothing in the cart's physics comes close.
- **Pixels:** only game state and sound are compared. For visual problems,
  use `npm run capture`.
- **zepto8 itself:** zepto8 is a careful reimplementation of PICO-8, not
  PICO-8. An edge case it gets wrong would be wrong on both sides. That the
  TAS runs, made for PICO-8, play through on it is good evidence that it
  matches where it matters. Checking against real PICO-8 would need a PICO-8
  licence.
