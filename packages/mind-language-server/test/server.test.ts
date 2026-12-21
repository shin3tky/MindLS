import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { LspClient } from './helpers/client.ts';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const URI = 'file:///tmp/revline.src';

const SOURCE = [
  '入力ファイルは　ファイル。',
  '',
  '使い方を表示とは　（・　→　・）',
  '　　「Usage:」を　一行表示すること。',
  '',
  'エラー検査は　　（・  →  ・）',
  '　　エラー？',
  '　　　　ならば　エラー文字列で　重大エラー',
  '　　　　つぎに。',
  '',
  'メインとは',
  '　　入力名は　文字列',
  '　　起動引数（１）を　入力名に　入れ',
  '　　入力名で　入力ファイルを　オープンし　エラー検査し',
  '　　入力ファイルを　クローズし　エラー検査し',
  '　　使い方を表示すること。',
].join('\n');

const lineOf = (needle: string): number => SOURCE.split('\n').findIndex((l) => l.includes(needle));
const charOf = (needle: string, inner: string): number =>
  SOURCE.split('\n')[lineOf(needle)]!.indexOf(inner) + 1;

describe('Language Server（実プロセス）', () => {
  let client: LspClient;

  beforeAll(async () => {
    client = new LspClient();
    await client.initialize();
    client.openDocument(URI, SOURCE);
  }, 20_000);

  afterAll(async () => {
    await client.dispose();
  });

  it('能力を宣言する', async () => {
    const fresh = new LspClient();
    const result = (await fresh.initialize()) as { capabilities: Record<string, unknown> };
    expect(result.capabilities).toMatchObject({
      documentSymbolProvider: true,
      definitionProvider: true,
      referencesProvider: true,
      workspaceSymbolProvider: true,
      hoverProvider: true,
    });
    await fresh.dispose();
  }, 20_000);

  it.each([false, true])('動的設定登録が利用できなくても文書を解析する (dynamicRegistration: %s)', async (dynamicRegistration) => {
    const fresh = new LspClient(undefined, true);
    try {
      await fresh.initialize(undefined, { capabilities: { workspace: { didChangeConfiguration: { dynamicRegistration } } } });
      if (dynamicRegistration) {
        expect(await fresh.waitForNotification('client/registerCapability')).toMatchObject({
          registrations: [{ method: 'workspace/didChangeConfiguration' }],
        });
      }
      fresh.openDocument(URI, SOURCE);
      expect(await fresh.waitForNotification('textDocument/publishDiagnostics')).toMatchObject({ uri: URI, version: 1 });
      expect(fresh.pendingNotifications('client/registerCapability')).toBe(0);
      expect(await fresh.request('textDocument/documentSymbol', { textDocument: { uri: URI } }))
        .toEqual(expect.arrayContaining([expect.objectContaining({ name: 'メイン' })]));
    } finally {
      await fresh.dispose();
    }
  }, 20_000);

  it('診断を配信する（この入力ではエラー無し）', async () => {
    const params = (await client.waitForNotification('textDocument/publishDiagnostics')) as {
      uri: string;
      diagnostics: Array<{ severity: number; message: string }>;
    };
    expect(params.uri).toBe(URI);
    expect(params.diagnostics.filter((d) => d.severity === 1)).toEqual([]);
  });

  it('DocumentSymbol を返す', async () => {
    const symbols = (await client.request('textDocument/documentSymbol', {
      textDocument: { uri: URI },
    })) as Array<{ name: string; detail: string; children: Array<{ name: string }> }>;

    expect(symbols.map((s) => s.name)).toEqual([
      '入力ファイル', '使い方を表示', 'エラー検査', 'メイン',
    ]);
    const main = symbols.find((s) => s.name === 'メイン')!;
    expect(main.children.map((c) => c.name)).toEqual(['入力名']);
  });

  it('定義へジャンプする', async () => {
    const line = lineOf('オープンし　エラー検査し');
    const locations = (await client.request('textDocument/definition', {
      textDocument: { uri: URI },
      position: { line, character: charOf('オープンし　エラー検査し', 'エラー検査し') },
    })) as Array<{ uri: string; range: { start: { line: number } } }>;

    expect(locations).toHaveLength(1);
    expect(locations[0]!.range.start.line).toBe(lineOf('エラー検査は'));
  });

  it('送り仮名が違っても同じ定義へ飛ぶ', async () => {
    const line = lineOf('使い方を表示すること');
    const locations = (await client.request('textDocument/definition', {
      textDocument: { uri: URI },
      position: { line, character: 3 },
    })) as Array<{ range: { start: { line: number } } }>;
    expect(locations[0]!.range.start.line).toBe(lineOf('使い方を表示とは'));
  });

  it('参照を列挙する', async () => {
    const line = lineOf('エラー検査は');
    const locations = (await client.request('textDocument/references', {
      textDocument: { uri: URI },
      position: { line, character: 2 },
      context: { includeDeclaration: false },
    })) as Array<{ range: { start: { line: number } } }>;

    expect(locations.map((l) => l.range.start.line).sort((a, b) => a - b)).toEqual([
      lineOf('オープンし　エラー検査し'),
      lineOf('クローズし　エラー検査し'),
    ]);
  });

  it('局所変数の参照はその定義の中に閉じる', async () => {
    const line = lineOf('入力名は　文字列');
    const locations = (await client.request('textDocument/references', {
      textDocument: { uri: URI },
      position: { line, character: 2 },
      context: { includeDeclaration: true },
    })) as Array<{ range: { start: { line: number } } }>;
    const lines = locations.map((l) => l.range.start.line);
    expect(lines).toContain(lineOf('入力名は　文字列'));
    expect(lines).toContain(lineOf('入力名に　入れ'));
    expect(lines.every((l) => l >= lineOf('メインとは'))).toBe(true);
  });

  it('横断検索で正規形から引ける', async () => {
    const symbols = (await client.request('workspace/symbol', { query: '表示' })) as Array<{
      name: string;
    }>;
    expect(symbols.map((s) => s.name)).toContain('使い方を表示');
  });

  it('補完が出る（完了条件: 「表」で表示系）', async () => {
    const line = lineOf('使い方を表示すること');
    const result = (await client.request('textDocument/completion', {
      textDocument: { uri: URI },
      position: { line, character: 3 },
    })) as Array<{ label: string }>;

    const labels = result.map((r) => r.label);
    expect(labels).toContain('表示');
    expect(labels).toContain('一行表示');
    expect(labels).toContain('数値表示');
    expect(labels).toContain('使い方を表示');
  }, 20_000);

  it('補完に局所変数とスニペットが含まれる', async () => {
    const line = lineOf('入力名に　入れ');
    const result = (await client.request('textDocument/completion', {
      textDocument: { uri: URI },
      position: { line, character: 2 },
    })) as Array<{ label: string; insertTextFormat?: number }>;

    expect(result.map((r) => r.label)).toContain('入力名');
    expect(result.find((r) => r.label === 'ここから')?.insertTextFormat).toBe(2);
  }, 20_000);

  it('ホバーでスタック仕様が出る', async () => {
    const line = lineOf('オープンし　エラー検査し');
    const hover = (await client.request('textDocument/hover', {
      textDocument: { uri: URI },
      position: { line, character: charOf('オープンし　エラー検査し', 'エラー検査し') },
    })) as { contents: { value: string } };

    expect(hover.contents.value).toContain('**エラー検査**');
    expect(hover.contents.value).toContain('・  →  ・');
  }, 20_000);

  it('標準単語のホバーはホスト OS に合った出典を示す', async () => {
    const line = lineOf('一行表示すること');
    const hover = (await client.request('textDocument/hover', {
      textDocument: { uri: URI },
      position: { line, character: charOf('一行表示すること', '一行表示') },
    })) as { contents: { value: string } } | null;

    expect(hover?.contents.value).toContain('**一行表示**');
    expect(hover?.contents.value).toContain('標準ライブラリ file');
    const expectedDistribution = process.platform === 'win32' ? 'Mind 9 for Windows' : 'Mind 8 for Linux';
    expect(hover?.contents.value).toContain(expectedDistribution);
  }, 20_000);

  it('公式サンプルでも定義ジャンプが効く', async () => {
    const path = join(REPO, 'fixtures', 'mind-samples', 'windows-9', 'samples', 'sample-revline.src');
    let text: string;
    try {
      text = readFileSync(path, 'utf8');
    } catch {
      return; // 配布物が展開されていない環境では飛ばす
    }
    const uri = 'file:///tmp/official-revline.src';
    client.openDocument(uri, text);

    const lines = text.split('\n');
    const useLine = lines.findIndex((l) => l.includes('オープンし　エラー検査し'));
    const defLine = lines.findIndex((l) => l.startsWith('エラー検査は'));
    expect(useLine).toBeGreaterThan(0);

    const locations = (await client.request('textDocument/definition', {
      textDocument: { uri },
      position: { line: useLine, character: lines[useLine]!.indexOf('エラー検査し') + 1 },
    })) as Array<{ range: { start: { line: number } } }>;
    expect(locations[0]!.range.start.line).toBe(defLine);
  }, 20_000);
});

