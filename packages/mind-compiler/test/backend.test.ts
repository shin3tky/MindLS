import { expect, it } from 'vitest';

import { backendForPlatform, distributionForPlatform } from '../src/backend.ts';
import { encodeWindows } from '../src/windows.ts';

it.each([
  ['win32', 'windows', 'windows-9'],
  ['darwin', 'docker', 'linux-8'],
  ['linux', 'docker', 'linux-8'],
] as const)('%s の処理系は %s、既定の辞書は %s', (platform, backend, distribution) => {
  expect(backendForPlatform(platform)).toBe(backend);
  expect(distributionForPlatform(platform)).toBe(distribution);
});

it('UTF-8 の JIS 文字を CP932 の対応するバイトに変換し、変換できない文字を報告する', () => {
  expect(encodeWindows('あ〜−', 'ソース')).toEqual(Buffer.from([0x82, 0xa0, 0x81, 0x60, 0x81, 0x7c]));
  expect(() => encodeWindows('あ😀', 'ソース')).toThrow('Shift_JIS に変換できない');
});
