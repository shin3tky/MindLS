# hidemaru-mind

秀丸エディタで Mind の診断、色分け、定義ジャンプ、名前の変更を使う拡張です。Windows 版 Mind 9 で `.src` の保存時検査や、ビルド・実行もできます。

## ダウンロードと導入

公開版 0.3.3 の配布 ZIP をダウンロードし、任意のフォルダーにすべて展開してください。展開後は同梱の `INSTALL.txt` に沿って導入してください。[hidemaru-mind-0.3.3.zip をダウンロード](https://github.com/shin3tky/MindLS/releases/download/hidemaru-mind-v0.3.3/hidemaru-mind-0.3.3.zip)

## 診断一覧から移動する

秀丸の **［マクロ登録…］** で、展開先の `hidemaru-mind-diagnostics.mac` に **Ctrl+Shift+F8** などの空きキーを割り当てます。保存済みの `.src` または `.mnd` でキーを1回押すと、未接続の場合も Language Server に接続してから診断一覧が開きます。Mind の操作メニューからは **診断一覧（I）** を選びます。[キーの割り当て手順](INSTALL.txt)

上下キーで項目を選んで **Enter** を押すと、診断の行と桁へ移動します。**Esc** で閉じると元の位置に留まります。移動後は **［その他］→［バックタグジャンプ］** で戻れます。

Mind 9 の保存時検査を有効にしてメインソースの `.src` を保存します。検査完了後に診断一覧を開くと、副ソースの診断に `[Mind 9]` とファイル名が表示されます。その項目を選んで **Enter** を押すと、副ソースを開いて該当箇所へ移動します。すでに開いている場合は、そのウィンドウに切り替わります。[保存時検査の設定](INSTALL.txt)

## 補完・参照検索・アウトラインを使う

### ショートカットで補完する

秀丸の **［マクロ登録…］** で、展開先の `hidemaru-mind-complete.mac` を登録し、**Ctrl+Space** などの空きキーを割り当てます。[キーの割り当て手順](INSTALL.txt)

保存済みの `.src` または `.mnd` で、入力途中の単語の末尾にカーソルを置き、割り当てたキーを1回押します。Language Server に未接続の場合も、接続後に補完候補が開きます。上下キーで候補を選び、**Enter** で確定するか **Esc** で閉じます。

### ショートカットで参照検索とアウトラインを開く

同梱の次のマクロを秀丸の **［マクロ登録…］** で登録し、それぞれに空きキーを割り当てます。保存済みの `.src` または `.mnd` でキーを1回押すと、未接続の場合も Language Server に接続してから一覧が開きます。[キーの割り当て手順](INSTALL.txt)

| マクロ | キーの例 | 使い方 |
| --- | --- | --- |
| `hidemaru-mind-references.mac` | **Shift+F12** | 調べたい単語にカーソルを置いて押すと、同じファイル内の参照箇所が並びます。 |
| `hidemaru-mind-outline.mac` | **Ctrl+Shift+O** | ファイル内の定義と、その配下の局所変数・局所処理単語が並びます。 |

上下キーで項目を選び、**Enter** で該当箇所へ移動します。**Esc** で閉じると元の位置に留まります。

### 操作メニューを使う

秀丸で保存済みの `.src` または `.mnd` を開き、`hidemaru-mind.mac` を実行して Language Server に接続します。接続後に同じマクロを実行すると、Mind の操作メニューが開きます。

| メニュー | 使い方 |
| --- | --- |
| **補完候補（C）** | 入力途中の単語の末尾にカーソルを置き、候補を選びます。入力済みの部分が選んだ候補に置き換わります。空行にも候補を挿入できます。 |
| **参照を検索（F）** | カーソル位置の単語を参照する箇所を、同じファイル内から一覧にします。項目を選ぶと参照位置に移動します。 |
| **アウトライン（A）** | 定義と、その配下の局所変数・局所処理単語が一覧に表示されます。項目を選ぶと定義名に移動します。 |

参照一覧やアウトラインから移動した後は、秀丸の **［その他］→［バックタグジャンプ］** で元の位置へ戻れます。

## 定義行とスタック仕様を確認する

秀丸で保存済みの `.src` または `.mnd` を開きます。定義プレビューは、編集中のファイルとカーソル位置を保ったまま表示します。

| 操作 | 使い方 |
| --- | --- |
| マウス Hover | Language Server に接続し、処理単語へマウスポインターを置きます。 |
| 操作メニュー | 処理単語に編集カーソルを置き、Mind の操作メニューで **定義をプレビュー（P）** を選びます。 |
| ショートカット | `hidemaru-mind-preview-definition.mac` を **Ctrl+Shift+F9** などの空きキーに割り当てます。処理単語に編集カーソルを置いて押すと、未接続の場合も接続後に表示します。 |

Hover 内にポインターを移し、必要な行をドラッグで選択して **Ctrl+C** でコピーできます。単語とポップアップの両方からポインターを外すと閉じます。**Esc** で閉じると編集ペインにフォーカスが戻り、単語から一度ポインターを外して戻すと再表示されます。キーの割り当てや、マウス Hover を無効にする方法は同梱の導入手順を参照してください。[INSTALL.txt](INSTALL.txt)

## 文書

- [README.txt](README.txt) は、最初の起動と編集・実行機能の案内です。
- [INSTALL.txt](INSTALL.txt) は、必要なソフトウェア、インストール、設定、更新の手順です。
- [CHANGELOG.txt](CHANGELOG.txt) は、利用者向けの更新履歴です。
- [TESTING.md](TESTING.md) は、配布 ZIP を使った秀丸での確認手順と記録です。

## ソースから ZIP を作る

リポジトリのルートで実行します。ビルド用の Node.js はルートの `package.json` の `engines.node` に従ってください。ファイル選択ツールと Hover ポップアップのビルドには、Windows では .NET Framework 4.x の C# コンパイラ、その他の環境では Windows Forms を含む Mono の `mcs` を使います。

```sh
npm ci
npm run package:hidemaru
```

配布用の `dist/hidemaru-mind-<バージョン>.zip` と、同じ内容の `dist/hidemaru-mind.zip` が生成されます。ZIP には定義プレビュー用を含む各マクロ、Language Server バンドル、Mind 9 用の実行ランナー `windows-run.cjs`、`hidemaru-mind-file-picker.exe`、`hidemaru-mind-hover-popup.exe`、辞書、ライセンス、利用者向け文書、`VERSION.txt`、既定値入りの `hidemaru-mind.ini` が入ります。

チェックアウト内で直接試すには、`npm run build` の後に `packages/hidemaru-mind/hidemaru-mind.mac` を選びます。隣に `mind-language-server.cjs` がない場合、既定で `packages/mind-language-server/dist/cli.js` を起動します。ファイル選択ダイアログやマウス Hover を使う場合は、対応する `.exe` を ZIP から取り出してマクロと同じフォルダーに置きます。

## バージョンの更新

1. [VERSION.txt](VERSION.txt) の `major.minor.patch` を更新します。秀丸向けの版は VS Code 拡張の版とは独立して管理します。
2. [CHANGELOG.txt](CHANGELOG.txt) の `[未リリース]` の変更を新しいリリース見出しにまとめ、`VERSION.txt` と同じバージョンにします。最初のバージョン付き見出しと `VERSION.txt` が一致しない場合は ZIP の作成が止まります。
3. バージョン付きの ZIP を展開し、文書、`VERSION.txt`、付属の実行ファイルを確認します。秀丸での操作は、[補完・参照検索・アウトライン](TESTING.md#配布-zip-で補完参照検索アウトラインを確認する)と[定義プレビュー・Hover](TESTING.md#配布-zip-で定義プレビューと-hover-を確認する)の手順を参照してください。
4. `hidemaru-mind-v<バージョン>` 形式のタグでバージョン付きの ZIP を配布します。公開後は、ルートとこのパッケージの README で公開版のリンクと機能の案内を更新します。

秀丸の stdio API とカラーマーカーの実装は、サイトー企画のサンプルを参照しています。[サイトー企画の LSP 用マクロサンプル](https://hide.maruo.co.jp/lib/macro/lspclientsample002.html)
