# Celeste Classic Online

A browser-based, serverless, peer-to-peer racing mode for **Celeste Classic**.
One player hosts a room, friends join with a room code, and everyone races
through the same rooms. Other players appear as non-colliding ghosts.

See [PLAN.md](PLAN.md) for the roadmap. **Status: Phase 4** — transport and
lobby (live P2P and local multi-tab ghosts).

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
- Ported game code (`src/game`) and extracted assets (`public/assets`):
  CC BY-NC-SA 4.0, derived from Celeste Classic.

Licence files are added in Phase 8.
