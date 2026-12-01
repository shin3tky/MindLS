import { describe, expect, it } from 'vitest';

import { analyze } from '../src/diagnostics.ts';
import type { AnalyzeOptions } from '../src/diagnostics.ts';
import type { WordNormalizationOptions } from '../src/normalizer.ts';
import { parse } from '../src/parser.ts';
import { createStdlibIndex } from '../src/stdlib.ts';
import type { StdlibDocument } from '../src/stdlib.ts';
import { buildSymbolTable } from '../src/symbols.ts';

const run = (src: string, options: AnalyzeOptions = {}, wordNormalization?: WordNormalizationOptions) => {
  const r = parse(src, wordNormalization);
  return analyze(r, buildSymbolTable(r), options);
};
const codes = (src: string, options: AnalyzeOptions = {}) => run(src, options).map((d) => d.code);

const stdlib = createStdlibIndex({
  source: { distribution: 'test', library: 'test' },
  words: [
    {
      name: '表示',
      normalized: '表示',
      kind: '処理単語',
      stack: '文字列 → ・',
      attrs: [],
      scope: 'global',
      source: 'file',
      file: 'coutput.src',
      line: 1,
    },
  ],
} satisfies StdlibDocument);

describe('未定義単語', () => {
  it('既定では報告しない（取り込み先を追えないため）', () => {
    expect(codes('メインとは\n　知らない単語し　表示すること。')).toEqual([]);
  });

  it('有効にすると報告する', () => {
    expect(codes('メインとは\n　知らない単語し　表示すること。', { undefinedWords: true, stdlib })).toEqual(
      ['undefined-word'],
    );
  });

  it('辞書・予約語・自分のシンボルは報告しない', () => {
    const src = [
      '売り上げは　変数。',
      'メインとは',
      '　１００円を　売り上げに　入れ',
      '　売り上げを　表示すること。',
    ].join('\n');
    expect(codes(src, { undefinedWords: true, stdlib })).toEqual([]);
  });

  it('半角カナの参照には同じ表記の定義が必要', () => {
    const body = ['メインとは', '　カウントを　表示し', '　ｶｳﾝﾄを　表示すること。'];
    const options = { undefinedWords: true, stdlib };
    const wordNormalization = { foldHalfwidthKana: false };
    const src = ['カウントは　数値　０。', ...body].join('\n');
    expect(run(src, options, wordNormalization)).toMatchObject([
      { code: 'undefined-word', range: { start: { line: 3, character: 1 } } },
    ]);
    const bothDefined = ['カウントは　数値　０。', 'ｶｳﾝﾄは　数値　０。', ...body].join('\n');
    expect(run(bothDefined, options, wordNormalization)).toEqual([]);
  });

  it('英数記号の幅と英字の大小が異なる参照を解決する', () => {
    const src = ['ｖｉｄｅｏ／８は　数値　０。', 'メインとは', '　VIDEO/8を　表示すること。'].join('\n');
    expect(run(src, { undefinedWords: true, stdlib }, { foldHalfwidthKana: false })).toEqual([]);
  });

  it('配列の `要素数` は予約語なので報告しない', () => {
    const src = [
      '金種は　定数配列　１００　５０　１０。',
      'メインとは',
      '　金種の　要素数を　回数指定し',
      '　　金種（回数）を　表示し',
      '　繰り返すこと。',
    ].join('\n');
    expect(codes(src, { undefinedWords: true, stdlib })).toEqual([]);
  });

  it('取り込み先のシンボルを渡せば報告しない', () => {
    const src = 'メインとは\n　簡易小数表示すること。';
    expect(codes(src, { undefinedWords: true, stdlib })).toEqual(['undefined-word']);
    expect(
      codes(src, { undefinedWords: true, stdlib, imported: new Set(['簡易小数表示']) }),
    ).toEqual([]);
  });

  it('宣言や定義のヘッダ行は参照として数えない', () => {
    // `処理単語` `整数入力` `ファイル情報` は引用ではない
    const src = [
      '入力ファイルは　ファイル。',
      '差を表示とは　処理単語　整数入力　整数入力',
      '　管理表は　ファイル情報',
      '　表示すること。',
    ].join('\n');
    expect(codes(src, { undefinedWords: true, stdlib })).toEqual([]);
  });

  it('終り。 より後ろは見ない', () => {
    expect(codes('終り。\n知らない単語し', { undefinedWords: true, stdlib })).toEqual([]);
  });
});

