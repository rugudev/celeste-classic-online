/**
 * Which build this is, for players to compare or quote in a bug report. Both
 * values are filled in by vite.config.ts. Whether two builds can play together
 * is a separate matter: see `PROTOCOL_VERSION`.
 */

declare const __APP_VERSION__: string;
declare const __APP_COMMIT__: string;

export function formatVersion(version: string, commit: string): string {
  return commit ? `v${version} (${commit})` : `v${version}`;
}

export const VERSION_LABEL = formatVersion(__APP_VERSION__, __APP_COMMIT__);
