import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';

import * as vscode from 'vscode';

import { windowsExecution } from './windows-task.ts';

const SOURCE_DIR = '/source';
const DOCKER_PLATFORM = 'linux/amd64';
const MAX_RUN_ARGUMENTS = 256;
const MAX_RUN_ARGUMENT_BYTES = 4 * 1024;
// Base64 化しても約 22 KiB に収め、Windows で Docker の起動に使う引数の余裕を残す。
const MAX_RUN_ARGUMENTS_BYTES = 16 * 1024;
const execFileAsync = promisify(execFile);

// VS Code はタスクの引数内の変数を展開する。実際の引数は端末内で復号し、シェルを介さず Docker に渡す。
const LAUNCH_DOCKER = `
const { spawn } = require('node:child_process');
const { homedir } = require('node:os');
const [encoded, runArguments] = process.argv.slice(1);
const args = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8'));
const docker = spawn('docker', [...args, runArguments], { cwd: homedir(), stdio: 'inherit' });
docker.once('error', (error) => {
  console.error('Docker CLI を起動できませんでした。' + error.message);
  process.exitCode = 1;
});
docker.once('exit', (code) => {
  process.exitCode = code ?? 1;
});
`;

// Linux の O_PATH で実体だけを確保し、検証した同じファイルを標準入力として開く。
// 名前を開き直すと、ホスト側でリンクやディレクトリを差し替えられる。
const RUN_WITH_INPUT = String.raw`
use strict;
use warnings;
use constant O_PATH => 0x200000; # Linux amd64

my ($root, $relative_path, @command) = @ARGV;
my $path = $root . "/" . $relative_path;
my $invalid = "mind.run.inputFile にはソースフォルダー内の通常ファイルを指定してください。\n";

sysopen(my $file, $path, O_PATH) or die $invalid;
my $descriptor = "/proc/self/fd/" . fileno($file);
my $target = readlink($descriptor);
die $invalid unless defined($target) && index($target, "$root/") == 0 && -f $file;

open(STDIN, "<", $descriptor) or die "mind.run.inputFile を読み取れませんでした: $!\n";
close($file);
exec { $command[0] } @command or die "mindrun を起動できませんでした: $!\n";
`;

const BUILD_AND_RUN = `
set -o pipefail
source_file="$1"
binary="$2"
library="$3"
input_file="$4"
input_runner="$5"
arguments_base64="$6"

work=$(mktemp -d)
cp -- ./*.src "$work/"
mindc "$work/$source_file" "$library"

set -- mindrun "$work/$binary"
if [[ -n "$arguments_base64" ]]; then
  arguments_file=$(mktemp "$work/arguments.XXXXXX")
  if ! printf '%s' "$arguments_base64" | base64 --decode | iconv -f UTF-8 -t EUC-JP > "$arguments_file"; then
    printf '%s\\n' 'mind.run.arguments を EUC-JP に変換できませんでした。' >&2
    exit 1
  fi
  # ロケールによるマルチバイト文字の解釈を避け、NUL 区切りをバイト単位で読む。
  while LC_ALL=C IFS= read -r -d '' argument; do
    set -- "$@" "$argument"
  done < "$arguments_file"
fi
if [[ -n "$input_file" ]]; then
  exec perl -e "$input_runner" -- '${SOURCE_DIR}' "$input_file" "$@"
fi
exec "$@"
`;

