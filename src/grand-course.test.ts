import { describe, expect, it } from 'vitest';
import {
  alignFinishToStraight, BOOST_SPEED_MUL, buildTrack, createPlayer, findSegment,
  PLAYER_BASE_TOP_SPEED, ROAD, TIGHT_CURVE_THRESHOLD, UNITS_PER_M, updatePlayer,
} from './road.js';
import { FINISH_M, LEVELS, STAGE_M, WORLD_LEVELS } from './stages.js';
import { DRIFT_HINT } from './drifthint.js';

const track = buildTrack();
const segmentM = ROAD.segmentLength / UNITS_PER_M;

function leg(index: number) {
  return track.segments.slice(index * STAGE_M / segmentM, (index + 1) * STAGE_M / segmentM);
}

describe('Grand Tour road', () => {
  it('rides ten distinct profiles before wrapping, with no jumps at checkpoints', () => {
    expect(track.length).toBe(FINISH_M * UNITS_PER_M);
    const profiles = new Set<string>();
    for (let k = 0; k < LEVELS; k++) {
      const road = leg(k);
      profiles.add(road.map(s => Math.round(s.curve * 10)).join(','));
      expect(road[0].curve).toBe(0);
      expect(road.at(-1)!.curve).toBe(0);
      expect(road[0].p1.world.y).toBe(0);
      expect(road.at(-1)!.p2.world.y).toBe(0);
    }
    expect(profiles.size).toBe(LEVELS);
    expect(track.segments.every((s, i, all) =>
      Math.abs(s.curve) <= 11 &&
      Math.abs(s.curve - (all[i - 1]?.curve ?? 0)) < 1 &&
      Math.abs(s.p2.world.y - s.p1.world.y) < ROAD.segmentLength * 0.65
    )).toBe(true);
  });

  it.each([STAGE_M, STAGE_M * WORLD_LEVELS, FINISH_M])('has an unobstructed run-in to %i m', finishM => {
    expect(alignFinishToStraight(track, finishM)).toBe(finishM);
    for (let m = finishM - 300; m <= finishM + 20; m += segmentM) {
      const s = findSegment(track, m * UNITS_PER_M);
      expect([s.curve, s.p1.world.y, s.p2.world.y, s.overhead]).toEqual([0, 0, 0, null]);
    }
  });

  it.each([false, true])('leaves room for the opening pass, rose, drift and duel (boost %s)', boost => {
    const p = createPlayer();
    p.speed = p.maxSpeed * 0.35;
    for (let frame = 0; frame < 32 * 60; frame++) {
      const time = frame / 60;
      // The timing windows should survive collecting or missing the first rose.
      p.maxSpeed = PLAYER_BASE_TOP_SPEED * (boost && time >= 10 && time < 14.5 ? BOOST_SPEED_MUL : 1);
      const s = updatePlayer(p, track, { left: false, right: false, throttle: true, brake: false }, 1 / 60);
      if (time < 5.5 || (time >= 9.5 && time < 10.5) || (time >= 29 && time < 32)) {
        expect(s.overhead).toBeNull();
        expect(Math.abs(s.curve)).toBeLessThan(0.7);
      }
      if (time >= 15 && time < 20) expect(s.curve).toBeGreaterThanOrEqual(DRIFT_HINT.minCurve);
      // Keep the rose within reach even without steering on the headland.
      if (time <= 10.5) {
        expect(Math.abs(p.x)).toBeLessThan(0.25);
      } else {
        p.x = 0;
        p.vx = 0;
      }
    }
    expect(leg(0).some(s => s.overhead?.kind === 'tunnel')).toBe(true);
  });

  it('links downhill Alpine hairpins and reserves the busiest overheads for Neon City', () => {
    const alpine = leg(2);
    const peak = alpine.reduce((best, s, i) => s.p2.world.y > alpine[best].p2.world.y ? i : best, 0);
    const downhill = alpine.slice(peak + 1);
    expect(alpine[peak].p2.world.y).toBeGreaterThan(180 * UNITS_PER_M);
    expect(downhill.every(s => s.p2.world.y <= s.p1.world.y)).toBe(true);
    let direction = 0;
    let turns = 0;
    for (const s of downhill) {
      if (Math.abs(s.curve) < TIGHT_CURVE_THRESHOLD || Math.sign(s.curve) === direction) continue;
      direction = Math.sign(s.curve);
      turns++;
    }
    expect(turns).toBeGreaterThanOrEqual(5);
    const city = track.overheads.filter(o => Math.floor(o.start * segmentM / STAGE_M) === 4);
    expect(city.filter(o => o.kind === 'tunnel').length).toBeGreaterThanOrEqual(2);
    expect(city.filter(o => o.kind === 'overpass').length).toBeGreaterThanOrEqual(4);
    expect(track.overheads.every((o, i, all) => i === 0 || o.start > all[i - 1].end + 1)).toBe(true);
  });

  it('opens the salt flats, snaps through Volcano Road, then sprints home', () => {
    const salt = leg(7);
    expect(salt.filter(s => s.curve === 0 && s.p2.world.y === 0).length * segmentM).toBeGreaterThan(2500);
    const volcano = leg(8);
    for (const sign of [-1, 1]) {
      expect(volcano.filter(s => sign * s.curve >= TIGHT_CURVE_THRESHOLD).length).toBeGreaterThan(120);
    }
    const sprint = leg(9).slice(-600 / segmentM);
    expect(sprint.every(s => s.curve === 0 && s.overhead === null)).toBe(true);
  });
});
