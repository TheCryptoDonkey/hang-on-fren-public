import { describe, expect, it } from 'vitest';
import { AttractRide, IDLE_MS, MenuIdle, SHOT_SECONDS } from './attract.js';
import { buildStoneTrack, buildTrack, RIDER_FWD, UNITS_PER_M } from './road.js';
import { getActiveTour, openingHorizons, type TourId } from './stages.js';
import { lanePosition, signedForward } from './world.js';

describe('main menu idle clock', () => {
  it('needs 25 seconds of uninterrupted eligible time, including after input or a hidden tab', () => {
    const clock = new MenuIdle();
    expect(clock.due(5000,true)).toBe(false);
    expect(clock.due(29_999,true)).toBe(false);
    expect(clock.due(30_000,true)).toBe(true);
    clock.reset();
    expect(clock.due(60_000,true)).toBe(false);
    expect(clock.due(65_000,false)).toBe(false);
    expect(clock.due(300_000,true)).toBe(false);
    expect(clock.due(300_000 + IDLE_MS,true)).toBe(true);
    expect(clock.due(400_000,false)).toBe(false);
  });
});

const roads = buildTrack();
const caves = buildStoneTrack();
describe.each<TourId>(['grand','world','stone'])('attract ride for %s', tour => {
  const track = tour === 'stone' ? caves : roads;
  it('shows distinct stretches from the title cache and leaves the current race tour alone', () => {
    const loaded = openingHorizons(tour).map(id => 'horizon-'+id);
    const before = getActiveTour();
    const ride = new AttractRide(tour, track, id => loaded.includes(id), '#ff464b');
    expect(ride.livery).toBe('#ff464b');
    expect(ride.stops.length).toBeGreaterThanOrEqual(3);
    for (const {region} of ride.stops) {
      expect(loaded).toContain('horizon-' + region.timeOfDay.a);
      expect(region.timeOfDay.b).toBe(region.timeOfDay.a);
    }
    expect(getActiveTour()).toBe(before);
  });

  it('loops a full showcase with clean passes, on-road steering and stable placement', () => {
    const ride = new AttractRide(tour, track, () => true);
    const start = ride.player.z;
    const poses = new Set<number>();
    let closest = Infinity;
    let widest = 0;
    let passes = 0;
    let steer = 0;
    const hz = 240;
    for (let i=0;i<ride.stops.length*SHOT_SECONDS*hz;i++) {
      const { player, world } = ride;
      poses.add(ride.index);
      widest = Math.max(widest,Math.abs(player.x));
      steer = Math.max(steer, Math.abs(player.lean));
      for (const car of world.traffic) {
        const dz = signedForward(car.z,player.z,track.length) - RIDER_FWD;
        if (Math.abs(dz) < 4 * UNITS_PER_M) closest = Math.min(closest,Math.abs(lanePosition(car)-player.x));
        if (dz > 0 && dz <= (player.speed-car.speed)/hz) passes++;
      }
      ride.step(1/hz);
    }
    expect(poses.size).toBe(ride.stops.length);
    expect(ride.index).toBe(0);
    expect(ride.player.z).toBe(start);
    expect(widest).toBeLessThan(.6);
    expect(steer).toBeGreaterThan(.15);
    expect(closest).toBeGreaterThan(.6);
    expect(passes).toBe(ride.stops.length*4);
  });
});