describe('診断の配線（実プロセス）', () => {
  const codesOf = (params: unknown): string[] =>
    (params as { diagnostics: Array<{ code: string }> }).diagnostics.map((d) => d.code);

  it('前方参照を既定で報告する', async () => {
    const client = new LspClient();
    await client.initialize();
    client.openDocument('file:///tmp/forward.src', 'メインとは\n　二乗し　表示すること。\n二乗とは\n　掛けること。');
    const params = await client.waitForNotification('textDocument/publishDiagnostics');
    expect(codesOf(params)).toContain('forward-reference');
    await client.dispose();
  }, 20_000);

  it('重複定義を開くと警告し、保存せずに名前を直すと警告が消える', async () => {
    const client = new LspClient();
    try {
      await client.initialize();
      const uri = 'file:///tmp/duplicate-definition.src';
      client.openDocument(uri, '申請ありは　定数　１。\n申請なしは　定数　０。');
      expect(await client.waitForNotification('textDocument/publishDiagnostics')).toMatchObject({
        uri,
        diagnostics: [{
          code: 'duplicate-definition',
          severity: 2, // DiagnosticSeverity.Warning
          range: { start: { line: 1, character: 0 }, end: { line: 1, character: 4 } },
        }],
      });

      await client.request('textDocument/documentSymbol', { textDocument: { uri } });
      client.drainNotifications('textDocument/publishDiagnostics');
      client.notify('textDocument/didChange', {
        textDocument: { uri, version: 2 },
        contentChanges: [{
          range: { start: { line: 1, character: 0 }, end: { line: 1, character: 4 } },
          text: '無申請',
        }],
      });
      expect(await client.waitForNotification('textDocument/publishDiagnostics')).toMatchObject({
        uri,
        version: 2,
        diagnostics: [],
      });
    } finally {
      await client.dispose();
    }
  }, 20_000);

  it('initializationOptions で未定義単語を切れる', async () => {
    const client = new LspClient();
    await client.initialize({ diagnostics: { undefinedWords: false } });
    client.openDocument('file:///tmp/unknown.src', 'メインとは\n　知らない単語すること。');
    const params = await client.waitForNotification('textDocument/publishDiagnostics');
    expect(codesOf(params)).not.toContain('undefined-word');
    await client.dispose();
  }, 20_000);

  it('標準ライブラリが file 以外なら未定義単語は黙る', async () => {
    // guilib などの語彙は辞書を持っていない。知らないだけのものを未定義とは言えない
    const client = new LspClient();
    await client.initialize({ library: 'guilib' });
    client.openDocument('file:///tmp/unknown2.src', 'メインとは\n　知らない単語すること。');
    const params = await client.waitForNotification('textDocument/publishDiagnostics');
    expect(codesOf(params)).not.toContain('undefined-word');
    await client.dispose();
  }, 20_000);

  it('設定変更で診断を切れる', async () => {
    const client = new LspClient();
    await client.initialize();
    const uri = 'file:///tmp/toggle.src';
    client.openDocument(uri, 'メインとは\n　二乗し　表示すること。\n二乗とは\n　掛けること。');
    expect(codesOf(await client.waitForNotification('textDocument/publishDiagnostics'))).toContain(
      'forward-reference',
    );
    await new Promise((r) => setTimeout(r, 50));
    client.drainNotifications('textDocument/publishDiagnostics');
    client.notify('workspace/didChangeConfiguration', {
      settings: { mind: { diagnostics: { forwardReferences: false } } },
    });
    const params = await client.waitForNotification('textDocument/publishDiagnostics');
    expect(codesOf(params)).not.toContain('forward-reference');
    await client.dispose();
  }, 20_000);

  describe('mind.distribution で辞書と単語の照合規則を切り替える', () => {
    // Windows 版の file ライブラリ（fwinAPI.src）にだけある語
    const WIN_ONLY = 'メインとは\n　Ｗｉｎｄｏｗｓディレクトリを　表示すること。';

    it('既定の辞書は Language Server のホスト OS に合う', async () => {
      const client = new LspClient();
      await client.initialize();
      client.openDocument('file:///tmp/dist-default.src', WIN_ONLY);
      const codes = codesOf(await client.waitForNotification('textDocument/publishDiagnostics'));
      expect(codes.includes('undefined-word')).toBe(process.platform !== 'win32');
      await client.dispose();
    }, 20_000);

    it('linux-8 では Windows 版の語は未定義になり、設定変更で戻せる', async () => {
      const client = new LspClient();
      await client.initialize({ distribution: 'linux-8' });
      const uri = 'file:///tmp/dist-linux.src';
      client.openDocument(uri, WIN_ONLY);
      expect(codesOf(await client.waitForNotification('textDocument/publishDiagnostics'))).toContain(
        'undefined-word',
      );
      await new Promise((r) => setTimeout(r, 50));
      client.drainNotifications('textDocument/publishDiagnostics');
      client.notify('workspace/didChangeConfiguration', { settings: { mind: { distribution: 'windows' } } });
      expect(codesOf(await client.waitForNotification('textDocument/publishDiagnostics'))).not.toContain(
        'undefined-word',
      );
      await client.dispose();
    }, 20_000);

    it('設定変更を開いている文書と取り込み先の半角カナの照合に反映する', async () => {
      const root = mkdtempSync(join(tmpdir(), 'mindls-kana-'));
      const path = join(root, 'main.src');
      const uri = pathToFileURL(path).href;
      const source = [
        '"lib.src"を　コンパイル。',
        'カウントは　数値　０。',
        'ｖｉｄｅｏ／８は　数値　０。',
        'メインとは',
        '　ｶｳﾝﾄを　捨て',
        '　ﾃｽﾄを　捨て',
        '　VIDEO/8を　捨てること。',
      ].join('\n');
      writeFileSync(path, source);
      writeFileSync(join(root, 'lib.src'), 'テストは　数値　０。');

      const client = new LspClient();
      try {
        await client.initialize({ distribution: 'windows-9' }, {
          rootUri: pathToFileURL(root).href,
          capabilities: { workspace: { didChangeConfiguration: { dynamicRegistration: true } } },
        });
        expect(await client.waitForNotification('client/registerCapability')).toMatchObject({
          registrations: [{ method: 'workspace/didChangeConfiguration', registerOptions: { section: 'mind' } }],
        });
        client.openDocument(uri, source);
        const diagnostics = 'textDocument/publishDiagnostics';
        const definition = () => client.request<unknown[]>('textDocument/definition', {
          textDocument: { uri },
          position: { line: 4, character: 2 },
        });

        expect(codesOf(await client.waitForNotification(diagnostics))).toEqual([]);
        expect(await definition()).toHaveLength(1);
        client.drainNotifications(diagnostics);

        client.notify('workspace/didChangeConfiguration', { settings: { mind: { distribution: 'linux-8' } } });
        const linux = await client.waitForNotification(diagnostics);
        expect(linux).toMatchObject({ diagnostics: [
          { code: 'undefined-word', range: { start: { line: 4, character: 1 } } },
          { code: 'undefined-word', range: { start: { line: 5, character: 1 } } },
        ] });
        expect(await definition()).toEqual([]);
      } finally {
        await client.dispose();
      }
    }, 20_000);

    it('知らない配布物は既定に倒して知らせる', async () => {
      const client = new LspClient();
      await client.initialize({ distribution: 'mac-10' });
      const message = (await client.waitForNotification('window/showMessage')) as { message: string };
      expect(message.message).toContain('mac-10');
      expect(message.message).toContain(process.platform === 'win32' ? 'windows-9' : 'linux-8');
      await client.dispose();
    }, 20_000);
  });
});

