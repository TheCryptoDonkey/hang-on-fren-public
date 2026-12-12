import { describe, expect, it } from 'vitest';
import { spriteWorldWidth } from './geometry.js';
import { buildTrack, createPlayer, findSegment, RIDER_FWD, UNITS_PER_M, updatePlayer } from './road.js';
import { DUELS, RIVAL_EDGE, RIVAL_STEER_RATE } from './rival.js';
import { clamp, wrap } from './util.js';
import { createWorld, finishDuel, getRival, getRivalGapM, lanePosition, resetWorld, signedForward, updateWorld } from './world.js';

const track = buildTrack();
const dt = 1 / 240;

/** A duel in otherwise clear traffic, with the two regular cars available
 * to place. Keep the beginning of the next leg outside this fixture. */
function duel(gapM = 72, pace = 85, playerPace = 65, x = 0) {
  const world = createWorld(28, { density: 0, speed: 1 });
  const player = createPlayer();
  resetWorld(world, player, track);
  const rival = getRival(world)!;
  world.odometerM = 1000;
  player.speed = playerPace * UNITS_PER_M;
  player.z = world.odometerM * UNITS_PER_M;
  rival.rival!.distanceM = world.odometerM + gapM;
  rival.rival!.speedMps = pace;
  rival.speed = pace * UNITS_PER_M;
  rival.offset = x;
  rival.prevLateral = player.x - x;
  rival.prevFwd = RIDER_FWD + gapM * UNITS_PER_M;
  rival.z = player.z + rival.prevFwd;
  function place(i: number, aheadM: number, offset: number, speed: number) {
    const car = world.traffic[i];
    car.z = rival.z + aheadM * UNITS_PER_M;
    car.prevFwd = car.z - player.z;
    car.offset = offset;
    car.driftAmp = 0;
    car.sprite = 'car-classic';
    car.speed = speed * UNITS_PER_M;
    return car;
  }
  place(0, 350, -.6, 55);
  place(1, 410, .6, 55);
  function step() {
    player.z += player.speed * dt;
    return updateWorld(world, player, track, dt, false);
  }
  return { world, player, rival, place, step };
}

describe('rivals share the road', () => {
  it.each([1, -1])('passes a slower rider ahead or gives room to one catching from behind (%i)', direction => {
    const { world, player, rival, step } = direction === 1 ? duel(-42, 85, 45) : duel(42, 55, 115);
    const events: string[] = [];
    let nearest = Infinity;
    for (let i = 0; i < 2 / dt; i++) {
      events.push(...step().map(e => e.type));
      if (Math.abs(getRivalGapM(world)!) < 4) nearest = Math.min(nearest, Math.abs(rival.offset - player.x));
    }
    expect(events).toContain(direction === 1 ? 'rivalCounter' : 'rivalPass');
    expect(events).not.toContain('crash');
    expect(nearest).toBeGreaterThan(.33);
    expect(player.x).toBe(0);
  });

  it('passes a swaying car without touching it, even with another car alongside', () => {
    const { rival, step, place } = duel();
    const car = place(0, 26, 0, 44);
    car.driftAmp = .13;
    const beside = place(1, 0, -.5, 82);
    let nearest = Infinity;
    for (let i = 0; i < 2 / dt; i++) {
      step();
      for (const other of [car, beside]) {
        if (Math.abs(other.z - rival.z) < 8 * UNITS_PER_M) {
          nearest = Math.min(nearest, Math.abs(rival.offset - lanePosition(other)));
        }
      }
    }
    expect(rival.z).toBeGreaterThan(car.z + 8 * UNITS_PER_M);
    expect(nearest).toBeGreaterThan(.27);
  });

  it('brakes behind a wall, holds the gap and moves again when a lane clears', () => {
    const { world, player, rival, step, place } = duel(150, 82, 45);
    const middle = place(0, 40, 0, 45);
    const left = place(1, 40, -.56, 45);
    world.traffic.push({ ...left, id: world.nextCarId++, offset: .56 });
    let nearest = Infinity;
    let braking = 0;
    for (let i = 0; i < 3 / dt; i++) {
      step();
      nearest = Math.min(nearest, (middle.z - rival.z) / UNITS_PER_M);
      braking = Math.max(braking, rival.brake ?? 0);
    }
    expect(braking).toBeGreaterThan(.8);
    expect(nearest).toBeGreaterThanOrEqual(7.99);
    expect(rival.speed).toBeLessThan(47 * UNITS_PER_M);
    world.traffic.pop();
    for (let i = 0; i < 3 / dt; i++) step();
    expect(rival.z).toBeGreaterThan(middle.z + 8 * UNITS_PER_M);
    expect(getRivalGapM(world)).toBeCloseTo((rival.z - player.z - RIDER_FWD) / UNITS_PER_M);
  });

  it('uses the corner under the rival for its line, lean and heading', () => {
    const { world, player, rival, step } = duel(600, 80, 75);
    for (let i = 0; i < 2 / dt; i++) step();
    expect(findSegment(track, rival.z).curve).toBeGreaterThan(5);
    expect(findSegment(track, player.z).curve).toBeLessThan(3);
    expect(rival.rival!.lean).toBeGreaterThan(.5);
    expect(lanePosition(rival)).toBeGreaterThan(.2);
    expect(lanePosition(rival, 6)).not.toEqual(lanePosition(rival));
    expect(getRivalGapM(world)).toBeGreaterThan(400);
  });

  it('lets a faster car brake behind a bike that is still accelerating', () => {
    const { rival, place, step } = duel(100, 32, 50);
    const faster = place(0, -8.1, 0, 84);
    step();
    expect(faster.brake).toBeGreaterThan(.8);
    expect(rival.z - faster.z).toBeGreaterThanOrEqual(8 * UNITS_PER_M - .001);
    expect(rival.speed).toBeLessThanOrEqual((32 + 26 * dt) * UNITS_PER_M);
    for (let i = 0; i < 1 / dt; i++) {
      step();
      if (Math.abs(rival.z - faster.z) < 7.99 * UNITS_PER_M) {
        expect(Math.abs(lanePosition(faster) - rival.offset)).toBeGreaterThan(.27);
      }
    }
  });

  it('holds a side-by-side squeeze at the verge, releasing as soon as the rider steers away', () => {
    const { player, rival, step } = duel(.1, 84, 84, RIVAL_EDGE);
    player.x = .55;
    rival.prevLateral = player.x - rival.offset;
    player.vx = 2.8;
    player.x += player.vx * dt;
    expect(step().some(e => e.type === 'crash')).toBe(false);
    expect(player.x).toBeGreaterThanOrEqual(.55);
    expect(player.vx).toBe(0);
    expect(rival.offset - player.x).toBeGreaterThan(.26);
    player.vx = -2;
    const free = player.x += player.vx * dt;
    step();
    expect(player.x).toBe(free);
    expect(player.vx).toBe(-2);
  });

  it('latches the line time but keeps the physical gap correct as the winner slows', () => {
    const { world, player, rival, step } = duel(130, 98, 50);
    const progress = rival.rival!;
    const shift = progress.duel.finishM - .1 - progress.distanceM;
    world.odometerM += shift;
    player.z += shift * UNITS_PER_M;
    for (const car of world.traffic) car.z += shift * UNITS_PER_M;
    progress.distanceM += shift;
    step();
    const time = progress.finishTimeS!;
    expect(time).toBeGreaterThan(0);
    expect(time).toBeLessThan(dt);
    for (let i = 0; i < 1 / dt; i++) step();
    expect(progress.finishTimeS).toBe(time);
    expect(progress.distanceM).toBe(progress.duel.finishM);
    expect(progress.speedMps).toBeLessThan(90);
    expect(progress.coastM).toBeGreaterThan(progress.speedMps);
    expect(getRivalGapM(world)).toBeCloseTo((rival.z - player.z - RIDER_FWD) / UNITS_PER_M, 6);
  });
});

