import { execFileSync } from 'node:child_process';
import { copyFileSync, createWriteStream, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';

import yazl from 'yazl';

import { buildWorkspace, bundleLanguageServer, bundleWindowsRunner, repoRoot } from './lib/language-server-bundle.mts';

const out = join(repoRoot, 'dist');
const macro = join(repoRoot, 'packages', 'hidemaru-mind');
const versionFile = join(macro, 'VERSION.txt');
const version = readFileSync(versionFile, 'utf8').trim();
if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) {
  throw new Error('packages/hidemaru-mind/VERSION.txt には major.minor.patch 形式のバージョンを1つ書いてください。');
}

const documents = ['README.txt', 'INSTALL.txt', 'CHANGELOG.txt'].map((name) => ({
  name,
  text: readFileSync(join(macro, name), 'utf8').replace(/^\uFEFF/, ''),
}));
const iniName = 'hidemaru-mind.ini';
const ini = readFileSync(join(macro, iniName), 'utf8').replace(/^\uFEFF/, '');
const changelog = documents.find(({ name }) => name === 'CHANGELOG.txt');
const latestVersion = /^\[(\d+\.\d+\.\d+)\][ \t]*\r?$/m.exec(changelog?.text ?? '')?.[1];
if (latestVersion !== version) {
  throw new Error('hidemaru-mind の CHANGELOG.txt の最新バージョンを VERSION.txt とそろえてください。');
}

const filename = `hidemaru-mind-${version}.zip`;
const legacyFilename = 'hidemaru-mind.zip';
const picker = 'hidemaru-mind-file-picker.exe';
const hoverPopup = 'hidemaru-mind-hover-popup.exe';
const csharpCompiler = process.platform === 'win32'
  ? join(process.env.SystemRoot ?? 'C:\\Windows', 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe')
  : 'mcs';

buildWorkspace();
mkdirSync(out, { recursive: true });
const staging = mkdtempSync(join(out, '.hidemaru-mind-'));
try {
  for (const [name, source] of [[picker, 'file-picker.cs'], [hoverPopup, 'hover-popup.cs']]) {
    execFileSync(csharpCompiler, [
      '-nologo',
      '-target:winexe',
      '-optimize+',
      '-r:System.Windows.Forms.dll',
      '-r:System.Drawing.dll',
      `-out:${join(staging, name)}`,
      join(macro, source),
    ], { stdio: 'inherit' });
  }

  // .cjs にして、展開先の package.json の type にかかわらず起動できるようにする。
  const server = await bundleLanguageServer(staging, 'mind-language-server.cjs');
  const runner = await bundleWindowsRunner(staging, 'windows-run.cjs');
  const entries = new Map<string, string>();
  for (const name of [
    'hidemaru-mind.mac',
    'hidemaru-mind-definition.mac',
    'hidemaru-mind-rename.mac',
    'hidemaru-mind-complete.mac',
    'hidemaru-mind-diagnostics.mac',
    'hidemaru-mind-diagnostic-jump.mac',
    'hidemaru-mind-references.mac',
    'hidemaru-mind-outline.mac',
    'hidemaru-mind-preview-definition.mac',
    'hidemaru-mind-run-saved.mac',
    'hidemaru-mind.js',
  ]) {
    entries.set(name, join(macro, name));
  }
  entries.set('LICENSE', join(repoRoot, 'LICENSE'));
  entries.set(picker, join(staging, picker));
  entries.set(hoverPopup, join(staging, hoverPopup));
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
  for (const { name, text } of documents) {
    // 配布先の Windows エディターで文字コードを判別できるようにする。
    zip.addBuffer(Buffer.from('\uFEFF' + text.replace(/\r?\n/g, '\r\n'), 'utf8'), name);
  }
  // 秀丸の Unicode INI 読み込みで、日本語のパスを追記できるようにする。
  zip.addBuffer(Buffer.from('\uFEFF' + ini.replace(/\r?\n/g, '\r\n'), 'utf16le'), iniName);
  zip.addBuffer(Buffer.from(`${version}\r\n`, 'ascii'), 'VERSION.txt');
  for (const [name, path] of entries) zip.addFile(path, name);
  const temporaryZip = join(staging, filename);
  const written = pipeline(zip.outputStream, createWriteStream(temporaryZip));
  zip.end();
  await written;
  const temporaryAlias = join(staging, legacyFilename);
  copyFileSync(temporaryZip, temporaryAlias);
  renameSync(temporaryZip, join(out, filename));
  renameSync(temporaryAlias, join(out, legacyFilename));
  console.log(`Created dist/${filename}`);
  console.log(`Created dist/${legacyFilename} (same archive)`);
} finally {
  rmSync(staging, { recursive: true, force: true });
}
