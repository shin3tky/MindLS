import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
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

  it.skipIf(process.platform !== 'win32' || !mind9Home)('アウトプット枠用の実行で日本語の出力と終了コードを得る', () => {
    const directory = mkdtempSync(join(tmpdir(), 'mindls 実行 '));
    const source = join(directory, 'hello.src');
    const runFile = () => spawnSync(process.execPath, [join(DIST, 'windows-run.js'), '--file', source, 'file', mind9Home!], {
      encoding: 'utf8', timeout: 10_000,
    });
    try {
      writeFileSync(source, 'メインとは\r\n　「こんにちは」を　一行表示すること。\r\n');
      const success = runFile();
      expect(success.error).toBeUndefined();
      expect(success.status, success.stderr).toBe(0);
      expect(success.stdout).toContain('こんにちは');
      expect(success.stdout).toContain('[Mind 9] 終了コード 0');

      writeFileSync(source, 'メインとは\r\n　存在しない処理を実行すること。\r\n');
      const failure = runFile();
      expect(failure.error).toBeUndefined();
      expect(failure.status).toBe(1);
      expect(failure.stdout).toContain(`\n${source}(2): `);
      expect(failure.stdout).toMatch(/未定義[^\r\n]*\r?\n\s*\[Mind 9\] 終了コード 1/);

      const options = Buffer.from(JSON.stringify({ path: source, home: mind9Home, library: 'file', inputFile: '' })).toString('base64');
      const taskFailure = spawnSync(process.execPath, [join(DIST, 'windows-run.js'), options], {
        encoding: 'utf8', timeout: 10_000,
      });
      expect(taskFailure.status).toBe(1);
      expect(taskFailure.stderr).toContain(`${source}:2: `);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }, 25_000);

  it('秀丸の実行設定だけを変更・消去できる', () => {
    const directory = mkdtempSync(join(tmpdir(), 'mindls 実行設定 '));
    const source = join(directory, 'settings.src');
    const inputFile = '存在しない 入力.txt';
    const args = ['日本語 引数 & %f', '引用"符', ''];
    const sourceText = 'コンパイルできないソース。';
    const save = (input: string, runtimeArgs: string[]) => spawnSync(process.execPath, [
      join(DIST, 'windows-run.js'), '--save-options', source, input, ...runtimeArgs,
    ], { encoding: 'utf8', timeout: 10_000 });
    const settings = () => JSON.parse(readFileSync(source + '.hidemaru-mind.json', 'utf8').replace(/^\ufeff/, ''));
    try {
      writeFileSync(source, sourceText);
      const changed = save(inputFile, args);
      expect(changed.status, changed.stderr).toBe(0);
      expect(changed.stdout.trim()).toBe('[Mind 9] 実行設定を保存しました。');
      expect(settings()).toEqual({ arguments: args, inputFile });

      const cleared = save('', []);
      expect(cleared.status, cleared.stderr).toBe(0);
      expect(settings()).toEqual({ arguments: [], inputFile: '' });
      expect(readFileSync(source, 'utf8')).toBe(sourceText);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }, 25_000);

  it.skipIf(process.platform !== 'win32' || !mind9Home)('秀丸向けの実行で引数と標準入力ファイルを渡して保存する', () => {
    const directory = mkdtempSync(join(tmpdir(), 'mindls 実行 '));
    const sourceDirectory = join(directory, 'source');
    const source = join(sourceDirectory, 'echoargs.src');
    const input = join(directory, '入力 データ.txt');
    const args = ['日本語 引数 & %f', '引用"符', '', '末尾\\'];
    const runFile = (inputFile: string, runtimeArgs: string[]) => spawnSync(process.execPath, [
      join(DIST, 'windows-run.js'), '--remember-file', source, 'file', mind9Home!, inputFile, ...runtimeArgs,
    ], { encoding: 'utf8', timeout: 10_000 });
    const settings = () => JSON.parse(readFileSync(source + '.hidemaru-mind.json', 'utf8').replace(/^\ufeff/, ''));
    try {
      mkdirSync(sourceDirectory);
      writeFileSync(source, [
        'メインとは',
        '　　値は　文字列',
        '　起動引数個数を　回数指定し',
        '　　回数の　起動引数を　値に　入れ',
        '　　「引数 = [」を　表示し　値を　表示し　「]」を　一行表示し',
        '　繰り返し',
        '　文字列入力し　値に　入れ',
        '　「入力 = [」を　表示し　値を　表示し　「]」を　一行表示すること。',
        '',
      ].join('\r\n'));
      writeFileSync(input, '標準入力の日本語\r\n');
      const result = runFile(input, args);
      expect(result.error).toBeUndefined();
      expect(result.status, result.stderr).toBe(0);
      expect(result.stdout.replaceAll('\r\n', '\n')).toContain([
        '引数 = [日本語 引数 & %f]', '引数 = [引用"符]', '引数 = []', '引数 = [末尾\\]', '入力 = [標準入力の日本語]',
      ].join('\n'));
      expect(settings()).toEqual({ arguments: args, inputFile: input });

      const cleared = runFile('', []);
      expect(cleared.status, cleared.stderr).toBe(0);
      expect(settings()).toEqual({ arguments: [], inputFile: '' });
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }, 25_000);
});
