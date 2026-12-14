# Celeste Classic Online

A browser-based, serverless, peer-to-peer racing mode for **Celeste Classic**.
One player hosts a room, friends join with a room code, and everyone races
through the same rooms. Other players appear as non-colliding ghosts.

See [PLAN.md](PLAN.md) for the roadmap. **Status: Phase 4** — transport and
lobby (live P2P ghosts) — plus **Phase 7** audio, single-player, and a local
run history.

## Playing

**Play solo** runs the mountain on its own — no network, no room code. A
climb gauge beside the screen shows how high you are against the summit, with
a marker for your best ever stored locally in `localStorage`.

**Tutorial** is a short course of ten rooms, separate from the mountain, that
teaches one skill at a time: jumping, spikes, wall jumps, the dash (sideways,
up and diagonal), springs, balloons and crumbling blocks, then one room that
puts them together. It keeps no records.

**Host a room** / **join** is the peer-to-peer racing mode, where everyone
else shows up as a non-colliding ghost.

Controls: arrows move, Z/C jump, X/V dash, M mutes, Esc opens settings.

## Running locally

```sh
npm install
npm run dev
```

Regenerating the assets needs the original cart, which is not redistributed here:

1. Download the cart PNG from the [PICO-8 BBS thread](https://www.lexaloffle.com/bbs/?tid=2145).
2. Convert it to text with [shrinko8](https://github.com/thisismypassport/shrinko8):
   `shrinko8 celeste.p8.png reference/celeste.p8`
3. `npm run extract`

`reference/` is read-only source material and is git-ignored: it is never
shipped and never imported at runtime.

### Testing multiplayer on one machine

`npm run dev` and open `http://localhost:5173/?transport=local`, host a room,
then use **copy link** to open the same room in a second browser window. That
swaps the WebRTC transport for a `BroadcastChannel` one, so the two can see
each other with no network at all. The copied link carries `?transport=local`
along with the room code, so the second window picks up both.

**Use two separate windows, not two tabs of one window.** Only one tab of a
window is ever visible, and a hidden tab gets no `requestAnimationFrame`
callbacks, so its simulation stops and it sends no snapshots — the other player
sees its ghost freeze or never appear at all. Two visible windows both keep
simulating. This only affects local testing; in real play everyone has their
own window.

The local transport exists purely for development and is not offered in the
UI: the query string is only honoured when `import.meta.env.DEV` is set, so in
a production build the switch is hard-closed and a crafted link cannot reach
it. (The transport itself is still bundled; it is unreachable, not
tree-shaken.)

## Sound

The cart's sound effects and music are played by a small PICO-8 synthesizer
([`src/engine/synth.ts`](src/engine/synth.ts)) built on the Web Audio API —
option A of the plan's Phase 7. No audio files are shipped: `npm run extract`
pulls the cart's `__sfx__` and `__music__` tables into
`public/assets/sfx.json`, and the synthesizer works out what the console would
have put on its speaker, modelling all eight instruments, the note effects and
the four-channel mixer.

Browsers do not allow sound until the page has been interacted with, so the
title music starts on your first key press or click. **M** mutes.

## The title screen

Behind the title screen a race plays itself: a red-haired climber goes up the
mountain room by room with three ghosts in the race colours, who sometimes get
ahead, sometimes fall and start the room again. It is the real game running,
not an animation, played back from recorded routes through each room with the
odd fumble thrown in.

The routes are real people playing, in `public/assets/routes.json`. To record
some, run `npm run dev` and open `/?record=0-29` (or any list, such as
`?record=3,9,18-20`). Each room starts the way the race starts it; dying starts
it over, and leaving the room at the top keeps the run and moves on. Finishing,
or pressing leave, downloads `routes-recorded.json`. Then:

```sh
npm run routes -- --import routes-recorded.json
```

Every run is replayed before it is kept. Recording a room more than once gives
the racers different lines to take; `--import --replace` instead swaps out a
room's earlier recordings.

There is a second set in `public/assets/routes-searched.json`, found by
`npm run routes` ([`tools/solve-routes.ts`](tools/solve-routes.ts)) searching
the simulation itself. They work, but they are frame-perfect and look it. The
race only uses them for rooms nobody has recorded yet; open the page with
`?race=searched` to watch the race run on them instead.

The race plays by default. Settings → title screen → race: **still** stops it
on a single frame, and that choice is remembered.

## Commands

| Command | What it does |
|---|---|
| `npm run extract` | Regenerate `public/assets` from `reference/celeste.p8` |
| `npm run routes -- --import <file>` | Add recorded routes for the title screen's race (see [The title screen](#the-title-screen)) |
| `npm run routes` | Search the simulation for routes, into `routes-searched.json` |
| `npm run dev` | Dev server |
| `npm run build` | Production build to `dist/` |
| `npm test` | Unit tests |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | ESLint + Prettier check |

## Credits and licence

Celeste Classic by **Maddy Thorson and Noel Berry** (EXOK Games). This is an
unofficial, non-commercial fan project and is not affiliated with or endorsed
by its authors.

- Our own code (`src/engine`, `src/net`, `src/race`, `src/ghosts`, `src/ui`, `src/tutorial`, `tools`): MIT.
- Ported game code (`src/game`) and extracted assets (`public/assets`, which
  covers the sprites, the map, the sound data and the routes through the
  rooms): CC BY-NC-SA 4.0, derived
  from Celeste Classic.

The PICO-8 oscillator shapes and effect behaviour follow Sam Hocevar's
reverse-engineering of the console in [ZEPTO-8](https://github.com/samhocevar/zepto8)
(WTFPL); the implementation here is our own.

Licence files are added in Phase 8.
