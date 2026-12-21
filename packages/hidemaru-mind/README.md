# hidemaru-mind

秀丸エディタで Mind の診断・色分け・定義ジャンプ・名前の変更を使う拡張です。Windows 版 Mind 9 で `.src` の保存時検査や、ビルド・実行もできます。

## ダウンロードと導入

公開版 0.1.1 の配布 ZIP をダウンロードし、任意のフォルダーにすべて展開してください。展開後は同梱の `INSTALL.txt` に沿って導入してください。[hidemaru-mind-0.1.1.zip をダウンロード](https://github.com/shin3tky/MindLS/releases/download/hidemaru-mind-v0.1.1/hidemaru-mind-0.1.1.zip)

## 文書

- [README.txt](README.txt) は、最初の起動と編集・実行機能の案内です。
- [INSTALL.txt](INSTALL.txt) は、必要なソフトウェア、インストール、設定、更新の手順です。
- [CHANGELOG.txt](CHANGELOG.txt) は、利用者向けの更新履歴です。
- [TESTING.md](TESTING.md) は、配布 ZIP を使った秀丸での確認手順と記録です。

## ソースから ZIP を作る

リポジトリのルートで実行します。ビルド用の Node.js はルートの `package.json` の `engines.node` に従ってください。ファイル選択ツールのビルドには、Windows では .NET Framework 4.x の C# コンパイラ、その他の環境では Windows Forms を含む Mono の `mcs` を使います。

```sh
npm ci
npm run package:hidemaru
```

配布用の `dist/hidemaru-mind-<バージョン>.zip` と、同じ内容の `dist/hidemaru-mind.zip` が生成されます。ZIP にはマクロ、Language Server バンドル、Mind 9 用の実行ランナー `windows-run.cjs`、ダイアログ用の `hidemaru-mind-file-picker.exe`、辞書、ライセンス、利用者向け文書と `VERSION.txt` が入ります。

チェックアウト内で直接試すには、`npm run build` の後に `packages/hidemaru-mind/hidemaru-mind.mac` を選びます。隣に `mind-language-server.cjs` がない場合、既定で `packages/mind-language-server/dist/cli.js` を起動します。同梱のダイアログを使うには、ZIP から `hidemaru-mind-file-picker.exe` を取り出し、マクロと同じフォルダーに置きます。

## バージョンの更新

1. [VERSION.txt](VERSION.txt) の `major.minor.patch` を更新します。秀丸向けの版は VS Code 拡張の版とは独立して管理します。
2. [CHANGELOG.txt](CHANGELOG.txt) の先頭のリリース見出しを、`[0.1.0]` のように同じバージョンにし、変更内容を記録します。バージョンが一致しない場合は ZIP の作成が止まります。
3. ZIP を作成し、バージョン付きの ZIP を展開して文書と `VERSION.txt` を確認します。秀丸での動作確認には [TESTING.md](TESTING.md) を使います。
4. リリースにタグを付ける場合は `hidemaru-mind-v0.1.0` の形式を使い、バージョン付きの ZIP を配布します。

秀丸の stdio API とカラーマーカーの実装は、サイトー企画のサンプルを参照しています。[サイトー企画の LSP 用マクロサンプル](https://hide.maruo.co.jp/lib/macro/lspclientsample002.html)
