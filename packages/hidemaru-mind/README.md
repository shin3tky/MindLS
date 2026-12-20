# hidemaru-mind

秀丸エディタで Mind の診断を表示し、編集中のファイル内の定義へ移動する手動起動マクロです。秀丸エディタ 9.30 以降と、リポジトリの [開発環境](../../README.md#開発環境のセットアップ) に対応する Node.js が必要です。

## 起動と操作

1. リポジトリのルートで `npm ci` と `npm run build` を実行します。
2. 秀丸で保存済みの `.src` または `.mnd` を開きます。Shift_JIS のファイルは、秀丸でその文字コードを選んで開いてください。
3. **［マクロ］→［マクロ実行…］** でこのフォルダーの `hidemaru-mind.mac` を選びます。診断が波線で表示され、未保存の編集にも追随します。マクロをもう一度実行して **診断一覧** を選ぶと内容を読めます。
4. 参照している単語にカーソルを置き、同じマクロを再実行して **定義へジャンプ** を選びます。秀丸の **バックタグジャンプ** で元の位置に戻れます。

ファイルごとに起動します。**Mind サーバーを停止** を選ぶと波線が消え、再実行すると接続し直せます。実コンパイラを使わず、MindLS の静的解析で診断します。取り込み先を読むサーバーの索引は UTF-8 のファイルに対応しています。

## 起動設定

既定では PATH 上の `node.exe` で隣の `mind-language-server/dist/cli.js` を起動し、編集中のファイルの親フォルダーをプロジェクトのルートにします。変更する場合はマクロと同じ場所に `hidemaru-mind.ini` を作成し、変更したいキーだけ記入します。日本語を含むパスを書く場合は INI を BOM 付き UTF-16 LE で保存します。

```ini
[server]
node=C:\Program Files\nodejs\node.exe
script=D:\MindLS\packages\mind-language-server\dist\cli.js
root=D:\MindProjects\example
```

秀丸の stdio API とカラーマーカーの使用方法は、[サイトー企画の LSP 用マクロサンプル](https://hide.maruo.co.jp/lib/macro/lspclientsample002.html)を参照しています。
