#!/usr/bin/env node
// Copy the napplet build into a soyLI project for publishing on napplet.soy.
//
//   npm run build:napplet
//   node tools/napplet-sync.mjs [soyli-project-dir] [--check]
//
// npm run napplet:release does the build, the sync and `soyli check` in one go.
// The project defaults to $HOF_NAPPLET_PROJECT, then ../hang-on-fren-napplet.
//
// The project is a separate Git repository made with `soyli new`: soyLI
// publishes the project's whole Git tree. The production project rebuilds
// the inline images from a pinned game revision. Standalone projects get
// the complete HTML. Both register the music beds. With --check this runs
// `soyli check` there. It never commits or publishes; review, then
// `soyli checkpoint` and `soyli publish` in the project.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { brotliCompressSync } from 'node:zlib';
import { copyFileSync, existsSync, lstatSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const BUILD_HTML = join(ROOT, 'dist-napplet/index.html');
const ASSETS_DIR = join(ROOT, 'dist-napplet-assets');
const SOYLI = process.env.SOYLI ?? 'soyli';

const args = process.argv.slice(2);
const check = args.includes('--check');
const target = args.find(arg => !arg.startsWith('--')) ?? process.env.HOF_NAPPLET_PROJECT ?? join(ROOT, '../hang-on-fren-napplet');
const project = resolve(target);
const configPath = join(project, 'napplet.json');
if (!existsSync(configPath)) throw new Error(`${project} is not a soyLI project (no napplet.json)`);
if (!existsSync(BUILD_HTML) || !existsSync(join(ASSETS_DIR, 'assets.json'))) {
  throw new Error('Run `npm run build:napplet` first');
}

const soyli = (...args) => execFileSync(SOYLI, args, { cwd: project, stdio: ['ignore', 'inherit', 'inherit'] });

const config = JSON.parse(readFileSync(configPath, 'utf8'));
const template = existsSync(join(project,'hof-art.mjs'));
config.entry = template ? 'dist/index.html' : 'index.html';
config.requires = [...new Set([...(config.requires ?? []), 'resource'])];
const html = readFileSync(BUILD_HTML, 'utf8');
if (Buffer.byteLength(html) > 25 * 1024 * 1024) throw new Error('Napplet HTML exceeds 25 MiB');
if (template) {
  const pack = readFileSync(join(ASSETS_DIR,'inline.hofpack'));
  const encoded = pack.toString('base64');
  const slot = '__HOF_INLINE_ART__';
  const source = html.replace(encoded,slot);
  if (source === html || source.split(slot).length !== 2) throw new Error('Cannot isolate the inline art');
  const revision = execFileSync('git',['rev-parse','HEAD'],{cwd:ROOT,encoding:'utf8'}).trim();
  const files = JSON.parse(pack.subarray(8,8+pack.readUInt32LE(4)).toString());
  const art = {revision, sha256:createHash('sha256').update(pack).digest('hex'), files};
  writeFileSync(join(project,'art.json'),JSON.stringify(art)+'\n');
  // The public history quota counts every distinct template at its full
  // byte length, even when the publisher's Git pack uses deltas.
  const packedTemplate = join(project, 'game.html.br');
  if (existsSync(packedTemplate)) writeFileSync(packedTemplate, brotliCompressSync(source));
  else writeFileSync(join(project, 'index.html'),source);
} else copyFileSync(BUILD_HTML, join(project,'index.html'));
writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`);

const built = JSON.parse(readFileSync(join(ASSETS_DIR, 'assets.json'), 'utf8'));
const registryPath = join(project, 'napplet.assets.json');
const registered = existsSync(registryPath) ? JSON.parse(readFileSync(registryPath, 'utf8')).assets : [];
const wanted = new Map(built.map(asset => [asset.id, asset]));

// soyli assets remove unregisters a resource but leaves its bytes in the
// source tree. One prior soundtrack takes the project over the 40 MiB
// source limit. Only retire exact committed copies of replaced game assets.
function committedAssets() {
  try {
    return JSON.parse(execFileSync('git', ['show', 'HEAD:napplet.assets.json'],
      {cwd:project, encoding:'utf8', stdio:['ignore','pipe','ignore']})).assets;
  } catch { return []; } // A new project has no previous release.
}

for (const asset of registered) {
  const next = wanted.get(asset.id);
  if (!next || next.sha256 !== asset.hash) soyli('assets', 'remove', asset.id);
}
const current = new Map(registered.map(asset => [asset.id, asset.hash]));
for (const asset of built) {
  if (current.get(asset.id) === asset.sha256) continue;
  soyli('assets', 'add', join(ASSETS_DIR, asset.file), asset.id, '--storage', 'external', '--license', config.license ?? 'MIT');
}

const active = JSON.parse(readFileSync(registryPath, 'utf8')).assets;
if (!built.every(next => active.some(a => a.id === next.id && a.hash === next.sha256))) {
  throw new Error('The soyLI asset registry does not match the build');
}
const assetsDir = join(project, 'assets');
if (existsSync(assetsDir) && lstatSync(assetsDir).isDirectory()) {
  for (const old of committedAssets()) {
    const inlined = template && ['art-pack','vehicles-pack'].includes(old.id);
    if (old.storage !== 'external' || !(inlined || wanted.has(old.id)) || !/^[a-f0-9]{64}$/.test(old.hash)) continue;
    if (!['bin','mp4'].some(ext => old.path === 'assets/' + old.hash + '.' + ext)) continue;
    if (active.some(a => a.hash === old.hash || a.path === old.path) ||
        html.includes(old.hash) || JSON.stringify(config).includes(old.hash)) continue;
    const file = join(project,old.path);
    if (!existsSync(file) || !lstatSync(file).isFile()) continue;
    if (createHash('sha256').update(readFileSync(file)).digest('hex') !== old.hash) continue;
    try {
      execFileSync('git', ['ls-files','--error-unmatch','--',old.path], {cwd:project,stdio:'ignore'});
      execFileSync('git', ['diff','--quiet','HEAD','--',old.path], {cwd:project,stdio:'ignore'});
    } catch { continue; }
    unlinkSync(file);
    console.log('Retired previous committed copy of',old.id);
  }
}

const total = built.reduce((sum, asset) => sum + asset.bytes, 0);
console.log(`Synced index.html and ${built.length} external assets (${(total / 1048576).toFixed(1)} MiB) into ${project}.`);
if (template) soyli('build');
if (check) soyli('check');
console.log(`Next, in ${project}: ${check ? '' : 'soyli check, '}soyli dev to try it, then soyli checkpoint "…" and soyli publish.`);
