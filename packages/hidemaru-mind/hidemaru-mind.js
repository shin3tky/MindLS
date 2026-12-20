// 秀丸の JScript インスタンスは、同じファイルでのマクロ再実行時にも保持される。
var mindLsp;
if (!mindLsp) {
    mindLsp = createMindLsp();
}
mindLsp.run();

function createMindLsp() {
    var editor = hidemaruGlobal;
    var diagnosticLayer = "hidemaru-mind-diagnostics";
    var highlightLayer = "hidemaru-mind-semantic";
    // ライト、ダークの順。診断の波線とは別のレイヤーで文字色を設定する。
    var tokenColors = {
        "function": ["#184C94", "#7FB4F3"],
        "variable": ["#7A3E15", "#F0B88A"],
        "property": ["#7A3E15", "#F0B88A"],
        "type": ["#086659", "#7DDAC5"],
        "keyword": ["#7C3392", "#D6A5F1"],
        "macro": ["#7C3392", "#D6A5F1"],
        "operator": ["#595366", "#C1B9D0"]
    };
    var libraryColor = ["#086659", "#7DDAC5"];
    var session;
    var pausedPath = "";
    var dialog = "";

    function run() {
        var event = editor.event();
        var saved = event === 3 && editor.geteventparam(0) === 1;
        if (event !== 0 && event !== 1 && !saved) return;
        var path = hidemaru.getFileFullPath();
        if (!path || !/\.(src|mnd)$/i.test(path)) {
            if (event === 0) editor.message("保存済みの Mind ファイル (.src / .mnd) を開いてください。");
            return;
        }
        if (!saved) pausedPath = "";
        if (saved && path === pausedPath) return;
        if (session && session.path !== path) {
            dispose(session, true);
        }
        if (!session) {
            start(path, saved);
        } else if (saved) {
            if (!session.stopping) {
                session.savePending = true;
                if (session.ready) sync(session);
            }
        } else if (event === 0) {
            showMenu(session);
        }
    }

    function showMenu(current) {
        if (!current.ready || current.stopping) {
            editor.message(current.stopping ? "Mind サーバーを停止しています。" : "Mind サーバーを起動しています。");
            return;
        }
        var choice = editor.menuarray(["定義へジャンプ(&D)", "診断一覧(&I)", "Mind サーバーを停止(&S)"]);
        if (choice === 1) {
            definition(current);
        } else if (choice === 2) {
            showDiagnostics(current);
        } else if (choice === 3) {
            pausedPath = current.path;
            stop(current);
        }
    }

    function start(path, saved) {
        var directory = hidemaru.getVar("$mindls_dir");
        var node = hidemaru.getVar("$mindls_node") || "node.exe";
        var script = hidemaru.getVar("$mindls_script") || directory + "\\..\\mind-language-server\\dist\\cli.js";
        var root = hidemaru.getVar("$mindls_root") || path.slice(0, path.lastIndexOf("\\") + 1);
        var uri = fileUri(path);
        var rootUri = fileUri(root);
        if (!uri || !rootUri || /["\r\n]/.test(node + script)) {
            editor.message("Mind サーバーのパス設定を確認してください。");
            return;
        }
        var current = {
            path: path, uri: uri, version: 0, updateCount: -1, nextId: 1, pending: {},
            diagnostics: [], diagnosticVersion: 0, savePending: saved, stderr: "",
            dark: editor.darkmode() & 1
        };
        session = current;
        current.timer = hidemaru.setTimeout(function () {
            if (session !== current || hidemaru.getFileFullPath() !== path) {
                dispose(current, true);
                return;
            }
            try {
                var child = hidemaru.runProcess('"' + node + '" "' + script + '" --stdio', root, "stdio", "utf8");
                if (!child || !child.processID) {
                    throw new Error("node.exe を起動できません。");
                }
                current.child = child;
                child.onClose(function () {
                    if (session !== current) return;
                    if (current.stopping) {
                        dispose(current, false);
                    } else {
                        fail(current, "Mind サーバーが終了しました (終了コード " + child.exitCode + ")。");
                    }
                });
                child.stdErr.onReadLine(function (line) {
                    if (line) current.stderr = (current.stderr + "\r\n" + line).slice(-1200);
                });
                readHeader(current);
                current.deadline = hidemaru.setTimeout(function () {
                    fail(current, "Mind サーバーの初期化がタイムアウトしました。");
                }, 8000);
                request(current, "initialize", {
                    processId: hidemaru.getCurrentProcessInfo().processID,
                    clientInfo: { name: "hidemaru-mind" },
                    rootUri: rootUri,
                    capabilities: {
                        general: { positionEncodings: ["utf-16"] },
                        textDocument: {
                            synchronization: { didSave: true },
                            publishDiagnostics: { versionSupport: true },
                            semanticTokens: {
                                requests: { full: true },
                                tokenTypes: ["function", "variable", "property", "type", "keyword", "macro", "operator"],
                                tokenModifiers: ["declaration", "definition", "readonly", "defaultLibrary", "static"],
                                formats: ["relative"]
                            }
                        }
                    },
                    initializationOptions: { compilerAllowed: false }
                }, function (result, error) {
                    if (error || !result || !result.capabilities.definitionProvider) {
                        fail(current, "Mind サーバーの初期化に失敗しました。" + (error ? "\r\n" + error.message : ""));
                        return;
                    }
                    hidemaru.clearTimeout(current.deadline);
                    notify(current, "initialized", {});
                    current.ready = true;
                    current.sendsSave = !!(result.capabilities.textDocumentSync && result.capabilities.textDocumentSync.save);
                    var semantic = result.capabilities.semanticTokensProvider;
                    if (semantic && semantic.full) {
                        current.legend = semantic.legend;
                        current.libraryBit = modifierBit(semantic.legend, "defaultLibrary");
                    }
                    watch(current);
                });
            } catch (error) {
                fail(current, "Mind サーバーの起動に失敗しました。\r\n" + error.message);
            }
        }, 50);
    }

    function watch(current) {
        if (session !== current || current.stopping) return;
        if (hidemaru.getFileFullPath() !== current.path) {
            stop(current);
            return;
        }
        sync(current);
        current.timer = hidemaru.setTimeout(function () { watch(current); }, 300);
    }

    function sync(current) {
        var count = hidemaru.getUpdateCount();
        if (count !== current.updateCount) {
            var text = hidemaru.getTotalText();
            if (typeof text !== "string") return false;
            current.updateCount = count;
            current.version++;
            clearDiagnostics(current);
            if (current.version === 1) {
                notify(current, "textDocument/didOpen", {
                    textDocument: { uri: current.uri, version: current.version, languageId: "mind", text: text }
                });
            } else {
                // MindLS の TextDocuments は増分同期でも範囲なしの全文変更を受け取れる。
                notify(current, "textDocument/didChange", {
                    textDocument: { uri: current.uri, version: current.version },
                    contentChanges: [{ text: text }]
                });
            }
            requestHighlight(current);
        }
        if (current.savePending) {
            current.savePending = false;
            if (current.sendsSave) {
                notify(current, "textDocument/didSave", { textDocument: { uri: current.uri } });
            }
        }
        return true;
    }

    function isCurrent(current) {
        return session === current && current.ready && !current.stopping &&
            hidemaru.getFileFullPath() === current.path && hidemaru.getUpdateCount() === current.updateCount;
    }

    function clearDiagnostics(current) {
        current.diagnostics = [];
        current.diagnosticVersion = 0;
        colormarker({ layer: diagnosticLayer, clear: 1 });
    }

    function publishDiagnostics(current, params) {
        if (!isCurrent(current) || params.uri !== current.uri || params.version !== current.version) return;
        current.diagnostics = params.diagnostics;
        current.diagnosticVersion = params.version;
        var items = [];
        for (var i = 0; i < params.diagnostics.length; i++) {
            var item = params.diagnostics[i];
            var start = item.range.start;
            var end = item.range.end;
            items.push({
                line1: start.line + 1, col1: start.character,
                line2: end.line + 1, col2: end.character,
                wave: item.severity === 1 ? "#E64646" : "#987000"
            });
        }
        colormarker({
            layer: diagnosticLayer, unit: "wcs", kind: "erase", clear: 1,
            items: items
        });
    }

    function modifierBit(legend, name) {
        for (var i = 0; i < legend.tokenModifiers.length; i++) {
            if (legend.tokenModifiers[i] === name) return 1 << i;
        }
        return 0;
    }

    function requestHighlight(current) {
        if (!current.legend || current.highlightPending) return;
        current.highlightPending = true;
        var version = current.version;
        request(current, "textDocument/semanticTokens/full", {
            textDocument: { uri: current.uri }
        }, function (result, error) {
            current.highlightPending = false;
            if (!isCurrent(current)) return;
            if (version !== current.version) {
                requestHighlight(current);
            } else if (!error && result) {
                showHighlight(current, result.data);
            }
        });
    }

    function showHighlight(current, data) {
        var items = [];
        var line = 1;
        var col = 0;
        for (var i = 0; i + 4 < data.length; i += 5) {
            // LSP は、改行をまたぐと桁だけを行頭基準に戻す。
            if (data[i] !== 0) {
                line += data[i];
                col = 0;
            }
            col += data[i + 1];
            var type = current.legend.tokenTypes[data[i + 3]];
            var colors = (data[i + 4] & current.libraryBit) ? libraryColor : tokenColors[type];
            if (colors) {
                items.push({
                    line1: line, col1: col, line2: line, col2: col + data[i + 2],
                    text: colors[current.dark]
                });
            }
        }
        colormarker({ layer: highlightLayer, unit: "wcs", kind: "erase", clear: 1, items: items });
    }

    function showDiagnostics(current) {
        if (!isCurrent(current) || current.diagnosticVersion !== current.version) {
            editor.message("診断を更新しています。");
            return;
        }
        var lines = [];
        for (var i = 0; i < current.diagnostics.length && i < 20; i++) {
            var diagnostic = current.diagnostics[i];
            lines.push((diagnostic.range.start.line + 1) + " 行: " + diagnostic.message);
        }
        if (current.diagnostics.length > lines.length) {
            lines.push("ほか " + (current.diagnostics.length - lines.length) + " 件");
        }
        editor.message(lines.length ? lines.join("\r\n") : "診断はありません。");
    }

    function definition(current) {
        if (!sync(current)) return;
        var origin = { line: editor.lineno() - 1, character: editor.column_wcs() };
        var version = current.version;
        current.jump = null;
        current.definitionId = request(current, "textDocument/definition", {
            textDocument: { uri: current.uri }, position: origin
        }, function (result, error, id) {
            if (!isCurrent(current) || current.version !== version || current.definitionId !== id) return;
            var location = result && (result.uri ? result : result[0]);
            current.jump = { version: version, origin: origin, location: location, error: error };
            post("applyJump");
        });
    }

    function applyJump() {
        if (!session || !session.jump) return;
        var jump = session.jump;
        session.jump = null;
        if (!isCurrent(session) || jump.version !== session.version ||
            editor.lineno() - 1 !== jump.origin.line || editor.column_wcs() !== jump.origin.character) return;
        if (jump.error || !jump.location || jump.location.uri !== session.uri) {
            editor.message(jump.error ? jump.error.message : "このファイル内に定義が見つかりませんでした。");
            return;
        }
        var target = jump.location.range.start;
        editor.savebacktagjump();
        editor.moveto_wcs(target.character, target.line + 1);
    }

    function send(current, message) {
        message.jsonrpc = "2.0";
        var body = JSON.stringify(message);
        var input = current.child.stdIn;
        input.write("Content-Length: " + input.writeSimulation(body) + "\r\n\r\n" + body);
    }

    function notify(current, method, params) {
        send(current, { method: method, params: params });
    }

    function request(current, method, params, callback) {
        var id = current.nextId++;
        current.pending[id] = callback;
        send(current, { id: id, method: method, params: params });
        return id;
    }

    function readHeader(current) {
        current.child.stdOut.onReadSeparated(function (header) {
            if (session !== current || !header) return;
            var match = /^Content-Length:[ \t]*(\d+)[ \t]*\r?$/im.exec(header);
            if (!match || Number(match[1]) < 1) {
                fail(current, "Mind サーバーから不正な LSP ヘッダーを受信しました。");
                return;
            }
            current.child.stdOut.onReadSeparated(function (body) {
                if (session !== current || !body) return;
                try {
                    readHeader(current);
                    receive(current, JSON.parse(body));
                } catch (error) {
                    fail(current, "Mind サーバーとの通信に失敗しました。\r\n" + error.message);
                }
            }, Number(match[1]));
        }, 0);
    }

    function receive(current, message) {
        if (typeof message.method === "string") {
            if (typeof message.id !== "undefined") {
                send(current, { id: message.id, error: { code: -32601, message: "Method not found" } });
            } else if (message.method === "textDocument/publishDiagnostics") {
                publishDiagnostics(current, message.params);
            }
        } else if (typeof message.id === "number" && current.pending[message.id]) {
            var callback = current.pending[message.id];
            delete current.pending[message.id];
            callback(message.result, message.error, message.id);
        }
    }

    function stop(current) {
        current.stopping = true;
        hidemaru.clearTimeout(current.timer);
        clearDiagnostics(current);
        colormarker({ layer: highlightLayer, clear: 1 });
        if (current.version > 0) {
            notify(current, "textDocument/didClose", { textDocument: { uri: current.uri } });
        }
        current.deadline = hidemaru.setTimeout(function () { dispose(current, true); }, 3000);
        request(current, "shutdown", null, function () { notify(current, "exit", null); });
    }

    function dispose(current, terminate) {
        if (session !== current) return;
        session = null;
        hidemaru.clearTimeout(current.timer);
        hidemaru.clearTimeout(current.deadline);
        clearDiagnostics(current);
        colormarker({ layer: highlightLayer, clear: 1 });
        if (terminate && current.child && current.child.status === 0) current.child.kill();
    }

    function fail(current, reason) {
        if (session !== current) return;
        dispose(current, true);
        if (hidemaru.getFileFullPath() === current.path) {
            dialog = reason + current.stderr;
            post("showError");
        }
    }

    function post(method) {
        hidemaru.postExecMacroMemory('jsmode @"JScript\\hidemaru_mind"; js { mindLsp.' + method + '(); }');
    }

    function fileUri(path) {
        var parts = path.replace(/\\/g, "/").split("/");
        var prefix;
        var start;
        if (/^[a-z]:$/i.test(parts[0]) && parts.length > 1) {
            prefix = "file:///";
            start = 1;
        } else if (!parts[0] && !parts[1] && parts[2] && parts[3]) {
            prefix = "file://";
            start = 2;
        } else {
            return null;
        }
        for (var i = start; i < parts.length; i++) {
            parts[i] = encodeURIComponent(parts[i]);
        }
        return prefix + parts.join("/").slice(start === 2 ? 2 : 0);
    }

    return {
        run: run, applyJump: applyJump,
        showError: function () { editor.message(dialog); }
    };
}
