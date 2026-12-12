// Browser integration test. All claims, clipboard writes and relay traffic
// stay inside fresh, isolated contexts. Only the simulation clock is sped up.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const server = await createServer({
  configFile: false, logLevel: 'error', define: { __BUILD_ID__: '"test"' },
  server: { host:'127.0.0.1', port:0, hmr:false, watch:null },
});
// Optional review stills come from the game itself. The rider continues
// from exactly the same simulation step after each captured frame.
const shots = process.env.HOF_SHOTS_DIR;
if (shots) await mkdir(shots, {recursive:true});
const errors = [];
const claims = [];
let browser;

async function open(width, height, touch = false, url = server.resolvedUrls.local[0]) {
  const page = await browser.newPage({viewport:{width,height}, hasTouch:touch, isMobile:touch,
    serviceWorkers:'block', reducedMotion:'reduce'});
  page.setDefaultTimeout(15000);
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.text().includes('frame error:')) errors.push(m.text()); });
  await page.route('**/*', route => {
    const req = route.request();
    const u = new URL(req.url());
    if (u.origin !== new URL(url).origin) return route.abort();
    if (u.pathname === '/api/claim/health') return route.fulfill({json:{board_version:2}});
    if (u.pathname === '/api/claim' && req.method() === 'POST') {
      claims.push(req.postDataJSON());
      return route.fulfill({json:{ok:true,published:{ok:0,total:0}}});
    }
    return req.method() === 'GET' ? route.continue() : route.abort();
  });
  await page.routeWebSocket('**/*', ws => ws.close());
  await page.addInitScript(() => {
    Object.defineProperty(navigator,'share',{value:undefined});
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async link => { window.copied = link; }}});
    window.pad = { connected:true, axes:[0,0], buttons:Array.from({length:17},()=>({pressed:false})) };
    Object.defineProperty(navigator,'getGamepads',{value:()=>[window.pad], configurable:true});
    window.testClock = Date.UTC(2026,11,12,14);
    Date.now = () => window.testClock;
  });
  await page.goto(url,{waitUntil:'domcontentloaded'});
  await page.locator('#ride').waitFor();
  return page;
}

async function press(page, index) {
  await page.evaluate(async index => {
    // Wait for the game to sample both edges. Menus advance once per press.
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
    window.pad.buttons[index].pressed = true;
    await frame();
    window.pad.buttons[index].pressed = false;
    await frame();
  }, index);
}

async function fits(page, selector) {
  assert(await page.locator(selector).evaluate(button => {
    const b = button.getBoundingClientRect();
    return b.top >= 0 && b.bottom <= innerHeight && b.left >= 0 && b.right <= innerWidth &&
      button.contains(document.elementFromPoint(b.left+b.width/2, b.top+b.height/2));
  }), selector + ' obscured at ' + JSON.stringify(page.viewportSize()));
}

