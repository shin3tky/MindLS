import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import * as vscode from 'vscode';

interface WindowsRunOptions {
  readonly path: string;
  readonly library: string;
  readonly home: string;
  readonly inputFile: string;
  readonly closeStdin?: boolean;
}

export function windowsExecution(options: WindowsRunOptions, argumentsBase64: string): vscode.CustomExecution {
  const bundled = join(__dirname, 'windows-run.js');
  const runner = existsSync(bundled) ? bundled : require.resolve('@mindls/compiler/windows-run');
  const payload = Buffer.from(JSON.stringify(options)).toString('base64');

  // Windows の疑似コンソールから Code.exe を直接起動すると、Node モードの出力を受け取れない。
  // 拡張ホストからパイプ付きで起動し、このターミナルで入出力を中継する。
  return new vscode.CustomExecution(async () => {
    const output = new vscode.EventEmitter<string>();
    const exit = new vscode.EventEmitter<number>();
    let child: ChildProcess | undefined;
    let line: string[] = [];

    const write = (value: string) => output.fire(value.replace(/\r?\n/g, '\r\n'));
    const interrupt = () => {
      if (child?.connected) child.send('interrupt', () => {});
    };

    return {
      onDidWrite: output.event,
      onDidClose: exit.event,
      open() {
        const running = spawn(process.execPath, [runner, payload, argumentsBase64], {
          cwd: homedir(),
          env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: '' },
          windowsHide: true,
          stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
        });
        child = running;
        running.stdout?.setEncoding('utf8').on('data', write);
        running.stderr?.setEncoding('utf8').on('data', write);
        running.stdin?.on('error', (error: NodeJS.ErrnoException) => {
          if (error.code !== 'EPIPE' && error.code !== 'EOF') write(error.message + '\n');
        });
        running.on('error', (error) => write(`Mind 9 の実行タスクを起動できませんでした。${error.message}\n`));
        running.once('close', (code) => {
          child = undefined;
          exit.fire(code ?? 1);
          output.dispose();
          exit.dispose();
        });
      },
      handleInput(data) {
        // VS Code のターミナルから届くキーを、標準入力の行にまとめる。
        for (const key of data.replace(/\x1b(?:\[[0-?]*[ -/]*[@-~]|O.)/g, '').replaceAll('\r\n', '\r')) {
          if (key === '\x03') {
            interrupt();
            return;
          }
          const stdin = child?.stdin;
          if (options.inputFile || options.closeStdin || stdin === null || stdin === undefined || !stdin.writable) return;
          if (key === '\r' || key === '\n') {
            stdin.write(line.join('') + '\r\n');
            line = [];
            write('\n');
          } else if (key === '\x04' || key === '\x1a') {
            stdin.end(line.join(''));
            line = [];
          } else if (key === '\x7f' || key === '\b') {
            const removed = line.pop();
            if (removed !== undefined) {
              const columns = /^[\u0020-\u007e\uff61-\uff9f]$/u.test(removed) ? 1 : 2;
              write('\b \b'.repeat(columns));
            }
          } else if (key >= ' ') {
            line.push(key);
            write(key);
          }
        }
      },
      close: interrupt,
    };
  });
}
