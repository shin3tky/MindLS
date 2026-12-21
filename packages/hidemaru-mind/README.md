# hidemaru-mind

秀丸エディタで Mind の診断・色分け・定義ジャンプ・名前の変更を使う拡張です。Windows 版 Mind 9 で `.src` の保存時検査や、ビルド・実行もできます。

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

`dist/hidemaru-mind.zip` に、マクロ、Language Server バンドル、Mind 9 用の実行ランナー `windows-run.cjs`、ダイアログ用の `hidemaru-mind-file-picker.exe`、辞書、ライセンスと3つの利用者向け文書が入ります。

チェックアウト内で直接試すには、`npm run build` の後に `packages/hidemaru-mind/hidemaru-mind.mac` を選びます。隣に `mind-language-server.cjs` がない場合、既定で `packages/mind-language-server/dist/cli.js` を起動します。同梱のダイアログを使うには、ZIP から `hidemaru-mind-file-picker.exe` を取り出し、マクロと同じフォルダーに置きます。

秀丸の stdio API とカラーマーカーの実装は、サイトー企画のサンプルを参照しています。[サイトー企画の LSP 用マクロサンプル](https://hide.maruo.co.jp/lib/macro/lspclientsample002.html)
