import { describe, it, expect, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { ART_URLS } from './sprites.js';
import { SPRITE_WORLD_WIDTH, VERGE, pickupLift, sceneryOffset } from './geometry.js';
import { hairPose, leanPose } from './rider.js';
import { rollerTurns } from './stone-rollers.js';
import { ghostVisibility } from './ghost.js';
import { wipeoutPose } from './wipeout.js';
import { rivalBank, strideFrame, trafficAngle, tyreLoad } from './traffic-art.js';
import { angles, cartContacts, roadContacts, trackHalfWidth, treadWidth } from './vehicle-ground.js';
import { buildTrack, createPlayer, updatePlayer, UNITS_PER_M } from './road.js';
import { sceneryBlocked, createWorld, resetWorld, updateWorld, lanePosition } from './world.js';
import { rosterAt, setActiveTour, STAGE_M } from './stages.js';
import frames from './vehicle-frames.json';
import contacts from './vehicle-contacts.json';
import revisions from './vehicle-revisions.json';

describe('traffic projections', () => {
  afterEach(() => setActiveTour('grand'));
  it('faces the local lane, at the same angle on phones and desktops', () => {
    expect(trafficAngle(0,.3,1200)).toBe(0);
    const yaw = trafficAngle(36,.3,1200);
    expect(yaw).toBeGreaterThan(0);
    expect(trafficAngle(-18,.3,600)).toBeCloseTo(-yaw);
    expect(trafficAngle(900,.2,1200)).toBe(16);
    expect(trafficAngle(-900,.2,1200)).toBe(-16);
  });

  it('keeps the rear tracks fixed and projects the front contact towards the visible flank', () => {
    expect(Object.keys(contacts).sort()).toEqual(Object.keys(frames).filter(k=>k.startsWith('car-')).sort());
    for (const key of Object.keys(contacts) as (keyof typeof contacts)[]) {
      const width = frames[key][0][2];
      for (const angle of angles) {
        const right = roadContacts(key,angle);
        const left = roadContacts(key,-angle);
        expect(right.length).toBe(key === 'car-van' ? 3 : 4);
        expect(right[1].x).toBeCloseTo(trackHalfWidth(key)*width);
        expect(right[0].tread).toBeCloseTo(treadWidth(key)*width);
        expect(right.slice(0,2)).toEqual(left.slice(0,2));
        expect(right[2].y).toBeLessThan(0);
        expect(right[2].x).toBeCloseTo(-left.at(-1)!.x);
        expect(right[2].x + right.at(-1)!.x).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it('rolls each axle once per circumference and keeps phase through long runs', () => {
    for (const front of [true, false]) {
      const turn = 2*Math.PI*(front ? .266 : .294);
      expect(rollerTurns(0,front)).toBe(0);
      expect(rollerTurns(turn,front)).toBeCloseTo(1);
      expect(rollerTurns(42000+turn/4,front)-rollerTurns(42000,front)).toBeCloseTo(.25);
    }
    expect(rollerTurns(1,true)).toBeGreaterThan(rollerTurns(1,false));
  });

  it('follows all four stone rollers as the cart changes direction', () => {
    for (const lean of [0,.25,.5,.75,1]) {
      const a = cartContacts(lean), b = cartContacts(-lean);
      expect(a[0].y).toBeCloseTo(-a[1].y);
      for (let i=0; i<4; i++) {
        expect(a[i].x).toBeCloseTo(-b[i^1].x);
        expect(a[i].y).toBeCloseTo(b[i^1].y);
      }
      expect(a[2].y).toBeLessThan(a[0].y);
    }
  });

  it('uses an independent left view for each legible plate, route or sponsor', () => {
    const poses: Record<string, number> = {
      hero:9, 'stone-hero':9, 'hero-hair':17, 'scooter-rival':65, 'hero-wipeout':32, 'caveman-wipeout':32, mammoth:8, 'dino-raptor':8, 'dino-trex':8,
    };
    const expected = Object.keys(SPRITE_WORLD_WIDTH).filter(key=>key.startsWith('car-'));
    expect(Object.keys(frames).sort()).toEqual([...expected, ...Object.keys(poses)].sort());
    for (const [name, views] of Object.entries(frames)) {
      const key = name === 'hero' ? 'hero-straight' : name === 'stone-hero' ? 'caveman-straight' : name;
      expect(ART_URLS[key]).toBe('/art/motor-'+name+'.webp');
      const digest = createHash('sha256').update(readFileSync('public'+ART_URLS[key])).digest('hex');
      expect(revisions[name as keyof typeof revisions]).toEqual(digest.slice(0, 12));
      expect(views).toHaveLength(poses[name] ?? 13);
      let next = 2, row = 2, bottom = 2;
      for (const [index, [x,y,w,h,ax,ay]] of views.entries()) {
        if (y !== row) {
          expect(y).toBe(bottom+4);
          row = y;
          next = 2;
        }
        expect(x).toBe(next);
        bottom = Math.max(bottom, y+h);
        expect(ax).toBeGreaterThan(0);
        expect(ax).toBeLessThan(w);
        next += w+4;
        if (name.endsWith('-wipeout')) {
          const [, , , , , , dx, dy, lift] = views[index];
          expect(x+w+2).toBeLessThanOrEqual(4096);
          expect(ax+dx).toBeGreaterThan(0);
          expect(ax+dx).toBeLessThan(w);
          expect(lift).toBeGreaterThanOrEqual(0);
          // The lowest vertex must be above the ground by its measured lift.
          expect(ay+dy-lift).toBeLessThanOrEqual(h+4);
          continue;
        }
        if (name === 'hero-hair') {
          expect(ay).toBeGreaterThan(0);
          expect(ay).toBeLessThan(h);
          continue;
        }
        if (name === 'hero') {
          const [, , , , , , dx, dy] = views[index];
          expect(ax + dx).toBeGreaterThan(0);
          expect(ax + dx).toBeLessThan(w);
          expect(ay + dy).toBeGreaterThan(0);
          expect(ay + dy).toBeLessThan(h*.24);
        }
        if (name === 'stone-hero' || poses[name] === 8) {
          // These poses place feet ahead of or behind the origin. An
          // eight-degree orthographic camera projects that depth onto y.
          expect(Math.abs(h - ay), name).toBeLessThan(h * .09);
          continue;
        }
        // The anchor is the rear tyre contact. At close range the low
        // diffuser (1.01 m behind the axle, 75 mm clearance) projects
        // below it. Use the chase camera in render.py plus two edge pixels.
        let overhang = 0;
        if (name === 'car-lambo') {
          const degrees = [0,2,4,6,9,12,16][index > 6 ? index - 6 : index];
          const distance = 3.4 / Math.max(.11, Math.tan(degrees * Math.PI / 180));
          overhang = Math.max(0, (1.55 * 1.01 - .075 * distance) * 160 / (distance - 1.01));
        }
        expect(Math.abs(h - ay - overhang), name + ' frame ' + index).toBeLessThanOrEqual(2);
      }
    }
  });

  it('brings both machines back down in the seated pose without changing scale', () => {
    for (const key of ['hero-wipeout','caveman-wipeout'] as const) {
      const views = frames[key];
      const selected = new Set(Array.from({length:265},(_,i)=>wipeoutPose(i/264,views.length)));
      expect([...selected]).toEqual(views.map((_,i)=>i));
      expect(views[0].slice(2)).toEqual(views.at(-1)!.slice(2));
      expect(views.some(row=>row[8] > 5)).toBe(true);
      expect(Math.max(...views.map(row=>row[5]))).toBeGreaterThan(views[0][5]*1.28);
    }
  });

  it('banks in both directions and dissolves the ghost over real riders and cars', () => {
    expect([0,.5,1,-.5,-1].map(rivalBank)).toEqual([0,1,2,3,4]);
    expect(ghostVisibility(0,0,.22)).toBe(0);
    expect(ghostVisibility(-1,.27,.3)).toBe(0);
    expect(ghostVisibility(6.5,0,.22)).toBeCloseTo(.5);
    expect(ghostVisibility(0,-.45,.22)).toBe(1);
    expect(ghostVisibility(10,0,.22)).toBe(1);
  });

  it('puts the sponsored cars on the opening grid and the response van on both tours', () => {
    expect(rosterAt(0)).toEqual(expect.arrayContaining(['car-formula','car-ferrari','car-lambo','car-roadster','car-continental']));
    expect(rosterAt(2*STAGE_M)).toContain('car-alder');
    setActiveTour('world');
    expect(rosterAt(0)).toContain('car-alder');
    setActiveTour('stone');
    expect(rosterAt(0).some(v => v.startsWith('car-'))).toBe(false);
  });

  it('selects all nine articulated poses and keeps the petrol can above the surface', () => {
    expect([0,.25,.5,.75,1,-.25,-.5,-.75,-1].map(leanPose)).toEqual([0,1,2,3,4,5,6,7,8]);
    expect(pickupLift(-.05)).toBeCloseTo(.13);
    expect(pickupLift(.05)).toBeCloseTo(.29);
    expect(pickupLift(-1)).toBeGreaterThan(0);
  });

  it('swings the hair outside the turn, with inertia when the bars reverse', () => {
    const player = createPlayer();
    const track = buildTrack();
    player.speed = player.maxSpeed;
    const steer = (right: boolean, ticks: number) => {
      for (let i=0; i<ticks; ++i)
        updatePlayer(player, track, {left:!right,right,throttle:true,brake:false}, 1/240);
    };
    steer(true, 84);
    expect(hairPose(player.hair,1,0)).toBeLessThan(3);
    steer(false, 6);
    expect(player.hair).toBeLessThan(0);
    steer(false, 120);
    expect(hairPose(player.hair,1,0)).toBeGreaterThan(13);
    expect(hairPose(0,0,1)).toBe(8);
  });

  it('drives each car independently of the rider, brakes for the bend and keeps a gap', () => {
    const track = buildTrack(), player = createPlayer(), world = createWorld(42);
    resetWorld(world,player,track,{rival:false});
    const [car,lead] = world.traffic;
    car.offset = lead.offset = .6;
    car.z = 1530*UNITS_PER_M;
    car.speed = 6500;
    lead.z = car.z + 32*UNITS_PER_M;
    lead.speed = 5300;
    world.traffic = [car,lead];
    world.dailyTraffic = true;
    const x = lanePosition(car);
    for (let i=0;i<40;i++) updateWorld(world,player,track,1/240,true);
    expect(world.odometerM).toBe(0);
    expect(lanePosition(car)).not.toBe(x);
    expect(car.brake).toBeGreaterThan(.5);
    expect(car.speed).toBeLessThan(6500);
    expect(tyreLoad(car,8)).toBeGreaterThan(tyreLoad(car,0));
    world.dailyTraffic = false;
    for (let i=0;i<600;i++) {
      updateWorld(world,player,track,1/240,true);
      expect(lead.z - car.z).toBeGreaterThan(8 * UNITS_PER_M);
    }
  });

  it('advances through every dinosaur pose by distance, even for oncoming traffic', () => {
    const track = buildTrack(), player = createPlayer(), world = createWorld(9);
    resetWorld(world,player,track,{rival:false});
    const beast = world.traffic[0];
    for (const [sprite,stride] of [['mammoth',14],['dino-raptor',8.5],['dino-trex',6.4]] as const) {
      beast.sprite = sprite;
      const poses = Array.from({length:9}, (_,i) => strideFrame({...beast,travelM:stride*i/8}));
      expect(new Set(poses).size).toBe(8);
      expect(poses[0]).toBe(poses[8]);
    }
  });

  it('reserves tunnel and post space on both sides of the lap boundary', () => {
    const {segments,length} = buildTrack();
    const tunnel = segments.find(s => s.overhead?.kind === 'tunnel')!;
    expect(sceneryBlocked(tunnel,[],length)).toBe(true);
    expect(sceneryBlocked(segments[0],[],length)).toBe(false);
    const post = {z:length - 6*UNITS_PER_M, kind:'finish' as const, sprite:'prop-finish'};
    expect(sceneryBlocked(segments[0],[post],length)).toBe(true);
    expect(sceneryBlocked(segments[10],[post],length)).toBe(false);
    expect(sceneryOffset('prop-villa', -4, 'sea')).toBeCloseTo(-VERGE + .525);
    expect(sceneryOffset('prop-villa', 4, 'flat')).toBe(4);
  });
});
