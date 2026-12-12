// Controlled views for the local studio. The championship smoke test covers
// unmodified races. Here we stage a pass on a repeatable piece of road.
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const out = process.argv[2];
if (!out) throw Error('Usage: node tools/vehicle-review.mjs <built web root>/review');
const frames = JSON.parse(await readFile('src/vehicle-frames.json'));
const grid = [
  ['roadster',70,'continental'], ['continental',208,'roadster'], ['ferrari',135,'lambo'], ['lambo',182,'formula'], ['formula',260,'roadster'],
  ['alder',8654,'bus'], ['bus',8645,'alder'], ['plough',8665,'bus'],
  ['taxi',17010,'police'], ['police',17054,'taxi'], ['pickup',12740,'buggy'],
  ['camper',4354,'classic'], ['banger',12900,'pickup'], ['porsche',4450,'camper'],
  ['classic',290,'roadster'], ['bentley',8790,'alder'], ['tractor',21140,'van'],
  ['jeep',33840,'firetruck'], ['van',21122,'tractor'], ['buggy',12711,'banger'], ['firetruck',33813,'jeep'],
].map(([key,d,other]) => ['car-'+key,d,'car-'+other]);
const stone = [['stone-hero',180,'mammoth'],['dino-trex',12980,'dino-raptor'],
  ['dino-raptor',8788,'mammoth'],['mammoth',205,'dino-raptor']];
const errors = [];
const server = await createServer({configFile:false,logLevel:'error',define:{__BUILD_ID__:'"studio"'},
  server:{host:'127.0.0.1',port:0,hmr:false,watch:null}});
let browser;

