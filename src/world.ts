// Dynamic entities on the endless road: pickups to collect and traffic to
// dodge. Most pickups are red 600.wtf petrol cans (they top up the clock);
// roses are rare and special (a nitro boost). Pickups are spawned CLEAR of
// traffic so steering to grab one never drives you into a hidden car.
//
// Entities live at looping track-z positions, reasoned about via a *signed*
// forward distance in (-length/2, length/2]: positive ahead, negative behind.

import { findSegment, PLAYER_BASE_TOP_SPEED, ROAD, RIDER_FWD, UNITS_PER_M } from './road.js';
import type { Player, Track, Segment } from './road.js';
import { getActiveTour, resolveScenerySprite, rosterAt, sceneryKitAt, terrainAt, STAGE_M } from './stages.js';
import { sceneryHitHalfWidth, sceneryOffset, spriteWorldWidth } from './geometry.js';
import { approach, clamp, makeRng, randRange, pick, wrap } from './util.js';
import {
  chooseRivalLine, createRivalProgress, DUELS, resolveRivalResult, rivalGapM, rivalOffset,
  RIVAL_EDGE, RIVAL_STEER_RATE, updateRival, type DuelResult, type PassingSpace, type RivalProgress,
} from './rival.js';

// Pickups are no longer a random spatial pool — main.ts schedules them on the
// CLOCK (a can every 21s, a rose every 42s, an emergency can just before time
// runs out) via addPickup(). That keeps them sparse and predictable.

// Lateral gaps in road-offset units (tarmac spans -1..1; each of the 3 lanes is
// ~0.67 wide). Collision boxes are deliberately a touch TIGHTER than the drawn
// sprites: an arcade racer must be generous to the player, so a pass that looks
// like it cleared never registers as a wipeout. Previously a single fat
// COLLIDE_GAP (0.42) plus wandering traffic clipped you from an adjacent lane —
// the "wiped out for no reason" bug.
// Trimmed a touch (was 0.12): an arcade racer should forgive a glancing clip, so
// a pass that looks like it had a sliver of room reads as a near-miss, not a
// wipeout. Still comfortably positive, so an in-lane hit always registers.
const PLAYER_HALF = 0.09;
// The bike's hit half-width vs a car is DERIVED from the width the renderer draws
// that car (geometry.ts) — a touch tighter, because an arcade racer forgives a
// glancing clip. Deriving it (rather than a second hand-tuned table) is what makes
// "the hitbox matches what you see" true by construction: change a sprite's drawn
// width and its hitbox follows. The two tables silently drifting apart was the old
// "hit something I didn't see / drove through something I did" bug.
const HIT_GENEROSITY = 0.02; // road-offset units shaved off each side vs the drawing
export function carHitHalfWidth(sprite: string): number {
  return Math.max(0.04, spriteWorldWidth(sprite) / 2 - HIT_GENEROSITY);
}
function collideGap(sprite: string): number {
  return carHitHalfWidth(sprite) + PLAYER_HALF;
}
/** Extra lateral band beyond a crash that still counts as a rewarding near-miss. */
const NEAR_BAND = 0.26;
const PICKUP_GAP = 0.5;
// You must be well off the tarmac AND nearly dead-on a trunk to hit it, so the
// grass verge and rumble strip are safe (just slow) — only a real tree/sign
// strike crashes you.
const OFFROAD_HIT_X = 1.2;

// Longitudinal hit band, in world units of d = how far the car is ahead of the
// CAMERA. The bike itself is DRAWN ~RIDER_FWD ahead of the camera (road.ts), so
// the band brackets that point: the nose edge is the car's rear bumper just as
// its base meets the bike's front wheel on screen, and the rear edge trails a
// little over a segment behind the bike — once a car's base has visibly dropped
// past that, it has cleared you and can never wipe you out.
//
// (The old band was [0, ~64] — anchored to the CAMERA PLANE, which the bike
// sprite is a full five segments in front of. Crashes registered ~half a second
// of travel AFTER the sprites visually overlapped, and swerves inside that lag
// read as "drove straight through it" / "hit by nothing". That reference-frame
// mismatch was the flakiness that survived every geometry rework.)
const CAR_LEN_Z = ROAD.segmentLength * 1.4;
export const HIT_NOSE = RIDER_FWD + ROAD.segmentLength * 0.32;
export const HIT_REAR = RIDER_FWD - ROAD.segmentLength * 1.2;
const PICKUP_Z = ROAD.segmentLength * 1.3;
const RECYCLE_BEHIND = ROAD.segmentLength * 8;
const CLEAR_Z = CAR_LEN_Z * 3; // keep pickups this clear of traffic at spawn
const SCENERY_HIT_AHEAD = ROAD.segmentLength * 0.28;
const SCENERY_HIT_BEHIND = ROAD.segmentLength * 0.25;

const LANE_OFFSETS = [-0.6, 0, 0.6];
const WEAVE_RADIANS_PER_M = .02;

export type PickupKind =
  | 'petrol'
  | 'rose'
  | 'cake'
  | 'wholecake'
  | 'meme'
  | 'ath'
  | 'timelock'
  | 'fiatnam'
  | 'fourtwenty'
  | 'shield'
  | 'beer'
  | 'shroom'
  // --- 600 BILLION BC (the prehistoric tour) ---
  | 'joint' // chill: clock pause + a mellow haze
  | 'pill' // 600B orange pill — pure points, spawned in trails
  | 'crystal' // bitcoin timelock crystal — the stone age's petrol can
  | 'sacredstone'; // the 600.wtf relic: STONE GRIP (drift never goes hot) + tally

export interface Pickup {
  z: number;
  offset: number;
  bob: number;
  taken: boolean;
  kind: PickupKind;
}

export interface Car {
  /**
   * Stable identity for the lifetime of this car on the road. The audio engine
   * keeps a small pool of engine voices and keys them on this: without it a voice
   * would hop between cars whenever the sort order changed, and every reshuffle
   * would be an audible pitch jump from a machine that is supposedly one car.
   */
  id: number;
  z: number;
  offset: number;
  driftPhase: number;
  driftAmp: number;
  /** Distance driven since spawn, for wheels, footsteps and lane positioning. */
  travelM?: number;
  cruise?: number;
  brake?: number;
  speed: number;
  sprite: string;
  prevFwd: number;
  /** Signed lateral separation last frame, used to test only the visible z-overlap window. */
  prevLateral: number;
  role: 'traffic' | 'rival';
  /** Present only on the championship opponent. */
  rival?: RivalProgress;
}

