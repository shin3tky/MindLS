import { realpath, stat } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';

import type { RunOptions } from '@mindls/compiler/run-options' with { 'resolution-mode': 'import' };
import * as vscode from 'vscode';

const MAX_RUN_ARGUMENTS = 256;
const MAX_RUN_ARGUMENT_BYTES = 4 * 1024;
// Base64 化しても約 22 KiB に収め、Windows で Docker の起動に使う引数の余裕を残す。
const MAX_RUN_ARGUMENTS_BYTES = 16 * 1024;

function validateArguments(args: unknown, label: string): asserts args is string[] {
  if (!Array.isArray(args)) {
    throw new Error(`${label} は文字列の配列で指定してください。`);
  }
  if (args.length > MAX_RUN_ARGUMENTS) {
    throw new Error(`${label} の個数は ${MAX_RUN_ARGUMENTS} 個までです。`);
  }

  let totalBytes = 0;
  for (const [index, arg] of args.entries()) {
    if (typeof arg !== 'string') {
      throw new Error(`${label} の ${index + 1} 個目を文字列で指定してください。`);
    }
    const bytes = Buffer.byteLength(arg, 'utf8');
    if (bytes > MAX_RUN_ARGUMENT_BYTES) {
      throw new Error(`${label} の ${index + 1} 個目は UTF-8 で ${MAX_RUN_ARGUMENT_BYTES} バイトまでです。`);
    }
    if (arg.includes('\0')) {
      throw new Error(`${label} の ${index + 1} 個目に NUL 文字が含まれています。`);
    }
    totalBytes += bytes + 1; // 引数を区切る NUL も数える
    if (totalBytes > MAX_RUN_ARGUMENTS_BYTES) {
      throw new Error(`${label} の合計は区切りを含め ${MAX_RUN_ARGUMENTS_BYTES} バイトまでです。`);
    }
  }
}

export function encodeRunArguments(args: unknown, label = 'mind.run.arguments'): string {
  validateArguments(args, label);
  if (args.length === 0) return '';
  // 空文字列や改行も保持できるよう、NUL 区切りのバイト列をコンテナに渡す。
  return Buffer.from(`${args.join('\0')}\0`, 'utf8').toString('base64');
}

export function relativeInputPath(input: unknown, directory: string): string | null {
  if (typeof input !== 'string' || isAbsolute(input) || input.includes('\0')) return null;
  if (input === '') return '';

  const path = relative(directory, resolve(directory, input));
  if (path === '' || isAbsolute(path) || path.split(sep)[0] === '..') return null;
  return path.split(sep).join('/');
}

const inputRestriction = '標準入力にはソースフォルダー内の通常ファイルを指定してください。';

async function readSettings(source: string): Promise<RunOptions | undefined> {
  const { loadRunOptions, runOptionsPath } = await import('@mindls/compiler/run-options');
  const file = runOptionsPath(source);
  if (vscode.workspace.textDocuments.some((doc) => doc.isDirty && doc.uri.scheme === 'file' && doc.uri.fsPath === file)) {
    throw new Error('実行設定の編集内容を保存してからやり直してください。\n' + file);
  }
  return loadRunOptions(source);
}

async function saveEditedOptions(source: string, previous: RunOptions | undefined, options: RunOptions): Promise<void> {
  const { runOptionsPath, saveRunOptions } = await import('@mindls/compiler/run-options');
  // ダイアログを開いている間に秀丸などで保存された設定を上書きしない。
  const current = await readSettings(source);
  if (JSON.stringify(current) !== JSON.stringify(previous)) {
    throw new Error('実行設定が変更されました。最新の設定を読み込んでからやり直してください。\n' + runOptionsPath(source));
  }
  await saveRunOptions(source, options);
}

function parseArguments(value: string): string[] {
  let args: unknown;
  try {
    args = value.trim() === '' ? [] : JSON.parse(value);
  } catch {
    throw new Error('引数は ["日本語 引数", "2"] のように入力してください。');
  }
  validateArguments(args, '引数');
  return args;
}

