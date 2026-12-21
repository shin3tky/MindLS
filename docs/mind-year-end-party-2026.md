---
marp: true
theme: gaia
_class: lead
paginate: true
size: 16:9
style: |
  :root {
    --bg: #0f172a;
    --bg-card: #1e293b;
    --text: #f1f5f9;
    --text-muted: #94a3b8;
    --accent: #38bdf8;
    --accent-2: #818cf8;
    --ok: #4ade80;
    --ng: #f87171;
  }

  section {
    background: #0f172a !important;
    color: #f1f5f9 !important;
    font-family: "Hiragino Sans", "Yu Gothic", "Meiryo", sans-serif;
    padding: 50px 64px;
    font-size: 26px;
    line-height: 1.5;
  }

  section.lead {
    display: flex;
    flex-direction: column;
    justify-content: center;
    text-align: center;
    background: linear-gradient(135deg, #0f172a 0%, #1e293b 60%, #172554 100%);
  }

  section.lead h1 {
    font-size: 2.1em;
    color: #ffffff;
    line-height: 1.3;
    margin-bottom: 0.4em;
  }

  section.lead p {
    color: var(--text-muted);
    font-size: 1.0em;
  }

  h2 {
    color: var(--accent);
    border-bottom: 2px solid #334155;
    padding-bottom: 10px;
    margin-bottom: 28px;
    font-size: 1.4em;
  }

  strong {
    color: #7dd3fc;
  }

  code {
    background-color: #334155;
    color: #e2e8f0;
    padding: 2px 6px;
    border-radius: 4px;
    font-size: 0.88em;
  }

  pre {
    background-color: #020617;
    border: 1px solid #334155;
    border-radius: 8px;
    padding: 16px 20px;
    font-size: 0.68em;
    line-height: 1.45;
  }

  pre code {
    background: transparent;
    padding: 0;
  }

  table {
    font-size: 0.78em;
    width: 100%;
    border-collapse: collapse;
    margin-top: 12px;
  }

  th {
    background-color: #1e293b;
    color: var(--accent);
    border: 1px solid #334155;
    padding: 10px 14px;
  }

  td {
    border: 1px solid #334155;
    padding: 10px 14px;
    background-color: #0f172a;
  }

  blockquote {
    border-left: 4px solid var(--accent-2);
    background-color: #1e293b;
    padding: 12px 20px;
    border-radius: 0 8px 8px 0;
    font-size: 0.88em;
    margin-top: 20px;
  }

  .cols {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 28px;
    align-items: start;
  }

  .card {
    background-color: var(--bg-card);
    border: 1px solid #334155;
    border-radius: 10px;
    padding: 18px 22px;
  }

  .card-ok {
    border-color: var(--ok);
  }

  .card-ng {
    border-color: var(--ng);
  }

  .layer {
    background-color: var(--bg-card);
    border: 1px solid #475569;
    border-radius: 8px;
    padding: 14px 18px;
    margin-bottom: 14px;
    text-align: center;
  }

  .layer-vscode {
    border-color: var(--accent);
    background-color: #172554;
  }

  .layer-label {
    font-size: 0.72em;
    color: var(--text-muted);
    margin-top: 4px;
  }

  .badge {
    display: inline-block;
    font-size: 0.65em;
    padding: 2px 8px;
    border-radius: 999px;
    background-color: var(--accent);
    color: #0f172a;
    font-weight: bold;
    vertical-align: middle;
    margin-left: 8px;
  }
---

<!-- _class: lead -->
# 日本語プログラミング言語 Mind の
# Language Server を作ってみた

**発表時間：15分** ｜ 2026年12月22日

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

## Language Server と LSP

* **Language Server（サーバー）**
  * 補完、エラー強調、定義ジャンプ、リネームなどの機能を提供
* **エディタ（クライアント）**
  * サーバーの機能を利用して画面に描画・操作を反映
* **LSP（Language Server Protocol）**
  * 両者の間を **JSON-RPC** でつなぐ共通規格
  * 通信経路：標準入出力（stdio）、TCP、UNIX ソケットなど

---

## 「VS Code 拡張」と言ってきたけれど…

じつは **VS Code 専用の機能を作っているわけではありません。**

* **VS Code は単なる「クライアント（見た目・操作担当）」**
* 裏側の「頭脳」をエディタから切り離しているため **いろんなエディタで使えます**
  * VS Code / JetBrains IDEs / Eclipse / Xcode / Neovim / Emacs / Zed / EmEditor / 秀丸エディタ / Cursor など

---

## MindLS のアーキテクチャ（3層構造）

<div class="cols">
<div>

エディタごとの操作はクライアント層で扱います。

* **`@mindls/core`**
  単語の正規化、字句解析、構文解析、シンボルテーブル、診断、リネーム、Semantic Tokens
* **`@mindls/language-server`**
  標準入出力（stdio）で通信する Language Server 本体
* **`vscode-mind` と `hidemaru-mind`**
  VS Code 拡張機能と秀丸用マクロ。秀丸でも定義プレビューと Hover を利用可能

</div>
<div>

<div class="layer">
  <strong>@mindls/core</strong>
  <div class="layer-label">解析・正規化・診断・リネーム</div>
</div>

<div class="layer">
  <strong>@mindls/language-server</strong>
  <div class="layer-label">stdio 通信（LSP / JSON-RPC）</div>
</div>

<div class="layer layer-vscode">
  <strong>vscode-mind / hidemaru-mind</strong> <span class="badge">クライアント</span>
  <div class="layer-label">VS Code 拡張機能 / 秀丸エディタ用マクロ</div>
</div>

</div>
</div>

---

## MindLS の単体起動

MindLS は標準入出力での単体起動をサポートしています。

```bash
node packages/mind-language-server/dist/cli.js --stdio
```

標準入出力で接続するクライアントプラグインを実装すると、
いろんなエディタで利用できます。

---

## 歴史と現在

* 昔から **Visual Studio の IntelliSense** は頭一つ抜けていた
* いろんな言語で同じ機構を使えるように、VS Code 開発時に
  **Microsoft が Red Hat、Codenvy らとともに LSP を提唱** (2016年6月)
* 現在ではエディタ界の事実上の標準に

---

## エディタごとの LSP 対応アプローチ（3パターン）

<style scoped>
  th:first-child, td:first-child {
    white-space: nowrap;
  }
</style>

| パターン | 代表的なエディタ | 特徴 |
| :--- | :--- | :--- |
| **1. LSP 全面依存型** | VS Code, Cursor, Neovim, Zed など | 本体は言語知識を持たず、解析や補完をすべて外部サーバーに委譲。どの言語でも同じ操作感。 |
| **2. 独自エンジン併用型** | IntelliJ, Eclipse, Visual Studio など | 主力言語（Java, C# 等）は自前エンジンで動かし、他言語・新フレームワーク対応に LSP を活用。 |
| **3. 専用 LSP 内蔵型** | Xcode など | 特定エコシステム（Swift, Objective C 等）向けに専用サーバーを内蔵。自由な差し替えは想定外。 |

> **MindLS** は「1. LSP 全面依存型」のエディタであれば基本的にそのまま動きます。

---

<!-- _class: lead -->
# 2. ライブデモ

実際の VS Code 上で Mind を書いてみます

---

## ライブデモの内容

1. **補完（Completion）** — 日本語の単語・文脈に沿った補完候補
2. **誤りの赤線（Diagnostics）** — 誤った記述を即座に検出
3. **定義へのジャンプ（Go to Definition）** — 呼び出し元から定義元へ一瞬で移動
4. **リネーム（Rename）** — 日本語の活用を考慮したリネーム ★
5. **実コンパイラでの実行** — リネーム後のコードがそのまま動く

---

## ハイライト：活用形を考慮したリネーム

Mind は名前を正規化して扱うため、**「かごに入れる」→「買う」** のような単純な文字列置換では壊れてしまいます。

<div class="cols">
<div class="card card-ng">

**単純な文字列置換 ❌**

`りんごを かごに入れ`
↓
`りんごを 買れ`（破綻）

</div>
<div class="card card-ok">

**MindLS ✅**

`りんごを かごに入れ`
↓
`りんごを 買い`（自然！）

</div>
</div>

* **かごに入れる**（ラ行下一段活用・終止形） → **かごに入れ**（連用形）
* **買う**（ワ行五段活用・終止形） → **買い**（連用形）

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

* **Request（要求）**：`id` あり（返事が必要）
* **Response（応答）**：同じ `id` をつけて結果を返す
* **Notification（通知）**：`id` なし（言いっぱなし）

---

## ① 初期化（Request & Response）

起動時に「お互いに何ができるか（capabilities）」を伝え合う。

```json
// エディタ → サーバー (Request)
{ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": { "capabilities": { ... } } }
```

```json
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

## ② ファイルを開いた・編集した（Notification）

返事を待たずに変更内容を通知（`id` がない）。

```json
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

## ③ 定義へ移動（Request & Response）

カーソル位置を送り、定義元の座標が返ってくる。

```json
// エディタ → サーバー (Request)
{
  "jsonrpc": "2.0", "id": 2, "method": "textDocument/definition",
  "params": {
    "textDocument": { "uri": "file:///demo/demo.src" },
    "position": { "line": 10, "character": 4 }
  }
}
```

```json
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

## ④ エラーチェック（Notification）

診断だけはサーバーからエディタへの通知で赤い波線を引く。

```json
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

> 活用形リネームも、裏側では `textDocument/rename` への返事（`WorkspaceEdit`）で書き換え範囲と文字列を返しているだけです。

---

<!-- _class: lead -->
# 4. まとめ

---

## まとめ

* **現代の標準プロトコル（LSP）** とつながることで、
  Mind の開発体験はアップデートされる
* **`vscode-mind` 以外はエディタから独立** しているため、
  好きなエディタで Mind を書ける未来が広がっている

---

<!-- _class: lead -->
# ご清聴ありがとうございました！
