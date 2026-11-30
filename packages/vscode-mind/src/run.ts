import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';

import * as vscode from 'vscode';

export const DEFAULT_DOCKER_IMAGE = 'mind-docker:8.0.08';

const SOURCE_DIR = '/source';
const DOCKER_PLATFORM = 'linux/amd64';
const execFileAsync = promisify(execFile);
const BUILD_AND_RUN = `
source_file="$1"
binary="$2"
library="$3"
input_file="$4"
shift 4

work=$(mktemp -d)
cp -- ./*.src "$work/"
mindc "$work/$source_file" "$library"

if [[ -n "$input_file" ]]; then
  exec < "$input_file"
fi
exec mindrun "$work/$binary" "$@"
`;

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
  // Mind 8 は拡張子を除いた名前にドットがあるとコンパイルできない。
  if (!/^[A-Za-z0-9_][A-Za-z0-9_-]*\.src$/.test(file)) {
    void vscode.window.showWarningMessage(
      'Mind-Docker で実行するには、ファイル名の .src より前を英数字、_、- にしてください。先頭には英数字か _ を使えます。',
    );
    return;
  }
  if (!vscode.workspace.isTrusted) {
    void vscode.window.showWarningMessage('Mind プログラムを実行するには、ワークスペースを信頼してください。');
    return;
  }

  const directory = dirname(document.uri.fsPath);
  try {
    const config = vscode.workspace.getConfiguration('mind');
    const image = config.get<unknown>('compiler.docker.image', DEFAULT_DOCKER_IMAGE);
    const library = config.get<string>('library') ?? 'file';
    const runConfig = vscode.workspace.getConfiguration('mind.run', document.uri);
    const args = runConfig.get<string[]>('arguments') ?? [];
    const input = runConfig.get<string>('inputFile') ?? '';
    const inputPath = input === '' ? '' : relative(directory, resolve(directory, input));
    if (
      input !== '' &&
      (isAbsolute(input) || isAbsolute(inputPath) || inputPath === '' || inputPath.split(sep)[0] === '..')
    ) {
      void vscode.window.showWarningMessage(
        'mind.run.inputFile にはソースフォルダー内のファイルを相対パスで指定してください。',
      );
      return;
    }

    const imageId = await resolveDockerImageId(image);

    // mindc が取り込む同じフォルダーの .src も、開いていれば最新の内容を使う。
    for (const source of vscode.workspace.textDocuments) {
      if (
        source.isDirty &&
        source.uri.scheme === 'file' &&
        dirname(source.uri.fsPath) === directory &&
        source.uri.fsPath.endsWith('.src') &&
        !(await source.save())
      ) {
        void vscode.window.showWarningMessage(
          `Mind プログラムの実行を中止しました。${source.fileName} を保存できませんでした。`,
        );
        return;
      }
    }

    // --mount は CSV として解釈されるため、パス中のカンマや引用符を保護する。
    const mount = `type=bind,"source=${directory.replaceAll('"', '""')}",target=${SOURCE_DIR},readonly`;
    const task = new vscode.Task(
      { type: 'mind', file: document.uri.fsPath },
      vscode.workspace.getWorkspaceFolder(document.uri) ?? vscode.TaskScope.Workspace,
      `${file} をビルドして実行`,
      'Mind',
      new vscode.ProcessExecution(
        'docker',
        [
          'run', '--rm', '--init', '--interactive', '--tty',
          '--pull=never', '--platform', DOCKER_PLATFORM, '--entrypoint', 'bash',
          '--mount', mount, '--workdir', SOURCE_DIR,
          // 確認後にタグの参照先が変わっても、同じイメージを起動する。
          '--', imageId, '-ec', BUILD_AND_RUN, 'mind-run',
          file, file.slice(0, -'.src'.length), library, inputPath.split(sep).join('/'), ...args,
        ],
        // フォルダーを開いていないウィンドウでも、VS Code からターミナルを起動できるようにする。
        { cwd: homedir() },
      ),
    );
    task.presentationOptions = { echo: false, focus: true, reveal: vscode.TaskRevealKind.Always };
    await vscode.tasks.executeTask(task);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    void vscode.window.showErrorMessage(`Mind プログラムを実行できませんでした。${detail}`);
  }
}