async function selectInput(directory: string): Promise<string | undefined> {
  const selected = await vscode.window.showOpenDialog({
    title: 'Mind: 標準入力ファイルを選択',
    defaultUri: vscode.Uri.file(directory),
    canSelectMany: false,
    canSelectFolders: false,
    canSelectFiles: true,
  });
  const file = selected?.[0]?.fsPath;
  if (!file) return undefined;
  const path = relative(directory, file);
  if (/[\0\r\n]/.test(path) || (sep === '/' && path.includes('\\')) || !(await checkInput(directory, path))) {
    throw new Error(inputRestriction);
  }
  return path;
}

// 秀丸の相対パスは Windows の区切り文字で保存される。
async function checkInput(directory: string, input: string): Promise<string | null> {
  const path = relativeInputPath(input.replaceAll('\\', '/'), directory);
  if (!path || /^[A-Za-z]:/.test(input)) return null;
  try {
    const root = await realpath(directory);
    const target = await realpath(resolve(directory, path));
    if (relativeInputPath(relative(root, target), root) && (await stat(target)).isFile()) return path;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== 'ENOENT' && code !== 'ENOTDIR') throw error;
  }
  return null;
}

export async function editOptions(source: string): Promise<void> {
  const { runOptionsPath } = await import('@mindls/compiler/run-options');
  const previous = await readSettings(source);
  const value = await vscode.window.showInputBox({
    title: 'Mind: 実行設定を編集',
    prompt: '引数を JSON の文字列配列で入力してください。空欄なら引数なしです。',
    placeHolder: '["日本語 引数", "2"]',
    value: previous?.arguments.length ? JSON.stringify(previous.arguments) : '',
    validateInput(text) {
      try {
        parseArguments(text);
        return undefined;
      } catch (error) {
        return String((error as Error).message);
      }
    },
  });
  if (value === undefined) return;
  const args = parseArguments(value);
  const directory = dirname(source);
  const current = previous?.inputFile ?? '';
  const keep = { label: '現在のファイルを使う', description: current };
  const select = { label: '標準入力ファイルを選択' };
  const clear = { label: '標準入力なし' };
  const choice = await vscode.window.showQuickPick(current ? [keep, select, clear] : [select, clear], {
    title: 'Mind: 標準入力の指定',
  });
  if (!choice) return;
  const inputFile = choice === select ? await selectInput(directory) : (choice === keep ? current : '');
  if (inputFile === undefined) return;
  if (choice === keep && !(await checkInput(directory, inputFile))) {
    throw new Error(inputRestriction + '\n' + inputFile);
  }
  await saveEditedOptions(source, previous, { arguments: args, inputFile });
  void vscode.window.showInformationMessage('実行設定を保存しました。' + runOptionsPath(source));
}

export async function savedOptions(source: string): Promise<RunOptions | undefined> {
  const options = await readSettings(source);
  if (!options) {
    const edit = '実行設定を編集';
    const choice = await vscode.window.showWarningMessage('保存済みの実行設定がありません。', edit);
    if (choice === edit) await editOptions(source);
    return;
  }
  validateArguments(options.arguments, '保存済みの引数');
  if (!options.inputFile) return options;

  const directory = dirname(source);
  const inputFile = await checkInput(directory, options.inputFile);
  if (inputFile) return { arguments: options.arguments, inputFile };

  const replace = '選び直して保存・実行';
  const once = '今回だけ標準入力なしで実行';
  const choice = await vscode.window.showWarningMessage(
    '保存済みの標準入力ファイルを使用できません。' + inputRestriction + '\n' + options.inputFile,
    replace, once, '中止',
  );
  if (choice === once) return { arguments: options.arguments, inputFile: '' };
  if (choice !== replace) return;
  const selected = await selectInput(directory);
  if (selected === undefined) return;
  await saveEditedOptions(source, options, { arguments: options.arguments, inputFile: selected });
  // JSON は OS の区切り文字で保存し、実行タスクには / 区切りのパスを渡す。
  return { arguments: options.arguments, inputFile: selected.split(sep).join('/') };
}