/**
 * A road-spanning arch you drive THROUGH — the checkpoint gate at each level
 * boundary and the checkered finish gate at the end. Purely visual (never
 * collides); the checkpoint/finish logic lives on the clock/distance in main.ts.
 */
export interface Marker {
  z: number;
  sprite: string;
  kind: 'gate' | 'finish';
}

/**
 * A hazard IN the road surface — the potholes of the prehistoric tour's
 * gravel road. Unlike traffic it never moves and unlike a pickup it hurts:
 * dropping a stone wheel into one is a wipeout. Drawn flat on the tarmac by the
 * renderer (a decal, not a billboard).
 */
export interface Hazard {
  z: number;
  offset: number;
  kind: 'hole';
}

// Longitudinal / lateral catch window for a pothole, bracketing the bike's
// drawn position like everything else. Laterally a touch TIGHTER than the
// drawn crater (arcade fairness: a rim-graze is a scare, not a crash).
const HOLE_Z = ROAD.segmentLength * 1.1;
const HOLE_GAP = 0.16;

/** Difficulty-mode multipliers applied to the traffic ramp (difficulty.ts). */
export interface WorldMods {
  /** Traffic pool multiplier. */
  density: number;
  /** Traffic speed multiplier. */
  speed: number;
}

export interface World {
  pickups: Pickup[];
  traffic: Car[];
  /** Daily traffic follows a seeded timetable, independent of player inputs. */
  dailyTraffic: boolean;
  rivalResults: DuelResult[];
  markers: Marker[];
  /** Road-surface hazards (the prehistoric potholes); empty on the road tours. */
  hazards: Hazard[];
  rng: () => number;
  odometerM: number;
  mods: WorldMods;
  /** Hands out Car.id. Monotonic, so a recycled car is a NEW car to the audio. */
  nextCarId: number;
  /** Lane the last pill trail was laid in — successive trails prefer to stay
   *  near it, so the guide line FLOWS across the road instead of zig-zagging. */
  lastTrailOffset: number;
}

export type WorldEvent =
  | { type: 'pickup'; kind: PickupKind; offset: number }
  /** A wheel dropped into a road hazard (pothole) — resolves like a crash. */
  | { type: 'hole'; offset: number }
  /**
   * `side` is where the car went by relative to the bike (negative = down your
   * left), and `closing` is how much faster you took it, 0..1. Both exist so the
   * pass-by can be HEARD going past on the correct side at the right speed
   * (audio.ts `playPassBy`) rather than as a placeless blip.
   */
  | { type: 'overtake'; side: number; closing: number }
  | { type: 'nearMiss'; side: number; closeness: number }
  | { type: 'rivalPass' }
  | { type: 'rivalCounter' }
  | { type: 'crash'; sprite: string };

/** Signed forward distance from player to `z` in (-len/2, len/2]. */
export function signedForward(z: number, playerZ: number, length: number): number {
  let d = wrap(z - playerZ, length);
  if (d > length / 2) d -= length;
  return d;
}

// Reserve the full span under structures and the approaches to timing arches.
// A trunk removed from view must also disappear from collision.
export function sceneryBlocked(seg: Segment, markers: readonly Marker[], length: number): boolean {
  if (seg.overhead) return true;
  for (const m of markers) {
    if (Math.abs(signedForward(m.z, seg.p1.world.z, length)) < 15 * UNITS_PER_M) return true;
  }
  return false;
}

interface Ramp {
  pickupSpacing: number;
  trafficGap: number;
  vergeBias: number;
  carSpeedMul: number;
  /** How many cars share the road at this distance (before density mods). */
  carCount: number;
}

function difficulty(odometerM: number): Ramp {
  const t = clamp(odometerM / 9000, 0, 1); // fully ramped ~9 km
  return {
    pickupSpacing: 3200 + t * 2600,
    trafficGap: 7000 - t * 3400,
    vergeBias: 0.12 + t * 0.5,
    carSpeedMul: 0.62 + t * 0.16,
    carCount: 7 + Math.round(t * 6), // the road genuinely thickens on the long run
  };
}

/** The stone age runs a SPARSER field than the road tours: an oncoming
 *  dinosaur closes several times faster than a car is caught up, so a
 *  car-parity headcount read as a wall of teeth. */
const STONE_DENSITY = 0.6;

/** The traffic pool size the world should hold right now. */
function targetCars(world: World): number {
  const tourScale = getActiveTour() === 'stone' ? STONE_DENSITY : 1;
  return Math.max(2, Math.round(difficulty(world.odometerM).carCount * world.mods.density * tourScale));
}

function regularCarCount(world: World): number {
  return world.traffic.reduce((count, car) => count + (car.role === 'traffic' ? 1 : 0), 0);
}

function carNear(world: World, z: number, offset: number, track: Track): boolean {
  for (const car of world.traffic) {
    if (Math.abs(signedForward(car.z, z, track.length)) < CLEAR_Z && Math.abs(lanePosition(car) - offset) < 0.6) {
      return true;
    }
  }
  return false;
}

/**
 * Place a pickup of `kind` ahead of the player. `near` (used for the emergency
 * rescue can) drops it a short, definitely-reachable distance ahead in roughly
 * the rider's current lane so it can actually be grabbed before time runs out;
 * otherwise it lands further out and clear of traffic.
 */
function spawnPickupAhead(world: World, player: Player, track: Track, kind: PickupKind, near = false): Pickup {
  const ramp = difficulty(world.odometerM);
  let z = 0;
  let offset = 0;
  if (near) {
    // ~1.3s of travel ahead so it arrives with time to spare, in the rider's lane.
    const ahead = clamp(player.speed * 1.3, ROAD.segmentLength * 12, ROAD.drawDistance * ROAD.segmentLength * 0.5);
    z = wrap(player.z + ahead, track.length);
    offset = clamp(player.x, -0.7, 0.7);
  } else {
    // Try a few placements and keep the first that isn't sitting on traffic.
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const ahead = randRange(world.rng, ROAD.drawDistance * ROAD.segmentLength * 0.45, ROAD.drawDistance * ROAD.segmentLength * 0.8);
      z = wrap(player.z + ahead, track.length);
      const toVerge = world.rng() < ramp.vergeBias;
      offset = toVerge
        ? (world.rng() < 0.5 ? -1 : 1) * randRange(world.rng, 0.55, 0.92)
        : randRange(world.rng, -0.5, 0.5);
      if (!carNear(world, z, offset, track)) break;
    }
  }
  return { z, offset, bob: world.rng() * Math.PI * 2, taken: false, kind };
}

