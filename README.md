# Celeste Classic Online

A fan-made browser port of [Celeste Classic](https://maddymakesgamesinc.itch.io/celesteclassic)
by **Maddy Thorson and Noel Berry**. Climb solo or with up to seven friends.
Other players appear as ghosts and can't affect your climb.

## Play

Choose **Climb Solo** to play on your own. Your best altitude is saved in this browser.

For multiplayer, choose **Climb Together → Host a Room** and share the invite link
or room code. Keep the host window open while you play.

| Action | Keys |
| --- | --- |
| Move | Arrow keys |
| Jump | Z or C |
| Dash | X or V |
| Chat | T or / |
| Toggle sound | M |
| Settings or close chat | Esc |

Touch controls are available on mobile.

## How multiplayer works

Trystero connects players over WebRTC. Each browser runs its own game and
shares player movement with the room. If a friend collects a berry, you
can still pick it up yourself.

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
- The sound synthesizer draws on Sam Hocevar's work in
  [ZEPTO-8](https://github.com/samhocevar/zepto8) (WTFPL).
