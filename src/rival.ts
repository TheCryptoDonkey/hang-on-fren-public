// A rival's progress is absolute in both metres and run seconds. A new duel
// starts at the same checkpoint for both riders, regardless of the last margin.
import { FINISH_M, STAGE_M } from './stages.js';
import { clamp } from './util.js';

export const RIVAL_TOUR_FINISH_M = 3 * STAGE_M;
export const RIVAL_START_AHEAD_M = 72;

export interface Duel {
  readonly name: 'Fren' | 'Whale' | 'Degen' | 'HODLer' | 'Donkey';
  readonly colour: string;
  readonly style: string;
  readonly startM: number;
  readonly finishM: number;
}

export const DUELS: readonly Duel[] = [
  { name: 'Fren', colour: '#ff5344', style: 'Late surge', startM: 0, finishM: RIVAL_TOUR_FINISH_M },
  { name: 'Whale', colour: '#38c7ff', style: 'Fast on straights', startM: RIVAL_TOUR_FINISH_M, finishM: 5 * STAGE_M },
  { name: 'Degen', colour: '#ff53ba', style: 'Attacks in bursts', startM: 5 * STAGE_M, finishM: 7 * STAGE_M },
  { name: 'HODLer', colour: '#ffb635', style: 'Holds the line', startM: 7 * STAGE_M, finishM: 9 * STAGE_M },
  { name: 'Donkey', colour: '#ba8aff', style: 'Wild cards', startM: 9 * STAGE_M, finishM: FINISH_M },
];

export interface RivalProgress {
  duel: Duel;
  distanceM: number;
  speedMps: number;
  elapsedS: number;
  finishTimeS: number | null;
  /** Metres actually ridden after the line. The timed distance stays latched. */
  coastM: number;
  lateralSpeed: number;
  lean: number;
}

export interface RivalFrame {
  dt: number;
  playerDistanceM: number;
  maxSpeedMps: number;
  difficultySpeedMul?: number;
  curve?: number;
  /** Space available this step can demand a full stop, even during a surge. */
  speedLimitMps?: number;
}

export function createRivalProgress(
  maxSpeedMps: number,
  startAheadM = RIVAL_START_AHEAD_M,
  duel = DUELS[0],
  elapsedS = 0,
): RivalProgress {
  return {
    duel,
    distanceM: duel.startM + startAheadM,
    speedMps: maxSpeedMps * (duel.startM === 0 ? 0.58 : 0.86),
    elapsedS,
    finishTimeS: null,
    coastM: 0,
    lateralSpeed: 0,
    lean: 0,
  };
}

/** Positive means the opponent is ahead, negative means the player leads. */
export function rivalGapM(progress: RivalProgress, playerDistanceM: number): number {
  return progress.distanceM + progress.coastM - playerDistanceM;
}

/** Each rider's preference on an empty straight. Corners and other road
 * users shape the line they can actually ride. */
export function rivalOffset(progress: RivalProgress): number {
  const m = progress.distanceM + progress.coastM - progress.duel.startM;
  switch (progress.duel.name) {
    case 'Fren': return Math.sin(m * 0.0017 + 0.7) * 0.52;
    case 'Whale': return Math.sin(m * 0.002 + 1.8) * 0.48;
    case 'Degen': return Math.sin(m * 0.007) * 0.62;
    case 'HODLer': return -0.45 + 0.05 * Math.sin(m * 0.002);
    case 'Donkey': return Math.sin(m * 0.006) * 0.4 + Math.sin(m * 0.014 + 2) * 0.26;
  }
}

export const RIVAL_EDGE = 0.82;
export const RIVAL_STEER_RATE = 1.55;

export interface PassingSpace {
  /** Predicted centre when we draw alongside, in road offsets. */
  x: number;
  clearance: number;
  /** Time until the longitudinal footprints meet. Zero when already level. */
  enterS: number;
}

/** Look through an apex, then compare the natural line with both sides of
 * each nearby vehicle. Check the route into a gap as well as its width.
 * A small cost for changing course keeps a committed pass on the same side. */
