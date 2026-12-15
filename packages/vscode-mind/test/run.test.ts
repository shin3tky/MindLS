import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, join, sep } from 'node:path';
import { PassThrough } from 'node:stream';
import { runInNewContext } from 'node:vm';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { runActiveSource } from '../src/run.ts';

const mocks = vi.hoisted(() => ({
  image: undefined as unknown,
  platform: 'darwin' as NodeJS.Platform,
  distribution: 'windows-9',
  arguments: undefined as unknown,
  inputFile: undefined as unknown,
  sourcePath: '/workspace/hello.src',
  inspectImage: vi.fn(),
  spawn: vi.fn(),
  customExecution: vi.fn(function (_create: () => Promise<import('vscode').Pseudoterminal>) {}),
  processExecution: vi.fn(function (_process: string, _args: string[], _options: object) {}),
  executeTask: vi.fn(),
  save: vi.fn(),
  showErrorMessage: vi.fn(),
  showWarningMessage: vi.fn(),
}));

vi.mock('node:child_process', async () => {
  const { promisify } = await import('node:util');
  return { execFile: Object.assign(vi.fn(), { [promisify.custom]: mocks.inspectImage }), spawn: mocks.spawn };
});

vi.mock('@mindls/compiler/backend', async (importOriginal) => {
  const backend = await importOriginal<typeof import('@mindls/compiler/backend')>();
  return { ...backend, backendForPlatform: () => backend.backendForPlatform(mocks.platform) };
});

vi.mock('vscode', () => {
  const document = {
    uri: {
      scheme: 'file',
      get fsPath() { return mocks.sourcePath; },
    },
    languageId: 'mind',
    isDirty: true,
    save: mocks.save,
  };
  return {
    window: {
      activeTextEditor: { document },
      showErrorMessage: mocks.showErrorMessage,
      showWarningMessage: mocks.showWarningMessage,
    },
    workspace: {
      isTrusted: true,
      getConfiguration: (section: string) => ({
        get: (key: string, defaultValue?: unknown) => {
          if (section === 'mind.run' && key === 'arguments') {
            return mocks.arguments === undefined ? defaultValue : mocks.arguments;
          }
          if (section === 'mind.run' && key === 'inputFile') return mocks.inputFile;
          if (key === 'distribution') return mocks.distribution;
          return key === 'compiler.docker.image' ? mocks.image : undefined;
        },
      }),
      getWorkspaceFolder: () => undefined,
      textDocuments: [document],
    },
    Task: class {},
    TaskScope: { Workspace: 2 },
    TaskRevealKind: { Always: 1 },
    ProcessExecution: mocks.processExecution,
    CustomExecution: mocks.customExecution,
    EventEmitter: class {
      private readonly emitter = new EventEmitter();
      event = (listener: (value: unknown) => void) => { this.emitter.on('event', listener); };
      fire(value: unknown) { this.emitter.emit('event', value); }
      dispose() { this.emitter.removeAllListeners(); }
    },
    tasks: { executeTask: mocks.executeTask },
  };
});

const imageId = `sha256:${'a'.repeat(64)}`;

function launchedDockerArgs(): string[] {
  const [executable, args, taskOptions] = mocks.processExecution.mock.lastCall!;
  const [option, launcher, separator, ...parameters] = args;
  expect(executable).toBe(process.execPath);
  expect([option, separator]).toEqual(['-e', '--']);
  expect(taskOptions).toMatchObject({ cwd: homedir(), env: { ELECTRON_RUN_AS_NODE: '1' } });
  const spawn = vi.fn((_process: string, _args: string[], _options: object) => ({ once: vi.fn() }));
  runInNewContext(launcher!, {
    Buffer,
    process: { argv: [executable, ...parameters] },
    require: (module: string) => module === 'node:child_process' ? { spawn } : { homedir },
  });
  expect(spawn).toHaveBeenCalledOnce();
  const [command, dockerArgs, options] = spawn.mock.lastCall!;
  expect(command).toBe('docker');
  expect({ ...options }).toEqual({ cwd: homedir(), stdio: 'inherit' });
  return [...dockerArgs];
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.image = 'mind-docker:local';
  mocks.platform = 'darwin';
  mocks.distribution = 'windows-9';
  mocks.arguments = undefined;
  mocks.inputFile = undefined;
  mocks.sourcePath = '/workspace/hello.src';
  mocks.save.mockResolvedValue(true);
  mocks.inspectImage.mockResolvedValue({ stdout: `${imageId} linux/amd64\n` });
});

it('macOS では Windows 版の辞書を指定しても Docker を使う', async () => {
  await runActiveSource();
  expect(launchedDockerArgs()).toContain(imageId);
});