describe('Semantic Tokens（実プロセス）', () => {
  it('凡例を宣言し、5 個 1 組のデータを返す', async () => {
    const client = new LspClient();
    const result = (await client.initialize()) as {
      capabilities: { semanticTokensProvider?: { legend: { tokenTypes: string[] } } };
    };
    const legend = result.capabilities.semanticTokensProvider?.legend;
    expect(legend?.tokenTypes).toContain('function');

    const uri = 'file:///tmp/semantic.src';
    client.openDocument(uri, '売り上げは　変数。\nメインとは\n　売り上げを　一行表示すること。');
    const tokens = await client.request<{ data: number[] }>('textDocument/semanticTokens/full', {
      textDocument: { uri },
    });
    expect(tokens.data.length % 5).toBe(0);
    expect(tokens.data.length).toBeGreaterThan(0);

    // 3 番目の要素は長さ。`売り上げ` は 4 文字
    expect(tokens.data[2]).toBe(4);
    // 標準単語 `一行表示` には defaultLibrary が立つ
    const library = legend!.tokenTypes.indexOf('function');
    const groups: number[][] = [];
    for (let i = 0; i < tokens.data.length; i += 5) groups.push(tokens.data.slice(i, i + 5));
    expect(groups.some((g) => g[3] === library && g[4] !== 0)).toBe(true);

    await client.dispose();
  }, 20_000);
});

