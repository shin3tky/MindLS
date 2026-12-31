'use strict';

// 秀丸のマクロとは標準入出力で通信する。Win32 のメッセージ処理はこのスレッドに限定する。
const { dlopen } = require('node:ffi');
const readline = require('node:readline');

if (process.platform !== 'win32' || !['x64', 'arm64'].includes(process.arch) || !/^-?\d+$/.test(process.argv[2])) {
  process.exit(2);
}

// HWND、WPARAM、LPARAM は 64 ビット。構造体は Windows の 64 ビット版の配置に合わせる。
const ptr = 'pointer';
const int = 'int32';
const uint = 'uint32';
const word = 'uint64';
const signed = 'int64';
const signature = (result, ...args) => ({ return: result, arguments: args });
const { functions: user } = dlopen('user32.dll', {
  SetThreadDpiAwarenessContext: signature(ptr, signed),
  IsWindow: signature(int, ptr),
  IsChild: signature(int, ptr, ptr),
  GetAncestor: signature(ptr, ptr, uint),
  GetForegroundWindow: signature(ptr),
  SetForegroundWindow: signature(int, ptr),
  GetCursorPos: signature(int, ptr),
  GetAsyncKeyState: signature('int16', int),
  WindowFromPoint: signature(ptr, word),
  GetDlgCtrlID: signature(int, ptr),
  GetCapture: signature(ptr),
  GetWindowRect: signature(int, ptr, ptr),
  MonitorFromPoint: signature(ptr, word, uint),
  GetMonitorInfoW: signature(int, ptr, ptr),
  GetDpiForWindow: signature(uint, ptr),
  SystemParametersInfoForDpi: signature(int, uint, uint, ptr, uint, uint),
  GetSystemMetricsForDpi: signature(int, int, uint),
  CreateWindowExW: signature(ptr, uint, ptr, ptr, uint, int, int, int, int, ptr, ptr, ptr, ptr),
  DestroyWindow: signature(int, ptr),
  SetWindowPos: signature(int, ptr, ptr, int, int, int, int, uint),
  ShowWindow: signature(int, ptr, int),
  ShowScrollBar: signature(int, ptr, int, int),
  SendMessageW: signature(signed, ptr, uint, word, signed),
  GetDC: signature(ptr, ptr),
  ReleaseDC: signature(int, ptr, ptr),
  DrawTextW: signature(int, ptr, ptr, int, ptr, uint),
  PeekMessageW: signature(int, ptr, ptr, uint, uint, uint),
  TranslateMessage: signature(int, ptr),
  DispatchMessageW: signature(signed, ptr),
});
const { functions: gdi } = dlopen('gdi32.dll', {
  CreateFontIndirectW: signature(ptr, ptr),
  SelectObject: signature(ptr, ptr, ptr),
  DeleteObject: signature(int, ptr),
});

const editor = BigInt.asUintN(64, BigInt(process.argv[2]));
if (!user.IsWindow(editor)) process.exit(2);
const owner = user.GetAncestor(editor, 2); // GA_ROOT
user.SetThreadDpiAwarenessContext(-4n); // Per-monitor aware v2

const editorTextPane = 100;
const mouseButtons = [1, 2, 4, 5, 6];
const editStyle = 0x80000000 | 0x00800000 | 0x0004 | 0x0800; // WS_POPUP | WS_BORDER | ES_MULTILINE | ES_READONLY
const measureFlags = 0x0400 | 0x2000 | 0x0800 | 0x0010; // DT_CALCRECT | DT_EDITCONTROL | DT_NOPREFIX | DT_WORDBREAK
const point = Buffer.alloc(8);
const rect = Buffer.alloc(16);
const message = Buffer.alloc(48);
let popup = 0n;
let font = 0n;
let lastLocation = 'leave';

function report(location) {
  process.stdout.write(location + '\n');
}

function location() {
  const foreground = user.GetForegroundWindow();
  if (!foreground || (foreground !== owner && foreground !== popup)) return 'inactive';
  if (!user.GetCursorPos(point)) return 'leave';
  const x = point.readInt32LE(0);
  const y = point.readInt32LE(4);
  if (popup) {
    if (user.GetCapture() === popup) return 'popup';
    if (user.GetWindowRect(popup, rect) && x >= rect.readInt32LE(0) && x < rect.readInt32LE(8) &&
        y >= rect.readInt32LE(4) && y < rect.readInt32LE(12)) return 'popup';
  }
  // 左右・中・拡張ボタンのドラッグ中は編集本文の Hover を開始しない。
  if (mouseButtons.some(button => user.GetAsyncKeyState(button) < 0)) return 'leave';
  const hit = user.WindowFromPoint(point.readBigUInt64LE());
  if (!user.IsChild(editor, hit) || user.GetDlgCtrlID(hit) !== editorTextPane) return 'leave';
  return x + ' ' + y;
}

function dismiss() {
  if (!popup) return;
  const restoreFocus = user.GetForegroundWindow() === popup;
  user.DestroyWindow(popup);
  popup = 0n;
  if (font) gdi.DeleteObject(font);
  font = 0n;
  if (restoreFocus) user.SetForegroundWindow(owner);
}

