import { beforeEach, describe, expect, it, vi } from 'vitest';

import { runActiveSource } from '../src/run.ts';

const mocks = vi.hoisted(() => ({
  image: undefined as unknown,
  inputFile: undefined as unknown,
  inspectImage: vi.fn(),
  processExecution: vi.fn(function (_process: string, _args: string[], _options: object) {}),
  executeTask: vi.fn(),
  save: vi.fn(),
  showErrorMessage: vi.fn(),
  showWarningMessage: vi.fn(),
}));

vi.mock('node:child_process', async () => {
  const { promisify } = await import('node:util');
  return { execFile: Object.assign(vi.fn(), { [promisify.custom]: mocks.inspectImage }) };
});

vi.mock('vscode', () => {
  const document = {
    uri: { scheme: 'file', fsPath: '/workspace/hello.src' },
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
        get: (key: string) => {
          if (section === 'mind.run' && key === 'inputFile') return mocks.inputFile;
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
    tasks: { executeTask: mocks.executeTask },
  };
});

const imageId = `sha256:${'a'.repeat(64)}`;

beforeEach(() => {
  vi.resetAllMocks();
  mocks.image = 'mind-docker:local';
  mocks.inputFile = undefined;
  mocks.save.mockResolvedValue(true);
  mocks.inspectImage.mockResolvedValue({ stdout: `${imageId} linux/amd64\n` });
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
    expect(mocks.processExecution).toHaveBeenCalledWith(
      'docker', expect.arrayContaining(['--pull=never', '--entrypoint', 'bash', imageId]), expect.any(Object),
    );
    expect(mocks.processExecution.mock.lastCall?.[1]).not.toContain('mind-docker:local');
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

    const args = mocks.processExecution.mock.lastCall?.[1];
    expect(args).toContain(Buffer.from(inputFile, 'utf8').toString('hex'));
    expect(args).not.toContain(inputFile);
    expect(mocks.executeTask).toHaveBeenCalledOnce();
  });
});
