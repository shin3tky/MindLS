/**
 * 配布用のバンドルを作る。
 *
 * npm workspaces では `@mindls/language-server` が node_modules のシンボリックリンクに
 * なっている。vsce はこれを .vsix に入れられないので、拡張と Language Server を
 * Windows の実行タスクとともに、それぞれ 1 ファイルに束ねて `packages/vscode-mind/dist/` に置く。
 * 束ねたあとの拡張は隣の `server.js` を起動するだけになり、リンクに頼らなくなる。
 *
 *   node tools/bundle.mts          … 本番用（minify 付き）
 *   node tools/bundle.mts --dev    … デバッグ用（sourcemap 付き・minify 無し）
 */

import { mkdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { build } from 'esbuild';

import { buildWorkspace, bundleLanguageServer, nodeBundleOptions, repoRoot } from './lib/language-server-bundle.mts';

const OUT = join(repoRoot, 'packages', 'vscode-mind', 'dist');
const dev = process.argv.includes('--dev');
const common = nodeBundleOptions(dev);

// vsce から呼ばれることもあるので、型検査とビルドはここで面倒みる
buildWorkspace();

mkdirSync(OUT, { recursive: true });

await build({
  ...common,
  entryPoints: [join(repoRoot, 'packages', 'vscode-mind', 'src', 'extension.ts')],
  outfile: join(OUT, 'extension.js'),
  // vscode は VS Code が実行時に渡す。束ねてはいけない
  external: ['vscode', '@mindls/compiler/windows-run'],
});

await build({
  ...common,
  entryPoints: [join(repoRoot, 'packages', 'mind-compiler', 'src', 'windows-run.ts')],
  outfile: join(OUT, 'windows-run.js'),
});

rmSync(join(OUT, 'stdlib.json'), { force: true }); // 0.0.x の単一辞書の残り
rmSync(join(OUT, 'stdlib'), { recursive: true, force: true });
const server = await bundleLanguageServer(OUT, 'server.js', dev);

for (const name of ['extension.js', 'windows-run.js', ...server.files]) {
  const kb = (statSync(join(OUT, name)).size / 1024).toFixed(1);
  console.log(`  ${name.padEnd(24)} ${kb.padStart(8)} KB`);
}