it('Windows では Linux 版の辞書を指定してもネイティブのタスクを起動する', async () => {
  mocks.platform = 'win32';
  mocks.distribution = 'linux-8';
  mocks.sourcePath = join(homedir(), '日本語 ${workspaceFolderBasename}', '日本語 main.src');
  mocks.arguments = ['日本語', '', 'a"b'];

  await runActiveSource();

  expect(mocks.inspectImage).not.toHaveBeenCalled();
  expect(mocks.save).toHaveBeenCalledOnce();
  expect(mocks.executeTask).toHaveBeenCalledOnce();
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    connected: true,
    send: vi.fn(),
  });
  mocks.spawn.mockReturnValue(child);
  const terminal = await mocks.customExecution.mock.lastCall![0]();
  const displayed = vi.fn();
  terminal.onDidWrite(displayed);
  terminal.open(undefined);
  const [, args, options] = mocks.spawn.mock.lastCall!;
  expect(options.env.ELECTRON_RUN_AS_NODE).toBe('1');
  expect(JSON.parse(Buffer.from(args.at(-2)!, 'base64').toString('utf8'))).toMatchObject({ path: mocks.sourcePath });
  expect(Buffer.from(args.at(-1)!, 'base64').toString('utf8')).toBe('日本語\0\0a"b\0');
  child.stdout.write('こんにちは\n');
  expect(displayed).toHaveBeenCalledWith('こんにちは\r\n');
  const input = vi.fn();
  child.stdin.on('data', (bytes) => input(bytes.toString('utf8')));
  terminal.handleInput?.('日本語\r');
  expect(input).toHaveBeenCalledWith('日本語\r\n');
  terminal.close();
  expect(child.send).toHaveBeenCalledWith('interrupt', expect.any(Function));
  child.emit('close', 0);
});

describe('Mind-Docker のイメージ確認', () => {
  it.each(['', 'bad image', '--privileged', 'mind-docker\n', null, 42])(
    '不正な指定 %j では Docker を呼び出さない',
    async (image) => {
      mocks.image = image;

      await runActiveSource();

      expect(mocks.inspectImage).not.toHaveBeenCalled();
      expect(mocks.save).not.toHaveBeenCalled();
      expect(mocks.executeTask).not.toHaveBeenCalled();
      expect(mocks.showErrorMessage).toHaveBeenCalledWith(expect.stringContaining('mind.compiler.docker.image'));
    },
  );

  it('ローカルにイメージがなければタスクを起動しない', async () => {
    mocks.inspectImage.mockRejectedValue(Object.assign(new Error('inspect failed'), {
      stderr: 'Error: No such image: mind-docker:local',
    }));

    await runActiveSource();

    expect(mocks.save).not.toHaveBeenCalled();
    expect(mocks.executeTask).not.toHaveBeenCalled();
    expect(mocks.showErrorMessage).toHaveBeenCalledWith(expect.stringContaining('見つかりません'));
  });

  it.each([
    [`${imageId} linux/arm64\n`, 'linux/amd64'],
    ['--privileged linux/amd64\n', 'ID'],
  ])('ID またはプラットフォームを確認できなければ起動しない', async (stdout, message) => {
    mocks.inspectImage.mockResolvedValue({ stdout });

    await runActiveSource();

    expect(mocks.executeTask).not.toHaveBeenCalled();
    expect(mocks.showErrorMessage).toHaveBeenCalledWith(expect.stringContaining(message));
  });

  it('指定したタグを調べ、取得した ID でタスクを起動する', async () => {
    await runActiveSource();

    expect(mocks.inspectImage).toHaveBeenCalledWith('docker', [
      'image', 'inspect', '--format', '{{.Id}} {{.Os}}/{{.Architecture}}', '--', 'mind-docker:local',
    ], expect.any(Object));
    const args = launchedDockerArgs();
    expect(args).toEqual(expect.arrayContaining(['--pull=never', '--entrypoint', 'bash', imageId]));
    expect(args).not.toContain('mind-docker:local');
    expect(mocks.executeTask).toHaveBeenCalledOnce();
  });
});

