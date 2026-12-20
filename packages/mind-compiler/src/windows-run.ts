import { execFile, spawn } from 'node:child_process';
import { mkdtemp, open, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';

import iconv from 'iconv-lite';

import type { CompileInput } from './adapter.ts';
import { encodeWindows, WINDOWS_ENCODING, withWindowsBuild } from './windows.ts';

interface RunOptions extends CompileInput {
  readonly home: string;
  readonly inputFile: string;
}

const execFileAsync = promisify(execFile);

async function saveRunOptions(sourcePath: string, inputFile: string, args: string[]): Promise<void> {
  const source = resolve(sourcePath);
  const settings = source + '.hidemaru-mind.json';
  const temporaryDirectory = await mkdtemp(join(dirname(source), '.hidemaru-mind-'));
  try {
    const temporary = join(temporaryDirectory, 'run.json');
    // BOM で秀丸の文字コード判定を固定し、書き込みが完了してから設定を置き換える。
    const body = JSON.stringify({ arguments: args, inputFile }, null, 2);
    await writeFile(temporary, `\ufeff${body}\n`, 'utf8');
    await rename(temporary, settings);
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
}

async function readInput(directory: string, inputFile: string, outputPane: boolean): Promise<Buffer | undefined> {
  if (inputFile === '') return outputPane ? Buffer.alloc(0) : undefined;
  const label = outputPane ? '標準入力ファイル' : 'mind.run.inputFile';
  const invalid = outputPane ? '標準入力には通常ファイルを指定してください。' :
    'mind.run.inputFile にはソースフォルダー内の通常ファイルを指定してください。';
  const root = outputPane ? directory : await realpath(directory);
  const input = await realpath(resolve(root, inputFile));
  if (!outputPane) {
    // VS Code のワークスペース設定から読める範囲をソースフォルダー内に保つ。
    const path = relative(root, input);
    if (isAbsolute(path) || path === '' || path.split(sep)[0] === '..') {
      throw new Error(invalid);
    }
  }
  const handle = await open(input, 'r');
  try {
    if (!(await handle.stat()).isFile()) {
      throw new Error(invalid);
    }
    const text = new TextDecoder('utf-8', { fatal: true }).decode(await handle.readFile());
    return encodeWindows(text, label);
  } finally {
    await handle.close();
  }
}

async function run(options: RunOptions, args: string[], signal: AbortSignal, outputPane: boolean): Promise<number> {
  const directory = dirname(options.path);
  const input = await readInput(directory, options.inputFile, outputPane);
  // Windows の起動 API は UTF-16 を受け取る。Mind が読める文字にそろえてから渡す。
  const argumentLabel = outputPane ? 'コマンドライン引数' : 'mind.run.arguments';
  const runtimeArgs = args.map((arg) => iconv.decode(encodeWindows(arg, argumentLabel), WINDOWS_ENCODING));
  return await withWindowsBuild(options, options.home, async ({ result, executable, compilerBin, env }) => {
    if (result.output !== '') process.stdout.write(result.output);
    if (!result.ok) {
      if (outputPane && result.output !== '' && !result.output.endsWith('\n')) process.stdout.write('\n');
      for (const { file, line, message } of result.diagnostics) {
        if (outputPane) {
          // 秀丸は行頭の「ファイル名(行番号):」をタグジャンプに使う。
          console.log(file ? `${file}(${line + 1}): ${message}` : message);
        } else {
          console.error(file ? `${file}:${line + 1}: ${message}` : message);
        }
      }
      return 1;
    }

    // 生成された .exe は起動引数を再解釈するため、mhist で対応ランタイムを調べて M コードを直接実行する。
    const { stdout: history } = await execFileAsync(join(compilerBin, 'mhist.exe'), [basename(executable, '.exe')], {
      cwd: dirname(executable), env, encoding: 'buffer', windowsHide: true, signal, timeout: 10_000,
    });
    const runtime = /\bmrunt[0-9]{3}\b/i.exec(history.toString('latin1'))?.[0];
    if (runtime === undefined) throw new Error('Mind 9 の実行に必要なランタイムを特定できませんでした。');
    const mcode = executable.slice(0, -4) + '.mco';
    const child = spawn(join(compilerBin, runtime + '.exe'), [mcode, ...runtimeArgs], {
      cwd: directory, env, signal, stdio: 'pipe', windowsHide: true,
    });
    const exit = new Promise<number>((resolveExit, reject) => {
      let error: Error | undefined;
      child.once('error', (failure) => { error = failure; });
      child.once('close', (code) => {
        if (error !== undefined) reject(error);
        else resolveExit(code ?? 1);
      });
    });
    const output = [
      pipeline(child.stdout, iconv.decodeStream(WINDOWS_ENCODING), process.stdout, { end: false }),
      pipeline(child.stderr, iconv.decodeStream(WINDOWS_ENCODING), process.stderr, { end: false }),
    ];

    // プログラムが標準入力を読まずに終了したときにも、タスクを終了できるようにする。
    const encoder = iconv.encodeStream(WINDOWS_ENCODING) as Transform;
    const detachInput = () => {
      if (input !== undefined) return;
      process.stdin.unpipe(encoder);
      process.stdin.pause();
      encoder.destroy();
    };
    child.stdin.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code !== 'EPIPE' && error.code !== 'ERR_STREAM_DESTROYED' && error.code !== 'EOF') {
        console.error(error.message);
      }
      detachInput();
    });
    if (input === undefined) process.stdin.setEncoding('utf8').pipe(encoder).pipe(child.stdin);
    else child.stdin.end(input);

    try {
      const [code] = await Promise.all([exit, ...output]);
      return code;
    } finally {
      detachInput();
    }
  }, signal);
}

