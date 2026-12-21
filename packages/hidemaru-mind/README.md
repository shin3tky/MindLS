# hidemaru-mind

秀丸エディタで Mind の診断、色分け、定義ジャンプ、名前の変更を使う拡張です。Windows 版 Mind 9 で `.src` の保存時検査や、ビルド・実行もできます。

## ダウンロードと導入

公開版 0.1.1 の配布 ZIP をダウンロードし、任意のフォルダーにすべて展開してください。展開後は同梱の `INSTALL.txt` に沿って導入してください。[hidemaru-mind-0.1.1.zip をダウンロード](https://github.com/shin3tky/MindLS/releases/download/hidemaru-mind-v0.1.1/hidemaru-mind-0.1.1.zip)

定義プレビューと Hover は次期版の機能です。試す場合は、[ソースから ZIP を作る](#ソースから-zip-を作る)の手順でビルドし、展開した ZIP を使ってください。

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
3. バージョン付きの ZIP を展開し、文書、`VERSION.txt`、付属の実行ファイルを確認します。秀丸での確認には [配布 ZIP で定義プレビューと Hover を確認する](TESTING.md#配布-zip-で定義プレビューと-hover-を確認する)の手順を使います。
4. `hidemaru-mind-v<バージョン>` 形式のタグでバージョン付きの ZIP を配布します。公開後は、ルートとこのパッケージの README で公開版のリンクと機能の案内を更新します。

秀丸の stdio API とカラーマーカーの実装は、サイトー企画のサンプルを参照しています。[サイトー企画の LSP 用マクロサンプル](https://hide.maruo.co.jp/lib/macro/lspclientsample002.html)
