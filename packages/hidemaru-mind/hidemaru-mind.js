// 秀丸の JScript インスタンスは、同じファイルでのマクロ再実行時にも保持される。
var mindLsp;
if (!mindLsp) {
    mindLsp = createMindLsp();
}
var mindLspAction = hidemaru.getVar("$mindls_action");
if (mindLspAction === "run-saved") {
    mindLsp.runSaved();
} else if (mindLspAction === "resume-input") {
    mindLsp.resumeMissingInput();
} else {
    mindLsp.run(mindLspAction);
}

function createMindLsp() {
    var editor = hidemaruGlobal;
    var diagnosticLayer = "hidemaru-mind-diagnostics";
    var highlightLayer = "hidemaru-mind-semantic";
    var compilerSource = "mind (コンパイラ)";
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
    var pendingInputMenu;
    var mouseHoverEscapeCallback;
    var snippetTabCallback;
    var snippetEscapeCallback;

    function run(action) {
        var event = editor.event();
        var saved = event === 3 && editor.geteventparam(0) === 1;
        if (event !== 0 && event !== 1 && !saved) return;
        var directAction = null;
        if (event === 0) {
            if (action === "definition") directAction = definition;
            if (action === "rename") directAction = rename;
            if (action === "preview-definition") directAction = previewDefinition;
            if (action === "complete") directAction = complete;
            if (action === "diagnostics") directAction = showDiagnostics;
            if (action === "references") directAction = references;
            if (action === "outline") directAction = outline;
        }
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
        if (session && event === 0) finishSnippet(session);
        if (!session) {
            start(path, saved);
        } else if (saved) {
            syncSaved(path);
        } else if (event === 0 && !directAction) {
            showMenu(session);
        }
        if (directAction && session) directAction(session);
    }

    function showMenu(current) {
        if (!current.ready || current.stopping) {
            editor.message(current.stopping ? "Mind サーバーを停止しています。" : "Mind サーバーを起動しています。");
            return;
        }
        var labels = ["定義へジャンプ(&D)"];
        var actions = [definition];
        if (current.supportsHover) {
            labels.push("定義をプレビュー(&P)");
            actions.push(previewDefinition);
        }
        if (current.supportsCompletion) {
            labels.push("補完候補(&C)");
            actions.push(complete);
        }
        if (current.supportsReferences) {
            labels.push("参照を検索(&F)");
            actions.push(references);
        }
        if (current.supportsOutline) {
            labels.push("アウトライン(&A)");
            actions.push(outline);
        }
        if (current.preparesRename) {
            labels.push("名前の変更・置換(&R)");
            actions.push(rename);
        }
        if (/\.src$/i.test(current.path)) {
            labels.push("Mind 9 でビルドして実行(&B)", "Mind 9 でビルドして実行（保存済み設定）(&E)",
                "Mind 9 の実行設定を編集(&O)");
            actions.push(function () { buildAndRun(current.path, false); }, runSaved,
                function () { editRunOptions(current.path); });
        }
        labels.push("診断一覧(&I)", "Mind サーバーを停止(&S)");
        actions.push(showDiagnostics, function () {
            pausedPath = current.path;
            stop(current);
        });
        var action = actions[editor.menuarray(labels) - 1];
        if (action) action(current);
    }

    function runSaved() {
        var path = hidemaru.getFileFullPath();
        if (!path || !/\.src$/i.test(path)) {
            editor.message("保存済みの Mind ソース (.src) を開いてください。");
            return;
        }
        buildAndRun(path, true);
    }

    function getWindowsRunnerCommand() {
        var directory = hidemaru.getVar("$mindls_dir");
        var runner = directory + "\\windows-run.cjs";
        if (!editor.existfile(runner)) runner = directory + "\\..\\mind-compiler\\dist\\windows-run.js";
        if (!editor.existfile(runner)) {
            editor.message("Mind 9 の実行ランナーが見つかりません。配布用 ZIP をすべて展開してください。");
            return "";
        }
        var node = hidemaru.getVar("$mindls_node") || "node.exe";
        if (/["\r\n]/.test(node)) {
            editor.message("[server] node のパス設定を確認してください。");
            return "";
        }
        return quoteWindowsArgument(node) + " " + quoteWindowsArgument(runner);
    }

    function buildAndRun(path, useSavedOptions, resumedInputMenu) {
        pendingInputMenu = null;
        var command = getWindowsRunnerCommand();
        if (!command) return;
        var savedOptions = loadRunOptions(path, useSavedOptions);
        var options = savedOptions;
        if (!useSavedOptions) {
            options = resumedInputMenu ? { arguments: resumedInputMenu.runArguments, inputFile: "" } :
                promptRunOptions(savedOptions || { arguments: [], inputFile: "" }, path, true);
        }
        if (!options) return;
        var mode = useSavedOptions ? "--file" : "--remember-file";
        var saveInputChange = false;
        var sourceSaveConfirmed = false;
        if (resumedInputMenu || options.inputFile) {
            var missingPath = resumedInputMenu ? resumedInputMenu.path : findMissingInputPath(command, path, options.inputFile);
            if (missingPath === "" && editor.updated()) {
                if (!confirmSourceSave()) return;
                sourceSaveConfirmed = true;
                missingPath = findMissingInputPath(command, path, options.inputFile);
            }
            if (missingPath === null) {
                editor.message(useSavedOptions ? "保存済みの標準入力ファイルを確認できませんでした。" :
                    "指定した標準入力ファイルを確認できませんでした。");
                return;
            }
            if (missingPath) {
                var inputMenu = resumedInputMenu || {
                    path: missingPath,
                    checkedPath: !useSavedOptions || sourceSaveConfirmed ? missingPath : undefined,
                    isSelection: !useSavedOptions,
                    runArguments: useSavedOptions ? null : options.arguments
                };
                var missingInput = promptMissingInput(command, path, savedOptions ? savedOptions.inputFile : "", inputMenu);
                if (!missingInput) return;
                options.inputFile = missingInput.inputFile;
                if (missingInput.useSavedArguments && savedOptions) options.arguments = savedOptions.arguments;
                saveInputChange = missingInput.saveOptions;
                sourceSaveConfirmed = missingInput.sourceSaveConfirmed;
                mode = "--file";
            }
        }
        if (editor.updated()) {
            if (!sourceSaveConfirmed && !confirmSourceSave()) return;
            if (!editor.save() || editor.updated() || hidemaru.getFileFullPath() !== path) return;
            // マクロ内の保存では自動起動マクロが呼ばれない。
            syncSaved(path);
        }
        if (saveInputChange && runWindowsRunner(command, "--save-options", [path], options) !== 0) return;
        var library = hidemaru.getVar("$mindls_compiler_library") || "file";
        var home = hidemaru.getVar("$mindls_compiler_home");
        runWindowsRunner(command, mode, [path, library, home], options);
    }

    function confirmSourceSave() {
        return editor.question("編集中のファイルを保存してから Mind 9 でビルドして実行しますか？");
    }

    function findMissingInputPath(command, source, inputFile) {
        try {
            return withTemporaryFile(function (output) {
                var status = runWindowsRunner(command, "--check-input-file", [source, inputFile, output]);
                if (status === 0) return "";
                if (status === 2) return hidemaru.loadTextFile(output) || null;
                return null;
            });
        } catch (error) {
            return null;
        }
    }

    function promptMissingInput(command, source, savedInputFile, inputMenu) {
        var labels = {
            runWithoutInput: "今回だけ標準入力なしで実行(&N)",
            clearInputAndRun: "標準入力の指定を消去して実行(&D)",
            copyPath: "見つからなかったファイルのパスをコピー(&P)",
            openFolder: "エクスプローラーでフォルダーを開く(&E)",
            cancel: "実行をキャンセル(&C)",
            saveRestoredAndRun: "復元したファイルを保存して実行(&S)",
            runRestoredOnce: "復元したファイルで今回だけ実行(&T)"
        };
        var missingPath = inputMenu.path;
        var selectedInputPath = inputMenu.isSelection ? missingPath : "";
        var checkedPath = inputMenu.checkedPath;
        var inputToRecheck = selectedInputPath || savedInputFile;
        if (inputMenu.recheckOnOpen && inputToRecheck) checkedPath = findMissingInputPath(command, source, inputToRecheck);
        var choice;
        while (true) {
            missingPath = selectedInputPath || checkedPath || missingPath;
            labels.browse = "標準入力ファイルを選び直す(&F)\t" + missingPath.replace(/&/g, "&&");
            labels.recheckSavedAndRun = "保存済みのファイルを再確認して実行(&R)";
            if (selectedInputPath) {
                if (checkedPath === "") labels.browse += "（元の場所に戻っています）";
                else if (checkedPath) labels.browse += "（まだ見つかりません）";
            } else if (checkedPath === "") labels.recheckSavedAndRun += "\t元の場所に戻っています";
            else if (checkedPath) labels.recheckSavedAndRun += "\tまだ見つかりません";
            // 秀丸は先頭項目を初期選択にする。
            // ファイル選択からメニューに戻ったときは、Enter で選び直せるようにする。
            var preferRecheck = checkedPath === "" && !selectedInputPath && choice !== "browse";
            var order = ["browse", "runWithoutInput"];
            if (savedInputFile) order.push("clearInputAndRun");
            order.push("copyPath", "openFolder");
            if (savedInputFile) {
                if (preferRecheck) order.unshift("recheckSavedAndRun");
                else order.push("recheckSavedAndRun");
            }
            order.push("cancel");
            if (selectedInputPath && checkedPath === "") order.splice(1, 0, "saveRestoredAndRun", "runRestoredOnce");
            var menuLabels = [];
            for (var i = 0; i < order.length; i++) menuLabels.push(labels[order[i]]);
            choice = order[editor.menuarray(menuLabels) - 1];
            if (choice === "copyPath") {
                editor.setclipboard(missingPath);
                if (!editor.result()) editor.message("標準入力ファイルのパスをクリップボードにコピーできませんでした。");
                continue;
            }
            if (choice === "openFolder") {
                if (openInputFolder(source, missingPath)) {
                    deferMissingInputMenu({
                        source: source, path: missingPath, isSelection: !!selectedInputPath,
                        recheckOnOpen: true, runArguments: inputMenu.runArguments
                    });
                }
                return null;
            }
            if (choice === "runWithoutInput" || choice === "clearInputAndRun") {
                var clearInput = choice === "clearInputAndRun";
                return { inputFile: "", saveOptions: clearInput, useSavedArguments: clearInput };
            }
            if (!choice || choice === "cancel") return null;

            var isNewInput = choice === "browse";
            var isSavedInput = choice === "recheckSavedAndRun";
            if (isNewInput) {
                var browseNearestFolder = !!(inputMenu.runArguments && selectedInputPath);
                inputToRecheck = selectInputFile(source, missingPath, browseNearestFolder);
                if (inputToRecheck === null) {
                    inputToRecheck = selectedInputPath || savedInputFile;
                    checkedPath = inputToRecheck ? findMissingInputPath(command, source, inputToRecheck) : null;
                    continue;
                }
            } else if (isSavedInput) {
                selectedInputPath = "";
                inputToRecheck = savedInputFile;
            } else {
                inputToRecheck = selectedInputPath;
            }
            checkedPath = inputToRecheck ? findMissingInputPath(command, source, inputToRecheck) : null;
            var sourceSaveConfirmed = false;
            if (checkedPath === "" && editor.updated()) {
                if (!confirmSourceSave()) return null;
                sourceSaveConfirmed = true;
                checkedPath = findMissingInputPath(command, source, inputToRecheck);
            }
            if (checkedPath === "") {
                var saveRestored = choice === "saveRestoredAndRun";
                var inputToRun = saveRestored ? inputPathForSettings(source, inputToRecheck) : inputToRecheck;
                return {
                    inputFile: inputToRun,
                    saveOptions: isNewInput || saveRestored,
                    useSavedArguments: isSavedInput,
                    sourceSaveConfirmed: sourceSaveConfirmed
                };
            }
            if (checkedPath && isNewInput) selectedInputPath = checkedPath;
            if (checkedPath === null) {
                var inputDescription = isNewInput ? "選択した" : isSavedInput ? "保存済みの" : "復元した";
                editor.message(inputDescription + "標準入力ファイルを確認できませんでした。");
            }
        }
    }

    function getFilePickerCommand() {
        var picker = hidemaru.getVar("$mindls_dir") + "\\file-picker.cjs";
        var node = hidemaru.getVar("$mindls_node") || "node.exe";
        if (!editor.existfile(picker) || /["\r\n]/.test(node)) return "";
        return quoteWindowsArgument(node) + " --experimental-ffi " + quoteWindowsArgument(picker);
    }

    function deferMissingInputMenu(request) {
        var directory = hidemaru.getVar("$mindls_dir");
        var picker = getFilePickerCommand();
        if (!picker) return;
        var command = picker + " --wait-for-editor " + String(hidemaru.getCurrentWindowHandle());
        var child = hidemaru.runProcess(command, directory, "stdio", "utf8");
        if (!child || !child.processID) return;
        pendingInputMenu = request;
        // Explorer が前面にある間はメニューを出さず、元の秀丸に戻ってからマクロを再開する。
        child.onClose(function () {
            if (pendingInputMenu !== request) return;
            if (child.exitCode === 0 && hidemaru.getFileFullPath() === request.source) {
                hidemaru.postExecMacroFile(directory + "\\hidemaru-mind.mac", "resume-input");
            } else {
                pendingInputMenu = null;
            }
        });
    }

    function resumeMissingInput() {
        var request = pendingInputMenu;
        if (!request || hidemaru.getFileFullPath() !== request.source) return;
        buildAndRun(request.source, !request.runArguments, request);
    }

    function openInputFolder(source, missingPath) {
        var sourceFolder = source.slice(0, source.lastIndexOf("\\") + 1);
        var folder = inputBrowseDefaults(sourceFolder, missingPath).folder;
        try {
            var shell = hidemaru.createObject("Shell.Application");
            shell.Explore(folder);
            return true;
        } catch (error) {
            editor.message("エクスプローラーでフォルダーを開けませんでした。\r\n" + folder);
            return false;
        }
    }

    function editRunOptions(path) {
        var command = getWindowsRunnerCommand();
        if (!command) return;
        var previous = loadRunOptions(path, false) || { arguments: [], inputFile: "" };
        var options = promptRunOptions(previous, path, false);
        if (options) runWindowsRunner(command, "--save-options", [path], options);
    }

    function runWindowsRunner(command, mode, parameters, options) {
        var args = options ? parameters.concat([options.inputFile], options.arguments) : parameters;
        command += " " + mode;
        for (var i = 0; i < args.length; i++) command += " " + quoteWindowsArgument(args[i]);
        // 入力ファイルの確認と設定の保存は結果を待つ。UTF-8 で出力し、% 展開は無効にする。
        var saveOnly = mode === "--save-options";
        var checkOnly = mode === "--check-input-file";
        editor.runex(command, saveOnly || checkOnly ? 1 : 0, 0, "", checkOnly ? 0 : 8, "", checkOnly ? 8 : 1,
            "", 1, "", 2, 0, 6, 1);
        if (saveOnly || checkOnly) {
            if (editor.result()) return editor.getresultex(9);
            if (saveOnly) editor.message("実行設定を保存するランナーを起動できませんでした。");
            return -1;
        }
    }

    function promptRunOptions(previous, source, returnToMenuOnInputCancel) {
        var argumentsText = editor.input(
            'コマンドライン引数を入力してください。空欄は引数なしです。\r\n例  ["日本語 引数", "2"]',
            previous.arguments.length ? JSON.stringify(previous.arguments) : ""
        );
        if (!editor.result()) return null;
        var args = parseRunArguments(argumentsText);
        if (!args) {
            editor.message('引数は ["引数1", "引数2"] のように文字列の配列で入力してください。NUL 文字は使えません。');
            return null;
        }
        var inputFile = promptInputFile(previous.inputFile, source, returnToMenuOnInputCancel);
        return inputFile === null ? null : { arguments: args, inputFile: inputFile };
    }

    function promptInputFile(previous, source, returnToMenuOnInputCancel) {
        var browseLabel = "標準入力ファイルを選択(&F)";
        var pathLabel = "標準入力ファイルのパスを確認・入力(&P)";
        var draftPath = previous;
        var hasPathDraft = false;
        while (true) {
            // 秀丸では先頭が初期選択。ファイル選択をキャンセルしても下書きに戻れるようにする。
            var labels = hasPathDraft ? [pathLabel, browseLabel] : [browseLabel, pathLabel];
            var choice = labels[editor.menuarray(labels) - 1];
            if (!choice) return null;
            var inputFile;
            if (choice === browseLabel) {
                inputFile = selectInputFile(source, draftPath, hasPathDraft);
            } else {
                var pathInput = promptInputPath(draftPath, returnToMenuOnInputCancel);
                draftPath = pathInput.text;
                hasPathDraft = true;
                inputFile = null;
                if (pathInput.accepted) {
                    inputFile = returnToMenuOnInputCancel ? acceptRunInputPath(source, draftPath) : draftPath;
                }
            }
            if (inputFile !== null || !returnToMenuOnInputCancel) return inputFile;
        }
    }

    function acceptRunInputPath(source, inputFile) {
        var sourceFolder = source.slice(0, source.lastIndexOf("\\") + 1);
        var defaults;
        if (/[\\/]$/.test(inputFile)) {
            // 末尾の区切り文字でフォルダーを指定した場合は、存在する親までたどる。
            defaults = inputBrowseDefaults(sourceFolder, inputFile, true);
        } else {
            var path = resolveInputBrowsePath(sourceFolder, inputFile);
            if (!path) return inputFile;
            try {
                var files = hidemaru.createObject("Scripting.FileSystemObject");
                defaults = existingFolderDefaults(files, path);
            } catch (error) {
                return inputFile;
            }
        }
        if (!defaults) return inputFile;
        var selected = browseInputFile(defaults);
        return selected ? inputPathForSettings(source, selected) : null;
    }

    function promptInputPath(previous, keepDraft) {
        var picker = keepDraft && getFilePickerCommand();
        if (!picker) {
            var text = editor.input(
                "標準入力に使う UTF-8 ファイルのパスを入力してください。空欄は入力なしです。\r\n相対パスは .src のフォルダーが基準です。",
                previous
            );
            return editor.result() ? { accepted: true, text: text } : { accepted: false, text: previous };
        }

        try {
            return withTemporaryFile(function (output) {
                var status = runInputDialog(picker, ["--input-path", String(hidemaru.getCurrentWindowHandle()), previous, output]);
                if (status !== 0 && status !== 1) throw new Error("ダイアログの終了コード: " + status);
                var text = hidemaru.loadTextFile(output);
                if (typeof text !== "string") throw new Error("入力内容を読み込めませんでした。");
                return { accepted: status === 0, text: text };
            });
        } catch (error) {
            editor.message("標準入力ファイルのパスを取得できませんでした。\r\n" + error.message);
            return { accepted: false, text: previous };
        }
    }

    function selectInputFile(source, previous, browseNearestFolder) {
        var folder = source.slice(0, source.lastIndexOf("\\") + 1);
        var selected = browseInputFile(inputBrowseDefaults(folder, previous, browseNearestFolder));
        return selected ? inputPathForSettings(source, selected) : null;
    }

    function inputPathForSettings(source, selected) {
        var folder = source.slice(0, source.lastIndexOf("\\") + 1);
        // 末尾の区切りも比較し、同じ名前で始まる別のフォルダーを除く。
        var prefix = selected.slice(0, folder.length);
        return prefix.toLowerCase() === folder.toLowerCase() ? selected.slice(folder.length) : selected;
    }

    function browseInputFile(defaults) {
        var picker = getFilePickerCommand();
        if (!picker) {
            // ソースから直接実行した場合も、標準のダイアログでファイルを選べるようにする。
            return editor.browsefile(defaults.folder, "*.*");
        }

        try {
            return withTemporaryFile(function (output) {
                var status = runInputDialog(picker, [String(hidemaru.getCurrentWindowHandle()), defaults.folder, defaults.fileName, output]);
                if (status === 1) return null;
                if (status === 0) {
                    var selected = hidemaru.loadTextFile(output);
                    if (selected) return selected;
                }
                editor.message("ファイル選択ダイアログの結果を受け取れませんでした。");
                return null;
            });
        } catch (error) {
            editor.message("標準入力ファイルを選択できませんでした。\r\n" + error.message);
            return null;
        }
    }

    function runInputDialog(command, parameters) {
        for (var i = 0; i < parameters.length; i++) command += " " + quoteWindowsArgument(parameters[i]);
        // 入力欄の %f などを展開せず、ダイアログが閉じるまで待つ。
        editor.runex(command, 1, 0, "", 0, "", 0, "", 0, "", 1, 0, 6, 1);
        return editor.result() ? editor.getresultex(9) : -1;
    }

    function withTemporaryFile(action) {
        var files = hidemaru.createObject("Scripting.FileSystemObject");
        var path = files.BuildPath(files.GetSpecialFolder(2).Path, files.GetTempName());
        var temp = files.CreateTextFile(path, false);
        try {
            temp.Close();
            return action(path);
        } finally {
            files.DeleteFile(path);
        }
    }

    function inputBrowseDefaults(sourceFolder, inputFile, browseNearestFolder) {
        var fallback = { folder: sourceFolder, fileName: "" };
        var path = resolveInputBrowsePath(sourceFolder, inputFile);
        if (!path) return fallback;
        var nameStart = path.lastIndexOf("\\") + 1;
        var folder = path.slice(0, nameStart);
        var defaults = { folder: folder, fileName: path.slice(nameStart) };
        if (browseNearestFolder) return nearestInputBrowseDefaults(defaults, fallback);
        if (folder.toLowerCase() === sourceFolder.toLowerCase()) return defaults;
        var attributes = editor.existfile(folder.replace(/([^:])\\$/, "$1"), 1);
        if (attributes > 0 && (attributes & 0x10)) return defaults;
        // ドライブや共有のルートは、フォルダーの属性を取得できないことがある。
        return editor.existfile(folder + "*") ? defaults : fallback;
    }

    function resolveInputBrowsePath(sourceFolder, inputFile) {
        if (!inputFile) return "";
        var path = inputFile.replace(/\//g, "\\");
        if (/^\\(?!\\)/.test(path)) {
            var volume = /^(?:[a-z]:|\\\\[^\\]+\\[^\\]+)/i.exec(sourceFolder);
            if (!volume) return "";
            path = volume[0] + path;
        } else if (!/^(?:[a-z]:\\|\\\\)/i.test(path)) {
            if (/^[a-z]:/i.test(path)) {
                if (path.slice(0, 2).toLowerCase() !== sourceFolder.slice(0, 2).toLowerCase()) return "";
                path = path.slice(2);
            }
            path = sourceFolder + path;
        }
        return path;
    }

    function existingFolderDefaults(files, path) {
        if (!files.FolderExists(path)) return null;
        return { folder: files.GetAbsolutePathName(path).replace(/\\?$/, "\\"), fileName: "" };
    }

    function nearestInputBrowseDefaults(defaults, fallback) {
        try {
            var files = hidemaru.createObject("Scripting.FileSystemObject");
            var folderDefaults = existingFolderDefaults(files, defaults.folder + defaults.fileName);
            if (folderDefaults) return folderDefaults;
            var folder = files.GetAbsolutePathName(defaults.folder);
            var fileName = defaults.fileName;
            var volume = files.GetDriveName(folder);
            if (!volume) return fallback;
            var root = volume + "\\";
            while (folder && folder.length >= volume.length) {
                var candidate = folder.replace(/\\?$/, "\\");
                if (files.FolderExists(candidate)) return { folder: candidate, fileName: fileName };
                if (candidate === root) break;
                folder = files.GetParentFolderName(folder);
                fileName = "";
            }
        } catch (error) {
            // 入力途中のパスを解決できない場合はソースのフォルダーを使う。
        }
        return fallback;
    }

    function loadRunOptions(source, required) {
        var file = source + ".hidemaru-mind.json";
        if (!editor.existfile(file)) {
            if (required) editor.message("保存済みの実行設定がありません。「Mind 9 の実行設定を編集」で指定してください。");
            return null;
        }
        var options = parseJson(hidemaru.loadTextFile(file));
        if (options && validRunArguments(options.arguments) && typeof options.inputFile === "string" &&
                !/[\0\r\n]/.test(options.inputFile)) return options;
        editor.message("実行設定を読み込めませんでした。入力欄で指定し直してください。\r\n" + file);
        return null;
    }

    function parseJson(value) {
        try {
            return JSON.parse(value);
        } catch (error) {
            return null;
        }
    }

    function parseRunArguments(value) {
        if (/^\s*$/.test(value)) return [];
        var args = parseJson(value);
        return validRunArguments(args) ? args : null;
    }

    function validRunArguments(args) {
        if (Object.prototype.toString.call(args) !== "[object Array]") return false;
        for (var i = 0; i < args.length; i++) {
            if (typeof args[i] !== "string" || args[i].indexOf("\0") !== -1) return false;
        }
        return true;
    }

    function quoteWindowsArgument(value) {
        // 引用符の前と引数末尾のバックスラッシュを Windows の引数解析に合わせてエスケープする。
        return '"' + value.replace(/(\\*)("|$)/g, function (_, slashes, quote) {
            return slashes + slashes + (quote ? '\\"' : '');
        }) + '"';
    }

    function start(path, saved) {
        var directory = hidemaru.getVar("$mindls_dir");
        var hoverPopup = hidemaru.getVar("$mindls_hover_popup");
        var node = hidemaru.getVar("$mindls_node") || "node.exe";
        var script = hidemaru.getVar("$mindls_script") || directory + "\\..\\mind-language-server\\dist\\cli.js";
        var root = hidemaru.getVar("$mindls_root") || path.slice(0, path.lastIndexOf("\\") + 1);
        var uri = fileUri(path);
        var rootUri = fileUri(root);
        if (!uri || !rootUri || /["\r\n]/.test(node + script)) {
            editor.message("Mind サーバーのパス設定を確認してください。");
            return;
        }
        var compileOnSave = hidemaru.getVar("#mindls_compile_on_save") === 1 && /\.src$/i.test(path);
        var options = { compilerAllowed: compileOnSave };
        if (compileOnSave) {
            options.compiler = {
                enabled: true,
                windows: { home: hidemaru.getVar("$mindls_compiler_home") }
            };
            options.library = hidemaru.getVar("$mindls_compiler_library") || "file";
        }
        var current = {
            path: path, uri: uri, directory: directory, version: 0, updateCount: -1, nextId: 1, pending: {},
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
                            documentSymbol: { hierarchicalDocumentSymbolSupport: true },
                            hover: { contentFormat: ["markdown", "plaintext"] },
                            rename: { prepareSupport: true },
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
                    initializationOptions: options
                }, function (result, error) {
                    if (error || !result || !result.capabilities.definitionProvider) {
                        fail(current, "Mind サーバーの初期化に失敗しました。" + (error ? "\r\n" + error.message : ""));
                        return;
                    }
                    hidemaru.clearTimeout(current.deadline);
                    notify(current, "initialized", {});
                    current.ready = true;
                    current.supportsHover = !!result.capabilities.hoverProvider;
                    current.supportsCompletion = !!result.capabilities.completionProvider;
                    current.supportsReferences = !!result.capabilities.referencesProvider;
                    current.supportsOutline = !!result.capabilities.documentSymbolProvider;
                    current.sendsSave = !!(result.capabilities.textDocumentSync && result.capabilities.textDocumentSync.save);
                    current.preparesRename = !!(result.capabilities.renameProvider && result.capabilities.renameProvider.prepareProvider);
                    var semantic = result.capabilities.semanticTokensProvider;
                    if (semantic && semantic.full) {
                        current.legend = semantic.legend;
                        current.libraryBit = modifierBit(semantic.legend, "defaultLibrary");
                    }
                    watch(current);
                    if (current.preview && isCurrent(current)) requestDefinitionPreview(current);
                    if (current.actionOnConnect && isCurrent(current)) post("runAfterConnect");
                    if (hoverPopup && current.supportsHover && isCurrent(current)) {
                        startMouseHover(current, node, hoverPopup);
                    }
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
        if (current.snippet && !insideSnippetField(current.snippet)) finishSnippet(current);
        if (current.mouseHover) updateMouseHover(current);
        current.timer = hidemaru.setTimeout(function () { watch(current); }, 300);
    }

    function syncSaved(path) {
        if (!session || session.path !== path || session.stopping) return;
        session.savePending = true;
        if (session.ready) sync(session);
    }

    function sync(current) {
        var count = hidemaru.getUpdateCount();
        if (count !== current.updateCount) {
            var text = hidemaru.getTotalText();
            if (typeof text !== "string") return false;
            if (current.snippet) updateSnippet(current, text);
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
        var operation = current.editorList;
        if (operation && operation.show === showDiagnosticItems && operation.version === current.version && !operation.response) {
            operation.response = {};
            post("showEditorList");
        }
        var items = [];
        for (var i = 0; i < params.diagnostics.length; i++) {
            var item = params.diagnostics[i];
            var start = item.range.start;
            var end = item.range.end;
            var col1 = start.character;
            var col2 = end.character;
            if (item.source === compilerSource && start.line === end.line) {
                // 行全体を対象にする .inf の診断では、LSP の終端が非常に大きな値になる。
                var line = hidemaru.getLineText(start.line + 1);
                if (typeof line !== "string") continue;
                var length = line.replace(/\r\n$/, "").length;
                col1 = Math.min(col1, length);
                col2 = Math.min(col2, length);
                if (col1 === col2 && length > 0) {
                    // 関連ファイルの診断や起動時エラーは幅が 0 なので、1 文字分を目印にする。
                    if (col1 === length) col1--;
                    col2 = col1 + 1;
                }
            }
            items.push({
                line1: start.line + 1, col1: col1,
                line2: end.line + 1, col2: col2,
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
        if (!prepareEditorAction(current, showDiagnostics)) return;
        var operation = beginEditorList(current, showDiagnosticItems);
        // 初回接続時や編集直後は、同じ文書バージョンの診断が届くまで待つ。
        if (!operation || current.diagnosticVersion !== operation.version) return;
        operation.response = {};
        showEditorList();
    }

    function showDiagnosticItems(current, operation) {
        // 表示直前の診断を使う。保存時の検査結果が同じバージョンで届くことがある。
        var diagnostics = current.diagnostics;
        var items = [];
        for (var i = 0; i < diagnostics.length; i++) {
            var diagnostic = diagnostics[i];
            var source = diagnostic.source === compilerSource ? "[Mind 9] " : "";
            var target = diagnostic.range.start;
            var message = diagnostic.message;
            var path = null;
            // 副ソースの診断はメインの先頭に付くため、実際の位置を関連情報から取る。
            var related = diagnostic.source === compilerSource && diagnostic.relatedInformation && diagnostic.relatedInformation[0];
            if (related) {
                var location = related.location;
                if (location && location.range && location.range.start) {
                    path = filePath(location.uri);
                    target = location.range.start;
                    if (path) message = path.slice(path.lastIndexOf("\\") + 1) + " " + related.message;
                }
            }
            items.push({
                label: source + (target.line + 1) + " 行 " + (target.character + 1) + " 文字目  " + menuLabel(message),
                target: target, path: path, secondary: !!related
            });
        }
        var item = selectEditorListItem(current, operation, items, "診断はありません。");
        if (!item || current.diagnostics !== diagnostics) return;
        if (!item.secondary) {
            jumpTo(item.target);
            return;
        }
        if (!item.path) {
            editor.message("副ソースのファイル名を確認できませんでした。");
            return;
        }
        current.diagnosticJump = { item: item, origin: captureEditorOrigin(), diagnostics: diagnostics };
        if (hidemaru.postExecMacroFile(current.directory + "\\hidemaru-mind-diagnostic-jump.mac") === 0) {
            current.diagnosticJump = null;
            editor.message("副ソースへのジャンプを開始できませんでした。");
        }
    }

    function prepareDiagnosticJump() {
        var current = session;
        var jump = current && current.diagnosticJump;
        if (!jump) return;
        current.diagnosticJump = null;
        if (!isCurrent(current) || !isUnchangedOrigin(jump.origin) || current.diagnostics !== jump.diagnostics) return;
        hidemaru.setVar("$mindls_target", jump.item.path);
        hidemaru.setVar("#mindls_column", jump.item.target.character);
        hidemaru.setVar("#mindls_line", jump.item.target.line + 1);
    }

    function definition(current) {
        if (!prepareEditorAction(current, definition)) return;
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
        jumpTo(jump.location.range.start);
    }

    function jumpTo(target) {
        editor.savebacktagjump();
        editor.moveto_wcs(target.character, target.line + 1);
    }

    function beginEditorList(current, show) {
        if (!sync(current)) return null;
        var position = { line: editor.lineno() - 1, character: editor.column_wcs() };
        var operation = { version: current.version, position: position, show: show };
        current.editorList = operation;
        return operation;
    }

    function requestEditorList(current, method, params, show) {
        var operation = beginEditorList(current, show);
        if (!operation) return;
        params.textDocument = { uri: current.uri };
        if (method !== "textDocument/documentSymbol") params.position = operation.position;
        request(current, method, params, function (result, error) {
            if (current.editorList !== operation || !isCurrent(current) || current.version !== operation.version) return;
            operation.response = { result: result, error: error };
            post("showEditorList");
        });
    }

    function isEditorListOrigin(current, operation) {
        return current.editorList === operation && isCurrent(current) && current.version === operation.version &&
            editor.lineno() - 1 === operation.position.line && editor.column_wcs() === operation.position.character;
    }

    function showEditorList() {
        var current = session;
        var operation = current && current.editorList;
        if (!operation || !operation.response) return;
        try {
            if (!isEditorListOrigin(current, operation)) return;
            if (operation.response.error) {
                editor.message(operation.response.error.message);
                return;
            }
            operation.show(current, operation, operation.response.result);
        } finally {
            if (current.editorList === operation) current.editorList = null;
        }
    }

    function selectEditorListItem(current, operation, items, emptyMessage) {
        if (!items.length) {
            editor.message(emptyMessage);
            return null;
        }
        var start = 0;
        var pageSize = 20;
        while (isEditorListOrigin(current, operation)) {
            var end = Math.min(start + pageSize, items.length);
            var labels = [];
            for (var i = start; i < end; i++) labels.push(items[i].label);
            var previous = start > 0 ? labels.push("前のページ(&P)") : 0;
            var next = end < items.length ? labels.push("次のページ(&N)") : 0;
            var choice = editor.menuarray(labels);
            if (!choice || !isEditorListOrigin(current, operation)) return null;
            if (choice === previous) {
                start -= pageSize;
            } else if (choice === next) {
                start += pageSize;
            } else {
                return items[start + choice - 1];
            }
        }
        return null;
    }

    function menuLabel(text) {
        var label = text.replace(/[\x00-\x1f\x7f]+/g, " ");
        if (label.length > 80) label = label.slice(0, 79) + "…";
        return label.replace(/&/g, "&&");
    }

    function prepareEditorAction(current, action, supported, name) {
        current.actionOnConnect = null;
        if (current.stopping) {
            editor.message("Mind サーバーを停止しています。");
            return false;
        }
        if (action === complete && (editor.readonly() || editor.browsemode() || editor.selecting() || editor.multiselecting())) {
            editor.message("編集できる状態で、範囲選択を解除してから補完してください。");
            return false;
        }
        current.preview = null;
        if (!current.ready) {
            current.actionOnConnect = { action: action, origin: captureEditorOrigin() };
            return false;
        }
        if (supported === false) {
            editor.message("接続中の Mind サーバーは" + name + "に対応していません。");
            return false;
        }
        return true;
    }

    function runAfterConnect() {
        var current = session;
        if (!current || !current.ready || !current.actionOnConnect) return;
        var pending = current.actionOnConnect;
        current.actionOnConnect = null;
        if (isCurrent(current) && isUnchangedOrigin(pending.origin)) pending.action(current);
    }

    function complete(current) {
        if (!prepareEditorAction(current, complete, current.supportsCompletion, "補完")) return;
        requestEditorList(current, "textDocument/completion", { context: { triggerKind: 1 } }, showCompletion);
    }

    function completionMatchText(text) {
        return text.replace(/[！-～]/g, function (ch) {
            return String.fromCharCode(ch.charCodeAt(0) - 0xfee0);
        }).toLowerCase();
    }

    function showCompletion(current, operation, result) {
        var items = result instanceof Array ? result : result && result.items;
        var position = operation.position;
        var lineText = hidemaru.getLineText(position.line + 1);
        var candidates = [];
        for (var i = 0; items && typeof lineText === "string" && i < items.length; i++) {
            var item = items[i];
            var edit = item && item.textEdit;
            var range = edit && edit.range;
            if (!range || !range.start || !range.end || typeof edit.newText !== "string" ||
                typeof item.label !== "string" || range.start.line !== position.line ||
                range.end.line !== position.line || range.end.character !== position.character ||
                range.start.character < 0 || range.start.character > position.character ||
                Math.floor(range.start.character) !== range.start.character) continue;

            var prefix = completionMatchText(lineText.slice(range.start.character, position.character));
            var filter = completionMatchText(item.filterText || item.label);
            if (filter.indexOf(prefix) === -1) continue;
            var detail = item.detail ? "  " + item.detail : "";
            candidates.push({
                label: menuLabel(item.label + detail), sortText: item.sortText || item.label,
                index: i, edit: edit, snippet: item.insertTextFormat === 2
            });
        }
        candidates.sort(function (a, b) {
            if (a.sortText === b.sortText) return a.index - b.index;
            return a.sortText < b.sortText ? -1 : 1;
        });
        var candidate = selectEditorListItem(current, operation, candidates, "補完候補はありません。");
        if (!candidate || editor.readonly() || editor.browsemode() || editor.selecting() || editor.multiselecting()) return;
        var start = candidate.edit.range.start.character;
        var text = candidate.edit.newText;
        var snippet = null;
        if (candidate.snippet) {
            var original = hidemaru.getTotalText();
            if (typeof original !== "string") return;
            snippet = expandSnippet(text, original, position.line, start, position.character);
            text = snippet.text;
        }
        if (start < position.character && !editor.setselectionrange({
            unit: "wcs", line1: position.line + 1, col1: start, line2: position.line + 1, col2: position.character
        })) return;

        insertWithUndo(text);
        if (sync(current) && snippet && snippet.fields.length && hidemaru.getTotalText() === snippet.document) {
            startSnippet(current, snippet);
        }
    }

    function expandSnippet(template, original, line, start, end) {
        // getTotalText の改行は CRLF。入力欄の位置は UTF-16 の文字数で保持する。
        var lineStart = 0;
        for (var i = 0; i < line; i++) lineStart = original.indexOf("\r\n", lineStart) + 2;
        var offset = lineStart + start;
        var fields = [];
        var text = "";
        var last = 0;
        var pattern = /\$\{(\d+):([^{}]*)\}|\$(\d+)/g;
        var match;
        template = template.replace(/\r?\n/g, "\r\n");
        while ((match = pattern.exec(template)) !== null) {
            text += template.slice(last, match.index);
            var fieldStart = offset + text.length;
            text += match[2] || "";
            fields.push({ number: Number(match[1] || match[3]), start: fieldStart, end: offset + text.length });
            last = pattern.lastIndex;
        }
        text += template.slice(last);
        // $0 は入力欄の番号にかかわらず最後に移動する位置。
        fields.sort(function (a, b) {
            return (a.number || Infinity) - (b.number || Infinity);
        });
        if (fields.length && fields[fields.length - 1].number) {
            var finalOffset = offset + text.length;
            fields.push({ number: 0, start: finalOffset, end: finalOffset });
        }
        return {
            text: text, fields: fields, index: 0, line: line, lineStart: lineStart,
            document: original.slice(0, offset) + text + original.slice(lineStart + end)
        };
    }

    function startSnippet(current, snippet) {
        if (current.mouseHover && current.mouseHover.range) dismissMouseHover(current.mouseHover);
        current.snippet = snippet;
        if (!snippetTabCallback) snippetTabCallback = hidemaru.getFunctionId(function () { post("advanceSnippet"); });
        if (!snippetEscapeCallback) snippetEscapeCallback = hidemaru.getFunctionId(function () { post("cancelSnippet"); });
        snippet.tabHook = keyhook(0x09, snippetTabCallback);
        snippet.escapeHook = keyhook(0x1B, snippetEscapeCallback);
        selectSnippetField(current);
    }

    function finishSnippet(current) {
        var snippet = current.snippet;
        if (!snippet) return;
        current.snippet = null;
        if (snippet.tabHook) clearkeyhook(snippet.tabHook);
        if (snippet.escapeHook) clearkeyhook(snippet.escapeHook);
    }

    function cancelSnippet() {
        if (!session || !session.snippet) return;
        finishSnippet(session);
        editor.escapeselect();
    }

    function snippetPosition(snippet, offset) {
        var lines = snippet.document.slice(snippet.lineStart, offset).split("\r\n");
        return { line: snippet.line + lines.length, column: lines[lines.length - 1].length };
    }

    function selectSnippetField(current) {
        var snippet = current.snippet;
        var field = snippet.fields[snippet.index];
        var start = snippetPosition(snippet, field.start);
        // 選択中のまま moveto_wcs を呼ぶと、移動先まで選択が伸びる。
        if (editor.selecting()) editor.escapeselect();
        if (!field.number) {
            finishSnippet(current);
            editor.moveto_wcs(start.column, start.line);
            return;
        }
        var end = snippetPosition(snippet, field.end);
        snippet.start = start;
        snippet.end = end;
        if (field.start === field.end) {
            editor.moveto_wcs(start.column, start.line);
        } else if (!editor.setselectionrange({
            unit: "wcs", line1: start.line, col1: start.column, line2: end.line, col2: end.column
        })) {
            finishSnippet(current);
        }
    }

    function insideSnippetField(snippet) {
        var line = editor.lineno();
        var column = editor.column_wcs();
        return line >= snippet.start.line && line <= snippet.end.line &&
            (line !== snippet.start.line || column >= snippet.start.column) &&
            (line !== snippet.end.line || column <= snippet.end.column);
    }

    function updateSnippet(current, text) {
        var snippet = current.snippet;
        var field = snippet.fields[snippet.index];
        var previous = snippet.document;
        var delta = text.length - previous.length;
        // 入力欄の外が変わった場合は、古い位置で別の文字列を選択しない。
        if (field.end + delta < field.start || text.slice(0, field.start) !== previous.slice(0, field.start) ||
            text.slice(field.end + delta) !== previous.slice(field.end)) {
            finishSnippet(current);
            return;
        }
        for (var i = snippet.index + 1; i < snippet.fields.length; i++) {
            var next = snippet.fields[i];
            if (next.start >= field.end) {
                next.start += delta;
                next.end += delta;
            }
        }
        field.end += delta;
        snippet.document = text;
        snippet.end = snippetPosition(snippet, field.end);
    }

    function advanceSnippet() {
        var current = session;
        if (!current || !current.snippet) return;
        if (hidemaru.getFileFullPath() !== current.path) {
            finishSnippet(current);
            return;
        }
        if (!sync(current) || !current.snippet || !insideSnippetField(current.snippet) || editor.multiselecting()) {
            finishSnippet(current);
            editor.tab();
            return;
        }
        current.snippet.index++;
        selectSnippetField(current);
    }

    function references(current) {
        if (!prepareEditorAction(current, references, current.supportsReferences, "参照検索")) return;
        requestEditorList(current, "textDocument/references", { context: { includeDeclaration: false } }, showReferences);
    }

    function showReferences(current, operation, result) {
        var items = [];
        for (var i = 0; result && i < result.length; i++) {
            var location = result[i];
            if (location.uri !== current.uri || !location.range || !location.range.start) continue;
            var target = location.range.start;
            var lineText = hidemaru.getLineText(target.line + 1);
            if (typeof lineText !== "string") continue;
            items.push({
                label: (target.line + 1) + " 行 " + (target.character + 1) + " 文字目  " +
                    menuLabel(lineText.replace(/^\s+|\s+$/g, "")),
                target: target
            });
        }
        var item = selectEditorListItem(current, operation, items, "このファイル内に参照はありません。");
        if (item) jumpTo(item.target);
    }

    function outline(current) {
        if (!prepareEditorAction(current, outline, current.supportsOutline, "アウトライン")) return;
        requestEditorList(current, "textDocument/documentSymbol", {}, showOutline);
    }

    function showOutline(current, operation, result) {
        var items = [];
        appendOutlineItems(items, result, "");
        var item = selectEditorListItem(current, operation, items, "このファイルにアウトラインの項目はありません。");
        if (item) jumpTo(item.target);
    }

    function appendOutlineItems(items, symbols, indent) {
        for (var i = 0; symbols && i < symbols.length; i++) {
            var symbol = symbols[i];
            var target = symbol.selectionRange && symbol.selectionRange.start;
            if (!target) continue;
            var detail = symbol.detail ? "  " + symbol.detail : "";
            items.push({
                label: (target.line + 1) + " 行  " + indent + menuLabel(symbol.name + detail),
                target: target
            });
            appendOutlineItems(items, symbol.children, indent + "　");
        }
    }

    function previewDefinition(current) {
        if (current.stopping) {
            editor.message("Mind サーバーを停止しています。");
            return;
        }
        current.actionOnConnect = null;
        current.preview = captureEditorOrigin();
        if (current.ready) requestDefinitionPreview(current);
    }

    function requestDefinitionPreview(current) {
        var operation = current.preview;
        if (!isUnchangedOrigin(operation)) {
            current.preview = null;
            return;
        }
        if (!sync(current)) return;
        if (!current.supportsHover) {
            operation.response = { error: { message: "接続中の Mind サーバーは定義プレビューに対応していません。" } };
            post("showDefinitionPreview");
            return;
        }
        requestHover(current, operation.position, function (result, error) {
            if (!isCurrent(current) || current.preview !== operation) return;
            operation.response = { result: result, error: error };
            post("showDefinitionPreview");
        });
    }

    function requestHover(current, position, callback) {
        request(current, "textDocument/hover", { textDocument: { uri: current.uri }, position: position }, callback);
    }

    function startMouseHover(current, node, script) {
        var child;
        try {
            var command = quoteWindowsArgument(node) + " --experimental-ffi " + quoteWindowsArgument(script) +
                " " + hidemaru.getCurrentWindowHandle();
            child = hidemaru.runProcess(command, current.directory, "stdio", "utf8");
        } catch (error) {
            return;
        }
        if (!child || !child.processID) return;
        var hover = { child: child };
        current.mouseHover = hover;
        child.stdOut.onReadLine(function (line) {
            if (session !== current || current.mouseHover !== hover || !line) return;
            line = line.replace(/\r?\n$/, "");
            if (line === "shown") {
                if (hover.range) bindMouseHoverEscape(hover);
                return;
            }
            if (line === "escape") {
                escapeMouseHover();
                return;
            }
            var point = /^(-?\d+) (-?\d+)$/.exec(line);
            if (line === "retry") {
                cancelMouseHoverDismissal(hover);
                unbindMouseHoverEscape(hover);
                hover.target = null;
                hover.range = null;
            } else {
                hover.overPopup = line === "popup";
                hover.inactive = line === "inactive";
                hover.point = point ? { x: Number(point[1]), y: Number(point[2]) } : null;
            }
            updateMouseHover(current);
        });
        child.onClose(function () {
            if (current.mouseHover !== hover) return;
            hidemaru.clearTimeout(hover.timer);
            cancelMouseHoverDismissal(hover);
            unbindMouseHoverEscape(hover);
            current.mouseHover = null;
        });
    }

    function mouseHoverPosition(point) {
        if (!point) return null;
        var position = hidemaru.getCursorPosFromMousePos("wcs", point.x, point.y);
        if (!position || position[0] < 1 || position[1] < 0) return null;
        var line = hidemaru.getLineText(position[0]);
        if (typeof line !== "string" || position[1] >= line.length || /\s/.test(line.charAt(position[1]))) return null;
        return { line: position[0] - 1, character: position[1] };
    }

    function updateMouseHover(current) {
        if (current.snippet) return;
        var hover = current.mouseHover;
        var position = mouseHoverPosition(hover.point);
        if (hover.escapedRange) {
            if (hover.inactive || hover.overPopup || mouseHoverRangeContains(hover.escapedRange, position)) return;
            hover.escapedRange = null;
        }
        if (hidemaru.isMacroExecuting()) position = null;
        var count = hidemaru.getUpdateCount();
        var target = hover.target;
        if (hover.range) {
            if (count === target.updateCount) {
                if (mouseHoverRangeContains(hover.range, position) || hover.overPopup) {
                    cancelMouseHoverDismissal(hover);
                } else if (!hover.dismissTimer) {
                    // 元の単語とポップアップの間を通過する間も表示を保つ。
                    hover.dismissTimer = hidemaru.setTimeout(function () {
                        if (current.mouseHover !== hover) return;
                        dismissMouseHover(hover);
                        updateMouseHover(current);
                    }, 350);
                }
                return;
            }
            dismissMouseHover(hover);
            target = null;
        }
        if (target && position && count === target.updateCount && position.line === target.position.line &&
            position.character === target.position.character) return;
        if (hover.timer) hidemaru.clearTimeout(hover.timer);
        hover.target = null;
        if (!position) return;

        target = { position: position, updateCount: count };
        hover.target = target;
        hover.timer = hidemaru.setTimeout(function () {
            hover.timer = null;
            if (current.mouseHover !== hover || hover.target !== target || hidemaru.getUpdateCount() !== count || !sync(current)) return;
            requestHover(current, position, function (result, error) {
                if (error || !result || !isCurrent(current) || current.mouseHover !== hover || hover.target !== target ||
                    hidemaru.getUpdateCount() !== count) return;
                var text = hoverText(result.contents);
                if (!text || !hover.point) return;
                hover.range = result.range || { start: position, end: { character: position.character + 1 } };
                hover.child.stdIn.writeLine(hover.point.x + " " + hover.point.y + " " + encodeURIComponent(text));
            });
        }, 450);
    }

    function mouseHoverRangeContains(range, position) {
        return position && position.line === range.start.line &&
            position.character >= range.start.character && position.character < range.end.character;
    }

    function bindMouseHoverEscape(hover) {
        if (hover.escapeHook) return;
        if (!mouseHoverEscapeCallback) mouseHoverEscapeCallback = hidemaru.getFunctionId(escapeMouseHover);
        hover.escapeHook = keyhook(0x1B, mouseHoverEscapeCallback); // VK_ESCAPE
    }

    function unbindMouseHoverEscape(hover) {
        if (!hover.escapeHook) return;
        clearkeyhook(hover.escapeHook);
        hover.escapeHook = null;
    }

    function escapeMouseHover() {
        var hover = session && session.mouseHover;
        if (!hover || !hover.range) return;
        hover.escapedRange = hover.range;
        dismissMouseHover(hover);
    }

    function cancelMouseHoverDismissal(hover) {
        if (!hover.dismissTimer) return;
        hidemaru.clearTimeout(hover.dismissTimer);
        hover.dismissTimer = null;
    }

    function dismissMouseHover(hover) {
        cancelMouseHoverDismissal(hover);
        unbindMouseHoverEscape(hover);
        hover.child.stdIn.writeLine("hide");
        hover.range = null;
        hover.target = null;
    }

    function stopMouseHover(current) {
        var hover = current.mouseHover;
        if (!hover) return;
        current.mouseHover = null;
        if (hover.timer) hidemaru.clearTimeout(hover.timer);
        cancelMouseHoverDismissal(hover);
        unbindMouseHoverEscape(hover);
        if (hover.child.status === 0) hover.child.kill();
    }

    function captureEditorOrigin() {
        return {
            updateCount: hidemaru.getUpdateCount(),
            position: { line: editor.lineno() - 1, character: editor.column_wcs() }
        };
    }

    function isUnchangedOrigin(operation) {
        return hidemaru.getUpdateCount() === operation.updateCount &&
            editor.lineno() - 1 === operation.position.line && editor.column_wcs() === operation.position.character;
    }

    function showDefinitionPreview() {
        var current = session;
        var operation = current && current.preview;
        if (!operation || !operation.response) return;
        current.preview = null;
        if (!isCurrent(current) || !isUnchangedOrigin(operation)) return;
        var response = operation.response;
        if (response.error) {
            editor.message(response.error.message);
            return;
        }
        var text = response.result && hoverText(response.result.contents);
        editor.message(text ? text.replace(/\r?\n/g, "\r\n") : "この位置の単語の定義情報が見つかりませんでした。");
    }

    function hoverText(contents) {
        if (!contents) return "";
        if (contents instanceof Array) {
            var parts = [];
            for (var j = 0; j < contents.length; j++) parts.push(hoverText(contents[j]));
            return parts.join("\n\n");
        }
        if (contents.kind === "plaintext" || contents.language) return contents.value;
        var markdown = typeof contents === "string" ? contents : contents.value;
        if (!markdown) return "";
        var lines = markdown.split(/\r?\n/);
        var text = [];
        var inCode = false;
        for (var i = 0; i < lines.length; i++) {
            var line = lines[i];
            if (inCode ? /^```[ \t]*$/.test(line) : /^```[\w-]*[ \t]*$/.test(line)) {
                inCode = !inCode;
                continue;
            }
            // スタック仕様と定義行のコードブロック内は、ソースの表記を保つ。
            text.push(inCode ? line : line.replace(/\*\*([^*]+)\*\*|\*([^*]+)\*|`([^`]+)`/g,
                function (match, bold, italic, code) { return bold || italic || code; }));
        }
        return text.join("\n");
    }

    function rename(current) {
        if (!prepareEditorAction(current, rename, current.preparesRename, "名前の変更")) return;
        if (!sync(current)) return;
        var operation = {
            version: current.version,
            params: {
                textDocument: { uri: current.uri },
                position: { line: editor.lineno() - 1, character: editor.column_wcs() }
            }
        };
        current.rename = operation;
        request(current, "textDocument/prepareRename", operation.params, function (result, error) {
            if (!isCurrent(current) || current.rename !== operation || operation.version !== current.version) return;
            operation.prepared = { result: result, error: error };
            post("promptRename");
        });
    }

    function promptRename() {
        var current = session;
        var operation = current && current.rename;
        if (!operation || !operation.prepared || !isCurrent(current) || operation.version !== current.version ||
            editor.lineno() - 1 !== operation.params.position.line || editor.column_wcs() !== operation.params.position.character) return;
        var prepared = operation.prepared;
        if (prepared.error || !prepared.result) {
            current.rename = null;
            editor.message(prepared.error ? prepared.error.message : "この位置の単語は名前を変更できません。");
            return;
        }
        var name = editor.input("新しい名前を入力してください。送り仮名を入力する場合は終止形にしてください。", prepared.result.placeholder);
        if (!name || name === prepared.result.placeholder || !isCurrent(current)) {
            current.rename = null;
            return;
        }
        operation.params.newName = name;
        request(current, "textDocument/rename", operation.params, function (result, error) {
            if (!isCurrent(current) || current.rename !== operation || operation.version !== current.version) return;
            operation.edit = { result: result, error: error };
            post("applyRename");
        });
    }

    function applyRename() {
        var current = session;
        var operation = current && current.rename;
        if (!operation || !operation.edit) return;
        current.rename = null;
        if (!isCurrent(current) || operation.version !== current.version) return;
        var response = operation.edit;
        if (response.error) {
            editor.message(response.error.message);
            return;
        }
        var result = response.result;
        if (!result || !result.changes || result.documentChanges) {
            editor.message("このファイルの名前変更に使える編集がありません。");
            return;
        }
        for (var uri in result.changes) {
            if (uri !== current.uri) {
                editor.message("編集中のファイル以外を含む名前変更はできません。");
                return;
            }
        }
        var replacement = renameReplacement(hidemaru.getTotalText(), result.changes[current.uri]);
        if (!replacement) {
            editor.message("名前変更の範囲を確認できませんでした。");
            return;
        }
        if (editor.readonly() || editor.browsemode() || !editor.setselectionrange(replacement.selection)) {
            editor.message("名前を変更する範囲を編集できません。");
            return;
        }
        insertWithUndo(replacement.text);
        sync(current);
    }

    function insertWithUndo(text) {
        editor.begingroupundo();
        try {
            editor.insert(text.replace(/\r\n/g, "\n"));
        } finally {
            editor.endgroupundo();
        }
    }

    function renameReplacement(text, edits) {
        if (typeof text !== "string" || !(edits instanceof Array) || edits.length === 0) return null;
        // getTotalText は改行を CRLF で返す。LSP と秀丸の wcs はともに UTF-16 単位。
        var lines = text.split("\r\n");
        var offsets = [0];
        for (var i = 1; i < lines.length; i++) offsets[i] = offsets[i - 1] + lines[i - 1].length + 2;
        function offset(position) {
            if (!position || Math.floor(position.line) !== position.line || position.line < 0 || position.line >= lines.length ||
                Math.floor(position.character) !== position.character || position.character < 0 ||
                position.character > lines[position.line].length) return -1;
            return offsets[position.line] + position.character;
        }
        var changes = [];
        for (var j = 0; j < edits.length; j++) {
            var edit = edits[j];
            if (!edit || !edit.range || typeof edit.newText !== "string") return null;
            var start = offset(edit.range.start);
            var end = offset(edit.range.end);
            if (start < 0 || end <= start) return null;
            changes.push({ start: start, end: end, edit: edit });
        }
        changes.sort(function (a, b) { return a.start - b.start; });
        var cursor = changes[0].start;
        var pieces = [];
        for (var k = 0; k < changes.length; k++) {
            var change = changes[k];
            if (change.start < cursor) return null;
            pieces.push(text.slice(cursor, change.start), change.edit.newText);
            cursor = change.end;
        }
        var first = changes[0].edit.range.start;
        var last = changes[changes.length - 1].edit.range.end;
        return {
            selection: { unit: "wcs", line1: first.line + 1, col1: first.character, line2: last.line + 1, col2: last.character },
            text: pieces.join("")
        };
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
        finishSnippet(current);
        stopMouseHover(current);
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
        finishSnippet(current);
        stopMouseHover(current);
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

    function filePath(uri) {
        if (typeof uri !== "string" || !/^file:\/\//i.test(uri) || /[?#]|%2f|%5c/i.test(uri)) return null;
        var path;
        try {
            path = decodeURIComponent(uri.slice(7)).replace(/\//g, "\\");
        } catch (error) {
            return null;
        }
        if (/[\x00-\x1f"*?<>|]/.test(path)) return null;
        if (/^\\[a-z]:\\/i.test(path)) return path.slice(1);
        if (/^[^\\:]+\\[^\\:]+\\/.test(path)) return "\\\\" + path;
        return null;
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
        run: run, runSaved: runSaved, resumeMissingInput: resumeMissingInput,
        applyJump: applyJump, showEditorList: showEditorList, runAfterConnect: runAfterConnect,
        prepareDiagnosticJump: prepareDiagnosticJump,
        advanceSnippet: advanceSnippet, cancelSnippet: cancelSnippet,
        showDefinitionPreview: showDefinitionPreview,
        promptRename: promptRename, applyRename: applyRename,
        showError: function () { editor.message(dialog); }
    };
}