// The test rider reads the current bend, looks for pickups within 155 m
// and avoids nearby traffic. Only the left-stick axis changes. No edits
// to player, traffic, score, pickups, invulnerability or countdown.
async function drive(capture = false) {
  const h = window.__hof;
  const {player, world, state, track, score} = h;
  const landmarks = {};
  const gates = new Set();
  let finish = false;
  for (const name of ['rose','prop-gate','prop-finish','title-art','prop-palm','prop-cypress']) {
    if (!state.store.has(name)) throw new Error('Missing artwork before first frame: '+name);
  }
  for (const [key, count] of [['hero-straight',9], ['hero-hair',17], ['caveman-straight',9], ['scooter-rival',65],
    ['hero-wipeout',32], ['caveman-wipeout',32],
    ['mammoth',8], ['dino-trex',8], ['dino-raptor',8], ['car-roadster',13], ['car-bus',13], ['car-alder',13], ['car-formula',13],
    ['car-ferrari',13], ['car-lambo',13], ['car-continental',13]]) {
    if (state.store.get(key)?.views?.length !== count) throw new Error('Missing Blender frames for ' + key);
  }
  const targets = capture ? [
    [108,'launch'],[773,'rose'],[864,'turbo'],[1160,'traffic'],
    [2020,'tunnel'],[2140,'interior'],[2250,'exit'],[3480,'bridge'],[4142,'posts'],[4250,'split'],
    [9150,'alpine'],[18440,'city'],[41940,'finish'],
  ] : [];
  const hz = 20;
  h.pause(false);
  let target = 0;
  for (let i = 0; i < hz * 700 && state.phase === 'playing'; i++) {
    const bend = track.segments[Math.floor(player.z / 200)].curve;
    const ahead = obj => ((obj.z - player.z + track.length) % track.length)/100 - 10;
    let item = null, dist = 155;
    for (const obj of world.pickups) {
      const d = ahead(obj);
      if (!obj.taken && d < dist && d > -2 &&
          ['petrol','crystal','rose','shield','cake','wholecake'].includes(obj.kind)) {
        item = obj;
        dist = d;
      }
    }
    const obstacles = [];
    for (const obj of world.traffic) {
      const d = ahead(obj);
      const time = d / Math.max(4,(player.speed-obj.speed)/100);
      if (time < 1.32 && d > -3 && player.speed >= obj.speed-300) {
        const position = (obj.travelM ?? 0) + time * Math.abs(obj.speed) / 100;
        obstacles.push([obj.offset+Math.sin(obj.driftPhase+position*.02)*obj.driftAmp, time]);
      }
    }
    let min = Infinity, best = 0;
    for (let k = -9; k <= 9; k++) {
      const x = k * .098;
      let cost = Math.abs(x)*.32 + Math.abs(x-player.x)*.48 + Math.abs(x-target)*.2;
      if (item) cost += Math.max(0, Math.abs(x-item.offset)-.18)*6;
      for (const [offset,t] of obstacles) cost += Math.max(0,.41-Math.abs(offset-x))*20*(1.35-t);
      if (cost < min) { min = cost; best = x; }
    }
    target = best;
    const a = Math.max(-1, Math.min(1, bend*.034+(target-player.x)*2.5-player.vx*.32));
    window.pad.axes[0] = Math.sign(a)*(.12+.83*(Math.sqrt(.65**2+1.4*Math.abs(a))-.65)/.7);
    window.testClock += 1000/hz;
    h.step(240/hz);
    for (const marker of world.markers) {
      const d = ahead(marker);
      if (d < 55 && d >= 0) {
        if (marker.kind === 'gate') gates.add(marker);
        if (marker.sprite === 'prop-finish') finish = true;
      }
    }
    if (targets.length && score.distance >= targets[0][0]) {
      h.pause(true);
      const [,name] = targets.shift();
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const jpg = document.getElementById('game').toDataURL('image/jpeg',.95);
      await window.saveFrame(name, jpg.split(',')[1]);
      h.pause(false);
    }
    const sec = Math.round(state.runTime*10)/10;
    if (score.overtakes) landmarks.firstPass ??= sec;
    if (score.roses) landmarks.rose ??= sec;
    if (score.fuel) landmarks.fuel ??= sec;
    if (state.driftHintShown) landmarks.driftHint ??= sec;
    if (state.slingshot) landmarks.sling ??= sec;
  }
  window.pad.axes[0] = 0;
  h.pause(true);
  return {phase:state.phase, summary:state.summary, stages:state.stageResults.length, gates:gates.size, finish,
    duels:world.rivalResults.length, landmarks, id:state.runId, race:h.race, qualifies:state.qualifies};
}