it('maintains clearance and an honest odometer across all five duels in a full Grand Tour', () => {
  const world = createWorld(42);
  const player = createPlayer();
  resetWorld(world, player, track);
  const tick = 1 / 60;
  let elapsed = 0;
  let minCar = Infinity, minBike = Infinity, error = 0, maxTravel = 0, maxX = 0, maxPush = 0;
  let passed = 0;
  const seen = new Set<string>();
  while (world.rivalResults.length < DUELS.length && elapsed < 600) {
    const car = getRival(world)!;
    const bend = findSegment(track, player.z).curve;
    const correction = clamp(bend * .035 + .85 * (Math.sin(elapsed * 1.7) * .62 - player.x) - player.vx * .2, -1, 1);
    updatePlayer(player, track, {
      left: correction < 0, right: correction > 0, magnitude: Math.abs(correction), throttle: true, brake: false,
    }, tick);
    const old = car.z, lastX = car.offset, lastHero = player.x;
    const events = updateWorld(world, player, track, tick, false);
    if (events.some(event => event.type === 'crash' && event.sprite === 'scooter-rival')) throw Error('rival crash');
    elapsed += tick;
    maxX = Math.max(maxX, Math.abs(car.offset));
    maxTravel = Math.max(maxTravel, Math.abs(car.offset - lastX) / tick);
    maxPush = Math.max(maxPush, Math.abs(player.x - lastHero));
    error = Math.max(error, Math.abs(wrap(car.z - old, track.length) - car.speed * tick));
    const gap = getRivalGapM(world)!;
    if (Math.abs(gap) < 4) minBike = Math.min(minBike, Math.abs(player.x - car.offset));
    for (const other of world.traffic) {
      if (car === other) continue;
      const difference = signedForward(other.z, car.z, track.length) / UNITS_PER_M;
      if (Math.abs(difference) >= 7.99) continue;
      const margin = Math.abs(car.offset - lanePosition(other)) - (spriteWorldWidth(car.sprite) + spriteWorldWidth(other.sprite)) / 2;
      minCar = Math.min(minCar, margin);
      seen.add(car.rival!.duel.name);
      if (difference < 0 && difference >= (other.speed - car.speed) * tick / UNITS_PER_M) passed++;
    }
    finishDuel(world, player, track, elapsed);
  }
  expect(world.rivalResults).toHaveLength(5);
  expect(seen.size).toEqual(5);
  expect(passed).toBeGreaterThan(50);
  expect(error).toBeLessThan(.00001);
  expect(maxX).toBeLessThanOrEqual(RIVAL_EDGE);
  expect(maxTravel).toBeLessThanOrEqual(RIVAL_STEER_RATE + .001);
  expect(maxPush).toBe(0);
  expect(minBike).toBeGreaterThan(.25);
  expect(minCar).toBeGreaterThan(.03);
}, 15000);
