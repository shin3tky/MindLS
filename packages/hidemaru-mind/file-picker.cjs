'use strict';

const fs = require('node:fs');
const { dlopen, getRawPointer } = require('node:ffi');
const { setTimeout: delay } = require('node:timers/promises');

const ptr = 'pointer';
const int = 'int32';
const uint = 'uint32';
const signed = 'int64';
const signature = (result, ...args) => ({ return: result, arguments: args });
const wide = text => Buffer.from(text + '\0', 'utf16le');
const maxPath = 32768;
const ok = 0;
const cancelled = 1;
const failed = 2;

const { lib, functions: user } = dlopen('user32.dll', {
  IsWindow: signature(int, ptr),
  GetAncestor: signature(ptr, ptr, uint),
  GetForegroundWindow: signature(ptr),
  SetThreadDpiAwarenessContext: signature(ptr, signed),
  DialogBoxIndirectParamW: signature(signed, ptr, ptr, ptr, ptr, signed),
  SetDlgItemTextW: signature(int, ptr, int, ptr),
  GetDlgItemTextW: signature(uint, ptr, int, ptr, int),
  EndDialog: signature(int, ptr, signed),
});

async function waitForEditor(editor) {
  const root = user.GetAncestor(editor, 2); // GA_ROOT
  if (!root) return cancelled;
  // Explorer の新規ウィンドウや既存ウィンドウが前面に出るまで待つ。
  await delay(300);
  while (user.IsWindow(editor)) {
    if (user.GetForegroundWindow() === root) return ok;
    await delay(100);
  }
  return cancelled;
}

function selectFile(owner, folder, savedName, output) {
  const { functions: common } = dlopen('comdlg32.dll', {
    GetOpenFileNameW: signature(int, ptr),
    CommDlgExtendedError: signature(uint),
  });
  const file = Buffer.alloc(maxPath * 2);
  if (savedName && savedName.length < maxPath && fs.statSync(folder + savedName, { throwIfNoEntry: false })?.isFile()) {
    file.write(savedName, 'utf16le');
  }

  // 64 ビット版 OPENFILENAMEW。文字列のポインターはダイアログが閉じるまで有効にする。
  const filter = wide('すべてのファイル (*.*)\0*.*\0');
  const directory = wide(folder);
  const title = wide('標準入力ファイルを選択');
  const options = Buffer.alloc(152);
  options.writeUInt32LE(options.length, 0); // lStructSize
  options.writeBigUInt64LE(owner, 8); // hwndOwner
  options.writeBigUInt64LE(getRawPointer(filter), 24); // lpstrFilter
  options.writeUInt32LE(1, 44); // nFilterIndex
  options.writeBigUInt64LE(getRawPointer(file), 48); // lpstrFile
  options.writeUInt32LE(maxPath, 56); // nMaxFile
  options.writeBigUInt64LE(getRawPointer(directory), 80); // lpstrInitialDir
  options.writeBigUInt64LE(getRawPointer(title), 88); // lpstrTitle
  // OFN_EXPLORER | OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR
  options.writeUInt32LE(0x80000 | 0x1000 | 0x800 | 0x8, 96);
  const selected = common.GetOpenFileNameW(options);
  if (!selected) return common.CommDlgExtendedError() ? failed : cancelled;
  const path = file.toString('utf16le').split('\0', 1)[0];
  fs.writeFileSync(output, '\uFEFF' + path);
  return ok;
}

const pathId = 100;
const acceptId = 1; // IDOK
const cancelId = 2; // IDCANCEL

