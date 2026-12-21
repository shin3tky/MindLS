import { execFileSync } from 'node:child_process';
import { createWriteStream, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';

import yazl from 'yazl';

import { buildWorkspace, bundleLanguageServer, bundleWindowsRunner, repoRoot } from './lib/language-server-bundle.mts';

const out = join(repoRoot, 'dist');
const macro = join(repoRoot, 'packages', 'hidemaru-mind');
const filename = 'hidemaru-mind.zip';
const picker = 'hidemaru-mind-file-picker.exe';
const csharpCompiler = process.platform === 'win32'
  ? join(process.env.SystemRoot ?? 'C:\\Windows', 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe')
  : 'mcs';

buildWorkspace();
mkdirSync(out, { recursive: true });
const staging = mkdtempSync(join(out, '.hidemaru-mind-'));
try {
  execFileSync(csharpCompiler, [
    '-nologo',
    '-target:winexe',
    '-optimize+',
    '-r:System.Windows.Forms.dll',
    `-out:${join(staging, picker)}`,
    join(macro, 'file-picker.cs'),
  ], { stdio: 'inherit' });

  // .cjs にして、展開先の package.json の type にかかわらず起動できるようにする。
  const server = await bundleLanguageServer(staging, 'mind-language-server.cjs');
  const runner = await bundleWindowsRunner(staging, 'windows-run.cjs');
  const entries = new Map<string, string>();
  for (const name of ['hidemaru-mind.mac', 'hidemaru-mind-run-saved.mac', 'hidemaru-mind.js']) {
    entries.set(name, join(macro, name));
  }
  entries.set('LICENSE', join(repoRoot, 'LICENSE'));
  entries.set(picker, join(staging, picker));
  for (const name of [...server.files, ...runner.files]) entries.set(name, join(staging, name));

  const packageDirs = new Set<string>();
  for (const input of [...Object.keys(server.metafile.inputs), ...Object.keys(runner.metafile.inputs)]) {
    const parts = input.split('/');
    const first = parts.lastIndexOf('node_modules') + 1;
    if (first === 0) continue;
    const count = parts[first].startsWith('@') ? 2 : 1;
    packageDirs.add(join(repoRoot, ...parts.slice(0, first + count)));
  }
  for (const directory of [...packageDirs].sort()) {
    const { name, version } = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8')) as {
      name: string;
      version: string;
    };
    for (const file of readdirSync(directory, { withFileTypes: true })) {
      if (file.isFile() && /^(licen[cs]e|notice|thirdpartynotices|copying|copyright)([.-]|$)/i.test(file.name)) {
        entries.set(`licenses/${name}-${version}/${file.name}`, join(directory, file.name));
      }
    }
  }

  const zip = new yazl.ZipFile();
  zip.on('error', (error) => zip.outputStream.destroy(error));
  for (const name of ['README.txt', 'INSTALL.txt', 'CHANGELOG.txt']) {
    // 配布先の Windows エディターで文字コードを判別できるようにする。
    const content = readFileSync(join(macro, name), 'utf8').replace(/^\uFEFF/, '').replace(/\r?\n/g, '\r\n');
    zip.addBuffer(Buffer.from('\uFEFF' + content, 'utf8'), name);
  }
  for (const [name, path] of entries) zip.addFile(path, name);
  const temporaryZip = join(staging, filename);
  const written = pipeline(zip.outputStream, createWriteStream(temporaryZip));
  zip.end();
  await written;
  renameSync(temporaryZip, join(out, filename));
  console.log(`Created dist/${filename}`);
} finally {
  rmSync(staging, { recursive: true, force: true });
}
