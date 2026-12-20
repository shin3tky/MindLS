---
marp: true
theme: default
paginate: true
size: 16:9
style: |
  section {
    font-family: "Hiragino Sans", "Yu Gothic", "Meiryo", sans-serif;
  }
  table {
    font-size: 0.85em;
  }
  pre {
    font-size: 0.8em;
  }
---

<!-- _class: lead -->
# 日本語プログラミング言語 Mind の
# Language Server を作ってみた

**発表時間：15分**
2026年12月22日

---

## 本日のアジェンダ（15分）

1. **Language Server とは何か**（約4分）
   - VS Code 拡張との違い / アーキテクチャ / LSP の歴史と現在
2. **ライブデモ**（約8分）
   - 補完・診断・定義ジャンプ・活用形リネーム・実コンパイラ実行
3. **裏側：LSP と JSON-RPC の仕組み**（約2分）
   - 実際の通信メッセージ例
4. **まとめ**（約1分）

---

<!-- _class: lead -->
# 1. Language Server とは何か

---

## 「VS Code 拡張」と言ってきたけれど…

じつは **VS Code 専用の機能を作っているわけではありません。**

* **VS Code は単なる「クライアント（見た目・操作担当）」**
* 裏側の「頭脳」をエディタから切り離しているため
  **いろんなエディタで使えます**
  （VS Code / JetBrains IDEs / Eclipse / Xcode / Cursor / Neovim / Emacs / Zed など）

---

## MindLS のアーキテクチャ（3層構造）

エディタに依存しているのは **`vscode-mind` だけ** です。

* **`@mindls/core`**
  * 単語の正規化、字句解析、構文解析、シンボルテーブル、診断、リネーム、Semantic Tokens
* **`@mindls/language-server`**
  * 標準入出力（stdio）で通信する Language Server 本体
* **`vscode-mind`** ← ここだけが VS Code 依存
  * VS Code 拡張機能、構文ハイライト、Language Client の起動と設定

---

## Language Server と LSP

* **Language Server（サーバー）**
  * 補完、エラー強調、定義ジャンプ、リネームなどの機能を提供
* **エディタ（クライアント）**
  * サーバーの機能を利用して画面に描画・操作を反映
* **LSP（Language Server Protocol）**
  * 両者の間を **JSON-RPC** でつなぐ共通規格
  * 通信経路：標準入出力（stdio）、TCP、UNIX ソケットなど

---

## 歴史と現在

* 昔から **Visual Studio の IntelliSense** は頭一つ抜けていた
* いろんな言語で同じ機構を使えるように、VS Code 開発時に
  **Microsoft が Red Hat らとともに LSP を提唱**
* 現在ではエディタ界の事実上の標準に

---

## エディタごとの LSP 対応アプローチ（3パターン）

| パターン | 代表的なエディタ | 特徴 |
| :--- | :--- | :--- |
| **1. LSP 全面依存型** | VS Code, Cursor, Neovim, Zed など | 本体は言語知識を持たず、解析や補完をすべて外部サーバーに委譲。どの言語でも同じ操作感。 |
| **2. 独自エンジン併用型** | IntelliJ, Eclipse, Visual Studio など | 主力言語（Java, C# 等）は自前エンジンで動かし、他言語・新フレームワーク対応に LSP を活用。 |
| **3. 専用 LSP 内蔵型** | Xcode など | 特定エコシステム（Swift 等）向けに専用サーバーを内蔵。自由な差し替えは想定外。 |

> **MindLS** は「1. LSP 全面依存型」のエディタであれば基本的にそのまま動きます。

---

<!-- _class: lead -->
# 2. ライブデモ

実際の VS Code 上で Mind を書いてみます

---

## ライブデモの内容

1. **補完（Completion）**
   - 日本語の単語・文脈に沿った補完候補
2. **誤りの赤線（Diagnostics）**
   - 誤った記述を即座に検出