describe('定義より前での参照', () => {
  it('後ろで定義された単語の引用を報告する', () => {
    const src = ['メインとは\n　二乗し　表示すること。', '二乗とは\n　掛けること。'].join('\n');
    expect(codes(src)).toEqual(['forward-reference']);
  });

  it('仮定義が先にあれば報告しない', () => {
    const src = [
      '二乗とは　仮定義。',
      'メインとは\n　二乗し　表示すること。',
      '二乗とは　本定義\n　掛けること。',
    ].join('\n');
    expect(codes(src)).toEqual([]);
  });

  it.each(['未定義条件コンパイル', '定義済条件コンパイル', '定義済み条件コンパイル'])(
    '%s の対象は引用ではないので報告しない',
    (directive) => {
      // Mind 9 の tool/mhead.src と同じ形。まだ定義されていないことを問うている
      const src = [
        `　${directive}　ｔａｉｌ動作。`,
        'ｔａｉｌ動作は　数値　０。',
        '　条件コンパイル終り。',
        'メインとは\n　ｔａｉｌ動作を　表示すること。',
      ].join('\n');
      expect(codes(src, { stdlib, undefinedWords: true })).toEqual([]);
    },
  );

  it('条件コンパイルの式の中の前方参照は報告する', () => {
    const src = ['　条件コンパイル　ｔａｉｌ動作。', '　条件コンパイル終り。', 'ｔａｉｌ動作は　数値　０。'].join('\n');
    expect(codes(src)).toEqual(['forward-reference']);
  });

  it('前で定義されていれば報告しない', () => {
    expect(codes('二乗とは\n　掛けること。\nメインとは\n　二乗すること。')).toEqual([]);
  });

  it('同じ名前の定義が条件コンパイルで複数あっても報告しない', () => {
    // あとの定義で局所シンボルを上書きすると、前の定義の中が前方参照に見えてしまう
    const src = [
      '変換とは',
      '　作業は　変数',
      '　作業に　入れること。',
      '変換とは',
      '　作業は　変数',
      '　作業に　入れること。',
    ].join('\n');
    expect(codes(src)).toEqual([]);
  });

  it('切れる', () => {
    const src = ['メインとは\n　二乗し　表示すること。', '二乗とは\n　掛けること。'].join('\n');
    expect(codes(src, { forwardReferences: false })).toEqual([]);
  });
});

describe('正規化後の重複定義', () => {
  const constants = '申請ありは　定数　１。\n申請なしは　定数　０。';

  it('重複した名前だけに警告を付け、最初の名前と正規形を表示する', () => {
    expect(run(constants)).toEqual([
      {
        code: 'duplicate-definition',
        severity: 'warning',
        message: '`申請なし` は正規化すると `申請` になり、1 行目の `申請あり` と重複します',
        range: { start: { line: 1, character: 0 }, end: { line: 1, character: 4 } },
      },
    ]);
  });

  it('同じ表記の名前や、定数と変数の組み合わせでも報告する', () => {
    const src = '申請は　定数　１。\n申請は　変数。';
    expect(codes(src)).toEqual(['duplicate-definition']);
  });

  it('同じ処理単語の局所変数と、先にあるファイル直下の定義との衝突を報告する', () => {
    const src = [
      '申請ありは　定数　１。',
      'メインとは',
      '　申請なしは　変数',
      '　控えありは　変数',
      '　控えなしは　変数',
      '　申請ありを　数値表示すること。',
    ].join('\n');
    expect(run(src)).toMatchObject([
      { code: 'duplicate-definition', range: { start: { line: 2, character: 1 } } },
      { code: 'duplicate-definition', range: { start: { line: 4, character: 1 } } },
    ]);
  });

  it('別の処理単語の局所変数や、局所宣言の後で定義されたファイル直下の定数とは衝突しない', () => {
    const src = [
      '補助とは',
      '　申請ありは　変数',
      '　申請ありを　数値表示すること。',
      'メインとは',
      '　申請なしは　変数',
      '　申請なしを　数値表示すること。',
      '申請済みは　定数　１。',
      '申請は　定数　０。',
    ].join('\n');
    expect(codes(src)).toEqual([]);
  });

  it('入れ子の条件コンパイルの内側を除き、外側の重複は報告する', () => {
    const src = [
      '申請ありは　定数　１。',
      '未定義条件コンパイル　申請。',
      '　条件コンパイル　０。',
      '申請なしは　定数　０。',
      '　条件コンパイル終り。',
      '申請なしは　定数　０。',
      '条件コンパイル終り。',
      '申請なしは　定数　０。',
    ].join('\n');
    expect(run(src)).toMatchObject([
      { code: 'duplicate-definition', range: { start: { line: 7, character: 0 } } },
    ]);
  });

  it('配布物ごとの半角カナの照合規則を使う', () => {
    const src = 'フラグは　数値配列　１。\nﾌﾗｸﾞは　数値配列　０。';
    expect(codes(src)).toEqual(['duplicate-definition']);
    expect(run(src, {}, { foldHalfwidthKana: false })).toEqual([]);
  });

  it('終り。以降は報告せず、設定で警告を切れる', () => {
    expect(codes(constants.replace('\n', '\n終り。\n'))).toEqual([]);
    expect(codes(constants, { duplicateDefinitions: false })).toEqual([]);
  });
});

