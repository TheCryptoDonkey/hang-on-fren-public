// Local review only. Run after building the web app and putting any gameplay
// captures in <web root>/review/shots. No review files enter the game bundle.
import { access, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

if (!process.argv[2]) throw new Error('Usage: node tools/art-gallery.mjs <built web root>');
const root = resolve(process.argv[2]);
const src = fileURLToPath(new URL('../src/', import.meta.url));
const poses = await readFile(join(src, 'vehicle-frames.json'), 'utf8').then(JSON.parse).catch(e => {
  if (e.code === 'ENOENT') return {};
  throw e;
});

async function images(dir = '') {
  const result = [];
  for (const file of await readdir(join(root, dir), { withFileTypes: true })) {
    if (file.name.startsWith('.')) continue;
    const path = dir + file.name;
    if (file.isDirectory()) {
      if (dir === 'review/' && !['shots', 'studio'].includes(file.name)) continue;
      result.push(...await images(path + '/'));
    } else if (file.isFile() && /\.(?:webp|jpe?g|gif|avif|png|svg|ico)$/i.test(path)) {
      result.push(path);
    }
  }
  return result;
}

const files = (await images()).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
if (!files.length) throw new Error('No images found in ' + root);
for (const file of files.filter(path => path.startsWith('art/motor-'))) {
  const key = basename(file, '.webp').slice(6);
  if (!poses[key]?.length) console.warn('Showing the full sheet only, no frame list for ' + key);
}

// Use the actual game's drawing code and asset registry. Everything lives in
// one HTML file, including the fallback shapes. The game images stay in place.
const spriteFile = join(src, 'sprites.ts');
const built = await build({
  configFile: false, publicDir: false, logLevel: 'silent',
  plugins: [{
    name: 'review-art', enforce: 'pre',
    transform(code, id) {
      if (id === spriteFile) return code + `
        export { FALLBACKS };
        export { painted } from './paint.js';
        export { drawHair, drawRider } from './rider.js';
        export { PAINTS } from './garage.js';
        export { DUELS } from './rival.js';
      `;
      if (id === join(src, 'asset-url.ts')) return "export const assetUrl = path => '../' + path;";
    },
  }],
  build: {
    write: false, lib: { entry: spriteFile, name: 'ReviewArt', formats: ['iife'] },
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});
const library = (Array.isArray(built) ? built[0] : built).output.find(part => part.type === 'chunk').code;
const json = JSON.stringify({ files, poses, revision: Date.now() }).replaceAll('<', '\\u003c');
const output = join(root, 'review', 'index.html');
const projects = await access(join(root,'review','vehicles.zip')).then(()=>true,()=>false);
await mkdir(join(root, 'review'), { recursive: true });
await writeFile(output, `<!doctype html>
<html lang="en-GB"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Art gallery · Hang On, Fren</title>
<style>${styles()}</style></head><body>
<header><div class="wrap mast"><span class="brand"><i></i> Hang On, Fren</span>
<label class="archive"><input id="archive" type="checkbox" checked> Originals &amp; fallbacks</label>
${projects ? '<a class="models" href="vehicles.zip" download>Blender files ↓</a>' : ''}<a href="#studio" id="studio">Studio</a><button type="button" id="fit" aria-pressed="false">Fit all</button><a class="play" href="../">Play game ↗</a></div></header>
<main>
<section class="hero"><div class="wrap banner">
  <div class="cover"><div class="eyebrow">Grand Tour <span>/</span> Art collection</div>
  <h1>Art gallery</h1><div id="stats"></div></div>
  <div id="feature" aria-hidden="true"></div>
</div></section>
<div class="bar"><div class="wrap toolbar">
  <label class="search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="6.5"/><path d="m15 15 6 6"/></svg>
  <input id="search" type="search" autocomplete="off" placeholder="Search artwork" aria-label="Search artwork"></label>
  <select id="group" aria-label="Category"></select><select id="source" aria-label="Artwork source"></select>
  <div class="switches">
    <button type="button" aria-pressed="false" class="surface" title="Switch transparency background">☀ Daylight</button>
    <button type="button" aria-pressed="false" id="compact"><i></i>Compact</button>
  </div>
</div></div>
<div class="wrap">
  <div class="summary"><span id="results" aria-live="polite"></span><button id="reset" hidden>Clear filters</button></div>
  <div id="gallery"></div>
  <footer><span>Hang On, Fren</span><a href="#top">Back to top ↑</a></footer>
</div>
</main>
<dialog id="viewer" aria-label="Artwork viewer">
<div class="viewerbar"><span id="counter"></span><button type="button" aria-pressed="false" class="surface">☀ Daylight</button>
<button id="close" aria-label="Close viewer" autofocus>✕</button></div>
<div class="lightbox">
 <div class="art" id="full"></div>
 <button class="step" id="prev" aria-label="Previous graphic">‹</button>
 <button class="step" id="next" aria-label="Next graphic">›</button>
</div>
<div class="info"><div><h2 id="caption"></h2><div id="path"></div></div>
<a id="open" target="_blank" rel="noopener">Open file ↗</a></div></dialog>
<script>${library.replaceAll('</script', '<\\/script')}</script>
<script>(${gallery.toString()})(${json}, ReviewArt)</script>
</body></html>`);
console.log('Gallery written to ' + output + ' with ' + files.length + ' image files.');

async function gallery({ files, poses, revision }, art) {
  const $ = id => document.getElementById(id);
  const entries = [];
  const url = path => '../' + path.split('/').map(encodeURIComponent).join('/');
  const words = key => key.replace(/^(?:car|prop|grove|riviera|texture|pickup|horizon|motor|billboard)-/, '')
    .replaceAll(/[-_]+/g, ' ').replace(/\b[a-z]/g, c => c.toUpperCase());
  const active = new Map(Object.entries(art.ART_URLS).map(([key, file]) => [file, key]));
  const hasMotor = key => files.includes('art/motor-' + key + '.webp') && poses[key]?.length;
  const studioFiles = files.filter(f => f.startsWith('review/studio/'));
  const gridCars = ['car-roadster','car-continental','car-ferrari','car-lambo','car-formula','car-alder'];
  const collections = [
    ['studio','Grid',gridCars],
    ['studio-road','On road',[
      'car-continental','car-roadster','car-ferrari','car-lambo','car-formula','car-porsche','car-bentley',
      'car-alder','car-camper','car-police','car-taxi','car-van','car-classic','car-banger',
      'car-bus','car-firetruck','car-plough','car-tractor','car-jeep','car-pickup','car-buggy',
    ]],
    ['studio-detail','Close-ups',[...gridCars,'car-police','stone-hero']],
    ['studio-classics','Classics',['car-classic','car-banger','car-bentley','car-porsche','car-van']],
    ['studio-city','City',['car-taxi','car-police','car-bus','car-camper','car-pickup']],
    ['studio-field','Off-road',['car-buggy','car-jeep','car-plough','car-firetruck','car-tractor']],
    ['studio-stone','600B BC',['stone-hero','dino-trex','dino-raptor','mammoth']],
  ].filter(([id, , keys]) => keys.some(key => studioFiles.includes('review/studio/' + key +
    (id === 'studio-detail' ? '-detail.jpg' : id === 'studio-road' ? '-road.jpg' : '-quarter.jpg'))));
  let collection;
  const viewCount = studioFiles.some(i=>i.endsWith('-road.jpg')) ? 3 : 2;
  const groups = ['Studio', 'Screenshots', 'Riders', 'Garage', 'Vehicles', 'Panoramas', 'Roadside', 'Characters', 'Pickups',
    'Signs & memes', 'Textures', 'Interface', 'Sprite sheets', 'Code fallbacks'];
  const groupFor = key => {
    if (/^(hero|stone-hero|scooter-rival|caveman)-?/.test(key)) return 'Riders';
    if (/^car-/.test(key)) return 'Vehicles';
    if (/^horizon-/.test(key)) return 'Panoramas';
    if (/^texture-/.test(key)) return 'Textures';
    if (/^(pickup-|rose$)/.test(key)) return 'Pickups';
    if (/^(sign-|billboard-|prop-sign|prop-billboard|donkey-thankz)/.test(key)) return 'Signs & memes';
    if (/^(mammoth|dino-|finish-|victory-|ufo)/.test(key)) return 'Characters';
    if (/^(grove-|riviera-|prop-|hazard-)/.test(key)) return 'Roadside';
    return 'Interface';
  };
  // Lettered vehicles have a separate set of views from the left.
  const vehicleAngles = ['Rear', '2°', '4°', '6°', '9°', '12°', '16°',
    '−2°', '−4°', '−6°', '−9°', '−12°', '−16°'];
  const heroAngles = poses.hero?.length === 9
    ? ['Straight', 'Right 25%', 'Right 50%', 'Right 75%', 'Right 100%',
      'Left 25%', 'Left 50%', 'Left 75%', 'Left 100%']
    : ['Straight', 'Half lean', 'Full lean'];
  for (const file of files) {
    const key = file.split('/').at(-1).replace(/\.[^.]+$/, '');
    if (key === 'stone-rollers') continue; // Packed wheel coordinates, shown on the cart below.
    const item = { file, src: url(file), key, name: words(key) };
    if (file.startsWith('review/') || key.startsWith('motor-')) item.src += '?review=' + revision;
    if (file.startsWith('review/studio/')) {
      const id = key.replace(/-(quarter|rear|road|detail)$/, '');
      const model = { 'car-alder':'Alder Valley van', 'car-formula':'ForgeSworn.dev', 'car-ferrari':'488 · R0SE 21',
        'car-continental':'Continental · N1 NDY','car-bentley':'Vintage Bentley · N1 NDY','car-police':'Police · JED F3D',
        'car-lambo':'Huracán · K1TH M00T', 'car-roadster':'MX-5 · AJ M4N', 'stone-hero':'DNI & Monkey', 'dino-trex':'T. rex',
        'dino-raptor':'Raptor', 'car-van':'Flower truck', 'car-banger':'Hatchback', 'car-bus':'600 · Prague' }[id] || words(id);
      const angle = key.endsWith('road') ? 'In game · staged' : key.endsWith('rear') ?
        (id.startsWith('dino-') ? 'Front' : 'Rear') : id === 'stone-hero' ? 'Front ¾' : 'Three-quarter';
      const detail = key.endsWith('-detail');
      const caption = { 'car-roadster':'AJ · Roadster cockpit', 'car-continental':'Bentley Continental GT · N1 NDY',
        'car-formula':'ForgeSworn.dev · Sidepod', 'car-ferrari':'488 · R0SE 21',
        'car-lambo':'Huracán · K1TH M00T', 'car-alder':'Crypto Donkey · Grid Response',
        'car-police':'Police · JED F3D', 'stone-hero':'DNI & Monkey · 600B BC' }[id];
      entries.push({ ...item, id, detail, name:detail ? caption : model + '  /  ' + angle, group:'Studio', type:'Studio' });
    } else if (file.startsWith('review/shots/')) {
      entries.push({ ...item, group: 'Screenshots', type: 'In play' });
    } else if (key.startsWith('motor-')) {
      const model = key.slice(6);
      const angles = model === 'hero' || model === 'stone-hero' ? heroAngles :
        model === 'hero-hair' ? poses[model].map((_,i) => 'Sweep ' + (i-8)) :
        model.endsWith('-wipeout') ? poses[model].map((_,i) => 'Frame ' + (i+1)) :
        model === 'scooter-rival' ? poses[model].map((_,i) =>
          ['Upright','Half right','Full right','Half left','Full left'][Math.floor(i/13)]+' · '+vehicleAngles[i%13]) :
        /^(mammoth|dino-)/.test(model) ? poses[model].map((_,i) => 'Stride ' + (i+1)) : vehicleAngles;
      for (const [i, crop] of (poses[model] || []).entries()) {
        const angle = angles[i] || 'View ' + (i + 1);
        entries.push({ ...item, key: model, angle, name: words(model) + ' · ' + angle,
          group: groupFor(model), type: 'Blender', crop });
      }
      entries.push({ ...item, name: words(model), group: 'Sprite sheets', type: 'Sheet' });
    } else {
      const sprite = active.get(item.src);
      const replacement = key === 'finish-line-girls' && files.includes('art/finish-riviera.webp') ||
        key === 'finish-line-cavewomen' && files.includes('art/finish-stone.webp');
      const original = file.startsWith('art/') && (replacement || hasMotor(key) ||
        (hasMotor('hero') && /^hero-(?:straight|lean)/.test(key)) || (!sprite && !/^finish-(riviera|stone)$/.test(key)));
      const group = file.startsWith('pickups/') ? 'Pickups' : file.startsWith('memes/') ? 'Signs & memes' : groupFor(key);
      entries.push({ ...item, group, type: original ? 'Original' : 'In game' });
    }
  }
  const store = new art.SpriteStore();
  for (const key of Object.keys(art.FALLBACKS)) {
    const fallback = (art.ART_URLS[key] && files.includes(art.ART_URLS[key].slice(3))) ||
      (key === 'caveman-lean-right' && hasMotor('stone-hero'));
    entries.push({ key, name: words(key), group: fallback ? 'Code fallbacks' : groupFor(key),
      type: fallback ? 'Fallback' : 'Code', file: 'sprites.ts / ' + key });
  }

  // Only the composited roadside posters and the branded petrol can require
  // source images. Use the exact same builders as the game after those arrive.
  const layers = ['badge-billion', 'badge-anvil', 'pickup-sacredstone', 'pickup-wholecake', 'rose', 'prop-gate', 'prop-sign', 'pickup-petrol', 'billboard-rose-art', 'billboard-donkey-cake-art'];
  // Pixel readback for custom paint requires the normal local HTTP preview.
  if (location.protocol !== 'file:') layers.push('hero-straight', 'hero-hair', 'scooter-rival', 'caveman-straight',
    'hero-wipeout', 'caveman-wipeout', 'stone-rollers');
  const composites = new art.SpriteStore();
  await art.loadSpritesInto(composites, undefined, layers.filter(k => files.includes(art.ART_URLS[k]?.slice(3))));
  // Show the actual jointed hair attached to the rider for each bank.
  if (composites.has('hero-hair') && composites.has('hero-straight')) {
    const riders = entries.filter(e => e.key === 'hero' && e.crop);
    riders.forEach((item,i) => {
      const lean = i <= 4 ? i/4 : (4-i)/4;
      const c = document.createElement('canvas');
      c.width = c.height = 560;
      art.drawRider(c.getContext('2d'),composites,{x:280-lean*88, y:530, size:493, lean, yaw:0,
        bob:0,wipeout:0,spin:0,speed:1,time:1});
      item.canvas = c;
      item.src = '';
    });
  }
  // Draw the exact in-game sequence at race speed, then repeat at half
  // speed. A static frame represents each replay on the overview sheet.
  const action = [];
  const replay = (key,name,lean=0) => {
    if (!composites.has(key)) return;
    const canvas = document.createElement('canvas');
    canvas.width = 896;
    canvas.height = 504;
    const set = key.startsWith('caveman') ? 'caveman' : 'hero';
    const rolling = key === 'caveman-straight';
    function draw(c,time) {
      const ctx = c.getContext('2d');
      ctx.clearRect(0,0,c.width,c.height);
      const cycle = time%4.8;
      const t = (cycle < 1.85 ? cycle : (cycle-1.85)/2)/1.1;
      const size = rolling ? 427 : lean ? 477 : set==='hero' ? 268 : 308;
      art.drawRider(ctx,composites,{set,x:448-lean*90,y:458,size,
        lean:rolling ? Math.sin(time*.72) : lean,yaw:0,bob:0,
        travelM:time*1.3,speedMps:1.3,wipeout:rolling || lean || t>=1 ? 0 : t,spin:0,speed:1,time});
    }
    draw(canvas,.49);
    action.push({key,name,canvas,draw,file:art.ART_URLS[key].slice(3)});
  };
  for (const side of [-1,1]) {
    const left = side<0;
    replay('hero-straight',left ? 'DNI · Left turn' : 'DNI · Right turn',side);
    if (left) replay('hero-wipeout','DNI · Wipeout · 1× then ½×');
    else replay('caveman-wipeout','DNI & Monkey · Spin · 1× then ½×');
    if (left) {
      const pass = entries.find(item=>item.key==='fren-left-staged');
      if (pass) action.push({...pass,name:'Fren · Inside pass'});
    } else replay('caveman-straight','DNI & Monkey · Rolling stone');
  }
  if (action.length) {
    const ids = action.map((_,i) => 'action-'+i);
    collections.splice(2,0,['studio-action','Riders',ids]);
    action.forEach((item,i) => entries.push({...item,group:'Studio',type:'Studio',id:ids[i],detail:true}));
  }
  const signs = [...art.buildSignVariants(composites), ...art.buildBillboardVariants(composites)];
  art.buildSponsorStrip(composites);
  signs.push('sign-sponsors');
  if (composites.has('prop-gate')) signs.push('prop-gate');
  if (composites.has('pickup-petrol')) {
    art.brandPetrol(composites);
    signs.push('pickup-petrol');
  }
  for (const key of signs) entries.push({ key, name: key === 'pickup-petrol' ? 'Branded petrol' : words(key),
    group: groupFor(key), type: 'Composite', file: 'sprites.ts / ' + key });

  function paint(key, material, name, colour) {
    if (!composites.has(key)) return;
    const base = composites.get(key);
    const sprite = colour ? art.painted(base, material, colour) : base;
    let canvas = sprite.canvas;
    if (key === 'hero-straight' && sprite.headX !== undefined) {
      canvas = document.createElement('canvas');
      canvas.width = sprite.w + 120;
      canvas.height = sprite.h + 64;
      const ctx = canvas.getContext('2d');
      ctx.translate(canvas.width / 2, canvas.height);
      ctx.drawImage(sprite.canvas, -sprite.axleX, -sprite.axleY);
      art.drawHair(ctx, composites, sprite, 1, 0, 0, 0, 0, material === 'ghost');
    }
    entries.push({ key, name, group: 'Garage', type: 'Composite', file: 'paint.ts / ' + material,
      canvas, ghost: material === 'ghost' });
  }
  for (const [i, duel] of art.DUELS.entries()) paint('scooter-rival', 'rival', duel.name, i && duel.colour);
  for (const [key, material, label] of [['hero-straight','scooter','Scooter'], ['caveman-straight','cart','Cart']]) {
    for (const [i, colour] of art.PAINTS.entries()) paint(key, material, label + ' · ' + colour.name, i && colour.colour);
    paint(key, 'ghost', label + ' · Ghost', '#67ffe2');
  }

  const rank = { Studio: 0, Blender: 0, 'In game': 1, Code: 2, Composite: 3, Original: 4 };
  entries.sort((a, b) => groups.indexOf(a.group) - groups.indexOf(b.group)
    || (rank[a.type] ?? 5) - (rank[b.type] ?? 5));
  $('studio').hidden = !entries.some(i => i.group === 'Studio');
  const count = fn => entries.filter(fn).length;
  const totalPoses = count(item => item.crop);
  const shots = count(item => item.group === 'Screenshots');
  document.title = entries.length + ' graphics · Hang On, Fren';
  $('stats').textContent = [entries.length + ' graphics', totalPoses && totalPoses + ' Blender poses',
    shots && shots + ' screenshots'].filter(Boolean).join('   /   ');
  for (const [label, value] of [['All categories', ''], ...groups.map(g => [g, g])]) {
    const n = count(item => !value || item.group === value);
    if (n) $('group').add(new Option(label + ' (' + n + ')', value));
  }
  const sourceMatches = (item, value) => !value || item.type === value ||
    value === 'Active' && ['In game','Code','Composite','Blender'].includes(item.type);
  for (const [label, value] of [['All sources',''],['Active art','Active'],['Originals','Original'],
    ['Blender views','Blender'],['Code sprites','Code'],['Composites','Composite'],['Fallbacks','Fallback'],
    ['Screenshots','In play'],['Sheets','Sheet']]) {
    if (entries.some(item => sourceMatches(item, value))) $('source').add(new Option(label, value));
  }

  function element(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text) node.textContent = text;
    return node;
  }

  // CSS clips each atlas crop without decoding another bitmap per angle. Both
  // the grid and the viewer use the same rectangle, including its source ratio.
  function preview(item, target, full = false) {
    if (!item.src) {
      const canvas = item.canvas ??= (item.type === 'Composite' ? composites : store).get(item.key).canvas;
      // Reuse the original canvas across filter changes. Only the open
      // lightbox needs its own copy, with the thumbnail still behind it.
      const drawing = full ? canvas.cloneNode() : canvas;
      if (full) drawing.getContext('2d').drawImage(canvas, 0, 0);
      if (item.ghost) drawing.style.opacity = '.64';
      target.append(drawing);
      if (item.draw && (full || location.hash==='#studio-action') &&
          !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        const play = now => {
          if (!target.isConnected || drawing.parentNode!==target ||
              (full ? !dialog.open : location.hash!=='#studio-action')) return;
          if (full || !dialog.open) item.draw(drawing,now/1000);
          requestAnimationFrame(play);
        };
        requestAnimationFrame(play);
      }
      if (target === $('full')) $('path').textContent = item.file + ' · ' + canvas.width + ' × ' + canvas.height + ' px';
      return;
    }
    const image = new Image();
    image.alt = '';
    image.decoding = 'async';
    image.loading = full || location.hash === '#overview' ? 'eager' : 'lazy';
    if (item.crop) {
      const [x,y,w,h] = item.crop;
      const mask = element('span', 'crop');
      mask.style.setProperty('--ratio', String(w/h));
      image.style.left = -100*x/w + '%';
      image.style.top = -100*y/h + '%';
      image.style.visibility = 'hidden';
      mask.append(image);
      target.append(mask);
    } else target.append(image);
    image.onload = () => {
      if (item.crop) {
        image.style.width = 100*image.naturalWidth/item.crop[2] + '%';
        image.style.visibility = '';
      }
      const size = item.crop?.slice(2,4) || [image.naturalWidth, image.naturalHeight];
      if (target === $('full') && target.contains(image)) $('path').textContent = item.file + ' · ' + size.join(' × ') + ' px';
    };
    image.onerror = () => target.replaceChildren(element('span', 'missing', 'Image unavailable'));
    image.src = item.src;
  }

  const spotlight = entries.find(i => i.key === 'car-alder' && i.angle === '16°') ||
    entries.find(i => i.key === 'car-classic' && i.name.endsWith('16°')) ||
    entries.find(i => i.key === 'car-classic');
  if (spotlight) preview(spotlight, $('feature'), true);
  if (files.includes('art/horizon-day.webp')) document.querySelector('.hero').classList.add('coast');

  const dialog = $('viewer');
  let filtered = [];
  let current = 0;
  function show(index) {
    current = (index + filtered.length) % filtered.length;
    const item = filtered[current];
    $('caption').textContent = item.name;
    $('counter').textContent = (current+1) + ' / ' + filtered.length + '  ·  ' + item.type;
    $('path').textContent = item.file;
    $('full').replaceChildren();
    preview(item, $('full'), true);
    $('open').hidden = !item.src;
    $('open').textContent = item.crop ? 'Open sheet ↗' : 'Open file ↗';
    if (item.src) $('open').href = item.src;
    if (!dialog.open) dialog.showModal();
  }

  const archived = item => item.type === 'Original' || item.type === 'Fallback';
  function render() {
    const detail = collection?.[0] === 'studio-detail' || collection?.[0] === 'studio-action';
    const road = collection?.[0] === 'studio-road';
    const query = $('search').value.trim().toLowerCase().replaceAll('−', '-').split(/\s+/);
    const group = $('group').value;
    const source = $('source').value;
    filtered = entries.filter(i => {
      if (location.hash === '#overview' && !$('archive').checked && archived(i)) return false;
      if (collection && (!collection[2].includes(i.id) || i.detail !== detail)) return false;
      if (road && !i.key.endsWith('-road')) return false;
      if ((group && group !== i.group) || !sourceMatches(i, source)) return false;
      const haystack = [i.key, i.file, i.name, i.group, i.type].join(' ').toLowerCase().replaceAll('−', '-');
      return query.every(word => haystack.includes(word));
    });
    if (collection) {
      const keys = collection[2];
      filtered.sort((a,b) => keys.indexOf(a.id) - keys.indexOf(b.id));
      const n = new Set(filtered.map(e => e.id)).size;
      document.body.style.setProperty('--cars', String(road ? Math.ceil(n/3) : detail ? Math.ceil(n/2) : n));
      document.body.style.setProperty('--angles', String(road ? 3 : detail ? 2 : viewCount));
    }
    $('results').textContent = filtered.length + ' of ' + entries.length + ' graphics';
    $('reset').hidden = filtered.length === entries.length;
    const fragment = document.createDocumentFragment();
    if (!filtered.length) fragment.append(element('p', 'empty', 'No matching graphics. Try another name or clear the filters.'));
    let grid;
    filtered.forEach((item, i) => {
      if (filtered[i-1]?.group !== item.group) {
        const group = item.group;
        const title = element('h2', 'category', group);
        if (collection) {
          const tabs = element('nav','collections');
          for (const [id,label] of collections) {
            const a = element('a', '', label);
            a.href = '#' + id;
            if (id === collection[0]) a.setAttribute('aria-current','page');
            tabs.append(a);
          }
          title.append(tabs);
        }
        title.append(element('small', '', String(filtered.filter(entry => entry.group === group).length)));
        grid = element('div', group === 'Studio' ? 'grid wide studio' : group === 'Screenshots' || group === 'Panoramas' ? 'grid wide' : 'grid');
        fragment.append(title,grid);
      }
      const card = element('button', archived(item) ? 'card archived' : 'card');
      card.title = item.name + ' · ' + item.type + ' · ' + item.file;
      card.setAttribute('aria-label', card.title);
      const stage = element('span', 'art');
      if (road) {
        // The outside of a bend shifts the lane centre in the staged shot.
        if (/^car-(bus|firetruck|plough|tractor|alder)$/.test(item.id)) stage.classList.add('tall');
        if (/^car-(bentley|jeep)$/.test(item.id)) stage.style.setProperty('--lane','18%');
        if (/^car-(porsche|banger)$/.test(item.id)) stage.style.setProperty('--lane','27.5%');
      }
      const meta = element('span', 'meta');
      const name = road ? item.name.split('  /  ')[0] :
        collection ? item.name.replace('Three-quarter','¾').replace('In game · staged','Staged') : item.name;
      const label = element('strong', '', item.angle ? words(item.key) : name);
      if (item.angle) label.append(element('span', '', ' · ' + item.angle));
      meta.append(label, element('small', item.type === 'Blender' ? 'mint' : '', item.type));
      preview(item, stage);
      if (item.angle) stage.append(element('span', 'angle', item.angle));
      card.append(stage,meta);
      card.onclick = () => show(i);
      grid.append(card);
    });
    $('gallery').replaceChildren(fragment);
    const headerBottom = document.querySelector('.hero').getBoundingClientRect().bottom;
    if (headerBottom < 0) window.scrollBy(0, headerBottom);
  }
  $('search').oninput = $('group').onchange = $('source').onchange = render;
  $('reset').onclick = () => {
    $('search').value = $('group').value = $('source').value = '';
    render();
  };
  $('compact').onclick = () => $('compact').setAttribute('aria-pressed', document.body.classList.toggle('compact'));
  const surface = document.querySelectorAll('.surface');
  for (const button of surface) button.onclick = () => {
    const day = document.body.classList.toggle('day');
    for (const peer of surface) {
      peer.textContent = day ? '☾ Dark' : '☀ Daylight';
      peer.setAttribute('aria-pressed',day);
    }
  };
  $('next').onclick = () => show(current+1);
  $('prev').onclick = () => show(current-1);
  $('close').onclick = () => dialog.close();
  dialog.onclick = e => { if (e.target === dialog) dialog.close(); };
  document.onkeydown = e => {
    if (dialog.open && e.key === 'ArrowLeft') show(current-1);
    if (dialog.open && e.key === 'ArrowRight') show(current+1);
    if (!dialog.open && e.key === '/' && document.activeElement !== $('search')) {
      e.preventDefault();
      $('search').focus();
    }
  };
  let start = 0;
  $('full').ontouchstart = e => { start = e.touches[0].clientX; };
  $('full').ontouchend = e => {
    const dx = e.changedTouches[0].clientX - start;
    if (Math.abs(dx) > 60) show(current + (dx < 0 ? 1 : -1));
  };
  function fitGrid() {
    if (!document.body.classList.contains('overview')) return;
    const gallery = $('gallery');
    const cols = Math.max(1, Math.round(Math.sqrt(filtered.length * gallery.clientWidth / (Math.max(1, gallery.clientHeight) * 1.34))));
    gallery.style.setProperty('--cols', cols);
    gallery.style.setProperty('--rows', Math.ceil(filtered.length / cols));
  }
  $('archive').onchange = () => { render(); fitGrid(); };
  function overview(fit) {
    const leaving = !fit && document.body.classList.contains('overview');
    document.body.classList.toggle('overview', fit);
    $('fit').setAttribute('aria-pressed', fit);
    $('fit').textContent = fit ? 'Browse' : 'Fit all';
    if (fit && (filtered.length < entries.length || !$('archive').checked)) $('reset').click();
    if (leaving && !$('archive').checked && !collection) render();
    if (fit) window.scrollTo(0,0);
    fitGrid();
  }
  $('fit').onclick = () => {
    location.hash = location.hash === '#overview' ? 'top' : 'overview';
  };
  function route() {
    collection = collections.find(([id]) => location.hash === '#' + id);
    const studio = !!collection;
    document.body.classList.toggle('exhibit', studio);
    document.body.classList.toggle('details', ['studio-detail','studio-action'].includes(collection?.[0]));
    document.body.classList.toggle('onroad', collection?.[0] === 'studio-road');
    $('studio').textContent = studio ? 'Browse' : 'Studio';
    $('studio').href = studio ? '#top' : '#studio';
    if (studio || $('group').value === 'Studio') {
      $('search').value = $('source').value = '';
      $('group').value = studio ? 'Studio' : '';
      render();
      window.scrollTo(0,0);
    }
    overview(location.hash === '#overview');
  }
  window.addEventListener('hashchange', route);
  window.addEventListener('resize', fitGrid);
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !dialog.open && (collection || location.hash === '#overview')) location.hash = 'top';
  });
  render();
  route();
}

