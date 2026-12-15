import { execFile } from 'node:child_process';
import { mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import { promisify } from 'node:util';

import { parse } from '@mindls/core';
import iconv from 'iconv-lite';

import type { CompileDiagnostic, CompileInput, CompileResult, MindCompiler } from './adapter.ts';
import { parseInf, toDiagnostics } from './inf.ts';

const execFileAsync = promisify(execFile);
const utf8 = new TextDecoder('utf-8', { fatal: true });
export const WINDOWS_ENCODING = 'cp932';

// JIS と CP932 で同じバイト位置に割り当てられた文字。1 文字ずつ対応するので診断位置も保てる。
const jisToWindows = new Map([
  ['〜', '～'], ['‖', '∥'], ['−', '－'], ['¢', '￠'], ['£', '￡'], ['¬', '￢'],
]);

export function encodeWindows(text: string, label: string): Buffer {
  const normalized = text.replace(/[〜‖−¢£¬]/gu, (character) => jisToWindows.get(character)!);
  const bytes = iconv.encode(normalized, WINDOWS_ENCODING);
  if (iconv.decode(bytes, WINDOWS_ENCODING) !== normalized) {
    throw new Error(`${label} に Shift_JIS に変換できない文字があります。`);
  }
  return bytes;
}

function readSource(bytes: Buffer, name: string): { text: string; bytes: Buffer } {
  let text: string;
  try {
    text = utf8.decode(bytes);
  } catch {
    text = iconv.decode(bytes, WINDOWS_ENCODING);
    if (text.includes('\uFFFD')) {
      throw new Error(`${name} を UTF-8 または Shift_JIS として読み取れませんでした。`);
    }
    return { text, bytes };
  }
  const encoded = encodeWindows(text, name);
  return { text: iconv.decode(encoded, WINDOWS_ENCODING), bytes: encoded };
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

/** usemind.bat と同じ bin と lib を子プロセスに渡す。 */
async function resolveMind9(home: string): Promise<{ executable: string; env: NodeJS.ProcessEnv }> {
  if (process.platform !== 'win32') {
    throw new Error('Windows 版 Mind 9 を使うには、Windows で MindLS を起動してください。');
  }

  const pathKey = Object.keys(process.env).find((key) => key.toLowerCase() === 'path') ?? 'PATH';
  const currentPath = process.env[pathKey] ?? '';
  const configured = home || process.env['MIND9_HOME']?.trim() || '';
  if (configured && !isAbsolute(configured)) {
    throw new Error('mind.compiler.windows.home または MIND9_HOME に Mind 9 の絶対パスを指定してください。');
  }
  const roots = configured ? [configured] : currentPath.split(delimiter)
    .map((entry) => entry.replace(/^"|"$/g, ''))
    .filter((entry) => isAbsolute(entry) && basename(entry).toLowerCase() === 'bin')
    .map((entry) => dirname(entry));

  for (const root of roots) {
    const bin = join(root, 'bin');
    const lib = join(root, 'lib');
    const executable = join(bin, 'mind.exe');
    if (!(await isFile(executable)) || !(await isFile(join(bin, 'mind.mco'))) ||
        !(await isFile(join(lib, 'file.mco')))) continue;
    return {
      executable,
      env: { ...process.env, [pathKey]: `${bin}${delimiter}${currentPath}`, MLIBPATH: lib },
    };
  }

  throw new Error(
    `Mind 9 が見つかりません${configured ? `（${configured}）` : ''}。mind.compiler.windows.home に Mind 9 のフォルダーを指定するか、usemind.bat を実行した環境から起動してください。`,
  );
}

/** メインと同じフォルダーにある副ソースを、参照名を保ったままビルド先へ写す。 */
async function stageSources(path: string, work: string): Promise<Map<string, { path: string; text: string }>> {
  const directory = dirname(path);
  const actualDirectory = await realpath(directory);
  const main = basename(path);
  const sources = new Map<string, { path: string; text: string }>();
  const pending = [main];
  for (const name of pending) {
    const key = name.toLowerCase();
    if (sources.has(key)) continue;
    const file = join(directory, name);
    const actual = await realpath(file).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    // 取り込めないファイルは実コンパイラが報告する。
    if (actual === null || (name !== main && dirname(actual).toLowerCase() !== actualDirectory.toLowerCase())) continue;
    if (!(await isFile(actual))) continue;
    const source = readSource(await readFile(actual), name);
    await writeFile(join(work, name), source.bytes);
    sources.set(key, { path: file, text: source.text });
    for (const include of parse(source.text).includes) {
      if (/^[^\\/:]+\.src$/iu.test(include.path)) pending.push(include.path);
    }
  }
  return sources;
}

function failure(message: string, output = ''): CompileResult {
  return {
    ok: false,
    diagnostics: [{ file: '', line: 0, character: null, endCharacter: null, severity: 'warning', message }],
    output,
  };
}

interface WindowsBuild {
  readonly result: CompileResult;
  readonly executable: string;
  readonly compilerBin: string;
  readonly env: NodeJS.ProcessEnv;
}

/** 診断と実行の両方で、別々の一時領域を使って同じ手順でコンパイルする。 */
export async function withWindowsBuild<T>(
  input: CompileInput,
  home: string,
  use: (build: WindowsBuild) => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  const mind = await resolveMind9(home);
  const path = resolve(input.path);
  const file = basename(path);
  if (!/^[^.\s-][^.]*\.src$/iu.test(file)) {
    throw new Error('Mind 9 で使うファイル名は .src で終え、その前にドットを含めず、空白や - で始めないでください。');
  }
  encodeWindows(file, 'ソースのファイル名');
  if (!input.library || input.library.startsWith('-')) {
    throw new Error('mind.library にリンクする Mind ライブラリを指定してください。');
  }

  const base = file.slice(0, -4);
  const work = await mkdtemp(join(tmpdir(), 'mindls-'));
  let output = '';
  try {
    const sources = await stageSources(path, work);
    if (!sources.has(file.toLowerCase())) throw new Error(`${file} を読み取れませんでした。`);

    let code = 0;
    try {
      const { stdout, stderr } = await execFileAsync(
        mind.executable, [base, input.library], {
          cwd: work, env: mind.env, windowsHide: true, encoding: 'buffer',
          timeout: 30_000, maxBuffer: 16 * 1024 * 1024, signal,
        },
      );
      output = iconv.decode(Buffer.concat([stdout, stderr]), WINDOWS_ENCODING);
    } catch (error) {
      const failed = error as { stdout: Buffer; stderr: Buffer; killed?: boolean; code?: number | string };
      if (failed.killed) throw new Error('Mind 9 のコンパイルが制限時間内に終わりませんでした。');
      if (typeof failed.code !== 'number') throw error;
      code = failed.code;
      output = iconv.decode(Buffer.concat([failed.stdout, failed.stderr]), WINDOWS_ENCODING);
    }

    const executable = join(work, `${base}.exe`);
    const infPath = join(work, `${base}.inf`);
    const diagnostics: CompileDiagnostic[] = [];
    if (await isFile(infPath)) {
      const report = parseInf(iconv.decode(await readFile(infPath), WINDOWS_ENCODING));
      for (const entry of report.entries) {
        const source = sources.get(entry.file.toLowerCase());
        if (source === undefined) {
          diagnostics.push(...failure(`${entry.file} の ${entry.line + 1} 行目でコンパイルエラーになりました。`).diagnostics);
          continue;
        }
        const lines = source.text.split(/\r?\n/);
        diagnostics.push(...toDiagnostics({ ...report, entries: [entry] }, lines, source.path));
      }
    }

    const result: CompileResult = diagnostics.length > 0
      ? { ok: false, diagnostics, output }
      : code === 0 && await isFile(executable)
        ? { ok: true, diagnostics, output }
        : failure(`Mind 9 でコンパイルできませんでした (exit=${code})\n${output.trim()}`, output);
    return await use({ result, executable, compilerBin: dirname(mind.executable), env: mind.env });
  } finally {
    await rm(work, { recursive: true, force: true, maxRetries: 3 });
  }
}

export class WindowsCompiler implements MindCompiler {
  private readonly controller = new AbortController();

  constructor(private readonly home = '') {}

  async check(input: CompileInput): Promise<CompileResult> {
    try {
      return await withWindowsBuild(input, this.home, async ({ result }) => result, this.controller.signal);
    } catch (error) {
      return failure(error instanceof Error ? error.message : String(error));
    }
  }

  async dispose(): Promise<void> {
    this.controller.abort();
  }
}