/** Schedule a pickup onto the road (called by main on its clock cadence). */
export function addPickup(world: World, player: Player, track: Track, kind: PickupKind, near = false): void {
  world.pickups.push(spawnPickupAhead(world, player, track, kind, near));
}

/**
 * A TRAIL of pickups down one lane — the 600 billion orange pills of the prehistoric
 * level. More than treasure, the trail is the ROUTE: each one is laid in the
 * lane that will be safest when the rider actually gets there (no pothole on
 * the line, fewest beasts — an oncoming one weighted hardest), with a gentle
 * preference for staying near the previous trail so the guide line flows.
 * Follow the pills and you are, near enough, on the racing line through it all.
 */
export function addPickupTrail(world: World, player: Player, track: Track, kind: PickupKind, count = 4, spacingSegs = 5): void {
  const seg = ROAD.segmentLength;
  const ahead = randRange(world.rng, ROAD.drawDistance * seg * 0.5, ROAD.drawDistance * seg * 0.7);
  const z0 = wrap(player.z + ahead, track.length);
  const span = count * spacingSegs * seg;
  // Project every mover to the moment the rider reaches the trail, so lanes
  // are judged against where the hazards will BE, not where they stand now —
  // a guide line that leads into a charging trex is worse than none.
  const eta = ahead / Math.max(player.maxSpeed * 0.6, player.speed);
  let bestLane = 0;
  let bestScore = Infinity;
  for (const lane of LANE_OFFSETS) {
    let score = randRange(world.rng, 0, 0.1); // tiny jitter breaks dead ties
    for (const hole of world.hazards) {
      const d = signedForward(hole.z, z0, track.length);
      if (d > -seg * 2 && d < span + seg * 2 && Math.abs(hole.offset - lane) < 0.45) score += 10; // a pothole on the line disqualifies it
    }
    for (const car of world.traffic) {
      const at = wrap(car.z + car.speed * eta, track.length);
      const d = signedForward(at, z0, track.length);
      if (d > -seg * 3 && d < span + seg * 3 && Math.abs(lanePosition(car, Math.abs(car.speed) * eta / UNITS_PER_M) - lane) < 0.5) {
        score += car.speed < 0 ? 4 : 1.5; // an oncoming beast is the thing being dodged
      }
    }
    score += Math.abs(lane - world.lastTrailOffset) * 0.3; // flow, don't zig-zag
    if (score < bestScore) {
      bestScore = score;
      bestLane = lane;
    }
  }
  world.lastTrailOffset = bestLane;
  const offset = bestLane + randRange(world.rng, -0.06, 0.06);
  for (let k = 0; k < count; k += 1) {
    world.pickups.push({
      z: wrap(z0 + k * spacingSegs * seg, track.length),
      offset,
      bob: k * 0.7, // staggered bob so the trail ripples
      taken: false,
      kind,
    });
  }
}

/**
 * Drop a pothole into the gravel ahead. Kept OFF the exact lane the emergency
 * pickup logic uses (dead centre of a lane is allowed — dodging is the game),
 * but always clear of other holes so a line through them exists.
 */
export function addHazard(world: World, player: Player, track: Track): void {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const ahead = randRange(world.rng, ROAD.drawDistance * ROAD.segmentLength * 0.5, ROAD.drawDistance * ROAD.segmentLength * 0.85);
    const z = wrap(player.z + ahead, track.length);
    const offset = randRange(world.rng, -0.75, 0.75);
    const clashes = world.hazards.some(h =>
      Math.abs(signedForward(h.z, z, track.length)) < ROAD.segmentLength * 6 && Math.abs(h.offset - offset) < 0.5);
    // Never open a crater under a laid pill trail: the pills are the promised
    // safe line, and a hole on the line makes the guide a liar. This is a HARD
    // guarantee — if no clean spot exists (a crowded, trail-laced road), the
    // gravel gets a reprieve rather than the trail getting a trap.
    const underTrail = world.pickups.some(p =>
      Math.abs(signedForward(p.z, z, track.length)) < ROAD.segmentLength * 5 && Math.abs(p.offset - offset) < 0.4);
    if (!clashes && !underTrail) {
      world.hazards.push({ z, offset, kind: 'hole' });
      return;
    }
  }
}

/**
 * Drop a road-spanning marker (checkpoint gate / finish gate) `aheadM` metres in
 * front of the rider so it scrolls in and they drive through it as the boundary
 * is crossed. 100 world units ≈ 1 metre (see the odometer).
 */
export function addMarker(world: World, player: Player, track: Track, sprite: string, aheadM: number, kind: Marker['kind']): void {
  world.markers.push({ z: wrap(player.z + RIDER_FWD + aheadM * UNITS_PER_M, track.length), sprite, kind });
}

// The prehistoric roster's movement: dinosaurs CHARGE AT the rider (negative =
// oncoming, as a fraction of the player's top speed), the mammoth just lumbers
// along ahead slower than any car. Anything not listed moves like normal
// traffic. Negative speed works in the collision sweep for free — an oncoming
// beast simply closes much faster, which is the whole point of it.
const BEAST_SPEED: Record<string, number> = {
  'dino-trex': -0.12, // a wall of teeth coming the other way
  'dino-raptor': -0.22, // sprints at you — the fast dodge
  mammoth: 0.34, // a slow shaggy roadblock you catch up
};