function workArea() {
  const monitor = user.MonitorFromPoint(point.readBigUInt64LE(), 2); // MONITOR_DEFAULTTONEAREST
  const info = Buffer.alloc(40);
  info.writeUInt32LE(info.length);
  if (!user.GetMonitorInfoW(monitor, info)) throw new Error('GetMonitorInfoW failed');
  return {
    left: info.readInt32LE(20), top: info.readInt32LE(24),
    right: info.readInt32LE(28), bottom: info.readInt32LE(32),
  };
}

function measure(text, limit, dpi) {
  // NONCLIENTMETRICSW の lfMessageFont を使い、表示と折り返しの計測を同じフォントで行う。
  const metrics = Buffer.alloc(504);
  metrics.writeUInt32LE(metrics.length);
  if (user.SystemParametersInfoForDpi(0x29, metrics.length, metrics, 0, dpi)) {
    font = gdi.CreateFontIndirectW(metrics.subarray(408, 500));
  }
  if (font) user.SendMessageW(popup, 0x30, font, 0n); // WM_SETFONT
  const dc = user.GetDC(popup);
  if (!dc) throw new Error('GetDC failed');
  const previous = font && gdi.SelectObject(dc, font);
  try {
    rect.fill(0);
    rect.writeInt32LE(limit, 8);
    const height = user.DrawTextW(dc, text, -1, rect, measureFlags);
    return { width: Math.min(limit, rect.readInt32LE(8)), height };
  } finally {
    if (previous) gdi.SelectObject(dc, previous);
    user.ReleaseDC(popup, dc);
  }
}

function display(value) {
  dismiss();
  const x = point.readInt32LE(0);
  const y = point.readInt32LE(4);
  const area = workArea();
  const text = Buffer.from(value.replace(/\r?\n/g, '\r\n') + '\0', 'utf16le');
  // 所有ウィンドウ付きの EDIT 自体をポップアップにして、選択とコピーは標準動作に任せる。
  popup = user.CreateWindowExW(0x80, Buffer.from('EDIT\0', 'utf16le'), text, // WS_EX_TOOLWINDOW
    editStyle >>> 0, x, y, 1, 1, owner, null, null, null);
  if (!popup) throw new Error('CreateWindowExW failed');

  const dpi = user.GetDpiForWindow(popup);
  const scale = pixels => Math.round(pixels * dpi / 96);
  const gap = scale(18);
  const margin = scale(10);
  const maxWidth = area.right - area.left;
  const maxHeight = Math.max(area.bottom - y, y - area.top) - gap;
  const size = measure(text, Math.min(scale(620), maxWidth - 2 * margin), dpi);
  const desiredHeight = size.height + scale(14);
  const height = Math.min(maxHeight, desiredHeight);
  const scrollbar = height < desiredHeight ? user.GetSystemMetricsForDpi(2, dpi) : 0;
  if (scrollbar) user.ShowScrollBar(popup, 1, 1); // SB_VERT
  const width = Math.min(maxWidth, size.width + 2 * margin + scrollbar);
  const left = Math.max(area.left, Math.min(x + scale(8), area.right - width));
  const top = y + gap + height <= area.bottom ? y + gap : y - gap - height;
  // SWP_NOACTIVATE と SW_SHOWNOACTIVATE で、クリックまでは秀丸にフォーカスを残す。
  user.SetWindowPos(popup, null, left, top, width, height, 0x10);
  user.SendMessageW(popup, 0xd3, 3n, BigInt((margin << 16) | margin)); // EM_SETMARGINS
  user.SendMessageW(popup, 0xb1, 0n, 0n); // EM_SETSEL
  user.ShowWindow(popup, 4);
}

function pumpMessages() {
  // MSG の WM_KEYDOWN を先に処理し、EDIT が Esc を消費する前にマクロへ伝える。
  while (user.PeekMessageW(message, null, 0, 0, 1)) {
    if (popup && message.readBigUInt64LE(0) === popup &&
        message.readUInt32LE(8) === 0x100 && message.readBigUInt64LE(16) === 0x1bn) {
      dismiss();
      report('escape');
    } else {
      user.TranslateMessage(message);
      user.DispatchMessageW(message);
    }
  }
}

const input = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
input.on('line', line => {
  if (line === 'hide') {
    dismiss();
    return;
  }
  // LSP の応答を待っている間にポインターが動いた場合は古い座標に表示しない。
  const current = location();
  if (!current.includes(' ')) return;
  if (!line.startsWith(current + ' ')) {
    report('retry');
    return;
  }
  display(decodeURIComponent(line.slice(current.length + 1)));
  report('shown');
});

const messages = setInterval(() => {
  if (popup) pumpMessages();
}, 15);
const samples = setInterval(() => {
  if (!user.IsWindow(editor)) {
    input.close();
    return;
  }
  const current = location();
  if (current !== lastLocation) {
    lastLocation = current;
    report(current);
  }
}, 75);

input.on('close', () => {
  clearInterval(messages);
  clearInterval(samples);
  dismiss();
  process.stdin.pause();
});
