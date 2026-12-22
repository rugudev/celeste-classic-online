# CLAUDE.md

Celeste Classic Online is a browser port with solo play and peer-to-peer multiplayer.

## Working rules
- Never add a backend, database or paid service. Everything must work as static files plus peer-to-peer.
- `reference/` is read-only source material. Never ship it, never import from it at runtime, and keep it in `.gitignore`.
- Before finishing any task, run `npm run typecheck`, `npm test` and `npm run lint`, and fix any failures.

## Porting the game (src/game)
- Stay faithful to `reference/celeste.p8`: keep the original names, constants and order of operations. Don't "improve" the physics.
- Above every ported function, add a comment naming the Lua function it came from, e.g. `// port of: player.update`.
- Use the PICO-8 maths helpers in `src/engine/p8math.ts` (`sin`/`cos` take turns and `sin` is inverted; use `flr`, `sgn`, `mid`), never raw `Math.sin` etc. in game code.
- Numbers are PICO-8's 16.16 fixed point: write fractional constants as `fx(0.6)`, multiply with `mul`, divide with `div` and take remainders with `mod`. `+` and `-` are fine as they are.
- Game state lives in a `World` instance, not in module-level globals.
- The simulation runs at a fixed 30 Hz. Rendering never changes simulation state.

## Networking
- All networking goes through the `Transport` interface in `src/net/transport.ts`. Game and race code never imports Trystero directly.
- Use Trystero for all browser play, including local testing in two visible windows. Check the current Trystero README before using its API.
- Every protocol message carries a protocol version. Peers with a mismatched version are refused with a clear message.

## Code style
- TypeScript strict mode, ES modules, no `any` without a comment explaining why.
- Keep dependencies minimal. Ask before adding any runtime dependency besides Trystero.
- Wrap all `localStorage` access in try/catch.

## Development tools
- `npm run extract`: regenerate assets from `reference/celeste.p8`. To prepare the cart, download the [PICO-8 PNG](https://www.lexaloffle.com/bbs/?tid=2145) and run [shrinko8](https://github.com/thisismypassport/shrinko8) with `shrinko8 celeste.p8.png reference/celeste.p8`.
- `npm run routes -- --import <file>`: add recorded title-race routes to `public/assets/routes.json` (record with `?record=0-29` in dev)
- `npm run routes`: search for routes into `public/assets/routes-searched.json` (slow; frame-perfect, used only for unrecorded rooms, or with `?race=searched`)
- `npm run diff -- --room <level> --seed <n>`: run the port against the original cart (`tests/differential.test.ts`), report the first tick where they differ and shrink the failing input. Add `--route` for the room's recorded route, or `--input '<runs>'` for your own. Deliberate differences go in `tests/diff/known-divergences.ts`, each with a reason.
- `npm run build-oracle`: build the differential tests' oracle, the cart on zepto8's z8lua, into `reference/zepto8/`. Needs git and a C++ compiler.
- The course editor is `/editor.html` in dev. To change a shipped course, OPEN `public/courses/<id>.json` there and SAVE: in Chromium it writes back to the file, keeping its id and Prettier's layout. Playtesting there records clears into the course's optional `routes`, which the title race plays when the course is picked; painting a room drops its clears. Then run `npm run check-course` on it.
- `npm run check-course -- public/courses/<id>.json [level...]`: play a course's rooms to check each can be finished, with clumsy inputs, and needs a dash only if `tests/courses/<id>-routes.json` lists it in `needsDash`. Saves the routes its test replays; rerun after changing a room.
- `npm run fetch-tas`: download the community's full-game TAS runs into `reference/tas/`, which the differential tests then replay.
- `npm run capture` checks the title race for visual glitches. Add `-- --gifs` to save examples in `capture/`.

## Releasing
- The version is `package.json`'s, shown in the bottom left corner with the commit. Every push to `main` deploys, tagged or not.
- On a clean `main`, `npm version minor` (or `patch`) commits the new version and tags it; `git push --follow-tags` publishes both.
- It is separate from `PROTOCOL_VERSION`, which changes only when builds can no longer play together.

## Licensing
- Our own code (engine, net, race, ghosts, ui, tools) and our courses' room designs (`public/courses/`): MIT.
- `src/game/` and `public/assets/`: CC BY-NC-SA 4.0 (derived from Celeste Classic by Maddy Thorson & Noel Berry). Keep the credit in the README.
