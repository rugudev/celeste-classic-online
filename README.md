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
a marker for your best ever, and finished or abandoned runs are kept in
`localStorage` so you can see your progress on the title screen: height,
time, deaths and berries. Nothing leaves your machine, and **clear** forgets
it all.

**Host a room** / **join** is the peer-to-peer racing mode, where everyone
else shows up as a non-colliding ghost.

Controls: arrows move, Z/C jump, X/V dash, M mutes. While racing, G hides the
ghosts and T hides their name tags.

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

## Commands

| Command | What it does |
|---|---|
| `npm run extract` | Regenerate `public/assets` from `reference/celeste.p8` |
| `npm run dev` | Dev server |
| `npm run build` | Production build to `dist/` |
| `npm test` | Unit tests |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | ESLint + Prettier check |

## Credits and licence

Celeste Classic by **Maddy Thorson and Noel Berry** (EXOK Games). This is an
unofficial, non-commercial fan project and is not affiliated with or endorsed
by its authors.

- Our own code (`src/engine`, `src/net`, `src/race`, `src/ghosts`, `src/ui`, `tools`): MIT.
- Ported game code (`src/game`) and extracted assets (`public/assets`, which
  covers the sprites, the map and the sound data): CC BY-NC-SA 4.0, derived
  from Celeste Classic.

The PICO-8 oscillator shapes and effect behaviour follow Sam Hocevar's
reverse-engineering of the console in [ZEPTO-8](https://github.com/samhocevar/zepto8)
(WTFPL); the implementation here is our own.

Licence files are added in Phase 8.
