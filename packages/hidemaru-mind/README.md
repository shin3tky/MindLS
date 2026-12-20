# hidemaru-mind

秀丸エディタで Mind の診断とセマンティック強調を表示し、編集中のファイル内の定義へ移動するマクロです。秀丸エディタ 9.30 以降と Node.js が必要です。

## 起動と操作

1. `hidemaru-mind.zip` をすべて展開し、同梱のマクロ、`mind-language-server.cjs`、`distributions.json`、`stdlib/` を同じフォルダーに置きます。Node.js をインストールし、秀丸から `node.exe` を PATH で見つけられるようにします。
2. 秀丸で保存済みの `.src` または `.mnd` を開きます。Shift_JIS のファイルは、秀丸でその文字コードを選んで開いてください。
3. **［マクロ］→［マクロ実行…］** でこのフォルダーの `hidemaru-mind.mac` を選びます。診断の波線と、処理単語・変数・予約語・標準ライブラリなどの色分けが表示され、未保存の編集にも追随します。マクロをもう一度実行して **診断一覧** を選ぶと内容を読めます。
4. 参照している単語にカーソルを置き、同じマクロを再実行して **定義へジャンプ** を選びます。秀丸の **バックタグジャンプ** で元の位置に戻れます。
5. 単語を改名するには、その定義や参照にカーソルを置いて **名前の変更・置換** を選びます。同じファイル内の定義と参照がまとめて置換されます。送り仮名を入力する場合は終止形にしてください。置換結果は未保存の編集になり、秀丸のやり直しでまとめて元に戻せます。

ファイルごとに起動します。**Mind サーバーを停止** を選ぶと波線と色分けが消え、再実行すると接続し直せます。通常は MindLS の静的解析で診断します。取り込み先を読むサーバーの索引は UTF-8 のファイルに対応しています。

## 自動起動と保存の同期

**［マクロ］→［マクロ登録…］→［自動起動］** で自動起動マクロを有効にし、次の欄に `hidemaru-mind.mac` のフルパスを指定します。

- **ファイルを開いた直後**。Mind ファイルを開いたときに接続します。
- **保存直前と直後**。保存が終わった時点の編集内容を同期してから保存を通知します。名前を付けて保存した場合は、新しいファイル名で接続します。

既に別の自動起動マクロを登録している場合は、そのマクロから `execmacro` で呼び出せます。秀丸が文書を閉じると、その文書の JavaScript インスタンスと stdio 子プロセスが終了します。

## 保存時に Mind 9 で検査する

1. Windows 版 Mind 9 を用意し、展開したマクロと同じフォルダーの `hidemaru-mind.ini` に次の設定を追加します。`home` には `bin` と `lib` が入ったフォルダーを指定します。空欄の場合は `MIND9_HOME`、次に PATH を使って探します。GUI 編のライブラリを使う場合などは `library` を変更できます。
2. **保存直前と直後** の自動起動マクロに `hidemaru-mind.mac` を登録します。設定変更時に接続中なら、マクロのメニューから **Mind サーバーを停止** を選び、マクロを再実行します。
3. 信頼できるソースの `.src` を保存すると Mind 9 が一時フォルダーでコンパイルします。診断は波線で表示され、**診断一覧** では実コンパイラのメッセージに `[Mind 9]` が付きます。

```ini
[compiler]
enabled=1
home=D:\Mind9
library=file
```

既定は `enabled=0` です。Mind 9 は別途インストールしてください。

## 起動設定

既定では PATH 上の `node.exe` でマクロと同じフォルダーにある `mind-language-server.cjs` を起動し、編集中のファイルの親フォルダーをプロジェクトのルートにします。変更する場合はマクロと同じ場所に `hidemaru-mind.ini` を作成し、変更したいキーだけ記入します。日本語を含むパスを書く場合は INI を BOM 付き UTF-16 LE で保存します。

```ini
[server]
node=C:\Program Files\nodejs\node.exe
script=D:\MindLS\packages\mind-language-server\dist\cli.js
root=D:\MindProjects\example
```

## ソースから ZIP を作る

MindLS をチェックアウトし、リポジトリのルートで実行します。

```sh
npm ci
npm run package:hidemaru
```

`dist/hidemaru-mind.zip` が生成されます。VS Code 拡張と共通の処理で生成した Language Server バンドル、辞書、ライセンスを同梱します。

チェックアウト内で直接試す場合は `npm run build` を実行し、`packages/hidemaru-mind/hidemaru-mind.mac` を選びます。その場所に `mind-language-server.cjs` がない場合は、既定でリポジトリ内の `packages/mind-language-server/dist/cli.js` を起動します。

秀丸の stdio API とカラーマーカーの使用方法は、[サイトー企画の LSP 用マクロサンプル](https://hide.maruo.co.jp/lib/macro/lspclientsample002.html)を参照しています。