function pathDialogTemplate() {
  // DLGTEMPLATE と DLGITEMTEMPLATE の寸法はダイアログ単位。各項目は DWORD 境界から始める。
  const controls = [
    { id: 0xffff, type: 0x82, style: 0, x: 8, y: 7, width: 265, height: 24,
      text: '標準入力に使う UTF-8 ファイルのパスを入力してください。空欄は入力なしです。\r\n相対パスは .src のフォルダーが基準です。' },
    { id: pathId, type: 0x81, style: 0x00810080, x: 8, y: 34, width: 265, height: 14, text: '' },
    { id: acceptId, type: 0x80, style: 0x10001, x: 163, y: 55, width: 52, height: 15, text: 'OK' },
    { id: cancelId, type: 0x80, style: 0x10000, x: 221, y: 55, width: 52, height: 15, text: 'キャンセル' },
  ];
  const header = Buffer.alloc(18);
  // WS_POPUP | WS_CAPTION | WS_SYSMENU | DS_CENTER | DS_MODALFRAME | DS_SETFONT
  header.writeUInt32LE(0x80c808c0, 0);
  header.writeUInt16LE(controls.length, 8);
  header.writeUInt16LE(281, 14);
  header.writeUInt16LE(78, 16);
  let template = Buffer.concat([
    header, Buffer.alloc(4), // メニューとウィンドウクラスは既定値
    wide('標準入力ファイルのパスを確認・入力'), Buffer.from([9, 0]), wide('MS UI Gothic'),
  ]);
  for (const control of controls) {
    const item = Buffer.alloc(22);
    item.writeUInt32LE(0x50000000 | control.style, 0); // WS_CHILD | WS_VISIBLE
    item.writeUInt16LE(control.x, 8);
    item.writeUInt16LE(control.y, 10);
    item.writeUInt16LE(control.width, 12);
    item.writeUInt16LE(control.height, 14);
    item.writeUInt16LE(control.id, 16);
    item.writeUInt16LE(0xffff, 18);
    item.writeUInt16LE(control.type, 20);
    const padding = (4 - template.length % 4) % 4;
    template = Buffer.concat([template, Buffer.alloc(padding), item, wide(control.text), Buffer.alloc(2)]);
  }
  return template;
}

function inputPath(owner, initialPath, output) {
  const text = Buffer.alloc(maxPath * 2);
  const initial = wide(initialPath);
  const procedure = lib.registerCallback(signature(signed, ptr, uint, 'uint64', signed), (dialog, message, wParam) => {
    if (message === 0x110) { // WM_INITDIALOG
      user.SetDlgItemTextW(dialog, pathId, initial);
      // 先頭のタブ停止位置にフォーカスを移し、編集欄の文字列を全選択する。
      return 1n;
    }
    const id = Number(wParam & 0xffffn);
    if (message === 0x10 || (message === 0x111 && (id === acceptId || id === cancelId))) {
      // Esc、キャンセル、閉じるボタンでも、メニューに戻ったときの下書きを残す。
      user.GetDlgItemTextW(dialog, pathId, text, maxPath);
      user.EndDialog(dialog, message === 0x111 && id === acceptId ? 0n : 1n);
      return 1n;
    }
    return 0n;
  });
  try {
    const result = user.DialogBoxIndirectParamW(null, pathDialogTemplate(), owner, procedure, 0n);
    if (result !== 0n && result !== 1n) return failed;
    fs.writeFileSync(output, '\uFEFF' + text.toString('utf16le').split('\0', 1)[0]);
    return Number(result);
  } finally {
    lib.unregisterCallback(procedure);
  }
}

async function main(args) {
  if (process.platform !== 'win32' || !['x64', 'arm64'].includes(process.arch)) return failed;
  const wait = args[0] === '--wait-for-editor';
  const input = args[0] === '--input-path';
  const handle = wait || input ? args[1] : args[0];
  if (args.length !== (wait ? 2 : 4) || !/^-?\d+$/.test(handle)) return failed;
  const editor = BigInt.asUintN(64, BigInt(handle));
  if (wait) return waitForEditor(editor);
  if (!user.IsWindow(editor)) return failed;
  user.SetThreadDpiAwarenessContext(-4n); // Per-monitor aware v2
  if (input) return inputPath(editor, args[2], args[3]);
  return selectFile(editor, args[1], args[2], args[3]);
}

main(process.argv.slice(2)).then(status => {
  process.exitCode = status;
}, error => {
  console.error(error);
  process.exitCode = failed;
});
