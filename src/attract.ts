import {
  createPlayer, DEFAULT_TUNING, enclosureAt, findSegment, RIDER_FWD,
  UNITS_PER_M, updatePlayer, type DriveInput, type Track,
} from './road.js';
import { previewRegion, STAGE_M, type TourId } from './stages.js';
import { createWorld } from './world.js';
import { approach, clamp, wrap } from './util.js';

export const IDLE_MS = 25_000;
export const SHOT_SECONDS = 11;

/** Only uninterrupted time with the main menu available counts. Use display
 * timestamps so a slow display takes just as long to enter the showcase. */
export class MenuIdle {
  private since: number | null = null;

  reset(): void { this.since = null; }

  due(now: number, available: boolean): boolean {
    if (!available) this.reset();
    else this.since ??= now;
    return this.since !== null && now - this.since >= IDLE_MS;
  }
}

// Stage, metres into the stage. The opening regions have resident horizons at
// the title. Playing a tour fills in the other stops without an idle download.
const ROUTES: Record<TourId, readonly [number, number][]> = {
  grand: [[0,810],[1,1160],[2,1260],[5,630],[0,1730],[4,1620],[8,720],[9,860]],
  world: [[0,670],[1,970],[2,1310],[0,1740],[3,1040]],
  stone: [[0,245],[1,460],[2,710],[3,1430],[4,1090]],
};
const FIRST_PASS = 1.55;
const PASS_INTERVAL = 2.58;
const CRUISE = 78 * UNITS_PER_M;

/** The demo has a bike and traffic of its own. It borrows the decorated road
 * and its projection scratch space, but never enters any race lifecycle. */
export class AttractRide {
  readonly player = createPlayer(CRUISE);
  readonly world = createWorld();
  readonly stops;
  private readonly input: DriveInput = { left:false, right:false, throttle:true, brake:false };
  time = 0;
  index = 0;
  camYaw = 0;
  camLag = 0;
  enclosure = 0;

  constructor(readonly tour: TourId, readonly track: Track, loaded: (id:string) => boolean, readonly livery?: string) {
    this.stops = ROUTES[tour].map(([stage, start]) => ({
      distance: stage * STAGE_M + start, region: previewRegion(tour, stage),
    })).filter(({region}, i) => i < 2 || loaded('horizon-' + region.timeOfDay.a));
    this.beginShot();
  }

  get region() { return this.stops[this.index].region; }

  private beginShot(): void {
    const { player, world, track } = this;
    const { distance, region } = this.stops[this.index];
    this.time = this.camYaw = this.camLag = 0;
    world.odometerM = distance;
    player.z = wrap(distance * UNITS_PER_M, track.length);
    player.x = player.vx = player.yaw = player.lean = player.hair = player.hairVelocity = 0;
    player.speed = CRUISE;
    this.enclosure = enclosureAt(track, player.z);
    world.traffic.length = 0;
    for (let i = 0; i < 4; i++) {
      const sprite = region.roster[(i + this.index) % region.roster.length];
      const speed = CRUISE * (sprite.startsWith('dino-') ? -.18 : sprite === 'mammoth' ? .34 : .66 - i*.044);
      const pass = FIRST_PASS + i * PASS_INTERVAL;
      const z = wrap(player.z + RIDER_FWD + (CRUISE - speed)*pass, track.length);
      world.traffic.push({
        id:i+1, z, speed, sprite, role:'traffic', offset:i % 2 ? -.59 : .59,
        driftPhase:i, driftAmp:.036, travelM:0, prevFwd:0, prevLateral:0,
      });
    }
  }

  /** Fixed-step analogue steering. Cancel the curve's outward acceleration
   * and steer across the lane in time to pass each vehicle on its clear side. */
  step(dt: number): void {
    this.time += dt;
    if (this.time >= SHOT_SECONDS - 1e-8) {
      this.index = (this.index + 1) % this.stops.length;
      this.beginShot();
      return;
    }
    const { player, world, track, input } = this;
    const curve = findSegment(track, player.z).curve;
    const target = -.414 * Math.cos((this.time - FIRST_PASS) * Math.PI / PASS_INTERVAL);
    const correction = 20 * (target - player.x) - 2.1 * player.vx;
    const steer = (correction + curve * DEFAULT_TUNING.centrifugal) / DEFAULT_TUNING.steerAccel;
    input.left = steer < 0;
    input.right = steer > 0;
    input.magnitude = Math.abs(steer);
    updatePlayer(player, track, input, dt);
    this.camYaw = approach(this.camYaw, clamp(curve * .008, -.09, .09) + player.yaw*.4, 5, dt);
    this.camLag = approach(this.camLag, player.vx * .037, 12, dt);
    this.enclosure = enclosureAt(track, player.z);
    world.odometerM += player.speed*dt / UNITS_PER_M;
    for (const car of world.traffic) {
      car.z = wrap(car.z + car.speed * dt, track.length);
      car.travelM = (car.travelM ?? 0) + Math.abs(car.speed) * dt / UNITS_PER_M;
    }
  }
}

/** A compact programme strip leaves the horizon and the rider unobstructed. */
export function drawAttractCaption(
  ctx: CanvasRenderingContext2D, width: number, height: number, ride: AttractRide, prompt: string,
): void {
  const u = Math.min(width/366, height/267, Math.max(1, Math.hypot(width,height)/1280));
  const pad = Math.max(.035 * width, 15*u);
  const top = Math.max(.05 * height, 15*u);
  const {time, index, stops} = ride;
  ctx.save();
  // Dip to the cabinet's navy between stretches, with the caption held over it.
  const cut = clamp(1 - Math.min(time, SHOT_SECONDS - time) / .32, 0, 1);
  if (cut) {
    ctx.fillStyle = `rgba(3,21,37,${cut*cut})`;
    ctx.fillRect(0,0,width,height);
  }
  const shade = ctx.createLinearGradient(0,0,0,top + 86*u);
  shade.addColorStop(0,'#031728df');
  shade.addColorStop(.46,'#031728a4');
  shade.addColorStop(1,'#03172800');
  ctx.fillStyle = shade;
  ctx.fillRect(0,0,width,top+86*u);
  ctx.translate(pad,top);
  ctx.scale(u,u);
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#85fada';
  ctx.beginPath();
  ctx.moveTo(4,0); ctx.lineTo(62,0); ctx.lineTo(58,22); ctx.lineTo(0,22);
  ctx.closePath(); ctx.fill();
  ctx.font = '900 13px system-ui,sans-serif';
  ctx.fillStyle = '#052338';
  ctx.textAlign = 'center';
  ctx.fillText('DEMO',31,11);
  ctx.textAlign = 'left';
  ctx.fillStyle = '#fff8e1';
  ctx.font = 'italic 900 18px system-ui,sans-serif';
  const span = (width - 2*pad)/u;
  ctx.fillText(ride.region.name,71,11,Math.min(span*.52,215));
  ctx.font = '700 14px system-ui,sans-serif';
  const narrow = span < 490;
  ctx.textAlign = narrow ? 'left' : 'right';
  ctx.fillText(prompt,narrow ? 0 : span,narrow ? 58 : 11);
  const bar = (Math.min(232,span)-4*(stops.length-1))/stops.length;
  for (let i=0;i<stops.length;i++) {
    ctx.fillStyle = i < index ? '#ffdb53' : '#ffffff6b';
    ctx.fillRect(i*(bar+4),32,bar,3);
  }
  ctx.fillStyle = '#ffdb53';
  ctx.fillRect(index*(bar+4),32,bar*time/SHOT_SECONDS,3);
  ctx.restore();
}