describe('リネーム（実プロセス）', () => {
  const SOURCE_R = [
    '売り上げ計上とは　（金額　→　・）',
    '　増加すること。',
    'メインとは',
    '　１２０円を　売り上げ計上し',
    '　２５０円を　売り上げ計上する。',
  ].join('\n');
  const RENAME_URI = 'file:///tmp/rename.src';

  const open = async (source = SOURCE_R) => {
    const c = new LspClient();
    await c.initialize();
    c.openDocument(RENAME_URI, source);
    return c;
  };

  it('prepareRename が助詞を除いた範囲を返す', async () => {
    const c = await open();
    const result = await c.request<{ range: unknown; placeholder: string }>(
      'textDocument/prepareRename',
      { textDocument: { uri: RENAME_URI }, position: { line: 3, character: 8 } },
    );
    expect(result.placeholder).toBe('売り上げ計上し');
    await c.dispose();
  }, 20_000);

  it('全出現を送り仮名ごと書き換える', async () => {
    const c = await open();
    const edit = await c.request<{ changes: Record<string, Array<{ newText: string }>> }>(
      'textDocument/rename',
      { textDocument: { uri: RENAME_URI }, position: { line: 3, character: 8 }, newName: '記帳' },
    );
    expect(edit.changes[RENAME_URI]!.map((e) => e.newText).sort()).toEqual([
      '記帳',
      '記帳し',
      '記帳する',
    ]);
    await c.dispose();
  }, 20_000);

  it('「こと」を含む呼び出しから、終止形で入力した名前にリネームできる', async () => {
    const c = await open('かごに入れるとは\n　０円を　捨てること。\nメインとは\n　かごに入れ、　かごに入れること。');
    try {
      const params = { textDocument: { uri: RENAME_URI }, position: { line: 3, character: 12 } };
      const prepared = await c.request<{ placeholder: string }>('textDocument/prepareRename', params);
      expect(prepared.placeholder).toBe('かごに入れる');

      const edit = await c.request<{ changes: Record<string, Array<{ newText: string; range: unknown }>> }>(
        'textDocument/rename',
        { ...params, newName: '買う' },
      );
      expect(edit.changes[RENAME_URI]).toEqual([
        { newText: '買う', range: { start: { line: 0, character: 0 }, end: { line: 0, character: 6 } } },
        { newText: '買い', range: { start: { line: 3, character: 1 }, end: { line: 3, character: 6 } } },
        { newText: '買う', range: { start: { line: 3, character: 8 }, end: { line: 3, character: 14 } } },
      ]);
    } finally {
      await c.dispose();
    }
  }, 20_000);

  it('標準単語のリネームは理由を付けて断る', async () => {
    const c = await open();
    await expect(
      c.request('textDocument/prepareRename', {
        textDocument: { uri: RENAME_URI },
        position: { line: 1, character: 2 },
      }),
    ).rejects.toThrow(/予約語|定義されていません/);
    await c.dispose();
  }, 20_000);
});

