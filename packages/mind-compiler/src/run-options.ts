import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

export interface RunOptions {
  readonly arguments: string[];
  readonly inputFile: string;
}

export function runOptionsPath(source: string): string {
  return resolve(source) + '.hidemaru-mind.json';
}

export async function loadRunOptions(source: string): Promise<RunOptions | undefined> {
  const file = runOptionsPath(source);
  let bytes: Buffer;
  try {
    bytes = await readFile(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
  // TextDecoder は秀丸の保存する UTF-8 BOM を取り除く。
  try {
    const options = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (Array.isArray(options?.arguments) &&
        options.arguments.every((arg: unknown) => typeof arg === 'string' && !arg.includes('\0')) &&
        typeof options.inputFile === 'string' && !/[\0\r\n]/.test(options.inputFile)) {
      return options;
    }
  } catch {
    // 文字コードと JSON のエラーを同じ設定ファイルのエラーとして扱う。
  }
  throw new Error(`実行設定を読み込めませんでした。引数の配列と標準入力のパスを確認してください。\n${file}`);
}

export async function saveRunOptions(source: string, options: RunOptions): Promise<void> {
  const settings = runOptionsPath(source);
  const temporaryDirectory = await mkdtemp(join(dirname(settings), '.hidemaru-mind-'));
  try {
    const temporary = join(temporaryDirectory, 'run.json');
    // BOM で秀丸の文字コード判定を固定し、書き込みが完了してから設定を置き換える。
    const body = JSON.stringify({ arguments: options.arguments, inputFile: options.inputFile }, null, 2);
    await writeFile(temporary, `\ufeff${body}\n`, 'utf8');
    await rename(temporary, settings);
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
}
