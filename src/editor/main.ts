/** The course editor's page. Our own code (MIT). */

import { loadCartAssets } from '../assets.ts';
import { Pico8Audio } from '../engine/audio.ts';
import { loadSettings } from '../ui/settings.ts';
import { Editor } from './editor.ts';

async function boot(): Promise<void> {
  const host = document.getElementById('editor');
  if (!host) throw new Error('the page has no #editor');
  const assets = await loadCartAssets();
  // The game's own sound settings, so a muted player stays muted here.
  const { muted, volume } = loadSettings();
  const audio = new Pico8Audio(assets.audio, { muted, volume });
  audio.attach(window);
  new Editor(host, assets, audio);
}

boot().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  document.body.textContent = `The editor failed to start: ${message}`;
  console.error(err);
});