describe('実コンパイラ連携（実プロセス）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mindls-compiler-'));
  const file = join(dir, 'save.src');
  writeFileSync(file, 'メインとは\n　「あ」を　一行表示すること。\n', 'utf8');
  const uri = pathToFileURL(file).href;

  const open = async (compiler: unknown) => {
    const client = new LspClient();
    await client.initialize(
      { compiler },
      { workspaceFolders: [{ uri: pathToFileURL(dir).href, name: 'w' }] },
    );
    client.openDocument(uri, readFileSync(file, 'utf8'));
    await client.waitForNotification('textDocument/publishDiagnostics');
    await new Promise((r) => setTimeout(r, 50));
    client.drainNotifications('textDocument/publishDiagnostics');
    return client;
  };

  it('保存の通知を受け取ると宣言している', async () => {
    const client = new LspClient();
    const result = (await client.initialize()) as {
      capabilities: { textDocumentSync: { save?: unknown } };
    };
    expect(result.capabilities.textDocumentSync.save).toBeDefined();
    await client.dispose();
  }, 20_000);

  it('既定では保存しても何も起きない', async () => {
    const client = await open({ enabled: false });
    client.notify('textDocument/didSave', { textDocument: { uri } });
    await new Promise((r) => setTimeout(r, 400));
    expect(client.pendingNotifications('textDocument/publishDiagnostics')).toBe(0);
    await client.dispose();
  }, 20_000);

  it('有効にすると、コンパイラを呼べない理由を警告として出す', async () => {
    const client = await open({
      enabled: true,
      docker: { image: 'mindls-test:absent' },
      windows: { home: join(dir, 'absent-mind9') },
    });
    client.notify('textDocument/didSave', { textDocument: { uri } });
    const params = (await client.waitForNotification(
      'textDocument/publishDiagnostics',
      15_000,
    )) as { diagnostics: Array<{ source: string; severity: number; message: string }> };
    const fromCompiler = params.diagnostics.filter((d) => d.source === 'mind (コンパイラ)');
    expect(fromCompiler).toHaveLength(1);
    expect(fromCompiler[0]!.severity).toBe(2); // Warning
    await client.dispose();
  }, 30_000);

  const mind9Home = process.env['TEST_MIND9_HOME'];
  it.skipIf(process.platform !== 'win32' || !mind9Home)('Windows の保存時に Mind 9 の副ソースの診断を返す', async () => {
    const main = join(dir, 'main.src');
    const part = join(dir, '副 ソース.src');
    const mainUri = pathToFileURL(main).href;
    const source = '"副 ソース.src"を　コンパイル。\n\nメインとは\n　挨拶すること。\n';
    writeFileSync(main, source);
    writeFileSync(part, '挨拶とは\n　まったく存在しない単語すること。\n');
    const client = new LspClient();
    try {
      await client.initialize({
        distribution: 'linux-8',
        compiler: { enabled: true, windows: { home: mind9Home } },
      });
      client.openDocument(mainUri, source);
      await client.waitForNotification('textDocument/publishDiagnostics');
      client.drainNotifications('textDocument/publishDiagnostics');
      client.notify('textDocument/didSave', { textDocument: { uri: mainUri } });
      const params = await client.waitForNotification('textDocument/publishDiagnostics');
      expect(params).toMatchObject({
        uri: mainUri,
        diagnostics: expect.arrayContaining([expect.objectContaining({
          source: 'mind (コンパイラ)',
          severity: 1,
          relatedInformation: [expect.objectContaining({
            location: { uri: pathToFileURL(part).href, range: { start: { line: 1, character: 1 }, end: { line: 1, character: 16 } } },
          })],
        })]),
      });
    } finally {
      await client.dispose();
    }
  }, 20_000);
});

