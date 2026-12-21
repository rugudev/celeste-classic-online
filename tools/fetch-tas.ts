/**
 * Downloads the full-game TAS runs of Celeste Classic from the community's TAS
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
import { TAS_CATEGORIES, TAS_COMMIT, TAS_DIR } from '../tests/diff/tas.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const base = `https://raw.githubusercontent.com/CelesteClassic/tasdatabase/${TAS_COMMIT}`;

async function download(path: string): Promise<string> {
  const res = await fetch(`${base}/${path}`);
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return res.text();
}

const out = resolve(root, TAS_DIR);
mkdirSync(out, { recursive: true });
const database = await download('database.json');
writeFileSync(resolve(out, 'database.json'), database);
const db = JSON.parse(database) as { classic: Record<string, { file?: string }[]> };
let count = 0;
for (const category of TAS_CATEGORIES) {
  mkdirSync(resolve(out, 'classic', category), { recursive: true });
  // A category lists only the rooms where its route differs from any%.
  for (const { file } of db.classic[category]) {
    if (!file) continue;
    const path = `classic/${category}/${file}`;
    writeFileSync(resolve(out, path), await download(path));
    count++;
  }
}
console.log(`downloaded ${count} files (${TAS_CATEGORIES.join(', ')}) into ${TAS_DIR}/`);