function styles() {
  return `
*{box-sizing:border-box}
:root{color-scheme:dark;--mint:#76f7c5;--yellow:#ffcf65;--line:#29394a;--quiet:#b3c4d3;--ground:#192c3b;--tile:#1d3244}
body{margin:0;background:#0c131f;color:#f6f8ff;font:15px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
body.day{--ground:#eaf1f5;--tile:#dce5eb}
a{color:var(--mint);text-decoration:none}a:hover{text-decoration:underline}
button,input,select{font:inherit;color:inherit}
button,select{cursor:pointer}
button,select,.search{background:#162334;border:1px solid #34485c;border-radius:9px;padding:.63em .9em}
button:hover,select:hover{border-color:var(--mint)}
button:focus-visible,a:focus-visible,select:focus-visible,.search:focus-within{outline:3px solid var(--yellow);outline-offset:3px}
button[aria-pressed=true]{background:var(--mint);color:#0d2132;border-color:var(--mint)}
.wrap{width:min(94%,1560px);margin-inline:auto}
.mast,.summary,footer,.viewerbar,.info{display:flex;align-items:center;justify-content:space-between;gap:12px}
.models{margin-left:auto;color:var(--yellow);font-size:14px}.models+#studio{margin-left:4px}#studio{margin-left:auto;font-size:14px}@media(max-width:680px){.models{display:none}.models+#studio{margin-left:auto}}#fit{font-size:13px;padding:.42em .82em;white-space:nowrap}
.studio{grid-template-columns:repeat(3,minmax(0,1fr))}
.exhibit .hero,.exhibit .bar,.exhibit footer,.exhibit .summary,.exhibit .category small{display:none}
.exhibit .category{margin:0;padding:4px 0 13px;flex-wrap:wrap;gap:12px}
.collections{display:flex;gap:3px;font:600 14px -apple-system,sans-serif;letter-spacing:normal;flex-wrap:wrap}
.collections a{color:var(--quiet);padding:6px 10px;border-radius:7px}
.collections a[aria-current]{background:var(--mint);color:#0c131f}
@media(max-width:940px){.exhibit .category:after{display:none}.collections{font-size:12px}.collections a{padding:5px 7px}}
.exhibit .category:after{content:'600 BILLION   /   ForgeSworn.dev';text-align:right;font:700 13px -apple-system,sans-serif;color:var(--yellow);letter-spacing:.05em;background:none;height:auto}
.exhibit .grid.studio{grid-auto-flow:column;grid-template-columns:repeat(var(--cars),minmax(0,1fr));grid-template-rows:repeat(var(--angles),minmax(0,1fr));gap:10px}
.exhibit .wrap{width:min(96%,2100px)}.exhibit .grid.studio .card{background:#0f1c2b}.exhibit .card .meta strong{font-size:clamp(11px,1vw,16px)}
.exhibit .studio .meta{padding:8px 9px}.exhibit .studio small{display:none}
.exhibit:not(.details) .studio .meta strong{font-size:clamp(10px,.89vw,16px)}
.exhibit.details .grid.studio,.exhibit.onroad .grid.studio{grid-auto-flow:row}
.exhibit .studio .art{aspect-ratio:auto;height:min(calc(56vw / var(--cars)),calc((100dvh - 126px)/var(--angles) - 52px));background:linear-gradient(180deg,#19222c,#344352)}
.exhibit.onroad .studio .art{height:min(13vw,calc((100dvh - 126px)/3 - 52px))}
/* The staged pass always puts the near vehicle in the left lane. Keep
   the full screenshot in the viewer and focus the grid on its wheels. */
.exhibit.onroad .studio .art>img{position:absolute;width:min(370cqw,371cqh);height:auto;left:50%;top:50%;transform:translate(calc(-1 * var(--lane,23.5%)),-60%)}
.exhibit.onroad .studio .art.tall>img{width:min(320cqw,338cqh);transform:translate(-20%,-52%)}
@media(max-width:740px),(max-height:470px){
.exhibit .grid.studio{grid-auto-flow:row;grid-template-columns:1fr;grid-template-rows:none}
.exhibit .studio .art,.exhibit.onroad .studio .art{height:auto;aspect-ratio:1.67}
.exhibit.onroad .grid.studio{grid-template-columns:repeat(2,minmax(0,1fr))}
.exhibit.onroad .studio .art{aspect-ratio:1.1}
.exhibit .category:after{font-size:10px}
}
@media(max-width:480px){.mast .brand i{display:none}.mast .brand{font-size:11px}.mast .play,#studio,#fit{font-size:11px}.mast{gap:6px}}
.overview .hero,.overview .bar,.overview .category,.overview .summary,.overview .meta,.overview .angle,.overview footer{display:none}
.archive{display:none;font-size:13px;color:var(--yellow);cursor:pointer}
.archive input{accent-color:var(--yellow);margin:0}
.overview .archive{display:flex;gap:7px;align-items:center;margin-left:auto}
.overview .card.archived{border-color:#c89a4b}
@media(max-width:850px){.overview .models{display:none}}
@media(max-width:660px){.overview .mast .brand{display:none}.overview .archive{margin:0;font-size:11px}}
.overview main .wrap{width:calc(100% - 6px)}
.overview #gallery{height:calc(100dvh - 63px);display:grid;gap:2px;grid-template-columns:repeat(var(--cols),minmax(0,1fr));grid-template-rows:repeat(var(--rows),minmax(0,1fr))}
.overview .grid{display:contents}
.overview .card{height:100%;min-height:0;border-radius:2px;display:block}
.overview .card .art{width:100%;height:100%;aspect-ratio:auto;background-size:12px 12px}
@media(max-width:390px){.mast{gap:5px}.mast .brand{font-size:13px}.mast .brand i{display:none}}
.mast{height:59px;font-weight:800}
.brand,h1,h2{font-family:"Arial Black","Trebuchet MS",sans-serif;font-weight:900;letter-spacing:-.035em;margin:0}
.brand{text-transform:uppercase;font-size:19px;display:flex;align-items:center;gap:12px;transform:skewX(-9deg)}
.brand i,#compact i{display:inline-block;background:conic-gradient(var(--mint) 25%,transparent 0 50%,var(--mint) 0 75%,transparent 0) 0 0/12px 12px;width:30px;height:18px}
.play{font-size:14px}.hero{background:#154355;position:relative;overflow:hidden;border-block:1px solid #35485a}
.hero.coast{background:linear-gradient(99deg,#081421 5%,#0a1a2cef 25%,#142539a8 43%,#15273e33 68%,#1a305633),url(../art/horizon-day.webp) center 53%/cover}
.coast:before,.coast:after{content:"";position:absolute;inset:59% 0 0}
.coast:before{background:linear-gradient(185deg,#39485b,#1e2c40 43%,#0d1b30 80%);clip-path:polygon(25% 100%,100% 0,100% 100%)}
.coast:after{background:repeating-linear-gradient(117deg,#fff1d1 0 44px,#d74338 44px 88px);clip-path:polygon(25% 100%,100% 0,100% 6%,33% 100%);mask:linear-gradient(90deg,transparent 31%,#000 66%)}
.banner{position:relative;z-index:1;display:flex;align-items:center;min-height:clamp(176px,16vw,236px)}
.cover{position:relative;z-index:1;padding:22px 0}
.eyebrow,#stats,.category small,.meta small,.summary,#counter{font-weight:700;font-size:12px;letter-spacing:.09em;text-transform:uppercase}
.eyebrow{color:var(--mint)}.eyebrow span{color:var(--yellow);margin:0 8px}
h1{font-size:clamp(48px,5.7vw,87px);line-height:1.05;transform:skewX(-8deg);margin:7px 0 13px;color:white;text-shadow:0 4px 0 #132134}
#stats{color:#fff6d4;letter-spacing:.045em;white-space:pre-wrap}
#feature{position:absolute;right:8%;bottom:8%;width:38%;height:83%;display:grid;place-items:center;container-type:size;filter:drop-shadow(0 10px 9px #061a2599)}
.bar{position:sticky;top:0;z-index:3;background:#0c131ffa;border-bottom:1px solid var(--line)}
.toolbar{display:grid;grid-template-columns:minmax(160px,1fr) minmax(120px,225px) minmax(105px,176px) auto;gap:12px;padding:17px 0}
.search{display:flex;gap:9px;align-items:center}
.search input{min-width:0;background:none;border:0;width:100%;outline:0}
.search input::placeholder{color:var(--quiet)}
.search svg{width:20px;height:20px;fill:none;stroke:var(--quiet);stroke-width:2;flex:none}
.switches{display:flex;gap:9px}
.switches button,.surface,#close,.play{white-space:nowrap;font-weight:700}
#compact i{background:linear-gradient(to right,currentColor 74%,transparent 0) 0 0/6px 6px;mask:linear-gradient(currentColor 74%,transparent 0) 0 0/6px 6px;width:17px;height:17px;vertical-align:-3px;margin-right:7px}
.summary{color:var(--quiet);padding:18px 0 0;letter-spacing:.04em}
#reset{padding:.3em .6em;color:var(--yellow)}
.category{font-size:clamp(21px,2vw,29px);display:flex;align-items:center;gap:11px;padding:12px 0;margin-top:11px}
.category:first-child{margin-top:0}
.category:after{content:"";flex:1;height:1px;background:linear-gradient(90deg,#34465b,transparent)}
.category small{background:#233245;color:var(--mint);letter-spacing:0;padding:3px 8px;border-radius:7px}
.grid{display:grid;gap:14px;grid-template-columns:repeat(auto-fill,minmax(189px,1fr))}
.grid.wide{grid-template-columns:repeat(auto-fill,minmax(293px,1fr))}
.compact .grid{gap:7px;grid-template-columns:repeat(auto-fill,minmax(113px,1fr))}
.compact .grid.wide{grid-template-columns:repeat(auto-fill,minmax(183px,1fr))}
.card{min-width:0;padding:0;border-radius:12px;overflow:hidden;text-align:left;background:#121e2c;border-color:#2b394b;transition:transform .15s,border-color .15s}
.card:hover{border-color:var(--mint);transform:translateY(-2px)}
.art{display:grid;place-items:center;position:relative;container-type:size;overflow:hidden;background:conic-gradient(var(--tile) 25%,var(--ground) 0 50%,var(--tile) 0 75%,var(--ground) 0) 0 0/24px 24px}
.card .art{aspect-ratio:1.42;width:100%}
.wide .card .art{aspect-ratio:1.68}
.art>img,.art>canvas,#feature>img{width:100cqw;height:100cqh;object-fit:contain}
.card .art>img,.card .art>canvas{width:91cqw;height:89cqh}.wide .art>img{width:100cqw;height:100cqh}
.crop{display:block;position:relative;overflow:hidden;aspect-ratio:var(--ratio);width:min(96cqw,calc(94cqh * var(--ratio)))}
.card .crop{width:min(90cqw,calc(86cqh * var(--ratio)))}
.crop img{display:block;position:absolute;max-width:none}
.meta{display:flex;flex-direction:column;gap:3px;padding:11px 13px}
.meta strong{font-size:14px;font-weight:650;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.meta small{font-size:10px;color:var(--quiet)}.meta small.mint{color:var(--mint)}
.compact .meta{padding:6px}.compact .meta strong{font-size:12px}.compact .meta small,.compact .meta strong span{display:none}
.angle{display:none}.compact .angle{display:block;position:absolute;top:2px;right:3px;color:#fff6d6;font-size:10px;font-weight:bold;background:#0a1729dc;padding:1px 4px;border-radius:4px}
.compact .card{border-radius:7px}
.empty{padding:64px 0;color:var(--quiet);text-align:center}
footer{border-top:1px solid var(--line);padding:27px 0;color:var(--quiet);margin-top:40px}
body:has(dialog[open]){overflow:hidden}
dialog{border:1px solid #486476;background:#0f1b2a;color:white;border-radius:16px;width:min(95vw,1440px);padding:0;max-height:96dvh}
dialog::backdrop{background:#02060ddd}
.viewerbar,.info{padding:13px 18px}.viewerbar{font-size:13px}#counter{margin-right:auto;color:var(--mint)}
.lightbox{position:relative}#full{width:100%;height:min(70dvh,900px)}
.step{width:44px;height:56px;position:absolute;top:50%;transform:translateY(-50%);background:#0b1b2bdd;font:32px/1 Arial;padding:0}
#prev{left:12px}#next{right:12px}
.info>div{min-width:0}#open{flex:none;font-weight:bold}#caption{font-size:21px}
#path{font:12px ui-monospace,monospace;color:var(--quiet);overflow-wrap:anywhere;margin-top:5px}
.missing{color:var(--yellow);font-size:13px}
@media (max-width:940px){
.toolbar{grid-template-columns:1fr 1fr;gap:9px;padding:11px 0}
.search,.switches{grid-column:span 1}.switches{grid-column:2;grid-row:1}.switches button{flex:1}
select{width:100%}.grid{grid-template-columns:repeat(auto-fill,minmax(151px,1fr));gap:10px}
}
@media (max-width:600px){
.wrap{width:92%}.mast{height:49px}.brand{font-size:15px;gap:7px}.brand i{width:20px}.play{font-size:13px}
.hero.coast{background-position:56% 50%}.banner{min-height:158px}
.cover{padding:18px 0;width:68%}h1{font-size:clamp(31px,8.9vw,48px);margin:10px 0}
.eyebrow,#stats{font-size:10px;text-shadow:0 1px 4px #04202d}.eyebrow span{margin:0 2px}
#stats{max-width:195px;line-height:1.75}
#feature{width:35%;height:68%;right:-1%;bottom:13%}
.toolbar{font-size:13px;gap:7px;grid-template-columns:repeat(2,minmax(0,1fr))}
.search{grid-column:span 2}.switches{grid-column:span 2;grid-row:3;gap:7px;display:grid;grid-template-columns:1fr 1fr}
select,.search,button{padding:8px;min-width:0}.switches button{padding:6px}.search input{font-size:16px}
.grid,.compact .grid.wide{grid-template-columns:repeat(2,minmax(0,1fr))}.grid.wide{grid-template-columns:1fr}
.compact .grid{grid-template-columns:repeat(3,minmax(0,1fr))}.compact .meta strong{font-size:11px}
.meta{padding:9px}.meta strong{font-size:13px}.category{padding:10px 0}.summary{font-size:11px}
.viewerbar,.info{padding:10px;gap:7px}#counter{font-size:10px}#caption{font-size:17px}#full{height:60dvh}
.info{flex-wrap:wrap}#open{font-size:13px}.step{height:43px;width:41px;top:auto;transform:none;bottom:9px}
}
@media(max-height:540px){.bar{position:static}#full{height:55dvh}.viewerbar,.info{padding:5px 10px}}
@media(prefers-reduced-motion:reduce){.card{transition:none}.card:hover{transform:none}}
`;
}
