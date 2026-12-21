import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build, type BuildOptions } from 'esbuild';

export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

export function buildWorkspace(): void {
  execFileSync(process.execPath, [join(repoRoot, 'node_modules', 'typescript', 'bin', 'tsc'), '--build'], {
    cwd: repoRoot,
    stdio: 'inherit',
  });
}

export function nodeBundleOptions(dev = false): BuildOptions {
  // 辞書探索に使う import.meta.url を、CJS バンドルのファイル名から組み立てる。
  const importMetaUrl = '__mindls_import_meta_url';
  return {
    absWorkingDir: repoRoot,
    bundle: true,
    platform: 'node',
    target: 'node20',
    format: 'cjs',
    sourcemap: dev,
    minify: !dev,
    logLevel: 'info',
    banner: {
      js: [
        "const { pathToFileURL: __mindls_pathToFileURL } = require('node:url');",
        `const ${importMetaUrl} = __mindls_pathToFileURL(__filename).href;`,
      ].join('\n'),
    },
    define: { 'import.meta.url': importMetaUrl },
  };
}

export async function bundleLanguageServer(outDir: string, filename: string, dev = false) {
  const { metafile } = await build({
    ...nodeBundleOptions(dev),
    entryPoints: [join(repoRoot, 'packages', 'mind-language-server', 'src', 'cli.ts')],
    outfile: join(outDir, filename),
    metafile: true,
  });

  // 解析時はバンドルの隣にある配布物定義と辞書を読む。
  const data = join(repoRoot, 'packages', 'mind-core', 'data');
  mkdirSync(join(outDir, 'stdlib'), { recursive: true });
  copyFileSync(join(data, 'distributions.json'), join(outDir, 'distributions.json'));
  const dictionaries = readdirSync(join(data, 'stdlib')).filter((file) => file.endsWith('.json')).sort();
  for (const file of dictionaries) {
    copyFileSync(join(data, 'stdlib', file), join(outDir, 'stdlib', file));
  }
  return {
    metafile,
    files: [filename, 'distributions.json', ...dictionaries.map((file) => `stdlib/${file}`)],
  };
}

export async function bundleWindowsRunner(outDir: string, filename: string, dev = false) {
  const { metafile } = await build({
    ...nodeBundleOptions(dev),
    entryPoints: [join(repoRoot, 'packages', 'mind-compiler', 'src', 'windows-run.ts')],
    outfile: join(outDir, filename),
    metafile: true,
  });
  return { metafile, files: [filename] };
}