describe('否定形の送り仮名', () => {
  it('否定は照合前に落ちるので報告する', () => {
    const [d] = run('メインとは\n　表示しないこと。');
    expect(d?.code).toBe('negative-form');
    expect(d?.message).toContain('否定');
  });

  it('末尾以外の否定は、コンパイルが通るので警告にとどめる', () => {
    const [d] = run('メインとは\n　表示しないこと。');
    expect(d?.severity).toBe('warning');
  });

  it('送り仮名が「ない」「ず」で終わる否定は、実コンパイラと同じくエラーにする', () => {
    for (const src of ['メインとは\n　「a」を　表示しない。', 'メインとは\n　「a」を　表示せず。']) {
      const d = run(src).find((x) => x.code === 'negative-form');
      expect(d?.severity).toBe('error');
      expect(d?.message).toContain('否定の送り仮名が付いています');
    }
  });

  it('`少ない` のように直前が未然形でない「ない」は否定ではない', () => {
    expect(codes('少ないとは\n　表示すること。\nメインとは\n　少ない。')).not.toContain('negative-form');
  });

  it('ひらがなだけの名前 `おかず` は、先頭の 1 字が名前と読まれてエラーになる', () => {
    const d = run('おかずとは\n　表示すること。\nメインとは\n　おかず。').find((x) => x.code === 'negative-form');
    expect(d?.severity).toBe('error');
    expect(d?.message).toContain('先頭の 1 字が名前');
  });

  it('肯定形は報告しない', () => {
    expect(codes('メインとは\n　表示すること。')).toEqual([]);
  });

  it('ひらがなだけの語は対象外', () => {
    expect(codes('メインとは\n　つぎに　しない。')).not.toContain('negative-form');
  });
});

describe('（ ）コメントの空白', () => {
  it('空白が足りないコメントを報告する', () => {
    const [d] = run('メインとは\n　合計（単価　→　金額）し　表示すること。');
    expect(d?.code).toBe('comment-paren-needs-space');
  });

  it('配列の添字は報告しない', () => {
    expect(codes('メインとは\n　配列（１）を　表示すること。')).toEqual([]);
  });

  it('正しく空白のあるコメントは報告しない', () => {
    expect(codes('メインとは\n　（ 単価　→　金額 ）　表示すること。')).toEqual([]);
  });
});

describe('実コンパイラに合わせた振る舞い', () => {
  // 以下はすべて fixtures/inf-corpus/ の見本で実物を確かめてある。

  it('文字列の上限は 32767 文字（半角換算）。170 文字の全角は通る', () => {
    const long = 'あ'.repeat(170);
    expect(codes(`メインとは\n　「${long}」を　一行表示すること。`)).toEqual([]);
  });

  it('処理単語に密着した括弧を拾う（空白が無いとコメントにならない）', () => {
    const src = 'メインとは\n　「あ」を　表示（ここはコメントのつもり）し\n　改行すること。';
    expect(codes(src, { stdlib })).toEqual(['comment-paren-needs-space']);
  });

  it('関数の呼び出し表記は拾わない', () => {
    // マニュアル 6「初等関数」: 関数は func(X) と書ける
    const src = '二乗とは　関数　小数入力　小数出力\n　複写し　ｆ掛けること。\nメインとは\n　二乗(2.1)を　捨てること。';
    expect(codes(src, { stdlib })).toEqual([]);
  });

  it('配列の添字は拾わない', () => {
    const src = '棚は　文字列定数配列\n　"あ",\n　"い"。\nメインとは\n　位置は　変数\n　棚（位置）を　表示すること。';
    expect(codes(src, { stdlib })).toEqual([]);
  });
});

describe('壊れた括弧の巻き添え', () => {
  it('コメントが成立していない行で、破片を未定義単語にしない', () => {
    // `合計（単価　→　金額）し` は `合計（単価` `→` `金額）し` に割れる。
    // 割れたことを 1 回言えば足りる。破片ごとに「未定義です」と重ねない
    // このテストの辞書には `表示` しか入れていないので、それだけで書く
    const src = 'メインとは\n　合計（単価　→　金額）し\n　表示すること。\n合計とは\n　表示すること。';
    expect(codes(src, { stdlib, undefinedWords: true })).toEqual(['comment-paren-needs-space']);
  });

  it('記号だけの語は単語として数えない', () => {
    expect(codes('メインとは\n　［１　＋　２］を　表示すること。', { stdlib, undefinedWords: true })).toEqual([]);
  });
});