export function chooseRivalLine(
  progress: RivalProgress, x: number, curve: number, aheadCurve: number, traffic: PassingSpace[],
): number {
  const apex = clamp((curve * .6 + aheadCurve * .4) / 7, -1, 1);
  const ideal = rivalOffset(progress) * (1 - .7 * Math.abs(apex)) + .56 * apex;
  if (!traffic.length) return ideal;
  let best = x, bestCost = Infinity;
  function consider(candidate: number): void {
    const line = clamp(candidate, -RIVAL_EDGE, RIVAL_EDGE);
    let cost = Math.abs(line - ideal) + .38 * Math.abs(line - x);
    for (const space of traffic) {
      const reach = RIVAL_STEER_RATE * space.enterS;
      const entry = x + clamp(line - x, -reach, reach);
      const nearest = clamp(space.x, Math.min(entry, line), Math.max(entry, line));
      const shortfall = space.clearance - Math.abs(space.x - nearest);
      if (shortfall > 0) cost += (2 + 10 * shortfall) / (1 + space.enterS * 3);
      cost += 8 * Math.max(0, space.clearance - Math.abs(space.x - line));
    }
    if (cost < bestCost) {
      best = line;
      bestCost = cost;
    }
  }
  consider(ideal);
  consider(x);
  for (const space of traffic) {
    consider(space.x - space.clearance - .005);
    consider(space.x + space.clearance + .005);
  }
  return best;
}

function targetPace(progress: RivalProgress, gap: number, curve: number): number {
  const m = progress.distanceM - progress.duel.startM;
  // Only the target speed responds to a gap. The actual bike has to accelerate,
  // ride every metre and catch up under its own power, even after a turbo.
  const chase = clamp(-gap / 800, -0.11, 0.14);
  switch (progress.duel.name) {
    case 'Fren':
      // Leave room for a first pass on the rolling start. Build back up through
      // the first bend, then attack on the straight beyond the cliff tunnel.
      if (m < 380) return 0.73 + clamp(-gap / 2000, -0.04, 0.04);
      if (m < 2320) return 0.97 + chase;
      if (m < 2940) return 1.115 + chase;
      return 0.915 + chase + 0.05 * Math.sin(m * 0.0042);
    case 'Whale':
      return 1.055 - 0.24 * clamp(Math.abs(curve) / 5, 0, 1) + chase;
    case 'Degen':
      return 0.966 + 0.12 * Math.sin(m * 0.008) + chase;
    case 'HODLer':
      return 0.971 + chase * 0.42;
    case 'Donkey':
      return 0.971 + 0.13 * Math.sin(m * 0.011 + Math.sin(m * 0.004) * 2)
        + 0.065 * Math.sin(m * 0.023) + chase;
  }
}

export function updateRival(progress: RivalProgress, frame: RivalFrame): void {
  const dt = Math.max(0, frame.dt);
  if (dt <= 0) return;

  const maxSpeed = Math.max(1, frame.maxSpeedMps);
  const gap = rivalGapM(progress, frame.playerDistanceM);
  const difficulty = ((frame.difficultySpeedMul ?? 1) - 1) * 0.42;
  const pace = targetPace(progress, gap, frame.curve ?? 0);
  const target = maxSpeed * (progress.finishTimeS === null ? clamp(pace + difficulty, 0.63, 1.19) : .9);
  const response = 1 - Math.exp(-dt * 1.35);
  // Use the player's acceleration ceiling when a blockage finally clears.
  progress.speedMps += Math.min(26 * dt, (target - progress.speedMps) * response);
  progress.speedMps = clamp(progress.speedMps, 0, frame.speedLimitMps ?? Infinity);

  const before = progress.distanceM;
  const after = before + progress.speedMps * dt;
  const finishM = progress.duel.finishM;
  if (progress.finishTimeS !== null) {
    progress.coastM += progress.speedMps * dt;
  } else if (after >= finishM) {
    const fraction = clamp((finishM - before) / Math.max(0.0001, after - before), 0, 1);
    progress.finishTimeS = progress.elapsedS + dt * fraction;
    progress.distanceM = finishM;
    progress.coastM = after - finishM;
  } else {
    progress.distanceM = after;
  }
  progress.elapsedS += dt;
}

export interface RivalResult {
  won: boolean;
  deltaS: number;
}

export interface DuelResult extends RivalResult {
  duel: Duel;
}

export function resolveRivalResult(progress: RivalProgress, playerFinishTimeS: number): RivalResult {
  if (progress.finishTimeS === null) {
    const remaining = Math.max(0, progress.duel.finishM - progress.distanceM);
    const estimate = remaining / Math.max(1, progress.speedMps);
    return { won: true, deltaS: estimate + Math.max(0, progress.elapsedS - playerFinishTimeS) };
  }
  // Both riders can cross in one simulation step. Compare actual line times.
  const delta = progress.finishTimeS - playerFinishTimeS;
  return { won: delta > 0, deltaS: Math.abs(delta) };
}
