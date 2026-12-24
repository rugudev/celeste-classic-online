/** The course editor's page. Our own code (MIT). */

import { loadCartAssets } from '../assets.ts';
import { Pico8Audio } from '../engine/audio.ts';
import { motion } from '../ui/motion.ts';
import { loadSettings } from '../ui/settings.ts';
import { Editor } from './editor.ts';

async function boot(): Promise<void> {
  // The game's own settings: a muted player stays muted here, and one without
  // animations has none.
  const { muted, volume, animations } = loadSettings();
  motion.choose(animations);
  const host = document.getElementById('editor');
  if (!host) throw new Error('the page has no #editor');
  const assets = await loadCartAssets();
  const audio = new Pico8Audio(assets.audio, { muted, volume });
  audio.attach(window);
  new Editor(host, assets, audio);
}

boot().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  document.body.textContent = `The editor failed to start: ${message}`;
  console.error(err);
});
