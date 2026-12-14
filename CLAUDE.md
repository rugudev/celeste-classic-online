# CLAUDE.md

Project: a browser-based, serverless P2P racing mode for Celeste Classic. See PLAN.md for the full roadmap.

## Working rules
- Work on **one phase at a time** from PLAN.md. Stop when that phase's "Done when" criteria are met, then explain how I can verify the result. Don't start the next phase without being asked.
- Never add a backend, database or paid service. Everything must work as static files plus peer-to-peer.
- `reference/` is read-only source material. Never ship it, never import from it at runtime, and keep it in `.gitignore`.
- Before finishing any task, run `npm run typecheck`, `npm test` and `npm run lint`, and fix any failures.

## Porting the game (src/game)
- Stay faithful to `reference/celeste.p8`: keep the original names, constants and order of operations. Don't "improve" the physics.
- Above every ported function, add a comment naming the Lua function it came from, e.g. `// port of: player.update`.
- Use the PICO-8 maths helpers in `src/engine/p8math.ts` (`sin`/`cos` take turns and `sin` is inverted; use `flr`, `sgn`, `mid`), never raw `Math.sin` etc. in game code.
- Game state lives in a `World` instance, not in module-level globals.
- The simulation runs at a fixed 30 Hz. Rendering never changes simulation state.

## Networking
- All networking goes through the `Transport` interface in `src/net/transport.ts`. Game and race code never imports Trystero directly.
- Use `BroadcastChannel` transport for local multi-tab testing; Trystero for real play. Check the current Trystero README before using its API.
- Every protocol message carries a protocol version. Peers with a mismatched version are refused with a clear message.

## Code style
- TypeScript strict mode, ES modules, no `any` without a comment explaining why.
- Keep dependencies minimal. Ask before adding any runtime dependency besides Trystero.
- Wrap all `localStorage` access in try/catch.

## Commands
- `npm run extract`: regenerate `public/assets` from `reference/celeste.p8`
- `npm run routes -- --import <file>`: add recorded title-race routes to `public/assets/routes.json` (record with `?record=0-29` in dev)
- `npm run routes`: search for routes into `public/assets/routes-searched.json` (slow; frame-perfect, used only for unrecorded rooms, or with `?race=searched`)
- `npm run tutorial`: check the tutorial's rooms (`src/tutorial/rooms.ts`) by playing them, and save the routes `tests/tutorial.test.ts` replays. Rerun after changing a room
- `npm run dev`: dev server
- `npm run build`: production build to `dist/`
- `npm test` / `npm run typecheck` / `npm run lint`

## Licensing
- Our own code (engine, net, race, ghosts, ui, tutorial, tools): MIT.
- `src/game/` and `public/assets/`: CC BY-NC-SA 4.0 (derived from Celeste Classic by Maddy Thorson & Noel Berry). Keep the credit in the README.
