// Compare two local snapshots at the same canvas quality and traffic load.
// node tools/perf/championship.mjs
// ONLY=mobile REPS=1 DURATION=2400 node tools/perf/championship.mjs
// ADAPTIVE=1 BUILDS=current ONLY=hd REPS=1 node tools/perf/championship.mjs
// FPS counts game paints. CPU includes all
// Chromium processes. Canvas submission time excludes asynchronous raster.
// Results describe headless Chromium on this machine.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, realpath, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('../../', import.meta.url));
const base = process.env.BASE ?? '5fa781b';
const duration = Number(process.env.DURATION ?? 3000);
const reps = Number(process.env.REPS ?? 2);
const adaptive = process.env.ADAPTIVE === '1';
// Allow several 20-frame downshifts before measuring an adaptive ride.
const warmup = adaptive ? 4500 : 750;
const profiles = [
  ['mobile', 844, 390, 2],
  ['hd', 1920, 1080, 1],
  ['4k', 3840, 2160, 1],
].filter(([id]) => !process.env.ONLY || process.env.ONLY.split(',').includes(id));
const builds = (process.env.BUILDS ?? 'base,current').split(',');
if (!profiles.length || !Number.isInteger(reps) || reps < 1 || !(duration >= 500 && duration <= 4500)
  || builds.some(id => !['base', 'current'].includes(id))) throw new Error('Invalid benchmark options');
const git = (...args) => execFileSync('git', args, { cwd: root, maxBuffer: 32 * 1024 * 1024 });
const revision = git('rev-parse', '--verify', '--end-of-options', base + '^{commit}').toString().trim();
const scratch = await realpath(await mkdtemp(join(tmpdir(), 'hof-championship-')));
const servers = new Map();
const observations = [];
const round = v => Math.round(v * 100) / 100;
const percentile = (list, p) => [...list].sort((a,b) => a-b)[Math.ceil(list.length * p) - 1];
let browser;

async function serve(id) {
  const dir = join(scratch, id);
  const files = ['src', 'index.html', 'game.json', 'tsconfig.json'];
  await mkdir(dir);
  if (id === 'base') {
    execFileSync('tar', ['-xf', '-', '-C', dir], { input: git('archive', revision, ...files) });
  } else {
    for (const file of files) await cp(join(root, file), join(dir, file), { recursive: true });
  }
  await symlink(join(root, 'node_modules'), join(dir, 'node_modules'), 'dir');
  const main = await readFile(join(dir, 'src/main.ts'));
  console.log(JSON.stringify({ id, source: id === 'base' ? revision : 'working tree',
    mainSHA256: createHash('sha256').update(main).digest('hex') }));

  // No writes into the project. Disable HMR and the project's API proxy.
  // By default hold the starting resolution. The optional adaptive pass
  // leaves the original governor intact. Both keep the mobile paint pacer.
  const server = await createServer({
    root: dir, configFile: false, publicDir: join(root, 'public'),
    cacheDir: join(dir, '.cache'), logLevel: 'error', define: { __BUILD_ID__: '"perf"' },
    server: { host: '127.0.0.1', port: 0, hmr: false, watch: null,
      fs: { allow: [dir, join(root, 'node_modules'), join(root, 'public')] } },
    plugins: [{
      name: 'measure-paints', enforce: 'pre',
      transform(source, path) {
        if (!path.endsWith('/src/main.ts')) return;
        const start = 'const rawMs = now - last;';
        const governor = /if \(sceneSampled\) adaptQuality\([^;]+\);/;
        const paint = '      render();';
        if (!source.includes(start) || source.split(paint).length !== 2) throw new Error('Frame loop changed');
        if (!adaptive && !governor.test(source)) throw new Error('Quality governor changed');
        const code = adaptive ? source : source.replace(governor, '');
        return code.replace(start, start + 'window.__prepare?.(); const frameAt = performance.now();')
          .replace(paint, 'const paintAt = performance.now(); render(); window.__paint?.(now, frameAt, paintAt);');
      },
    }],
  });
  servers.set(id, server);
  await server.listen();
}