function spawnCarAhead(world: World, player: Player, track: Track): Car {
  const ramp = difficulty(world.odometerM);
  const ahead = randRange(world.rng, ROAD.drawDistance * ROAD.segmentLength * 0.4, ROAD.drawDistance * ROAD.segmentLength * 0.95);
  const jitter = randRange(world.rng, -0.35, 0.35) * ramp.trafficGap;
  // Stagger the opening field, leaving the launch straight for Fren and
  // the middle lane clear as the first rose approaches.
  const opening = getActiveTour() === 'grand' && world.odometerM < 200;
  const grid = (350 + world.traffic.length * 66) * UNITS_PER_M;
  let z = wrap(player.z + (opening ? grid : ahead) + jitter, track.length);
  // Recycling happens relative to the camera. An opponent well up the road
  // still needs room to react when a new car joins their part of the field.
  const rival = getRival(world);
  if (rival && Math.abs(signedForward(z, rival.z, track.length)) < 40 * UNITS_PER_M) {
    z = wrap(rival.z + 40 * UNITS_PER_M, track.length);
  }
  const lane = pick(world.rng, LANE_OFFSETS);
  const sprite = pick(world.rng, rosterAt(world.odometerM));
  const beast = BEAST_SPEED[sprite];
  const speed = beast !== undefined
    ? player.maxSpeed * beast * world.mods.speed * randRange(world.rng, 0.9, 1.1)
    : player.maxSpeed * ramp.carSpeedMul * world.mods.speed * randRange(world.rng, 0.85, 1.05);
  return {
    // A recycled car is a NEW car — fresh id, so its engine voice starts over
    // rather than sliding continuously from the machine it replaced.
    id: world.nextCarId++,
    z,
    offset: opening ? (world.traffic.length % 2 ? -0.6 : 0.6) : lane,
    driftPhase: world.rng() * Math.PI * 2,
    travelM: 0, cruise: undefined, brake: 0,
    // Gentle, mostly lane-holding weave — a slow lane-change feel, not a swerve
    // into you. Most cars barely drift; a few wander a little. A sprinting
    // raptor weaves a touch harder (it hunts, it doesn't queue) — but every
    // BEAST otherwise holds its line, so a committed dodge STAYS dodged.
    driftAmp: sprite === 'dino-raptor'
      ? randRange(world.rng, 0.06, 0.18)
      : beast !== undefined ? randRange(world.rng, 0, 0.08) : randRange(world.rng, 0, 0.14),
    speed,
    sprite,
    prevFwd: signedForward(z, player.z, track.length),
    prevLateral: Infinity,
    role: 'traffic',
  };
}

/** A car weaves with its own progress, including while the rider is stopped.
 * Drawing, collision, drafting and audio all use the same centreline. */
export function lanePosition(car: Car, aheadM = 0): number {
  if (car.rival) {
    const heading = car.rival.lateralSpeed / Math.max(10, car.speed / UNITS_PER_M);
    return clamp(car.offset + heading * aheadM, -RIVAL_EDGE, RIVAL_EDGE);
  }
  const phase = car.driftPhase + ((car.travelM ?? 0) + aheadM) * WEAVE_RADIANS_PER_M;
  return clamp(car.offset + Math.sin(phase) * car.driftAmp, -.85, .85);
}

/** Look through the corner, brake into it and accelerate out. Cruise speed
 * belongs to this driver. A slower vehicle in the same lane keeps its space. */
function driveTraffic(car: Car, world: World, track: Track, dt: number): void {
  const cruise = car.cruise ??= car.speed;
  if (cruise <= 0) return;
  const bend = Math.max(Math.abs(findSegment(track, car.z).curve),
    Math.abs(findSegment(track, wrap(car.z + .7 * car.speed, track.length)).curve));
  const heavy = car.sprite === 'car-bus' || car.sprite === 'car-plough' || car.sprite === 'car-firetruck';
  const grip = car.sprite === 'car-formula' ? .09 : heavy ? .23 : .155;
  let target = cruise * (1 - grip * clamp((bend - 2) / 8, 0, 1));
  // The daily grid already has staggered gaps and synchronised lane speeds.
  if (!world.dailyTraffic) {
    for (const other of world.traffic) {
      if (other === car) continue;
      const separation = other.rival ? lanePosition(other) - lanePosition(car) : other.offset - car.offset;
      if (Math.abs(separation) > .34) continue;
      const gap = signedForward(other.z, car.z, track.length) / UNITS_PER_M;
      if (gap <= 0 || gap >= 70) continue;
      const headway = 10 + .25 * car.speed / UNITS_PER_M;
      target = Math.min(target, Math.max(0, other.speed + (gap - headway) * UNITS_PER_M * .78));
    }
  }
  const delta = target - car.speed;
  const decel = (heavy ? 7 : 10) * UNITS_PER_M;
  car.speed += clamp(delta, -decel * dt, (heavy ? 3 : 5) * UNITS_PER_M * dt);
  const demand = clamp(-delta / (decel * .33), 0, 1);
  const brake = car.brake ?? 0;
  car.brake = brake + (demand - brake) * Math.min(1, dt * 12);
}

// A single field drives the whole Daily Fren. No RNG is consumed during the
// race: even a collision leaves the other entrant on their original schedule.
// Lane speeds differ slightly, preserving spacing within each lane.
function dailyField(world: World, player: Player, track: Track, seed: number): void {
  const rng = makeRng(seed);
  const roster = rosterAt(0);
  for (let m = 190; m < STAGE_M; m += randRange(rng, 54, 90)) {
    const offset = pick(rng, LANE_OFFSETS);
    const z = wrap(player.z + m * UNITS_PER_M, track.length);
    world.traffic.push({
      id: world.nextCarId++, z, offset, driftPhase: 0, driftAmp: 0,
      speed: PLAYER_BASE_TOP_SPEED * (0.6 + offset * 0.01), sprite: pick(rng, roster),
      prevFwd: signedForward(z, player.z, track.length), prevLateral: Infinity, role: 'traffic',
    });
  }
}

function spawnRival(world: World, player: Player, track: Track, elapsedS = 0): Car {
  const duel = DUELS[world.rivalResults.length];
  const progress = createRivalProgress(PLAYER_BASE_TOP_SPEED / UNITS_PER_M, undefined, duel, elapsedS);
  // Later duels join a live field. Never materialise inside a car.
  const startZ = player.z + RIDER_FWD;
  let z = wrap(startZ + rivalGapM(progress, world.odometerM) * UNITS_PER_M, track.length);
  let offset = rivalOffset(progress);
  for (let attempt = 0; attempt < 6; attempt++) {
    const line = [offset, ...LANE_OFFSETS, -.81, .81].find(candidate => world.traffic.every(other =>
      Math.abs(signedForward(other.z, z, track.length)) >= 9 * UNITS_PER_M
        || Math.abs(lanePosition(other) - candidate) >= .36));
    if (line !== undefined) {
      offset = line;
      break;
    }
    // If the whole road is blocked, concede some of the rolling start.
    progress.distanceM -= 9;
    z = wrap(z - 9 * UNITS_PER_M, track.length);
  }
  return {
    id: world.nextCarId++,
    z,
    offset,
    driftPhase: 0,
    driftAmp: 0,
    speed: progress.speedMps * UNITS_PER_M,
    sprite: 'scooter-rival',
    prevFwd: signedForward(z, player.z, track.length),
    prevLateral: Infinity,
    role: 'rival',
    rival: progress,
  };
}

