import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { LspClient } from '../../mind-language-server/test/helpers/client.ts';

/**
 * 配布用バンドルの検証。
 *
 * `npm run bundle` を通したあとにだけ走る。ここで確かめたいのは 2 つ。
 *   ・束ねた 1 ファイルでも Language Server が起動すること
 *   ・辞書がリンク越しではなく、隣に置いた distributions.json と stdlib/*.json から読めること
 *     （配布物を切り替えても、それぞれの辞書が引けること）
 * どちらも .vsix にしてからでないと壊れていることに気づけない類の失敗。
 */
const DIST = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const SERVER = join(DIST, 'server.js');
const bundled = existsSync(SERVER) && existsSync(join(DIST, 'distributions.json'));

describe.skipIf(!bundled)('配布用バンドル', () => {
  it('束ねた Language Server が起動して、辞書も読める', async () => {
    const client = new LspClient(SERVER);
    await client.initialize();
    const uri = 'file:///tmp/bundled.src';
    client.openDocument(uri, 'メインとは\n　「こんにちは」を　一行表示すること。');

    const hover = await client.request<{ contents: { value: string } }>('textDocument/hover', {
      textDocument: { uri },
      position: { line: 1, character: 12 },
    });
    // 辞書が読めていれば、ホスト OS に対応した出典が出る。
    expect(hover.contents.value).toContain('標準ライブラリ');
    expect(hover.contents.value).toContain(process.platform === 'win32' ? 'Mind 9 for Windows' : 'Mind 8 for Linux');
    await client.dispose();
  }, 30_000);

  it('mind.distribution で Linux 版の辞書に切り替えられる', async () => {
    const client = new LspClient(SERVER);
    await client.initialize({ distribution: 'linux-8' });
    const uri = 'file:///tmp/bundled-linux.src';
    client.openDocument(uri, 'メインとは\n　「こんにちは」を　一行表示すること。');

    const hover = await client.request<{ contents: { value: string } }>('textDocument/hover', {
      textDocument: { uri },
      position: { line: 1, character: 12 },
    });
    expect(hover.contents.value).toContain('Mind 8 for Linux');
    await client.dispose();
  }, 30_000);

  const mind9Home = process.env['TEST_MIND9_HOME'];
  it.skipIf(process.platform !== 'win32' || !mind9Home)('束ねた Windows タスクが引数と標準入力を渡して Mind 9 を実行する', () => {
    const options = Buffer.from(JSON.stringify({
      path: resolve('examples/kidoairaku.src'),
      home: mind9Home,
      library: 'file',
      inputFile: 'kidoairaku.txt',
    })).toString('base64');
    const args = Buffer.from('32\x0032\x001\x000\x00').toString('base64');
    const result = spawnSync(process.execPath, [join(DIST, 'windows-run.js'), options, args], {
      encoding: 'utf8', timeout: 10_000,
    });
    expect(result.error).toBeUndefined();
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('最終世代まで到達しました。');
  }, 15_000);
});
