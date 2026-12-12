// Run after render.py. Trimming happens here, offline, so every frame keeps
// the same pixels per metre and its projected rear-axle contact coordinate.
import { PNG } from 'pngjs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const partial = process.argv[2] === '--partial';
const sources = process.argv.slice(partial ? 3 : 2);
if (!sources.length) throw Error('Pass one or more Blender output directories');
function trim(dir, [file, ax, ay, ...crown]) {
  const png = PNG.sync.read(readFileSync(join(dir, file)));
  const { width, height, data } = png;
  let left = width, top = height, right = -1, bottom = -1;
  for (let y = 0; y < height; ++y) {
    for (let x = 0; x < width; ++x) {
      if (data[4 * (y * width + x) + 3] < 8) continue;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    }
  }
  if (left <= 0 || top <= 0 || right >= width - 1 || bottom >= height - 1 || right < left)
    throw Error('Empty or cropped render ' + file);
  return { png, left, top, w:right-left+1, h:bottom-top+1, ax:ax-left, ay:ay-top, crown };
}

const entries = new Map();
const contacts = new Map();
for (const dir of sources) {
  for (const file of readdirSync(dir)) {
    if (/^car-[a-z]+-contacts\.json$/.test(file)) {
      contacts.set(file.split('-contacts')[0], JSON.parse(readFileSync(join(dir, file))));
    } else if (/^(car-[a-z]+|scooter-rival|hero|hero-hair|stone-hero|hero-wipeout|caveman-wipeout|dino-trex|dino-raptor|mammoth)\.json$/.test(file)) {
      entries.set(file.slice(0,-5), dir);
    }
  }
}
const poses = {hero:9, 'hero-hair':17, 'stone-hero':9, 'scooter-rival':65,
  'hero-wipeout':32, 'caveman-wipeout':32, 'dino-trex':8, 'dino-raptor':8, mammoth:8};
if (!partial && entries.size !== 21 + Object.keys(poses).length) throw Error('Expected all 27 models, two wipeouts and the hair layer');
if (!entries.size && !contacts.size) throw Error('No renders or tyre measurements found');
const previous = key => partial ? JSON.parse(readFileSync('src/vehicle-' + key + '.json')) : {};
const manifest = previous('frames');
const revisions = previous('revisions');
const wheels = contacts.size === 21 ? {} : previous('contacts');
for (const [name, value] of contacts) wheels[name] = value;
for (const name of [...entries.keys()].sort()) {
  if (name.startsWith('car-') && !contacts.has(name)) throw Error('Missing tyre measurements for ' + name);
  const dir = entries.get(name);
  const frames = JSON.parse(readFileSync(join(dir, name + '.json'))).map(f => trim(dir, f));
  if (frames.length !== (poses[name] ?? 13)) throw Error('Incomplete set ' + name);
  // Keep long sequences within mobile texture limits. Four pixels of
  // padding separate the alpha edges of neighbouring WebP tiles.
  const wipeout = name.endsWith('-wipeout');
  let x = 2, y = 2, width = 0, height = 0;
  manifest[name] = frames.map(f => {
    if ((wipeout || name === 'scooter-rival') && x + f.w + 2 > 4096) {
      x = 2;
      y = height + 2;
    }
    const cell = [x, y, f.w, f.h, f.ax, f.ay, ...f.crown];
    x += f.w+4;
    width = Math.max(width, x-2);
    height = Math.max(height, y+f.h+2);
    return cell;
  });
  const sheet = new PNG({ width, height, fill:true });
  frames.forEach((f,i) => {
    const [x,y] = manifest[name][i];
    PNG.bitblt(f.png, sheet, f.left, f.top, f.w, f.h, x, y);
  });
  const output = 'public/art/motor-' + name + '.webp';
  const atlas = join(dir, name + '-atlas.png');
  writeFileSync(atlas, PNG.sync.write(sheet));
  execFileSync('cwebp', ['-quiet', '-q', wipeout ? '86' : /hero$|formula|lambo|ferrari|roadster|continental|bentley|police/.test(name) ? '95' : '89', '-m', '5', atlas, '-o', output]);
  const bytes = readFileSync(output);
  revisions[name] = createHash('sha256').update(bytes).digest('hex').slice(0, 12);
  console.log(name, sheet.width, sheet.height, bytes.length);
}
for (const [file, data] of [['frames', manifest], ['contacts', wheels]]) {
  const lines = Object.keys(data).sort().map(name =>
    '  ' + JSON.stringify(name) + ': ' + JSON.stringify(data[name]));
  writeFileSync('src/vehicle-' + file + '.json', '{\n' + lines.join(',\n') + '\n}\n');
}
writeFileSync('src/vehicle-revisions.json', JSON.stringify(revisions, null, 2) + '\n');
