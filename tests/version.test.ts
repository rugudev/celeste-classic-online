import { expect, it } from 'vitest';
import pkg from '../package.json' with { type: 'json' };
import { formatVersion, VERSION_LABEL } from '../src/version.ts';

it('shows the package version and the commit', () => {
  expect(formatVersion('1.2.3', 'abc1234')).toBe('v1.2.3 (abc1234)');
  expect(formatVersion('1.2.3', '')).toBe('v1.2.3');
  expect(VERSION_LABEL).toBe(`v${pkg.version} (dev)`);
});
