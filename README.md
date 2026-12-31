# MindLS

[![Test](https://github.com/shin3tky/MindLS/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/shin3tky/MindLS/actions/workflows/test.yml)
[![OSV-Scanner](https://github.com/shin3tky/MindLS/actions/workflows/osv-scanner.yml/badge.svg?branch=main)](https://github.com/shin3tky/MindLS/actions/workflows/osv-scanner.yml)

MindLS は、日本語プログラミング言語 [Mind](https://www.scripts-lab.co.jp/mind/whatsmind.html)（Scripts Lab Inc.）のソース編集を支援します。

- [Mind の Language Server](#mind-の-language-server) は、Mind の単語を解析し、補完や診断、活用に合わせた名前の変更を行います。
- [VS Code 拡張](#vs-code-拡張)（`vscode-mind`）は、Windows・macOS・Linux の VS Code から Language Server を利用します。
- [秀丸エディタ マクロ](#秀丸エディタ-マクロ)（`hidemaru-mind`）は、Windows の秀丸エディタから同じ Language Server を利用します。

## Mind の Language Server

両エディタは、同じ Language Server と標準入出力（stdio）で通信します。サーバーは編集中のソースを解析し、Mind 9 for Windows または Mind 8 for Linux の標準単語辞書と照合します。ここで紹介する編集機能は、Mind の配布物や Docker なしで使えます。

| 機能 | できること |
|---|---|
| 補完 | 入力中の単語に合わせて、局所変数、定義済みの単語、制御構文、定型文、標準単語を候補に出します。 |
| ホバー | 単語の種別、処理単語の定義行やスタック仕様、標準単語の出典などを確認できます。 |
| 定義への移動・参照の検索 | 同じファイル内で、呼び出しから定義へ移動したり、単語を使っている箇所を探したりできます。 |
| アウトライン・シンボル検索 | ファイル内の定義と、その配下の局所変数・局所処理単語を一覧にします。解析済みのファイルから名前で定義を検索することもできます。 |
| 色分け | キーワード、標準単語、自分で定義した単語などを区別する情報をエディタに渡します（Semantic Tokens）。 |
| 診断 | 構文の対応ミス、未定義単語、定義より前での参照、定数・変数の重複定義、否定形の送り仮名、括弧コメントの空白不足などを指摘します。 |
| 名前の変更（リネーム） | 同じファイル内の定義と参照をまとめて置換します。局所変数や局所処理単語は、その定義が有効な範囲で変更します。 |

未定義単語の診断では、`"part.src"を　コンパイル。` のような指示でつながるファイルの大域単語も照合します。取り込み先が見つからないときは、未定義単語の診断を省略します。

### 処理単語の置換と活用

Mind では、単語を照合するときに末尾の送り仮名を落とします。そのため、`かごに入れる` と `かごに入れ` は同じ処理単語として扱われます。

名前の変更では、定義と呼び出しの表記を照合し、判別できる活用形を新しい名前に合わせて書き換えます。例えば、`かごに入れる` を `買う` に変更すると、次のように置換されます。

| 箇所 | 変更前 | 変更後 |
|---|---|---|
| 定義 | `かごに入れるとは` | `買うとは` |
| 連用形 | `かごに入れ` | `買い` |
| 終止形 | `かごに入れる` | `買う` |
| て形 | `かごに入れて` | `買って` |
| た形 | `かごに入れた` | `買った` |

送り仮名を含む名前に変更するときは、終止形で入力します。新しい名前を `カートに追加` とした場合は、定義も呼び出しも `カートに追加` になります。

[`examples/hello.src`](examples/hello.src) を開き、`売り上げ計上し` にカーソルを置いてみてください。VS Code では **F2** を押し、秀丸では Mind の操作メニューで **［名前の変更・置換］** を選びます。新しい名前に `記帳する` と入力すると、定義は `記帳するとは` に、2 か所の呼び出しは `記帳し` に変わります。

## VS Code 拡張

**VS Code 1.91.0 以上**で動作します。公開版の `shin3tky.vscode-mind` は [Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=shin3tky.vscode-mind) からインストールできます。手元に `.vsix` がある場合は、拡張機能ビューの `…` メニューから「VSIX からのインストール」を選びます。[VS Code 拡張の使い方と設定](packages/vscode-mind/README.md)

Mind のソース（`.src` または `.mnd`）があるフォルダーを開きます。Shift_JIS や EUC-JP のソースを開く場合は、コマンドパレットの **`Mind: このワークスペースの文字コードと関連付けを設定する`** で文字コードを選びます。エディターのステータスバーで言語モードが **Mind** になっていることを確認してください。

拡張機能は Language Server を自動で起動します。構文ハイライトに加え、`ならば` や `つぎに` に合わせて入力時の字下げを調整します。単語にカーソルを置いて **F12** で定義へ移動し、**Shift+F12** で参照を検索できます。

### 保存時のチェックとビルド・実行

どちらの機能も、VS Code 拡張が動くホストの OS に合わせて実コンパイラを選びます。WSL に接続して使う場合は Linux の行が適用されます。

| 拡張ホスト | 実コンパイラ | 既定の辞書 | ビルドに使える文字コード |
|---|---|---|---|
| Windows | ネイティブの Mind 9 | `windows-9` | UTF-8 / Shift_JIS |
| macOS・Linux | Mind-Docker の Mind 8 for Linux | `linux-8` | UTF-8 / EUC-JP |

1. Windows では Mind 9 を展開し、ユーザー設定 `mind.compiler.windows.home` に `bin` と `lib` が入ったフォルダーを指定します。`usemind.bat` を実行した環境から VS Code を起動する方法も使えます。macOS・Linux では、ローカルに `mind-docker:8.0.08` イメージを用意します。[実コンパイラの準備](packages/vscode-mind/README.md#実コンパイラの準備)
2. 信頼済みワークスペースで `.src` を開き、エディター右上の ▶ またはコマンドパレットの **`Mind: ビルドして実行`** を選びます。ビルドとプログラムの出力は統合ターミナルに表示されます。[ビルド・実行の手順](packages/vscode-mind/README.md#ビルドして実行する)
3. 保存するたびに実コンパイラでチェックする場合は、`mind.compiler.enabled` を `true` にします。既定値は `false` です。コンパイラの診断は VS Code の「問題」パネルに表示されます。[設定の一覧](packages/vscode-mind/README.md#設定)

編集用の辞書を指定する場合は `mind.distribution` を使います。アップグレード後に OS に合わせて辞書を選ぶには、既存の指定を `auto` に変更します。

### ソースごとに実行設定を保存する

信頼済みワークスペースで `.src` を開き、コマンドパレットまたはエディターの右クリックメニューから **`Mind: 実行設定を編集`** を選びます。引数を JSON の文字列配列で入力し、標準入力ファイルを選ぶと、`hello.src` の場合は同じフォルダーの `hello.src.hidemaru-mind.json` に保存します。

**`Mind: ビルドして実行（保存済み設定）`** を選ぶと、この JSON を読み込んで実行します。標準入力を指定しなければプログラムは EOF を受け取ります。Windows では、この設定ファイルを秀丸エディタの `hidemaru-mind` と共有できます。VS Code で指定できる入力ファイルは、ソースフォルダー内の UTF-8 ファイルです。[実行設定の保存と再利用](packages/vscode-mind/README.md#ソースごとに実行設定を保存する)

### 複数ファイルをビルドして実行する

`メイン` を定義する `.src`（メインソース）と副ソースを同じフォルダーに置きます。メインソースに `"part.src"を　コンパイル。` の形式で副ソースを列挙し、そのファイルを開いて **`Mind: ビルドして実行`** を選びます。

Mind 8 では副ソース内の `コンパイル` 指示はエラーになります。拡張機能のビルド・実行コマンドで取り込める副ソースは、メインソースと同じフォルダーの `.src` に限ります。[複数ファイルの実行手順と制約](packages/vscode-mind/README.md#複数ファイルをビルドして実行する)

## 秀丸エディタ マクロ

Windows で **秀丸エディタ 9.30 以降**と **Node.js 26.15.1 以上**を使います。マウスホバーと標準入力ファイルの選択・パス入力には、node:ffi が使える 64 ビット版 Node.js が必要です。

公開版 0.4.0 の ZIP をダウンロードし、任意のフォルダーにすべて展開します。[hidemaru-mind-040.zip をダウンロード](https://github.com/shin3tky/MindLS/releases/download/hidemaru-mind-v0.4.0/hidemaru-mind-040.zip)

1. 秀丸で保存済みの `.src` または `.mnd` を開きます。
2. **［マクロ］→［マクロ実行…］** で、展開先の `hidemaru-mind.mac` を選びます。Language Server に接続すると、単語が色分けされ、診断箇所に波線が付きます。
3. 同じマクロをもう一度実行すると、Mind の操作メニューが開きます。

[導入と自動起動の設定](packages/hidemaru-mind/INSTALL.txt) · [秀丸での操作手順](packages/hidemaru-mind/README.md)

### 操作メニューとショートカット

秀丸の **［マクロ登録…］** で次のマクロに空きキーを割り当てると、操作メニューを開かずに各機能を使えます。未接続の場合も、キーを 1 回押すと Language Server に接続してから処理を実行します。

| 操作 | マクロ | キーの例 |
|---|---|---|
| 定義へジャンプ | `hidemaru-mind-definition.mac` | **F12** |
| 名前の変更・置換 | `hidemaru-mind-rename.mac` | **F2** |
| 参照を検索 | `hidemaru-mind-references.mac` | **Shift+F12** |
| アウトライン | `hidemaru-mind-outline.mac` | **Ctrl+Shift+O** |
| 補完候補 | `hidemaru-mind-complete.mac` | **Ctrl+Space** |
| 診断一覧 | `hidemaru-mind-diagnostics.mac` | **Ctrl+Shift+F8** |
| 定義をプレビュー | `hidemaru-mind-preview-definition.mac` | **Ctrl+Shift+F9** |

参照一覧、アウトライン、診断一覧では、項目を選んで **Enter** を押すと該当箇所へ移動します。名前の変更は **Ctrl+Z** 1 回でまとめて取り消せます。

処理単語にマウスポインターを置くと、編集位置を保ったまま定義行とスタック仕様を確認できます。補完候補から定型文を挿入すると、最初の入力欄が選択されます。**Tab** で次の欄へ移動し、**Esc** で本文を残したまま欄の移動を終了できます。

### Mind 9 での保存時検査とビルド・実行

Windows 版 Mind 9 を用意し、`hidemaru-mind.ini` の `[compiler]` にある `home` に `bin` と `lib` が入ったフォルダーを指定します。保存時にも検査する場合は `enabled=1` にし、秀丸の自動起動設定で「保存直前と直後」に `hidemaru-mind.mac` を登録します。診断一覧から副ソースの該当箇所にも移動できます。

`.src` を開き、操作メニューから **［Mind 9 でビルドして実行］** を選ぶと、ビルドの結果とプログラムの出力がアウトプット枠に表示されます。**［Mind 9 の実行設定を編集］** で引数と標準入力ファイルを保存し、**［Mind 9 でビルドして実行（保存済み設定）］** で繰り返し実行できます。[実行設定の保存と再利用](packages/hidemaru-mind/README.txt)

## 開発環境のセットアップ

Node.js **26.15.1 以上**と npm を使います。開発と配布物のビルドの基準は Node.js **26.15.1** です。[Node.js 26.15.1 の公式ダウンロード](https://nodejs.org/ja/download/archive/v26.15.1)

VS Code 拡張を開発ホストで試す場合は VS Code も用意してください。TypeScript 7.1.2 と Vitest は npm でインストールされます。生成済みの標準単語辞書と実コンパイラの `.inf` コーパスをリポジトリに含めているため、通常のビルドとテストは Docker なしで実行できます。

```sh
npm ci
npm run build
npm run typecheck
npm test
```

esbuild と Vitest の依存先である Rolldown は、OS と CPU アーキテクチャに応じたネイティブパッケージを使います。macOS と Linux（WSL2 やコンテナを含む）などを切り替える場合は、実行する環境で `npm ci` を実行して `node_modules` を用意してください。

`npm test` は毎回、テストの前に `npm run bundle` を実行して配布用バンドルを再生成します。

Windows で実コンパイラを使うテストも実行するには、PowerShell で `TEST_MIND9_HOME` に Mind 9 のフォルダーを設定します。

```powershell
$env:TEST_MIND9_HOME = 'D:\Mind9'
npm test
```

### リポジトリの構成

| パッケージ・ディレクトリ | 役割 |
|---|---|
| `@mindls/core` | 単語の正規化、字句解析、構文解析、シンボルテーブル、診断、リネーム、Semantic Tokens |
| `@mindls/compiler` | Mind-Docker と Windows の Mind 9 の呼び出し、`.inf` の解析、Windows の実行タスク |
| `@mindls/language-server` | 標準入出力（stdio）で通信する Language Server |
| `packages/vscode-mind` | VS Code 拡張機能、構文ハイライト、Language Client の起動と設定 |
| `packages/hidemaru-mind/` | 秀丸エディタ用のマクロ、定義プレビューやファイル選択の補助ツール、導入手順 |

設計の詳細は [開発計画](docs/PLAN.md) と [実コンパイラとの連携](docs/COMPILER-BACKEND.md) を参照してください。

## VS Code の開発ホストで試す

### 開発ホストを起動する

リポジトリのルートで依存関係をインストールしてビルドし、`examples/` を開いた状態で拡張機能の開発ホストを起動します。

```sh
npm ci
npm run build
```

Windows の PowerShell では次のコマンドを使います。

```powershell
code --extensionDevelopmentPath="$($PWD.Path)\packages\vscode-mind" examples
```

macOS・Linux では次のコマンドを使います。

```sh
code --extensionDevelopmentPath="$PWD/packages/vscode-mind" examples
```

[`examples/hello.src`](examples/hello.src) を開き、ステータスバーの言語モードが **Mind** であることを確認します。[サンプル用設定](examples/.vscode/settings.json)では文字コードを UTF-8 に設定し、`*.src` を Mind に関連付けています。

### サンプルで動作を確かめる

| 機能 | `hello.src` での確認方法 |
|---|---|
| ハイライト | `※` のコメント、`「…」` の文字列、`ならば` などのキーワードを確認します。Semantic Tokens に対応したテーマでは標準単語と自分で定義した単語の色分けも確認できます。 |
| アウトライン | `明細を表示` を展開すると、局所変数 `＿見出し` と局所処理単語 `一行分を表示` が表示されます。 |
| ホバー | `売り上げ計上` ではスタック仕様と属性を、`一行表示` では辞書の出典を確認できます。 |
| 定義への移動・参照の検索 | `売り上げ計上し` で **F12** を押すと定義へ移動し、**Shift+F12** で参照を検索できます。 |
| 補完 | `表` を入力すると `表示` などの候補が出ます。`事例` のスニペットを選ぶと `事例をとる` から `事例終り` までが入ります。 |
| リネーム | `売り上げ計上し` で **F2** を押して `記帳する` に変更すると、定義は `記帳するとは`、呼び出しは `記帳し` になります。標準単語の `一行表示` で F2 を押すと、このファイルに定義がない旨が表示されます。 |
| 字下げ | `ならば` だけの行で **Enter** を押すと字下げが深くなり、`つぎに` で戻ります。 |

[`examples/diagnostics.src`](examples/diagnostics.src) では、既定の設定で次の 3 件の警告が出ます。

| 該当箇所 | 警告の理由 |
|---|---|
| `合計（単価　→　金額）し` | `（` の前に空白がなく、括弧内がコメントになりません。 |
| `二乗し` | 定義より前で単語を参照しているため、`仮定義` が必要です。 |
| `表示しないこと。` | 照合時に否定形の送り仮名が落ち、肯定形と同じ単語になります。 |

[`examples/kidoairaku.src`](examples/kidoairaku.src) の `近傍Ｘの　要素数を` にある `要素数` をホバーすると、予約語の説明が表示されます。世代間隔を待つ単語は Mind の版ごとにコンパイル時に切り替わります。MindLS は、選択中の版で使われない方の単語に未定義の警告を出すことがあります。

規則を Mind で記述するサンプルとして、労働時間に応じた休憩時間を計算する [`examples/kyukei.src`](examples/kyukei.src) と、出張旅費の承認者や宿泊料の支給額を求める [`examples/ryohi.src`](examples/ryohi.src) もあります。

### 喜怒哀楽ライフゲームを実行する

VS Code で `examples/kidoairaku.src` を開き、エディター右上の ▶ またはコマンドパレットの **`Mind: ビルドして実行`** を選びます。[VS Code でのビルド・実行手順](packages/vscode-mind/README.md#ビルドして実行する)

32×32 の初期配置で繰り返し実行するには、**`Mind: 実行設定を編集`** で `["32", "32", "100", "50"]` を入力し、`examples/kidoairaku.txt` を選びます。以降は **`Mind: ビルドして実行（保存済み設定）`** を選びます。通常の実行で同じ初期配置を使う場合は、ワークスペースの設定で `mind.run.arguments` に同じ配列を、`mind.run.inputFile` に `kidoairaku.txt` を指定します。

Mind-Docker のシェルから同じ初期配置で実行する場合は、`examples` フォルダーで次のコマンドを使います。

```sh
mindc kidoairaku.src file
mindrun ./kidoairaku 32 32 100 50 < kidoairaku.txt
```

引数は順に盤面の幅、高さ、最大世代数、世代間隔（ミリ秒）です。幅と高さはそれぞれ 1〜128、最大世代数と世代間隔は 9 桁以内の非負整数です。間隔を `0` にすると待ち時間を省けます。引数を省くと、内蔵の 10×10 の配置で最大 30 世代、世代間隔 1,000 ミリ秒で動きます。盤面が安定した場合はその時点で終了します。

外部の初期配置は標準入力から読み込みます。`喜`・`怒`・`哀`・`楽` が感情のセルで、`・` が空セルです。盤面の幅と同じ文字数で、高さと同じ行数を記述してください。端末で 32×32 の盤面全体を見るには、幅 64 桁以上、高さ 40 行以上が必要です。

### ハノイの塔を実行する

VS Code で [`examples/hanoi.src`](examples/hanoi.src) を開き、エディター右上の ▶ または **`Mind: ビルドして実行`** を選びます。統合ターミナルでは、色付きの円盤を 1 枚ずつ持ち上げ、横に運び、柱に下ろします。初期設定では 4 枚の円盤を左の柱 1 から中央の柱 2 へ、最少の 15 手で移します。

枚数を変えるには、ソース冒頭の `円盤の枚数は　定数　４。` の数字を 1〜9 の範囲で書き換えます。円盤の幅と柱の間隔は枚数に合わせて変わります。円盤が n 枚のとき、最少手数は 2ⁿ − 1 です。

Mind-Docker のシェルから実行する場合は、`examples` フォルダーで次のコマンドを使います。

```sh
mindc hanoi.src file
mindrun ./hanoi
```

### 変更を反映する

TypeScript の変更は `npm run build` でビルドします。継続して作業する場合は `npm run watch` で変更時に再ビルドできます。

| 変更した箇所 | 反映方法 |
|---|---|
| `packages/vscode-mind/src/` | ビルド後、開発ホストで「開発者: ウィンドウの再読み込み」を実行します。 |
| `packages/mind-core/`、`packages/mind-compiler/`、`packages/mind-language-server/` | ビルド後、コマンドパレットから **`Mind: Language Server を再起動する`** を実行します。 |
| `packages/vscode-mind/syntaxes/` | 開発ホストで「開発者: ウィンドウの再読み込み」を実行します。 |
| `packages/vscode-mind/package.json` の `contributes` | 開発ホストを閉じて起動し直します。 |

### デバッグする

- **拡張機能**を F5 でデバッグするには、`npm run bundle -- --dev` でソースマップ付きのバンドルを作ります。手元の `.vscode/launch.json` に `packages/vscode-mind` を開発対象とする `extensionHost` の起動構成を用意し、`outFiles` に `packages/vscode-mind/dist/extension.js` を指定します。Windows では、Mind 9 のフォルダーを起動構成の環境変数 `MIND9_HOME` でも渡せます。[`extension.ts`](packages/vscode-mind/src/extension.ts) の `startLanguageServer` などにブレークポイントを置けます。
- **Language Server** は拡張機能のデバッグ時に `--inspect=6019` 付きの別プロセスとして起動します。開発ホストで Mind のソースを開き、Node.js デバッガーをポート `6019` に接続します。
- **LSP の通信**は `mind.trace.server` を `verbose` に設定すると、出力パネルの「Mind Language Server」で確認できます。

サーバーが起動しない場合は、出力パネルと「開発者ツールの切り替え」で開くコンソールを確認してください。`packages/mind-language-server/dist/cli.js` がなければ `npm run build` を実行します。言語モードが **Plain Text** の場合は、ワークスペースの文字コードと関連付けを設定するコマンドを実行してください。

F5 の直後に表示される `[DEP0169]` は、VS Code の拡張ホストでも報告されている非推奨警告です。起動状況は、開発ホストの出力パネルで「Mind Language Server」を選んで確認できます。[VS Code の報告 #328548](https://github.com/microsoft/vscode/issues/328548)

### Language Server を単体で起動する

ビルド後、標準入出力で直接起動できます。

```sh
node packages/mind-language-server/dist/cli.js --stdio
```

[Language Server のテスト](packages/mind-language-server/test/server.test.ts)では、同じ CLI をサブプロセスとして起動し、JSON-RPC で通信します。

## メンテナンス

### 依存関係

直接依存は `package.json` で版を固定し、更新時は `package-lock.json` も同じ PR で更新します。[`.npmrc`](.npmrc) の `save-exact=true` により、新しい依存も版を固定して追加されます。ワークスペース内の参照である `@mindls/*` には `*` を使い、`engines` には対応範囲を指定します。

`@types/vscode` は `engines.vscode` の下限と同じ **1.91.0** に固定しています。対応下限を引き上げる場合は、両方を同じ PR で更新します。

`vscode-languageclient` 12.0.0 と `vscode-languageserver` 11.0.2 は共通の LSP プロトコル 3.18.7 と JSON-RPC 10.0.2 を使います。クライアントの glob パターン検証は `minimatch` 11 に対応しています。`minimatch` 10 系を要求する `@vscode/vsce` 4.1.1 には `11.0.28` の override を適用しています。[GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249)

GitHub Actions の [Test](.github/workflows/test.yml) は Ubuntu 26.04 上で動きます。PR・マージキュー・`main` への push・手動実行で `npm run typecheck` と `npm test` を実行し、配布用バンドルが起動するかも確かめます。Node.js は `engines.node` の下限（26.15.1）と 26 系列の最新の 2 つです。Mind の配布物と Docker は使わないので、公式サンプルと実コンパイラを使うテストは飛ばします。

GitHub Actions の [OSV-Scanner](.github/workflows/osv-scanner.yml) は、PR とマージキューで依存関係の差分を、`main` への push・毎週月曜日・手動実行で依存関係全体を検査します。結果は GitHub の Code scanning に登録されます。依存の更新には Dependabot と Renovate を使っています。

### 標準単語辞書と配布物の定義

| ファイル | 内容 |
|---|---|
| [`distributions.json`](packages/mind-core/data/distributions.json) | 配布物の ID、文字コード、単語の照合規則、アーカイブ名、配布物内のファイル配置 |
| [`windows-9.json`](packages/mind-core/data/stdlib/windows-9.json) | Mind 9 for Windows の標準単語辞書 |
| [`linux-8.json`](packages/mind-core/data/stdlib/linux-8.json) | Mind 8 for Linux の標準単語辞書 |

辞書は標準ライブラリ `file/*.src` とカーネル組み込み単語表 `kernel/c_words*.wrd` から生成します。組み込み単語表には `捨て`、`複写`、`真？` などが含まれます。再生成する場合は、対象のアーカイブを Git 管理外の `vendor/` に置きます。

```sh
# vendor/mind-for-windows-9.05.zip または vendor/mind-for-linux-8.0.08.tgz を配置
npm run gen:stdlib
node tools/gen-stdlib-dict.ts --dist windows-9
node tools/gen-stdlib-dict.ts --dist windows-9 --archive vendor/mind-for-windows-9.05.zip
node tools/extract-samples.ts
```

`npm run gen:stdlib` は見つかった配布物を処理し、系列ごとに最も新しいアーカイブを選びます。`--dist` で系列を、`--archive` で入力ファイルを指定できます。`tools/extract-samples.ts` は公式サンプルを `fixtures/mind-samples/` に展開します。`npm test` はすべての配布物の辞書を検査し、展開済みのサンプルがあれば既定の診断も検証します。

#### 配布物の更新を確認する

配布物を `vendor/` に配置し、`npm run gen:stdlib` の後で `git diff -- packages/mind-core/data/stdlib/` を確認します。

| 差分 | 確認すること |
|---|---|
| 差分なし | 対象アーカイブと生成結果を確認します。 |
| `source.version` や `source.origin` のみ変更 | 辞書の由来の更新として記録します。 |
| `counts` や `words` が変更 | 語彙の差分を確認し、CHANGELOG に記載します。 |
| 生成エラー・語数が 0 | アーカイブの構成を確認し、必要に応じて `distributions.json` の `layout` を更新します。 |

辞書の `source.version` はアーカイブの版です。たとえば Windows 版のアーカイブ 9.05 に同梱されたコンパイラは 9.03 と表示します。アーカイブの 9.04 から 9.05 への改訂では評価版 GUI ライブラリや同梱ツールが更新されました。辞書の語彙は両版とも合計 1,505 語（大域 1,241 語、局所 264 語）で一致しました。辞書には生成日時を持たせず、再生成時に語彙と由来を比較できるようにしています。

配布物のルートは `layout.marker` に指定したファイルから判定します。内部の配置が変わった場合は `layout` に新しいパターンを追加できます。新系列に対応する場合は、`distributions.json`、`packages/vscode-mind/package.json` の `mind.distribution`、生成した辞書をそろえます。

### コンパイラの診断データとアイコン

- `.inf` コーパスの再収集は `tools/collect-inf.sh` と `mind-docker:8.0.08` を使います。環境の準備と収集手順は [実コンパイラとの連携](docs/COMPILER-BACKEND.md) を参照してください。
- 拡張機能のアイコンを更新するには [`tools/gen-icon.py`](tools/gen-icon.py) を編集し、`python3 tools/gen-icon.py` で `packages/vscode-mind/icon.png` を再生成します。Marketplace には PNG を同梱します。

## 配布とリリース

### 秀丸エディタ用の ZIP を作る

リポジトリのルートで `npm run package:hidemaru` を実行すると、バージョン番号からドットを除いた名前で ZIP が生成されます。0.4.0 の場合は `dist/hidemaru-mind-040.zip` です。秀丸向けのバージョンは VS Code 拡張とは別に [VERSION.txt](packages/hidemaru-mind/VERSION.txt) で管理します。[ZIP の作成手順](packages/hidemaru-mind/README.md#ソースから-zip-を作る)

### VSIX を作る

```sh
npm run typecheck
npm test
npm run package
```

`npm run package` は `dist/vscode-mind-0.3.2.vsix` を生成します。拡張機能、Language Server、Windows 用の実行タスクのバンドルに加え、配布物の定義 `extension/dist/distributions.json` と辞書 `extension/dist/stdlib/` を同梱します。

VSIX を VS Code にインストールし、サンプルで動作を確認します。

```sh
code --install-extension dist/vscode-mind-0.3.2.vsix
```

### VS Code 拡張のリリース前の確認

1. `packages/vscode-mind/package.json` と `package-lock.json` の拡張機能のバージョンをそろえます。
2. ルートと `packages/vscode-mind/` の CHANGELOG で VS Code 拡張と Language Server の変更内容をそろえ、末尾の比較リンクを更新します。両方の README を実装と設定の既定値に合わせます。
3. VSIX のマニフェストと、同梱される `readme.md`、`changelog.md`、辞書、バンドルを確認します。
4. `kidoairaku.src` で引数と標準入力を保存し、保存済み設定で実行します。Windows では秀丸で保存した設定を VS Code で使い、逆方向でも同じ引数と入力が渡ることを確認します。
5. リリースブランチの変更を `main` に取り込んだ後、リリースコミットにタグ（0.3.2 の場合は `v0.3.2`）を付けて push します。

### Marketplace に公開する

初回は [Marketplace のパブリッシャー管理画面](https://marketplace.visualstudio.com/manage)でパブリッシャーを作成し、その ID を `packages/vscode-mind/package.json` の `publisher` に設定します。この拡張機能の ID は `shin3tky.vscode-mind` です。

動作確認済みの VSIX は、パブリッシャー管理画面からアップロードできます。CLI を使う場合は、公開用の認証を設定したうえで `--packagePath` に確認済みのファイルを指定します。

```sh
npx vsce publish --packagePath dist/vscode-mind-0.3.2.vsix
```

現在のソースからパッケージを生成して公開する場合は `npm run release` を使います。

GitHub Actions からの公開には Trusted Publishing（OIDC）、Azure Pipelines からの公開には Microsoft Entra ID が使えます。Azure DevOps Services のグローバル PAT の廃止予定日は 2027 年 1 月 27 日です。[VS Code の公開ガイド](https://code.visualstudio.com/api/working-with-extensions/publishing-extension)、[Azure DevOps の廃止案内](https://devblogs.microsoft.com/devops/retirement-of-global-personal-access-tokens-in-azure-devops/)

## ライセンス

[Apache-2.0](LICENSE)