function encodeRunArguments(args: unknown): string {
  if (!Array.isArray(args)) {
    throw new Error('mind.run.arguments は文字列の配列で指定してください。');
  }
  if (args.length > MAX_RUN_ARGUMENTS) {
    throw new Error(`mind.run.arguments の個数は ${MAX_RUN_ARGUMENTS} 個までです。`);
  }
  if (args.length === 0) return '';

  let totalBytes = 0;
  for (const [index, arg] of args.entries()) {
    if (typeof arg !== 'string') {
      throw new Error(`mind.run.arguments の ${index + 1} 個目を文字列で指定してください。`);
    }
    const bytes = Buffer.byteLength(arg, 'utf8');
    if (bytes > MAX_RUN_ARGUMENT_BYTES) {
      throw new Error(`mind.run.arguments の ${index + 1} 個目は UTF-8 で ${MAX_RUN_ARGUMENT_BYTES} バイトまでです。`);
    }
    if (arg.includes('\0')) {
      throw new Error(`mind.run.arguments の ${index + 1} 個目に NUL 文字が含まれています。`);
    }
    totalBytes += bytes + 1; // 引数を区切る NUL も数える
    if (totalBytes > MAX_RUN_ARGUMENTS_BYTES) {
      throw new Error(`mind.run.arguments の合計は区切りを含め ${MAX_RUN_ARGUMENTS_BYTES} バイトまでです。`);
    }
  }

  // 空文字列や改行も保持できるよう、NUL 区切りのバイト列をコンテナに渡す。
  return Buffer.from(`${args.join('\0')}\0`, 'utf8').toString('base64');
}

function relativeInputPath(input: unknown, directory: string): string | null {
  if (typeof input !== 'string' || isAbsolute(input) || input.includes('\0')) return null;
  if (input === '') return '';

  const path = relative(directory, resolve(directory, input));
  if (path === '' || isAbsolute(path) || path.split(sep)[0] === '..') return null;
  return path.split(sep).join('/');
}

function sourceMount(directory: string): string {
  // Docker CLI は値の末尾が空白だと拒否するため、必要なら同じディレクトリを指す「/.」を付ける。
  const path = /\p{White_Space}$/u.test(directory) ? `${directory}${sep}.` : directory;
  // Go の CSV リーダーは CRLF の CR を 1 個取り除くため、余分な CR を補う。
  const source = path.replaceAll('\r\n', '\r\r\n').replaceAll('"', '""');
  return `type=bind,"source=${source}",target=${SOURCE_DIR},readonly`;
}

async function resolveDockerImageId(image: unknown): Promise<string> {
  if (typeof image !== 'string' || image === '' || image.startsWith('-') || /[\s\x00-\x1f\x7f]/.test(image)) {
    throw new Error('mind.compiler.docker.image に Docker イメージ名を指定してください。');
  }

  let output: string;
  try {
    const { stdout } = await execFileAsync(
      'docker',
      ['image', 'inspect', '--format', '{{.Id}} {{.Os}}/{{.Architecture}}', '--', image],
      { cwd: homedir(), encoding: 'utf8', timeout: 10_000 },
    );
    output = stdout.trim();
  } catch (error) {
    const failure = error as NodeJS.ErrnoException & { stderr?: string; killed?: boolean };
    if (failure.code === 'ENOENT') throw new Error('Docker CLI が見つかりません。');
    if (failure.killed) throw new Error('Docker イメージの確認がタイムアウトしました。');

    const detail = failure.stderr?.trim();
    if (detail?.includes('No such image')) {
      throw new Error(`Docker イメージ「${image}」が見つかりません。Mind-Docker をビルドするか、ユーザー設定を確認してください。`);
    }
    throw new Error(`Docker イメージ「${image}」を確認できませんでした。${detail || failure.message}`);
  }

  const [id, platform] = output.split(' ');
  if (id === undefined || !/^sha256:[0-9a-f]{64}$/.test(id)) {
    throw new Error(`Docker イメージ「${image}」の ID を取得できませんでした。`);
  }
  if (platform !== DOCKER_PLATFORM) {
    throw new Error(`Docker イメージ「${image}」は ${DOCKER_PLATFORM} 用である必要があります。`);
  }
  return id;
}