async function main(): Promise<void> {
  const [mode = '', argument = '', ...parameters] = process.argv.slice(2);
  if (mode === '--check-input-file') {
    const [inputFile = '', output = ''] = parameters;
    if (inputFile === '') return;
    const resolved = resolve(dirname(argument), inputFile);
    try {
      if ((await stat(resolved)).isFile()) return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT' && code !== 'ENOTDIR') throw error;
    }
    // 秀丸のメニューに、実行時と同じ基準で解決したパスを渡す。
    if (output !== '') await writeFile(output, `\ufeff${resolved}`, 'utf8');
    process.exitCode = 2;
    return;
  }
  if (mode === '--save-options') {
    const [inputFile = '', ...args] = parameters;
    if (!/\.src$/i.test(argument)) throw new Error('実行設定の保存先となる .src を指定してください。');
    try {
      await saveRunOptions(argument, inputFile, args);
      console.log('[Mind 9] 実行設定を保存しました。');
    } catch (error) {
      console.error('[Mind 9] 実行設定を保存できませんでした。', error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    }
    return;
  }

  const [library = 'file', home = '', inputFile = '', ...fileArgs] = parameters;
  const remember = mode === '--remember-file';
  const outputPane = remember || mode === '--file';
  let options: RunOptions;
  let args: string[];
  if (outputPane) {
    options = { path: argument, library, home, inputFile };
    args = fileArgs;
    console.log(`[Mind 9] ビルドして実行 ${options.path}`);
  } else {
    // VS Code の実行タスクは、設定と NUL 区切りの実行引数を Base64 で渡す。
    options = JSON.parse(Buffer.from(mode, 'base64').toString('utf8')) as RunOptions;
    args = Buffer.from(argument, 'base64').toString('utf8').split('\0');
    args.pop();
  }
  const controller = new AbortController();
  const interrupt = () => { controller.abort(); };
  const onMessage = (message: unknown) => { if (message === 'interrupt') interrupt(); };
  process.on('SIGINT', interrupt);
  process.on('message', onMessage);
  process.once('disconnect', interrupt);
  try {
    if (remember) {
      try {
        await saveRunOptions(options.path, options.inputFile, args);
      } catch (error) {
        console.log('[Mind 9] 実行設定を保存できませんでした。', error instanceof Error ? error.message : String(error));
      }
    }
    process.exitCode = await run(options, args, controller.signal, outputPane);
  } catch (error) {
    if (!controller.signal.aborted) console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = controller.signal.aborted ? 130 : 1;
  } finally {
    process.off('SIGINT', interrupt);
    process.off('message', onMessage);
    process.off('disconnect', interrupt);
    if (process.connected) process.disconnect?.();
  }
  if (outputPane) console.log(`\n[Mind 9] 終了コード ${process.exitCode}`);
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
