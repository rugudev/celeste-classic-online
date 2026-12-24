# Celeste Classic Online

A fan-made browser port of [Celeste Classic](https://maddymakesgamesinc.itch.io/celesteclassic)
by **Maddy Thorson and Noel Berry**. Climb solo or with friends.
Other players appear as ghosts and can't affect your climb.

![Four climbers racing through the same room](docs/showcase.gif)

Watch the full showcase [on YouTube](https://www.youtube.com/watch?v=DhQXXZ76mkA).

## Courses

Besides the original mountain, the title card offers a **tutorial**: twelve
rooms that teach one skill at a time (jumping, spikes, wall jumps, the dash
sideways, up and diagonally, springs, balloons and crumbling blocks), then
two that put them together. Courses are JSON files in `public/courses/`,
played by the same engine as the mountain.

The tag at the foot of a course says who made it: green for the ones that come
with the game, orange for custom ones. The editor has a field for the author.
Playing a friend's course in their room, SAVE keeps a copy among your own.

A course can carry recorded clears of its rooms, in an optional `routes`
field. They prove those rooms can be finished, and when the course is picked
the race behind the title card plays them. The editor (`/editor.html`)
records a clear each time a playtest gets out of a room.

## How multiplayer works

Trystero connects players over WebRTC. Each browser runs its own game and
shares player movement with the room. If a friend collects a berry, you
can still pick it up yourself.

## Faithful to the original

The port follows PICO-8's own rules, not just the cartridge's code: 16.16
fixed-point numbers, PICO-8's sine table and its random generator.
Differential tests run it next to the original cartridge on
[ZEPTO-8](https://github.com/samhocevar/zepto8)'s implementation of PICO-8,
and check that both are in the same state after every frame.

Five full-game TAS runs from the
[community's TAS database](https://github.com/CelesteClassic/tasdatabase)
(any%, 100%, minimum dashes, no diagonals, minimum jumps) play through on
both, frame for frame. So a TAS made for PICO-8 plays the same here, and a
route found in this port should play the same on PICO-8. See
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

- The project's own engine, networking, UI and tools use the MIT licence,
  as do its own courses' room designs (`public/courses/`).
- The project labels the ported code and assets CC BY-NC-SA 4.0. The
  [original cartridge](https://www.lexaloffle.com/bbs/?tid=2145) lists no licence.
- The sound synthesizer, PICO-8's fixed-point maths and random generator, and
  the differential tests' oracle draw on Sam Hocevar's work in
  [ZEPTO-8](https://github.com/samhocevar/zepto8) (WTFPL).