async function drive(id, [display,width,height,deviceScaleFactor], rep, cpu) {
  const server = servers.get(id);
  const url = server.resolvedUrls.local[0];
  const mobile = display === 'mobile';
  const context = await browser.newContext({ viewport: {width,height}, deviceScaleFactor,
    hasTouch: mobile, isMobile: mobile, serviceWorkers: 'block' });
  try {
    await context.route('**/*', route => route.request().url().startsWith(url)
      ? route.continue() : route.abort('blockedbyclient'));
    await context.routeWebSocket('**/*', ws => ws.close());
    // The client uses Math.random for a fresh run seed and particle effects.
    await context.addInitScript(() => {
      let state = 0xdecafbad;
      Math.random = () => ((state = (Math.imul(state,1664525) + 1013904223) >>> 0) / 4294967296);
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => { errors.push(e.message); console.error(e.message); });
    page.on('console', m => { if (m.text().includes('frame error:')) errors.push(m.text()); });
    await page.goto(url);
    await page.waitForFunction(() => window.__hof?.state.phase === 'title', null, { timeout: 30000 });
    await page.evaluate(() => {
      window.__hof.startRun('grand');
      const ask = document.getElementById('v4v-overlay');
      if (ask && !ask.hidden) document.getElementById('v4v-later')?.click();
    });
    await page.waitForFunction(() => window.__hof.state.phase === 'playing');
    await page.waitForTimeout(1350);
    for (const scene of ['ride','turbo-drift']) {
      await page.evaluate(scene => {
        const h = window.__hof;
        const { player:p, state:s, world:w } = h;
        const busy = scene === 'turbo-drift';
        const start = busy ? 1230 : 20;
        const speed = (12000 / 1.35) * (busy ? 1.4 : 1);
        const sign = busy && h.track.segments[start / 2].curve < 0 ? -1 : 1;
        const car = w.traffic.find(c => c.role === 'traffic');
        const count = busy ? 10 : 4;
        const fleet = ['car-classic','car-van','car-camper'];
        const pack = Array.from({ length: count }, (_, i) => ({
          ...car, id:i+100, sprite:fleet[i % 3], driftPhase:i, driftAmp:0.03,
          offset: i % 2 ? 0.61 : -0.61, speed:speed*0.72, passed:false,
        }));
        w.traffic = pack;
        w.pickups.length = 0;
        h.score.distance = w.odometerM = start;
        p.z = start * 100;
        s.hitStop = s.wipeout = s.slingshot = s.rivalIntro = 0;
        s.runTime = 12;
        const frames = [];
        window.__frames = frames;
        window.__prepare = () => {
          // Continuous driving with a reproducible traffic pack. Keep the
          // nearest cars in view and avoid crash, finish and timer screens.
          s.invuln = 2;
          h.timer.timeLeft = 50;
          s.boost = busy ? 4.5 : 0;
          p.x = p.vx = 0;
          p.speed = speed;
          p.drifting = busy;
          p.driftTime = busy ? 0.4 : 0;
          p.driftDir = busy ? sign : 0;
          p.yaw = busy ? 0.5 * sign : 0;
          p.slip = busy ? 0.7 : 0;
          w.traffic.length = count;
          for (let i = 0; i < count; i++) {
            pack[i].z = p.z + (42 + i * 38) * 100;
            pack[i].prevFwd = pack[i].z - p.z;
          }
        };
        window.__paint = (now, frameAt, paintAt) => {
          const end = performance.now();
          frames.push([now, end-frameAt, end-paintAt, p.drifting, s.smoke.length, h.renderQuality]);
        };
      }, scene);
      await page.waitForTimeout(warmup);
      if (adaptive) {
        // Rejoin the same stretch as the fixed-resolution window. Otherwise
        // the longer warmup would take the faster runs into a tunnel.
        await page.evaluate(scene => {
          const h = window.__hof;
          const distance = scene === 'ride' ? 87 : 1323;
          h.player.z = distance * 100;
          h.score.distance = h.world.odometerM = distance;
          h.world.pickups.length = 0;
          h.state.canAccum = h.state.roseAccum = 0;
        }, scene);
      }
      const before = await cpu();
      await page.evaluate(() => { window.__frames.length = 0; });
      await page.waitForTimeout(duration);
      const {frames, buffer, quality, low, phase, distance} = await page.evaluate(() => {
        const h = window.__hof, canvas = document.getElementById('game');
        window.__prepare = window.__paint = null;
        return {frames: window.__frames, buffer:[canvas.width,canvas.height], quality:h.renderQuality,
          low:h.lowDetail, phase:h.state.phase, distance:h.score.distance};
      });
      const cpuMs = ((await cpu()) - before) * 1000;
      if (errors.length || phase !== 'playing' || frames.length < 5 ||
        (scene === 'turbo-drift' && !frames.some(f => f[3] && f[4]))) {
        throw new Error(JSON.stringify({errors,phase,frames:frames.length,scene}));
      }
      observations.push({id,display,scene,frames,cpuMs});
      console.log(JSON.stringify({id,display,scene,rep,buffer,quality,low,distance:round(distance),
        ...summarise([{frames,cpuMs}])}));
    }
  } finally { await context.close(); }
}

function summarise(rows) {
  const frames = rows.flatMap(r => r.frames);
  const gaps = rows.flatMap(({frames:f}) => f.slice(1).map((row,i) => row[0] - f[i][0]));
  return {
    paints:frames.length, fps:round(1000*gaps.length/gaps.reduce((a,b)=>a+b,0)),
    gapP50ms:round(percentile(gaps,.5)), gapP95ms:round(percentile(gaps,.95)),
    over25pct:round(100*gaps.filter(v=>v>25).length/gaps.length),
    cpuMsPerPaint:round(rows.reduce((sum,row)=>sum+row.cpuMs,0)/frames.length),
    jsP95ms:round(percentile(frames.map(f=>f[1]),.95)),
    renderP50ms:round(percentile(frames.map(f=>f[2]),.5)),
    qualityRange:[round(Math.min(...frames.map(f=>f[5]))),round(Math.max(...frames.map(f=>f[5])))],
    driftPct:round(100*frames.filter(f=>f[3]&&f[4]>0).length/frames.length),
  };
}

try {
  for (const id of builds) await serve(id);
  browser = await chromium.launch({ headless:true, args:[
    '--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
  ] });
  const cdp = await browser.newBrowserCDPSession();
  const cpu = async () => (await cdp.send('SystemInfo.getProcessInfo')).processInfo.reduce((sum,p) => sum + p.cpuTime, 0);
  console.log(JSON.stringify({ chromium:browser.version(), duration, reps, adaptive, warmup,
    canvas:(await cdp.send('SystemInfo.getInfo')).gpu.featureStatus['2d_canvas'] }));
  for (let rep=0; rep<reps; rep++) {
    for (const profile of profiles) {
      for (const id of rep % 2 ? [...builds].reverse() : builds) await drive(id,profile,rep+1,cpu);
    }
  }
  for (const [display] of profiles) for (const scene of ['ride','turbo-drift']) for (const id of builds) {
    const rows = observations.filter(r => r.id === id && r.display === display && r.scene === scene);
    console.log(JSON.stringify({summary:true,id,display,scene,...summarise(rows)}));
  }
} finally {
  await browser?.close();
  await Promise.all([...servers.values()].map(server => server.close()));
  await rm(scratch, { recursive:true, force:true });
}