async function shoot(tour, group) {
  const base = server.resolvedUrls.local[0];
  const p = await browser.newPage({viewport:{width:1440,height:810},serviceWorkers:'block'});
  p.on('pageerror',e=>errors.push(e.message));
  p.on('console',m=>{ if (m.text().includes('frame error:')) errors.push(m.text()); });
  await p.route('**/*', r=>r.request().url().startsWith(base) && r.request().method()==='GET' ?
    r.continue():r.abort());
  await p.routeWebSocket('**/*',ws=>ws.close());
  await p.goto(base);
  await p.locator('#ride').waitFor();
  await p.evaluate(tour=>{
    window.__hof.pause(true);
    window.__hof.startRun(tour);
  },tour);
  await p.waitForFunction(()=>window.__hof.state.phase==='playing');
  const loaded = await p.evaluate(()=>Object.fromEntries([...window.__hof.state.store.map]
    .filter(([,entry])=>entry.views).map(([key,entry])=>[key,entry.views.length])));
  for (const [id,poses] of Object.entries(frames)) {
    const key = id==='hero'?'hero-straight':id==='stone-hero'?'caveman-straight':id;
    assert.equal(loaded[key],poses.length,key+' pose count');
  }
  if (tour === 'grand') {
    // Check the decoded WebP pixels and the actual shadow texture. A maths
    // check alone misses a bake with a different lens, crop or resolution.
    const result = await p.evaluate(async () => {
      const { angles, cartContacts, roadContacts, drawFootprint } = await import('/src/vehicle-ground.ts');
      const canvas = document.createElement('canvas');
      canvas.width = 800;
      canvas.height = 220;
      const ctx = canvas.getContext('2d',{willReadFrequently:true});
      const misses = [];
      let count = 0;
      for (const [key, sprite] of window.__hof.state.store.map) {
        const cart = key === 'caveman-straight';
        if (!cart && !key.startsWith('car-')) continue;
        for (const [index, view] of sprite.views.entries()) {
          const turn = cart ? (index > 4 ? (4-index)/4 : index/4) : (index > 6 ? -angles[index-6] : angles[index]);
          const points = cart ? cartContacts(turn) : roadContacts(key,turn);
          ctx.setTransform(1,0,0,1,400,160);
          ctx.clearRect(-400,-160,800,220);
          ctx.drawImage(view.canvas,-view.axleX,-view.axleY);
          const art = ctx.getImageData(0,0,800,220).data;
          ctx.clearRect(-400,-160,800,220);
          drawFootprint(ctx,view,cart?'stone-hero':key,turn,1,1);
          const shadow = ctx.getImageData(0,0,800,220).data;
          for (const point of points) {
            ++count;
            const at = (Math.round(point.x)+400+800*(Math.round(point.y)+160))*4+3;
            const radius = Math.ceil(point.tread*.32);
            let tyre = 0;
            for (let x=-radius;x<=radius;x++) tyre = Math.max(tyre,art[at+4*(x-800)]);
            if (tyre < 96 || shadow[at+3200] < 155) misses.push([key,index,point,tyre,shadow[at+3200]]);
          }
        }
      }
      return {count,misses};
    });
    assert.equal(result.count, 13*(20*4+3)+9*4);
    assert.deepEqual(result.misses,[]);
    console.log('Checked',result.count,'tyre and roller contact patches in the decoded poses.');
  } else if (tour === 'stone') {
    const checks = await p.evaluate(async () => {
      const { drawRider } = await import('/src/rider.ts');
      const { store } = window.__hof.state;
      const map = store.get('stone-rollers').canvas.getContext('2d').getImageData(0,0,256,1296).data;
      const canvas = document.createElement('canvas');
      canvas.width = 448;
      canvas.height = 144;
      const ctx = canvas.getContext('2d',{willReadFrequently:true});
      const results = [];
      for (let pose = 0; pose < 9; pose++) {
        const lean = pose > 4 ? (4-pose)/4 : pose/4;
        function frame(travelM,time) {
          ctx.clearRect(0,0,448,144);
          drawRider(ctx,store,{x:224,y:140,set:'caveman',size:store.get('caveman-straight').h,
            lean,travelM,time,spin:0,yaw:0,bob:0,wipeout:0,speedMps:0,speed:0});
          return new Uint32Array(ctx.getImageData(0,0,448,144).data.buffer);
        }
        const start = frame(0,0), held = frame(0,2), moved = frame(.03,3);
        const turns = [frame(.294*2*Math.PI,4),frame(.266*2*Math.PI,5)];
        const changed = [0,0,0,0];
        let drift = 0, outside = 0, wrongPhase = 0;
        for (let i = 0; i < start.length; i++) {
          const x = i%448, y = Math.floor(i/448);
          const u = x>=128 && x<320 ? 0 : map[4*((pose*144+y)*256+x-(x>=320 ? 192 : 0))];
          if (start[i] !== held[i]) drift++;
          if (u && start[i] !== turns[u>64 ? 1 : 0][i]) wrongPhase++;
          if (start[i] === moved[i]) continue;
          if (!u) outside++;
          else changed[(u>64 ? 2 : 0) + (x>=320 ? 1 : 0)]++;
        }
        results.push({pose,drift,outside,wrongPhase,changed});
      }
      return results;
    });
    for (const check of checks) {
      assert.equal(check.drift+check.outside+check.wrongPhase,0,JSON.stringify(check));
      assert.ok(check.changed.every(count=>count>100),JSON.stringify(check));
    }
    console.log('Checked standstill, travel, occlusion and full revolutions on all 36 visible rollers.');
  }
  const save = async (file,d,key,other,lean=0,side=-1) => {
    const data = await p.evaluate(async ({file,d,key,other,lean,side})=>{
      const {player,world,state,score,track} = window.__hof;
      const stone = key==='stone-hero';
      player.z = d*100 % track.length;
      player.x = player.vx = player.yaw = 0;
      player.lean = lean;
      player.hair = -lean;
      player.speed = player.maxSpeed*.17;
      score.distance = world.odometerM = d;
      state.camYaw = state.camRoll = state.rivalIntro = state.wipeout = state.boost = 0;
      state.time = 11.25;
      state.popups.length = 0;
      world.pickups.length = world.hazards.length = world.markers.length = 0;
      const ahead = m => (player.z+100*m) % track.length;
      const arch = file.includes('-arch-');
      const pair = file.includes('aj-and-ndy');
      const petrol = file.includes('fuel-');
      if (arch) {
        const finish = file.includes('finish');
        world.markers.push({z:ahead(55),sprite:finish?'prop-finish':'prop-gate',kind:finish?'finish':'gate'});
        if (finish) world.markers.push({z:ahead(69),sprite:'finish-line-girls',kind:'finish'});
      }
      if (petrol) world.pickups.push({kind:'petrol', offset:-.53, bob:0, z:ahead(20), taken:false});
      world.traffic = (stone ? [other] : [key,other]).map((sprite,i) => ({
        sprite, id:i+1, role:'traffic', speed:sprite.startsWith('dino-') ? -1400 : 5900,
        offset:i ? -side*.575 : side*.56, driftAmp:0, driftPhase:0, travelM:48.25, brake:.12,
        z:ahead(pair ? 17 + 2*i : arch ? 92 + 20*i : petrol ? 48 + 15*i : stone ? 51 : i ? 32 : 19),
      }));
      if (file.includes('/fren-')) {
        const {createRivalProgress} = await import('/src/rival.ts');
        const {RIDER_FWD} = await import('/src/road.ts');
        const rival = createRivalProgress(player.maxSpeed/100, d+1.2);
        rival.lean = -lean*.56;
        rival.lateralSpeed = rival.lean*.55;
        Object.assign(world.traffic[0], {rival,role:'rival',sprite:'scooter-rival',offset:side*.39,
          z:ahead(RIDER_FWD/100+1.2),speed:rival.speedMps*100});
      }
      if (file.includes('wipeout')) {
        const game = window.__hof;
        const before = score.crashes;
        game.plantCrashCar();
        game.pause(false);
        for (let i=0; i<240 && state.wipeout<.46; ++i) game.step(1);
        game.pause(true);
        if (score.crashes !== before+1 || Math.abs(state.wipeout-.46)>.01) throw Error('Missed staged crash');
        // The impact flash is for the first frame, well before this shot.
        state.impactFlash = false;
      }
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      return document.getElementById('game').toDataURL('image/jpeg',.96).split(',')[1];
    }, {file,d,key,other,lean,side});
    await writeFile(join(out,file+'.jpg'),Buffer.from(data,'base64'));
  };
  for (const [key,d,other] of group) await save('studio/'+key+'-road',d,key,other);
  if (tour==='grand') {
    await save('shots/aj-and-ndy-staged',450,'car-roadster','car-continental',0,1);
    await save('shots/van-right-staged',8660,'car-alder','car-bentley',0,1);
    await save('shots/coach-staged',8660,'car-bus','car-plough');
    await save('shots/left-staged',3109,'car-roadster','car-classic',-.86,1);
    await save('shots/right-staged',1495,'car-ferrari','car-lambo',.86);
    await save('shots/fuel-clearance-staged',2020,'car-classic','car-alder');
    await save('shots/stage-arch-staged',4155,'car-van','car-roadster');
    await save('shots/finish-arch-staged',41955,'car-ferrari','car-formula');
    await save('shots/fren-left-staged',3109,'scooter-rival','car-ferrari',-.7);
    await save('shots/fren-right-staged',1495,'scooter-rival','car-roadster',.7,1);
    await save('shots/dni-wipeout-staged',2020,'car-classic','car-alder');
  } else {
    await save('shots/cart-left-staged',520,'stone-hero','dino-raptor',-.85);
    await save('shots/cart-right-staged',12788,'stone-hero','dino-trex',.85,1);
    await save('shots/cart-wipeout-staged',520,'stone-hero','mammoth');
  }
  const recovered = await p.evaluate(()=>{
    const game = window.__hof;
    game.pause(false);
    game.step(180);
    return game.state.phase==='playing' && game.state.wipeout===0;
  });
  assert.ok(recovered, tour+' did not recover from a crash');
  await p.close();
}

try {
  await Promise.all(['studio','shots'].map(dir=>mkdir(join(out,dir),{recursive:true})));
  await server.listen();
  browser = await chromium.launch();
  await shoot('grand',grid);
  await shoot('stone',stone);
  assert.deepEqual(errors,[]);
  console.log('Staged',grid.length+stone.length,'models. Checked all vehicle sheets on both tours.');
} finally {
  await browser?.close();
  await server.close();
}