export function getRival(world: World): Car | null {
  return world.traffic.find(car => car.role === 'rival' && car.rival) ?? null;
}

export function getRivalGapM(world: World, playerDistanceM = world.odometerM): number | null {
  const car = getRival(world);
  if (!car?.rival) return null;
  // The clock stops for the winner, but their margin keeps growing as they
  // ride through the gate. Keep the displayed split in step with their bike.
  return rivalGapM(car.rival, playerDistanceM);
}

export function retireRival(world: World): void {
  world.traffic = world.traffic.filter(car => car.role !== 'rival');
}

/** Called after grading each checkpoint, including the finish. Each duel can
 * only be settled once and the next one starts even if the player lost. */
export function finishDuel(
  world: World, player: Player, track: Track, runTimeS: number, playerDistanceM = world.odometerM,
): DuelResult | null {
  const car = getRival(world);
  const progress = car?.rival;
  if (!car || !progress || playerDistanceM < progress.duel.finishM) return null;
  // Victory stops the simulation immediately, before the world's last step.
  if (progress.finishTimeS === null && runTimeS > progress.elapsedS) {
    advanceRival(world, car, player, track, playerDistanceM, runTimeS - progress.elapsedS);
  }
  const overshoot = (playerDistanceM - progress.duel.finishM) / Math.max(1, player.speed / UNITS_PER_M);
  const result = { duel: progress.duel, ...resolveRivalResult(progress, runTimeS - overshoot) };
  world.rivalResults.push(result);
  retireRival(world);
  if (world.rivalResults.length < DUELS.length) world.traffic.push(spawnRival(world, player, track, runTimeS));
  return result;
}

const BIKE_HALF = spriteWorldWidth('scooter-rival') / 2;
const RIDER_SPACE_M = 4;
const CAR_SPACE_M = 8;

/** All vehicles still occupy their start-of-step positions here. The player
 * has already moved, so reconstruct their starting gap from their odometer. */
function advanceRival(world: World, car: Car, player: Player, track: Track, playerDistanceM: number, dt: number): void {
  const progress = car.rival;
  if (!progress || dt <= 0) return;
  const speed = progress.speedMps;
  const curve = findSegment(track, car.z).curve;
  const aheadCurve = findSegment(track, car.z + speed * .58 * UNITS_PER_M).curve;
  const x = car.offset;
  const playerSpeed = player.speed / UNITS_PER_M;
  const playerGap = -rivalGapM(progress, playerDistanceM) - playerSpeed * dt;
  const riderWidth = BIKE_HALF + PLAYER_HALF + .095;
  const spaces: PassingSpace[] = [];
  const nearby: { other: Car; gap: number; v: number; width: number; start: number; end: number }[] = [];

  function anticipate(gap: number, otherSpeed: number, width: number, length: number, other?: Car): void {
    const closing = (speed - otherSpeed) * Math.sign(gap);
    const enterS = Math.max(0, Math.abs(gap) - length - 3) / Math.max(1, closing);
    if (enterS > 1.05) return;
    const time = Math.min(1, enterS + .18);
    const centre = other ? lanePosition(other, otherSpeed * time) : player.x + player.vx * Math.min(.16, time);
    spaces.push({ x: centre, clearance: width + .075, enterS });
  }
  anticipate(playerGap, playerSpeed, riderWidth, RIDER_SPACE_M);
  for (const other of world.traffic) {
    if (other === car) continue;
    const gap = signedForward(other.z, car.z, track.length) / UNITS_PER_M;
    if (Math.abs(gap) > 135) continue;
    const v = other.speed / UNITS_PER_M;
    const width = BIKE_HALF + spriteWorldWidth(other.sprite) / 2 + .035;
    nearby.push({ other, gap, v, width, start: lanePosition(other), end: lanePosition(other, v * dt) });
    anticipate(gap, v, width, CAR_SPACE_M, other);
  }
  const line = chooseRivalLine(progress, x, curve, aheadCurve, spaces);
  const steering = RIVAL_STEER_RATE * dt;
  let nextX = x + clamp(approach(x, line, 8, dt) - x, -steering, steering);

  // Once alongside, stay on the same side for the whole step. Include the
  // car's moving centre, not just its nominal lane, until its tail is clear.
  let left = -RIVAL_EDGE, right = RIVAL_EDGE;
  for (const { other, gap, v, width, start, end } of nearby) {
    if (Math.abs(gap) >= CAR_SPACE_M - 1e-6) continue;
    const side = x < start ? -1 : 1;
    // If a car's gentle weave would pinch the bike against the verge or
    // another car, the driver holds their lane until the bike is clear.
    const hold = (x - end) * side < width && (x - start) * side >= width - 1e-6;
    if (hold) other.driftPhase -= Math.abs(v) * dt * WEAVE_RADIANS_PER_M;
    const centre = hold ? start : end;
    if (side < 0) right = Math.min(right, centre - width);
    else left = Math.max(left, centre + width);
  }
  nextX = clamp(nextX, left, right);
  const lastPlayerX = Number.isFinite(car.prevLateral) ? x + car.prevLateral : player.x;
  const level = Math.abs(playerGap) < RIDER_SPACE_M - 1e-6;
  const catchS = playerGap <= 0 ? (-playerGap - RIDER_SPACE_M) / Math.max(1, playerSpeed - speed) : Infinity;
  if (level || catchS < .55) {
    // Choose a side early enough to clear a fast diagonal approach. Once
    // committed there is no room to dart across the oncoming rider's path.
    const committed = level || catchS <= .28;
    const aim = committed ? player.x : player.x + player.vx * .2;
    let side = x < (committed ? lastPlayerX : aim) ? -1 : 1;
    if (!committed && (side < 0 ? aim - left : right - aim) < riderWidth) side = -side;
    if ((nextX - aim) * side < riderWidth + .075) {
      const reach = Math.max(steering, Math.min(3 * dt, Math.abs(player.x - lastPlayerX)));
      const desired = aim + side * (riderWidth + .075);
      nextX = clamp(x + clamp(desired - x, -reach, reach), left, right);
    }
    // Only stop a rider actively steering into an occupied space. In
    // particular a straight-running player must never get shoved sideways.
    const escape = Math.min(side < 0 ? nextX - left : right - nextX, Math.max(0, catchS - dt) * 1.25);
    const clearance = level ? riderWidth : Math.max(0, riderWidth - escape);
    if (committed && (player.x - lastPlayerX) * side > 0 && (nextX - player.x) * side < clearance) {
      player.x = side * Math.max(lastPlayerX * side, nextX * side - clearance);
      if (player.vx * side > 0) player.vx = 0;
    }
  }

  // A safe-looking destination is insufficient if the turn would take the
  // bike through a bumper. Limit the following vehicle's actual step until
  // the entire lateral sweep clears. Start braking before the hard limit.
  let speedLimitMps = Infinity;
  function follow(gap: number, otherSpeed: number, otherX: number, endX: number, width: number, length: number): void {
    if (gap < length - 1e-6) return;
    const clear = sweptLateralGap(x - otherX, nextX - endX, 0, 1);
    if (clear >= width) return;
    const room = Math.max(0, gap - length);
    const braking = Math.max(speed - 65 * dt, otherSpeed + room / .45);
    const exitS = (width - clear) / RIVAL_STEER_RATE;
    const escaping = Math.abs(line - endX) > width && room > (speed - otherSpeed) * (exitS + .08);
    speedLimitMps = Math.min(speedLimitMps, otherSpeed + room / dt, escaping ? Infinity : braking);
  }
  follow(playerGap, playerSpeed, lastPlayerX, player.x, riderWidth, RIDER_SPACE_M);
  for (const { gap, v, width, start, end } of nearby) {
    follow(gap, v, start, end, width, CAR_SPACE_M);
  }
  updateRival(progress, {
    dt, playerDistanceM, curve, maxSpeedMps: PLAYER_BASE_TOP_SPEED / UNITS_PER_M,
    difficultySpeedMul: world.mods.speed, speedLimitMps,
  });
  // Use the final, possibly braked, pace for fast traffic catching the bike.
  for (const { other, gap, v, width, start, end } of nearby) {
    if (-gap < CAR_SPACE_M - 1e-6 || sweptLateralGap(x - start, nextX - end, 0, 1) >= width) continue;
    const cap = progress.speedMps + Math.max(0, -gap - CAR_SPACE_M) / dt;
    if (v > cap) {
      other.speed = cap * UNITS_PER_M;
      other.brake = 1;
    }
  }
  progress.lateralSpeed = (nextX - x) / dt;
  const lean = clamp(curve / 8 * Math.min(1, speed / 75) + progress.lateralSpeed * .45, -1, 1);
  progress.lean = approach(progress.lean, lean, 10, dt);
  car.brake = approach(car.brake ?? 0, clamp((speed - progress.speedMps) / (dt * 10), 0, 1), 12, dt);
  car.offset = nextX;
  car.speed = progress.speedMps * UNITS_PER_M;
  car.travelM = (car.travelM ?? 0) + progress.speedMps * dt;
  car.z = wrap(player.z + RIDER_FWD + rivalGapM(progress, playerDistanceM) * UNITS_PER_M, track.length);
}