describe('Mind-Docker の標準入力ファイル', () => {
  it.each(['../other/input.txt', '/other/input.txt', '.', 'input\0.txt', 42])(
    '無効な相対パス %j では Docker を呼び出さない',
    async (inputFile) => {
      mocks.inputFile = inputFile;

      await runActiveSource();

      expect(mocks.inspectImage).not.toHaveBeenCalled();
      expect(mocks.executeTask).not.toHaveBeenCalled();
      expect(mocks.showWarningMessage).toHaveBeenCalledWith(expect.stringContaining('mind.run.inputFile'));
    },
  );

  it('変数展開の構文を含むファイル名も文字どおり渡す', async () => {
    const inputFile = 'data/${fileBasename} 入力.txt';
    mocks.inputFile = inputFile;

    await runActiveSource();

    expect(mocks.processExecution.mock.lastCall?.[1].join('')).not.toContain('${');
    expect(launchedDockerArgs()).toContain(inputFile);
    expect(mocks.executeTask).toHaveBeenCalledOnce();
  });
});

it('空白、CRLF、VS Code 変数を含むソースフォルダーのパスを Docker に渡す', async () => {
  mocks.sourcePath = join(homedir(), 'source, "${workspaceFolderBasename}"\r\n ', 'hello.src');

  await runActiveSource();

  expect(mocks.processExecution.mock.lastCall?.[1].join('')).not.toContain('${');
  const args = launchedDockerArgs();
  const mount = args[args.indexOf('--mount') + 1];
  const directory = join(homedir().replaceAll('"', '""'), 'source, ""${workspaceFolderBasename}""\r\r\n ');
  expect(mount).toBe(`type=bind,"source=${directory}${sep}.",target=/source,readonly`);
});

describe('Mind-Docker の起動引数', () => {
  it.each([
    { args: 'one string', reason: '文字列の配列' },
    { args: null, reason: '文字列の配列' },
    { args: ['valid', 42], reason: '2 個目を文字列' },
    { args: ['with\0NUL'], reason: 'NUL 文字' },
    { args: Array<string>(257).fill(''), reason: '256 個' },
    { args: ['あ'.repeat(1365) + 'ab'], reason: '4096 バイト' },
    { args: [...Array<string>(3).fill('a'.repeat(4096)), 'a'.repeat(4093)], reason: '16384 バイト' },
  ])('設定を拒否する ($reason)', async ({ args, reason }) => {
    mocks.arguments = args;

    await runActiveSource();

    expect(mocks.inspectImage).not.toHaveBeenCalled();
    expect(mocks.save).not.toHaveBeenCalled();
    expect(mocks.executeTask).not.toHaveBeenCalled();
    expect(mocks.showErrorMessage).toHaveBeenCalledWith(expect.stringContaining(`mind.run.arguments`));
    expect(mocks.showErrorMessage).toHaveBeenCalledWith(expect.stringContaining(reason));
  });

  it.each([
    { args: Array<string>(256).fill(''), kind: '最大個数の空文字列' },
    { args: [...Array<string>(3).fill('あ'.repeat(1365) + 'a'), 'a'.repeat(4092)], kind: '最大バイト数' },
    { args: ['', '  two words  ', '${fileBasename}', 'line\n', '-flag'], kind: '文字どおりの値' },
  ])('上限内の引数をそのまま渡す ($kind)', async ({ args }) => {
    mocks.arguments = args;

    await runActiveSource();

    const encoded = mocks.processExecution.mock.lastCall?.[1].at(-1) ?? '';
    expect(Buffer.from(encoded, 'base64').toString('utf8')).toBe(`${args.join('\0')}\0`);
    expect(encoded).not.toContain('${');
    expect(mocks.executeTask).toHaveBeenCalledOnce();
  });

  it.skipIf(process.platform === 'win32')('実行スクリプトが引数を EUC-JP に変換し、空文字と改行を保持する', async () => {
    const { spawnSync } = await vi.importActual<typeof import('node:child_process')>('node:child_process');
    const directory = mkdtempSync(join(tmpdir(), 'mindls-run-'));
    try {
      writeFileSync(join(directory, 'hello.src'), '');
      writeFileSync(join(directory, 'mindc'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
      writeFileSync(join(directory, 'mindrun'), '#!/bin/sh\nshift\nprintf \'%s\\000\' "$@"\n', { mode: 0o755 });
      mocks.arguments = ['日本語', '', 'two words\n'];
      await runActiveSource();
      const args = launchedDockerArgs();
      const result = spawnSync('bash', args.slice(args.indexOf('-ec')), {
        cwd: directory,
        env: { ...process.env, LC_ALL: 'C.UTF-8', TMPDIR: directory, PATH: `${directory}${delimiter}${process.env.PATH ?? ''}` },
        timeout: 5_000,
      });
      expect(result.error).toBeUndefined();
      expect(result.status, result.stderr.toString()).toBe(0);
      expect(result.stdout).toEqual(Buffer.from('\xc6\xfc\xcb\xdc\xb8\xec\0\0two words\n\0', 'latin1'));
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
