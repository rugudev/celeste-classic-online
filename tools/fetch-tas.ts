/**
 * Downloads the any% TAS of Celeste Classic from the community's TAS
 * database (github.com/CelesteClassic/tasdatabase) into reference/tas/, for
 * the differential tests. Our own code (MIT).
 *
 *   npm run fetch-tas
 *
 * The database has no licence, so the files are not committed: like the
 * cart, they live in the gitignored reference/ folder, and the TAS tests
 * skip without them. The download is pinned to one commit of the database,
 * so a faster TAS submitted later cannot change what the tests replay.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TAS_COMMIT, TAS_DIR, TAS_LEVELS } from '../tests/diff/tas.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const base = `https://raw.githubusercontent.com/CelesteClassic/tasdatabase/${TAS_COMMIT}`;

async function download(path: string): Promise<string> {
  const res = await fetch(`${base}/${path}`);
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return res.text();
}

const out = resolve(root, TAS_DIR);
mkdirSync(resolve(out, 'classic/any'), { recursive: true });

writeFileSync(resolve(out, 'database.json'), await download('database.json'));
for (let n = 1; n <= TAS_LEVELS; n++) {
  const path = `classic/any/TAS${n}.tas`;
  writeFileSync(resolve(out, path), await download(path));
}
console.log(`downloaded the any% TAS (${TAS_LEVELS} rooms) into ${TAS_DIR}/`);