function hitWindowT(prevFwd: number, fwd: number): [number, number] | null {
  const dz = fwd - prevFwd;
  if (Math.abs(dz) < 0.001) {
    return prevFwd >= HIT_REAR && prevFwd <= HIT_NOSE ? [0, 1] : null;
  }
  const tRear = (HIT_REAR - prevFwd) / dz;
  const tNose = (HIT_NOSE - prevFwd) / dz;
  const lo = Math.max(0, Math.min(tRear, tNose));
  const hi = Math.min(1, Math.max(tRear, tNose));
  return lo <= hi ? [lo, hi] : null;
}

function lerpNumber(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Effective lateral hit half-gap at a car-distance `d`. Full width while the
 * car's base is still at/ahead of the bike's (a rear-end is always a crash),
 * NARROWING as the car slides down past the bike toward the band's tail — once
 * you are genuinely side-by-side, only a deep overlap counts, so a sliver of
 * lean toward a car you are passing reads as a heart-in-mouth near-miss rather
 * than a side-swipe death. Classic arcade fairness, geometrically encoded.
 */
function effectiveGap(d: number, hitGap: number): number {
  if (d >= RIDER_FWD) return hitGap;
  const t = clamp((RIDER_FWD - d) / (RIDER_FWD - HIT_REAR), 0, 1);
  return hitGap * (1 - 0.45 * t);
}

function sweptLateralGap(prevLateral: number, lateral: number, t0: number, t1: number): number {
  const a = lerpNumber(prevLateral, lateral, t0);
  const b = lerpNumber(prevLateral, lateral, t1);
  if ((a <= 0 && b >= 0) || (a >= 0 && b <= 0)) return 0;
  return Math.min(Math.abs(a), Math.abs(b));
}

// The slipstream wake: it starts just beyond crash reach ahead of the bike and
// extends this far up the road. Tucking in builds a slingshot (main.ts).
// A first-region van closes at ~38 m/s. Give the rider about one second
// to charge, then actually steer clear before reaching its bumper.
export const DRAFT_RANGE = 42 * UNITS_PER_M;
export const DRAFT_CHARGE_TIME = 1.1;
export const SLING_MIN_CHARGE = 0.55;

export function wakeHalfWidth(car: Car): number {
  return carHitHalfWidth(car.sprite) + 0.05;
}

/**
 * How strongly the rider is tucked in a car's slipstream right now: 0 (not
 * drafting) up to 1 (right on its bumper). Laterally the wake is the car's own
 * width, so you must genuinely line up behind it; longitudinally it spans
 * (HIT_NOSE, HIT_NOSE + DRAFT_RANGE] — close enough to feel brave, never close
 * enough to be a crash yet.
 */
export function draftAt(world: World, player: Player, track: Track): number {
  let best = 0;
  for (const car of world.traffic) {
    if (car.speed <= 0) continue;
    const d = signedForward(car.z, player.z, track.length);
    const beyond = d - HIT_NOSE;
    if (beyond <= 0 || beyond > DRAFT_RANGE) continue;
    const laneOffset = lanePosition(car);
    if (Math.abs(player.x - laneOffset) > wakeHalfWidth(car)) continue;
    best = Math.max(best, 1 - beyond / DRAFT_RANGE);
  }
  return best;
}

export function createWorld(seed = 0x1a2b3c, mods: WorldMods = { density: 1, speed: 1 }): World {
  return { pickups: [], traffic: [], dailyTraffic: false, rivalResults: [], markers: [], hazards: [], rng: makeRng(seed), odometerM: 0, mods: { ...mods }, nextCarId: 1, lastTrailOffset: 0 };
}

// ---- what you can HEAR of the traffic ---------------------------------------

/** How far up the road a car's engine carries. */
const HEAR_AHEAD = ROAD.segmentLength * 24;
/** …and how far behind it stays audible once it has dropped back. */
const HEAR_BEHIND = ROAD.segmentLength * 5;
/**
 * Distance at which a car's stereo position is half what it would be alongside
 * you. Stereo placement is ANGULAR — how far off your centre-line the car sits is
 * its lateral offset over its distance — so this is just the depth at which that
 * angle has halved.
 */
const PAN_REF = ROAD.segmentLength * 4;

/** One car, as the audio engine needs to hear it. */
export interface TrafficSound {
  id: number;
  /** 0 at the edge of earshot … 1 right on top of you. Drives level. */
  proximity: number;
  /** -1..1 stereo position. Deliberately WIDENS as the car closes (see below). */
  pan: number;
  /** The car's own revs, 0..1 — a van lugging along should not sound like a Ferrari. */
  rpm: number;
  /** How hard you are closing on it, 0..1. Drives the Doppler pitch-up. */
  closing: number;
}

/**
 * The `limit` nearest cars within earshot, loudest first.
 *
 * Note the pan. It is ANGULAR — lateral offset over DISTANCE — not just lateral
 * offset. A car three hundred metres up the road sits near the middle of your
 * view whichever lane it is in, and only swings out to the side as it comes back
 * to you. Panning on lane offset alone would slam that distant car hard left in
 * your headphones: the sort of thing that sounds convincingly three-dimensional
 * held still, and is completely wrong the moment anything moves.
 */
export function audibleTraffic(world: World, player: Player, track: Track, limit = 4): TrafficSound[] {
  const heard: TrafficSound[] = [];
  for (const car of world.traffic) {
    const d = signedForward(car.z, player.z, track.length);
    if (d > HEAR_AHEAD || d < -HEAR_BEHIND) continue;
    // Falls away with distance rather than linearly — a car at half the range is
    // much quieter than half as loud, which is how engines actually behave.
    const t = clamp((d + HEAR_BEHIND) / (HEAR_AHEAD + HEAR_BEHIND), 0, 1);
    const proximity = Math.pow(1 - t, 1.8);
    const laneOffset = lanePosition(car);
    const lateral = laneOffset - player.x;
    const angular = lateral / (1 + Math.max(0, d) / PAN_REF);
    heard.push({
      id: car.id,
      proximity,
      pan: clamp(angular * 0.85, -1, 1),
      rpm: clamp(car.speed / Math.max(1, player.maxSpeed), 0, 1),
      closing: clamp((player.speed - car.speed) / Math.max(1, player.maxSpeed), 0, 1),
    });
  }
  heard.sort((a, b) => b.proximity - a.proximity);
  return heard.slice(0, limit);
}

/** Only the full Grand Tour runs the five championship duels. */
export function resetWorld(world: World, player: Player, track: Track, opts: { rival?: boolean; dailySeed?: number } = {}): void {
  world.odometerM = 0;
  world.rivalResults = [];
  world.dailyTraffic = opts.dailySeed !== undefined;
  world.traffic = [];
  world.pickups = []; // pickups are added on the clock by main.ts, not pre-populated
  world.markers = []; // gates/finish are added by main.ts as boundaries approach
  world.hazards = []; // potholes are added on the clock too (prehistoric tour only)
  if (opts.dailySeed !== undefined) {
    world.nextCarId = 1;
    dailyField(world, player, track, opts.dailySeed);
    return;
  }
  const target = targetCars(world);
  for (let i = 0; i < target; i += 1) world.traffic.push(spawnCarAhead(world, player, track));
  if (opts.rival !== false && getActiveTour() === 'grand') world.traffic.push(spawnRival(world, player, track));
}

/**
 * Advance all entities and detect interactions. `invuln` suppresses crashes
 * (during a spin-out/respawn/boost). Returns the events that fired this frame.
 */
export function updateWorld(
  world: World,
  player: Player,
  track: Track,
  dt: number,
  invuln: boolean,
): WorldEvent[] {
  const events: WorldEvent[] = [];
  world.odometerM += (player.speed * dt) / 100; // 100 world units ≈ 1 metre

  // --- pickups (collected once, then removed; no auto-respawn) ---
  for (let i = world.pickups.length - 1; i >= 0; i -= 1) {
    const pickup = world.pickups[i];
    pickup.bob += dt;
    const d = signedForward(pickup.z, player.z, track.length);
    // Collected as the sprite reaches the BIKE (RIDER_FWD), not the camera plane.
    if (!pickup.taken && Math.abs(d - RIDER_FWD) < PICKUP_Z && Math.abs(player.x - pickup.offset) < PICKUP_GAP) {
      pickup.taken = true;
      events.push({ type: 'pickup', kind: pickup.kind, offset: pickup.offset });
    }
    if (pickup.taken || d < -RECYCLE_BEHIND) world.pickups.splice(i, 1);
  }

  // --- traffic ---
  // The pool tracks the difficulty ramp (and mode density): it grows by one car
  // per step when under target, and shrinks at the recycle point (never mid-
  // screen) when over — so the road thickens over the journey without pops.
  const carTarget = targetCars(world);
  if (!world.dailyTraffic && regularCarCount(world) < carTarget) world.traffic.push(spawnCarAhead(world, player, track));
  for (const car of world.traffic) {
    if (car.sprite.startsWith('car-')) driveTraffic(car, world, track, dt);
  }
  const opponent = getRival(world);
  if (opponent) advanceRival(world, opponent, player, track, world.odometerM, dt);
  for (let ci = world.traffic.length - 1; ci >= 0; ci -= 1) {
    const car = world.traffic[ci];
    if (car.rival?.finishTimeS != null) {
      car.prevFwd = signedForward(car.z, player.z, track.length);
      car.prevLateral = player.x - lanePosition(car);
      continue;
    }
    if (!car.rival) {
      car.travelM = (car.travelM ?? 0) + Math.abs(car.speed) * dt / UNITS_PER_M;
      car.z = wrap(car.z + car.speed * dt, track.length);
    }
    const laneOffset = lanePosition(car);
    const d = signedForward(car.z, player.z, track.length);
    const lateral = player.x - laneOffset;

    // You can only crash into a car you're OVERTAKING — never be rear-ended by
    // traffic. A crash needs the rider CLOSING on it (at least as fast); a car
    // pulling away can't hit you. This is a FAIRNESS rule, kept separate from the
    // geometry: "I swerved into a car I'm passing" (my fault → crash) vs "a faster
    // car came up behind and clipped me" (forgiven).
    const closing = player.speed >= car.speed;
    const hitGap = collideGap(car.sprite);

    // ONE swept box-overlap: the car's distance swept from prevFwd (last frame)
    // to d (now); a crash fires if that sweep crosses the visible hit band
    // [HIT_REAR, HIT_NOSE] around the bike's drawn position. Testing the swept
    // segment (not just where d lands this frame) stops fast pass-through
    // tunnelling. Laterally, only test the fraction of the frame where the car
    // was actually in that z-band; otherwise a lane position from when the car
    // was still far ahead can cause a bogus crash after you have already swerved
    // clear.
    const zLo = Math.min(car.prevFwd, d);
    const zHi = Math.max(car.prevFwd, d);
    // Guard the wrap seam: a real frame's sweep is at most a couple of segments,
    // so a span near half the track means prevFwd and d straddled ±len/2 (the
    // loop point) — not a genuine pass. (Traffic never actually reaches the seam,
    // but this keeps the swept interval honest regardless.)
    const genuineStep = zHi - zLo < track.length / 2;
    if (car.rival && genuineStep && car.prevFwd <= RIDER_FWD && d > RIDER_FWD) events.push({ type: 'rivalCounter' });
    const hitWindow = genuineStep ? hitWindowT(car.prevFwd, d) : null;
    const passGap = hitWindow
      ? sweptLateralGap(car.prevLateral, lateral, hitWindow[0], hitWindow[1])
      : Infinity;
    // Evaluate the taper at the sweep's midpoint through the band.
    const dMid = hitWindow ? lerpNumber(car.prevFwd, d, (hitWindow[0] + hitWindow[1]) / 2) : d;
    const effGap = effectiveGap(dMid, hitGap);

    if (!invuln && closing && hitWindow && passGap < effGap) {
      events.push({ type: 'crash', sprite: car.sprite });
      if (car.role === 'traffic' && !world.dailyTraffic) Object.assign(car, spawnCarAhead(world, player, track));
      else {
        car.prevFwd = d;
        car.prevLateral = lateral;
      }
      continue;
    }

    // Cleared it: the car's base drops past the bike's visible tail this frame →
    // an overtake (a near-miss if the closest approach only just cleared the
    // hitbox). `side` is the car's position relative to the BIKE, so a car you
    // went by on the left reports negative — the sign the stereo pass-by needs.
    if (genuineStep && car.prevFwd > HIT_REAR && d <= HIT_REAR) {
      const side = clamp(laneOffset - player.x, -1, 1);
      if (passGap < hitGap + NEAR_BAND && passGap >= effGap) {
        // How close the graze was, 1 = paint-swap, 0 = outer edge of the band —
        // the score scales with it, so shaving a car pays more than brushing by.
        const closeness = clamp(1 - (passGap - effGap) / Math.max(1e-6, hitGap + NEAR_BAND - effGap), 0, 1);
        events.push({ type: 'nearMiss', side, closeness });
      }
      const closing = clamp((player.speed - car.speed) / Math.max(1, player.maxSpeed), 0, 1);
      events.push({ type: 'overtake', side, closing });
      if (car.role === 'rival') events.push({ type: 'rivalPass' });
    }
    car.prevFwd = d;
    car.prevLateral = lateral;

    if (car.role === 'traffic' && !world.dailyTraffic && d < -RECYCLE_BEHIND) {
      if (regularCarCount(world) > carTarget) world.traffic.splice(ci, 1);
      else Object.assign(car, spawnCarAhead(world, player, track));
    }
  }

  // --- markers (gate / finish arches): static, non-colliding, cull once passed.
  for (let i = world.markers.length - 1; i >= 0; i -= 1) {
    if (signedForward(world.markers[i].z, player.z, track.length) < -RECYCLE_BEHIND) world.markers.splice(i, 1);
  }

  // --- road hazards (potholes): static, tested where the BIKE is drawn, like
  // pickups. A hit consumes the hole (it claimed its wheel) so a respawning
  // rider can't be swallowed twice by the same crater.
  for (let i = world.hazards.length - 1; i >= 0; i -= 1) {
    const hole = world.hazards[i];
    const d = signedForward(hole.z, player.z, track.length);
    if (!invuln && Math.abs(d - RIDER_FWD) < HOLE_Z && Math.abs(player.x - hole.offset) < HOLE_GAP) {
      events.push({ type: 'hole', offset: hole.offset });
      world.hazards.splice(i, 1);
      continue;
    }
    if (d < -RECYCLE_BEHIND) world.hazards.splice(i, 1);
  }

  // Roadside objects: once well off the tarmac, hitting a solid trunk/post/rock
  // wipes you out. The crash footprint is a logical mask, not the full visual
  // billboard, so leafy canopies and transparent sprite edges are forgiving.
  // Tested around the bike's DRAWN position (player.z + RIDER_FWD), so the strike
  // lands as the trunk visually reaches the front wheel.
  if (!invuln && Math.abs(player.x) > OFFROAD_HIT_X) {
    const riderZ = wrap(player.z + RIDER_FWD, track.length);
    const baseIdx = Math.floor(riderZ / ROAD.segmentLength) % track.segments.length;
    const sceneryKit = sceneryKitAt(world.odometerM);
    const terrain = terrainAt(world.odometerM);
    const stepZ = Math.max(0, player.speed * dt);
    for (let k = -1; k < 2; k += 1) {
      const seg = track.segments[(baseIdx + k + track.segments.length) % track.segments.length];
      const d = signedForward(seg.p1.world.z, riderZ, track.length);
      if (d > SCENERY_HIT_AHEAD || d < -(SCENERY_HIT_BEHIND + stepZ)) continue;
      if (sceneryBlocked(seg, world.markers, track.length)) continue;
      for (const item of seg.scenery) {
        const sprite = resolveScenerySprite(item.name, sceneryKit, seg.index + (item.offset > 0 ? 0.5 : 0));
        const hitHalf = sceneryHitHalfWidth(sprite);
        if (hitHalf === null) continue;
        const offset = sceneryOffset(sprite, item.offset, item.offset < 0 ? terrain.left : terrain.right);
        if (Math.abs(player.x - offset) < hitHalf + PLAYER_HALF) {
          events.push({ type: 'crash', sprite });
          return events;
        }
      }
    }
  }

  return events;
}