describe('取り込みを見た未定義単語の診断（実プロセス）', () => {
  const build = (files: Record<string, string>): string => {
    const dir = mkdtempSync(join(tmpdir(), 'mindls-imports-'));
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text, 'utf8');
    return dir;
  };

  const codesFor = async (dir: string, name: string): Promise<string[]> => {
    const client = new LspClient();
    await client.initialize(undefined, {
      workspaceFolders: [{ uri: pathToFileURL(dir).href, name: 'w' }],
    });
    const file = join(dir, name);
    client.openDocument(pathToFileURL(file).href, readFileSync(file, 'utf8'));
    const params = (await client.waitForNotification('textDocument/publishDiagnostics')) as {
      diagnostics: Array<{ code: string }>;
    };
    await client.dispose();
    return params.diagnostics.map((d) => d.code);
  };

  it('取り込み先で定義された単語は未定義にしない', async () => {
    const dir = build({
      'main.src': '"sub.src"を　コンパイル。\n\nメインとは\n　３を　二乗し　数値表示すること。',
      'sub.src': '二乗とは　（数値　→　数値）\n　複写し　掛けること。',
    });
    expect(await codesFor(dir, 'main.src')).toEqual([]);
  }, 20_000);

  it('どこにも無い単語は既定で未定義と言う', async () => {
    const dir = build({ 'main.src': 'メインとは\n　まったく知らない単語すること。' });
    expect(await codesFor(dir, 'main.src')).toEqual(['undefined-word']);
  }, 20_000);

  it('取り込みとも無縁で メイン も無いファイルでは黙る', async () => {
    // ライブラリとして書かれた断片。どこから取り込まれるかが分からないので、
    // 見えていない語彙があるとみなす（マニュアル 02: `メイン` はプログラムの入口）
    const dir = build({ '断片.src': '下請けとは\n　まったく知らない単語すること。' });
    expect(await codesFor(dir, '断片.src')).toEqual([]);
  }, 20_000);

  it('取り込まれていれば、メイン が無くても診断する', async () => {
    const dir = build({
      'main.src': '"sub.src"を　コンパイル。\nメインとは\n　下請けすること。',
      'sub.src': '下請けとは\n　まったく知らない単語すること。',
    });
    expect(await codesFor(dir, 'sub.src')).toEqual(['undefined-word']);
  }, 20_000);

  it('取り込み先が見つからなければ黙る', async () => {
    // 見えていないものを未定義と呼ぶのは誤検出でしかない
    const dir = build({
      'main.src': '"どこにも無い.src"を　コンパイル。\nメインとは\n　まったく知らない単語すること。',
    });
    expect(await codesFor(dir, 'main.src')).toEqual([]);
  }, 20_000);
});
