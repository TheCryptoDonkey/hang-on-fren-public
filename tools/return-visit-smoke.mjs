// Exercise a real service worker with the production build. Routing through
// Playwright would disable Chrome's HTTP cache, so fail a real HTTP request.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { chromium } from 'playwright';

const root = resolve(process.argv[2] || 'dist');
const base = process.argv[3] || '/';
const types = {
  '.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.json':'application/json',
  '.webp':'image/webp', '.svg':'image/svg+xml', '.png':'image/png', '.m4a':'audio/mp4',
};
let failOnce = false;
let newer = false;
let visits = 0;
const server = createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  if (!pathname.startsWith(base)) return res.writeHead(404).end();
  if (pathname === base) {
    visits++;
    if (failOnce) {
      failOnce = false;
      // Conflicting response lengths cause fetch to reject even on a reused socket.
      return res.socket.end('HTTP/1.1 200 OK\r\nContent-Length: 11\r\nContent-Length: 12\r\n\r\n');
    }
  }
  const file = resolve(root, pathname.slice(base.length) || 'index.html');
  if (!file.startsWith(root + sep)) return res.writeHead(403).end();
  try {
    const content = newer && pathname === base + 'version.json'
      ? '{"build":"20991231235959"}' : await readFile(file);
    res.writeHead(200, {
      'content-type': types[extname(file)] || 'application/octet-stream',
      'cache-control': /\/(assets|art)\//.test(pathname) ? 'public, max-age=31536000, immutable' : 'no-cache',
      'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:",
    }).end(content);
  } catch {
    res.writeHead(404).end();
  }
});

await new Promise(done => server.listen(0, '127.0.0.1', done));
const url = 'http://127.0.0.1:' + server.address().port + base;
let browser;
try {
  browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined });
  const page = await browser.newPage({ reducedMotion:'reduce' });
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(url + 'version.json');
  await page.evaluate(async url => {
    await navigator.serviceWorker.register(url + 'sw.js');
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise(resolve => navigator.serviceWorker.addEventListener('controllerchange', resolve, {once:true}));
    }
    const cache = await caches.open('hang-on-fren-v2');
    await cache.put(url, new Response('<title>Old game</title>', {headers:{'Content-Type':'text/html'}}));
    localStorage.setItem('test-rider', 'retained');
  }, url);

  failOnce = true;
  const doc = await page.goto(url);
  assert(doc.fromServiceWorker());
  assert.equal(await page.title(), 'Hang On, Fren', 'A single failed request must not revive the old game');
  await page.locator('#ride').waitFor();
  assert.equal(await page.locator('[data-race]').count(), 4);
  assert.equal(await page.locator('#game-update').count(), 0);
  await page.waitForFunction(async () => (await (await caches.match(location.href))?.text())?.includes('id="ride"'));
  console.log('Recovered the current four-tour menu and refreshed the offline copy');

  await page.context().setOffline(true);
  await page.reload();
  await page.locator('#ride').waitFor();
  await page.locator('[data-race="stone"]').click();
  await page.locator('#ride').click();
  await page.waitForFunction(() => document.body.dataset.phase === 'playing');
  const before = visits;
  newer = true;
  await page.context().setOffline(false);
  await page.locator('#game-update').waitFor({state:'attached'});
  assert.equal(await page.locator('#game-update').isVisible(), false);
  assert.equal(visits, before);
  assert.equal(await page.evaluate(() => document.body.dataset.phase), 'playing');
  await page.keyboard.press('Escape');
  await page.keyboard.press('q');
  await page.locator('#game-update').waitFor();
  newer = false;
  await Promise.all([page.waitForEvent('domcontentloaded'), page.locator('#game-update').click()]);
  await page.locator('#ride').waitFor();
  assert.equal(visits, before + 1);
  assert.equal(await page.evaluate(() => localStorage.getItem('test-rider')), 'retained');
  assert.equal(await page.locator('#game-update').count(), 0);
  assert.deepEqual(errors, []);
  console.log('Offline race, reconnect, lobby-only update and saved data passed');
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
}
