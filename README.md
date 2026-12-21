# Celeste Classic Online

A fan-made browser port of [Celeste Classic](https://maddymakesgamesinc.itch.io/celesteclassic)
by **Maddy Thorson and Noel Berry**. Climb solo or with friends.
Other players appear as ghosts and can't affect your climb.

![Four climbers racing through the same room](docs/showcase.gif)

Watch the full showcase [on YouTube](https://www.youtube.com/watch?v=DhQXXZ76mkA).

## How multiplayer works

Trystero connects players over WebRTC. Each browser runs its own game and
shares player movement with the room. If a friend collects a berry, you
can still pick it up yourself.

## Faithful to the original

Differential tests run the port next to the original cartridge, on PICO-8's
fixed-point maths, and check that both are in the same state after every
frame. Five full-game TAS runs from the community play through on both. See
[tests/diff/README.md](tests/diff/README.md).

## Run locally

```sh
npm ci
npm run dev
```

Open the URL printed by Vite. To test multiplayer, open an invite in a second
window and keep both windows visible. Trystero needs internet access for
signalling, even on localhost.

Run `npm test`, `npm run typecheck` and `npm run lint` to check changes.
`npm run build` creates a static site in `dist/`.

## Credits and licence

This unofficial, non-commercial project is independent of the original creators.

- The project's own engine, networking, UI and tools use the MIT licence.
- The project labels the ported code and assets CC BY-NC-SA 4.0. The
  [original cartridge](https://www.lexaloffle.com/bbs/?tid=2145) lists no licence.
- The sound synthesizer, PICO-8's fixed-point maths and random generator, and
  the differential tests' oracle draw on Sam Hocevar's work in
  [ZEPTO-8](https://github.com/samhocevar/zepto8) (WTFPL).