export async function runActiveSource(): Promise<void> {
  const document = vscode.window.activeTextEditor?.document;
  if (document?.languageId !== 'mind' || document.uri.scheme !== 'file') {
    void vscode.window.showWarningMessage('保存済みの Mind の .src ファイルを開いてください。');
    return;
  }
  const file = basename(document.uri.fsPath);
  if (!vscode.workspace.isTrusted) {
    void vscode.window.showWarningMessage('Mind プログラムを実行するには、ワークスペースを信頼してください。');
    return;
  }

  const directory = dirname(document.uri.fsPath);
  try {
    const { DEFAULT_DOCKER_IMAGE, backendForPlatform } = await import('@mindls/compiler/backend');
    const config = vscode.workspace.getConfiguration('mind');
    const backend = backendForPlatform();
    if (backend === 'docker' && !/^[A-Za-z0-9_][A-Za-z0-9_-]*\.src$/.test(file)) {
      void vscode.window.showWarningMessage(
        'Mind-Docker で実行するには、ファイル名の .src より前を英数字、_、- にしてください。先頭には英数字か _ を使えます。',
      );
      return;
    }
    const library = config.get<string>('library') ?? 'file';
    const runConfig = vscode.workspace.getConfiguration('mind.run', document.uri);
    const argumentsBase64 = encodeRunArguments(runConfig.get<unknown>('arguments', []));
    const inputPath = relativeInputPath(runConfig.get<unknown>('inputFile') ?? '', directory);
    if (inputPath === null) {
      void vscode.window.showWarningMessage(
        'mind.run.inputFile にはソースフォルダー内のファイルを相対パスで指定してください。',
      );
      return;
    }
    let execution: vscode.ProcessExecution | vscode.CustomExecution;
    if (backend === 'windows') {
      const home = (config.get<string>('compiler.windows.home') ?? '').trim();
      execution = windowsExecution({ path: document.uri.fsPath, library, home, inputFile: inputPath }, argumentsBase64);
    } else {
      const imageId = await resolveDockerImageId(config.get<unknown>('compiler.docker.image', DEFAULT_DOCKER_IMAGE));
      const dockerArgs = [
        'run', '--rm', '--init', '--interactive', '--tty',
        '--pull=never', '--platform', DOCKER_PLATFORM, '--entrypoint', 'bash',
        '--mount', sourceMount(directory), '--workdir', SOURCE_DIR,
        // 確認後にタグの参照先が変わっても、同じイメージを起動する。
        '--', imageId, '-ec', BUILD_AND_RUN, 'mind-run',
        file, file.slice(0, -'.src'.length), library, inputPath, RUN_WITH_INPUT,
      ];
      execution = new vscode.ProcessExecution(
        process.execPath,
        ['-e', LAUNCH_DOCKER, '--', Buffer.from(JSON.stringify(dockerArgs)).toString('base64'), argumentsBase64],
        // フォルダーを開いていないウィンドウでも、VS Code からターミナルを起動できるようにする。
        { cwd: homedir(), env: { ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: '' } },
      );
    }

    // 同じフォルダーの副ソースも、開いていれば最新の内容を使う。
    for (const source of vscode.workspace.textDocuments) {
      if (
        source.isDirty &&
        source.uri.scheme === 'file' &&
        dirname(source.uri.fsPath) === directory &&
        /\.src$/i.test(source.uri.fsPath) &&
        !(await source.save())
      ) {
        void vscode.window.showWarningMessage(
          `Mind プログラムの実行を中止しました。${source.fileName} を保存できませんでした。`,
        );
        return;
      }
    }

    const task = new vscode.Task(
      { type: 'mind', file: document.uri.fsPath },
      vscode.workspace.getWorkspaceFolder(document.uri) ?? vscode.TaskScope.Workspace,
      `${file} をビルドして実行`,
      'Mind',
      execution,
    );
    task.presentationOptions = { echo: false, focus: true, reveal: vscode.TaskRevealKind.Always };
    await vscode.tasks.executeTask(task);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    void vscode.window.showErrorMessage(`Mind プログラムを実行できませんでした。${detail}`);
  }
}