async function exerciseSeries() {
  const page = await open(1280,720);
  if (shots) {
    await page.screenshot({path:join(shots,'title.jpg'),quality:95});
    await page.exposeFunction('saveFrame', (name,bytes) => {
      assert(/^[a-z]+$/.test(name));
      return writeFile(join(shots,name+'.jpg'), Buffer.from(bytes,'base64'));
    });
  }
  await press(page,2);
  await fits(page,'#medals');
  assert(await page.locator('#pit-boards').isHidden());
  await press(page,2);
  assert.equal(await page.locator('#medal-list div').count(),10);
  await press(page,1);
  await press(page,15);
  assert.equal(await page.locator('#paint-name').innerText(),'ROSSO');
  await press(page,1);
  await press(page,3);
  await press(page,15);
  await press(page,15);
  assert.equal(await page.locator('#board-list div').count(),7);
  await press(page,1);
  await press(page,8);
  assert(await page.locator('#donate-overlay').isVisible());
  await press(page,1);
  await press(page,1);
  assert(await page.locator('#pit-guide').isVisible());
  await press(page,1);
  await press(page,13);
  assert.equal(await page.locator('#race-index').innerText(),'02 / 04');
  await press(page,12);
  await press(page,14);
  assert.equal(await page.locator('#difficulty [aria-pressed=true]').innerText(),'Cruise');
  await press(page,15);
  let challenge;
  for (const [tour,legs] of [['grand',10],['daily',1],['world',4],['stone',5]]) {
    await page.evaluate(() => {
      window.testClock = Date.UTC(2026,11,12,14);
      window.__hof.pause(true);
    });
    if (tour === 'grand') await press(page,0);
    else {
      await page.locator('[data-race="' + tour + '"]').click();
      await page.locator('#ride').click();
    }
    await page.waitForFunction(() => window.__hof.state.phase === 'playing');
    const result = await page.evaluate(drive, !!shots && tour === 'grand');
    if (shots && (tour === 'stone' || tour === 'grand')) {
      await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
      await page.screenshot({path:join(shots,tour+'-victory.jpg'),quality:94});
    }
    console.log(tour, JSON.stringify(result.summary), JSON.stringify(result.landmarks));
    assert.equal(result.phase, 'victory');
    assert.equal(result.stages, legs);
    assert.equal(result.gates, legs-1);
    assert(result.finish);
    assert.equal(result.duels, tour === 'grand' ? 5 : 0);
    assert(result.summary.topSpeedKph > 260 || !result.summary.roses);
    if (tour === 'grand') {
      const l = result.landmarks;
      assert(l.firstPass > 4 && l.firstPass < 6 && l.rose > 9 && l.rose < 11 && l.driftHint <= 17 && l.fuel <= 27);
      assert(l.sling);
      assert(result.qualifies);
    } else assert(!result.qualifies, 'callsign reused');
    await press(page,0);
    if (tour === 'grand') {
      await press(page,12);
      await press(page,0);
      assert(await page.evaluate(() => window.__hof.state.nameValue.length === 1));
      await press(page,9);
    }
    await page.locator('#retry').waitFor();
    await fits(page,'#retry');
    await page.waitForFunction(() => window.__hof.state.submitStatus.includes('ACCEPTED'));
    const claim = claims.at(-1);
    assert.equal(claim.player_mode,'guest');
    assert.equal(claim.tour,tour);
    assert.equal(claim.run_id,result.id);
    assert.equal(claim.score,result.summary.score);
    const verdict = await page.evaluate(async claim =>
      (await import('/server/claim-rules.ts')).parseClaim(claim,claim.finished_at), claim);
    assert(verdict.ok, JSON.stringify(verdict));
    if (tour === 'grand') {
      assert.equal(await page.locator('#duels div').count(),5);
      await press(page,2);
      challenge = await page.evaluate(() => window.copied);
      assert(challenge.includes('/#fren=') && challenge.length < 2048);
      const file = page.waitForEvent('download');
      await press(page,3);
      const download = await file;
      assert.equal(download.suggestedFilename(),'hang-on-fren-grand.png');
      assert.equal(await download.failure(),null);
      await download.delete();
      await press(page,0);
      await page.waitForFunction(() => window.__hof.state.phase === 'playing');
      assert.equal(await page.evaluate(() => window.__hof.ghost.score),result.summary.score);
      await press(page,9);
      assert(await page.evaluate(() => window.__hof.state.paused));
      await press(page,0);
      assert(!await page.evaluate(() => window.__hof.state.paused));
      await press(page,9);
      await press(page,1);
    } else await press(page,1);
    await page.locator('#ride').waitFor();
  }
  assert.equal(claims.length,4);
  await page.close();
  const friend = await open(844,390,true,challenge);
  assert.match(await friend.locator('#race-desc').innerText(), /Unverified ghost/);
  await friend.evaluate(() => window.__hof.pause(true));
  await friend.locator('#ride').tap();
  await friend.waitForFunction(() => window.__hof.state.phase === 'playing');
  assert(await friend.evaluate(() => window.__hof.ghost?.unverified));
  const match = await friend.evaluate(drive);
  assert.equal(match.phase,'victory');
  await friend.keyboard.press('Enter');
  await friend.locator('#retry').waitFor();
  assert.match(await friend.locator('#result-status').innerText(), /UNRANKED/);
  assert(await friend.locator('#challenge').isHidden());
  assert(!await friend.evaluate(() => Object.keys(localStorage).some(k => /:best:|:highscores:|:garage:/.test(k))));
  assert.equal(claims.length,4);
  await friend.close();
}

async function layouts() {
  const small = await open(200,160,true);
  for (let i=0; i<4; ++i) {
    await fits(small,'#next-tour');
    await fits(small,'#ride');
    await small.locator('#next-tour').tap();
  }
  await small.locator('#ride').tap();
  await small.waitForFunction(()=>document.body.dataset.phase==='playing');
  for (const target of ['#pause-btn','[data-touch-control="left"]','[data-touch-control="right"]']) {
    await fits(small,target);
  }
  await small.locator('#pause-btn').tap();
  await small.locator('#quit-btn').waitFor();
  await fits(small,'#quit-btn');
  await small.close();
  console.log('Compact player', 200, 160);
  for (const [width,height] of [[320,568],[390,844],[568,320],[844,390],[3840,2160]]) {
    console.log('Layout', width, height);
    const touch = width < 900;
    const page = await open(width,height,touch);
    await fits(page,'#ride');
    await fits(page,'#guide');
    await page.locator('#garage').click();
    await fits(page,'#medals');
    await page.keyboard.press('Escape');
    await page.keyboard.press('l');
    await page.locator('#week-board').click();
    await fits(page,'#close-pit');
    await page.keyboard.press('Escape');
    if (touch) {
      await page.locator('#ride').tap();
      await page.locator('#pause-btn').tap();
      await page.locator('#quit-btn').tap();
      await page.locator('#quit-btn').tap();
    } else {
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => window.__hof.state.phase === 'playing');
      await page.keyboard.press('Escape');
      await page.keyboard.press('q');
    }
    await page.locator('#ride').waitFor();
    await page.close();
  }
}

try {
  await server.listen();
  browser = await chromium.launch();
  await exerciseSeries();
  await layouts();
  assert.deepEqual(errors,[]);
  console.log('Championship, replay, controller and layout checks passed.');
} finally {
  if (errors.length) console.error(errors);
  await browser?.close();
  await server.close();
}
