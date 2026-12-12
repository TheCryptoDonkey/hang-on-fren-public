// Exercise the built game in the local soyLI sandbox with its real
// NAP-RESOURCE bridge. A compliant HTML file can still be missing its packs.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';

const url = new URL(process.argv[2] || 'about:blank');
if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) {
  throw Error('Pass the local preview URL printed by soyli dev');
}
const poses = JSON.parse(await readFile('src/vehicle-frames.json'));
const sizes = await Promise.all(Object.keys(poses).map(async key =>
  (await stat('public/art/motor-' + key + '.webp')).size));
sizes.push((await stat('public/art/stone-rollers.webp')).size);
const browser = await chromium.launch({channel:process.env.BROWSER_CHANNEL || undefined});
const errors = [];
try {
  const page = await browser.newPage({viewport:{width:1280,height:800},reducedMotion:'no-preference'});
  page.setDefaultTimeout(45000);
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => {
    if (/frame error:|\[napplet\] (asset|music).*unavailable|\[napplet\] asset not available/i.test(m.text())) {
      errors.push(m.text());
    }
  });
  await page.addInitScript(() => {
    const original = URL.createObjectURL;
    window.packedImages = new Set();
    window.musicReady = false;
    URL.createObjectURL = blob => {
      const src = original.call(URL,blob);
      if (blob.type === 'image/webp') {
        const img = new Image();
        img.src = src;
        img.decode().then(() => window.packedImages.add(blob.size));
      }
      if (blob.type === 'audio/mp4') {
        const track = new Audio(src);
        track.oncanplay = () => { window.musicReady = true; };
      }
      return src;
    };
  });
  await page.goto(url.href, {waitUntil:'domcontentloaded'});
  const game = page.frameLocator('iframe').first();
  const phase = name => game.locator('body[data-phase="' + name + '"]').waitFor({state:'attached'});
  await phase('title');
  const frame = await game.locator('#ride').elementHandle().then(button => button.ownerFrame());
  assert.equal(await frame.evaluate(() => !!window.__hof),false);
  await frame.waitForFunction(bytes => bytes.every(size => window.packedImages.has(size)), sizes);
  console.log('Loaded',sizes.length-1,'vehicle sheets and the roller map inside the sandbox');
  await phase('attract');
  await game.locator('#game').click();
  await phase('title');
  for (const tour of ['grand','stone','world','daily']) {
    await game.locator('[data-race="'+tour+'"]').click();
    await game.locator('#ride').click();
    await phase('playing');
    await page.keyboard.down('ArrowLeft');
    await page.waitForTimeout(320);
    await page.keyboard.up('ArrowLeft');
    await page.keyboard.press('Space',{delay:210});
    await page.keyboard.press('Escape');
    await game.locator('body[data-paused="1"]').waitFor({state:'attached'});
    await page.keyboard.press('Escape');
    await game.locator('body:not([data-paused="1"])').waitFor({state:'attached'});
    await page.keyboard.press('Escape');
    await page.keyboard.press('q');
    await phase('title');
    console.log(tour,'ride, steering, brake, pause, resume and exit');
  }
  await frame.waitForFunction(() => window.musicReady);
  assert.deepEqual(errors,[]);
  console.log('soyLI local play passed including idle demo, wake and music decode');
} finally {
  if (errors.length) console.error(errors);
  await browser.close();
}