3. **定義へのジャンプ（Go to Definition）**
   - 呼び出し元から定義元へ一瞬で移動
4. **リネーム（Rename）**
   - 日本語の活用を考慮したリネーム
5. **実コンパイラでの実行**

---

## ハイライト：活用形を考慮したリネーム

Mind は名前を正規化して扱うため、単純な文字列置換では壊れてしまいます。

* **「かごに入れる」 → 「買う」** にリネームしたとき：
  * 単純な置換：`りんごを かごに入れ` → `りんごを 買れ` ❌
  * **MindLS**：`りんごを かごに入れ` → `りんごを 買い` ✅

• かごに入れる（下一段活用・終止形） → かごに入れ（連用形）
• 買う（ワ行五段活用・終止形） → 買い（連用形）

---

<!-- _class: lead -->
# 3. 裏側：LSP と JSON-RPC の仕組み

---

## やりとりは「ただのテキスト（JSON-RPC）」

エディタとサーバーは **stdio** で、HTTP ヘッダー風の枠に入った JSON を投げ合っているだけです。

```http
Content-Length: 103\r\n
\r\n
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{...}}
```

⚬ Request（要求）： id あり（返事が必要）
⚬ Response（応答）： 同じ id をつけて結果を返す
⚬ Notification（通知）： id なし（言いっぱなし）

---

① 初期化（Request & Response）

起動時に「お互いに何ができるか（capabilities）」を伝え合う。

```
// エディタ → サーバー (Request)
{ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": { "capabilities": { ... } } }
```

```
// サーバー → エディタ (Response)
{
  "jsonrpc": "2.0",
  "id": 1,
  "result": {
    "capabilities": {
      "definitionProvider": true,
      "renameProvider": true,
      "completionProvider": { ... }
    }
  }
}
```

---

② ファイルを開いた・編集した（Notification）

返事を待たずに変更内容を通知（id がない）。

```
// エディタ → サーバー (Notification)
{
  "jsonrpc": "2.0",
  "method": "textDocument/didChange",
  "params": {
    "textDocument": { "uri": "file:///demo/demo.src", "version": 2 },
    "contentChanges": [{ "text": "..." }]
  }
}
```

---

③ 定義へ移動（Request & Response）

カーソル位置を送り、定義元の座標が返ってくる。

```
// エディタ → サーバー (Request)
{
  "jsonrpc": "2.0", "id": 2, "method": "textDocument/definition",
  "params": {
    "textDocument": { "uri": "file:///demo/demo.src" },
    "position": { "line": 10, "character": 4 }
  }
}
```
```
// サーバー → エディタ (Response)
{
  "jsonrpc": "2.0", "id": 2,
  "result": {
    "uri": "file:///demo/demo.src",
    "range": { "start": { "line": 3, "character": 0 }, "end": { "line": 3, "character": 5 } }
  }
}
```
---

④ エラーチェック（Notification）

診断だけはサーバーからエディタへの通知で赤い波線を引く。

```
// サーバー → エディタ (Notification)
{
  "jsonrpc": "2.0",
  "method": "textDocument/publishDiagnostics",
  "params": {
    "uri": "file:///demo/demo.src",
    "diagnostics": [
      {
        "range": { "start": { "line": 10, "character": 0 }, "end": { "line": 10, "character": 5 } },
        "severity": 1,
        "message": "未定義の単語です"
      }
    ]
  }
}
```

活用形リネームも、裏側では textDocument/rename への返事（WorkspaceEdit）で書き換え範囲と文字列を返しているだけです。

---

<!-- _class: lead -->

4. まとめ

---

まとめ

⚬ 現代の標準プロトコル（LSP）とつながることで、Mind の開発体験はアップデートされる

⚬ vscode-mind 以外はエディタから独立しているため、好きなエディタで Mind を書ける未来が広がっている

---

<!-- _class: lead -->

ご清聴ありがとうございました！

