// Independent views from either side keep lettering and exhausts in place.
import { CAMERA_DEPTH } from './road.js';
import type { Car } from './world.js';
import type { GroundKind } from './stages.js';
import type { SpriteImage } from './sprites.js';
import { painted } from './paint.js';
import { clamp, lerp } from './util.js';
import { angles, drawFootprint, trackHalfWidth, treadWidth } from './vehicle-ground.js';

/** Direction of the lane as seen from this vehicle's rear axle. The game's
 * exaggerated lateral scale compresses to the physical width of a lane. */
export function trafficAngle(travelPx: number, scaleLoss: number, width: number): number {
  const depth = Math.max(.001, scaleLoss) * width * .5 * CAMERA_DEPTH;
  return clamp(Math.atan2(travelPx * .48, depth) * 180 / Math.PI, -16, 16);
}

/** Thirteen independent camera angles for each bank. Keep the bike's
 * exhaust, rear badge and shadows on their original sides while passing. */
export function rivalBank(lean: number): number {
  const bank = Math.round(Math.abs(clamp(lean,-1,1))*2);
  return lean < 0 && bank ? bank + 2 : bank;
}

let penumbra: HTMLCanvasElement | undefined;
function shadow(): HTMLCanvasElement {
  if (penumbra) return penumbra;
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 48;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(64, 24);
  const gradient = ctx.createRadialGradient(1, 1, 0, 1, 1, 1);
  gradient.addColorStop(0, '#030518dc');
  gradient.addColorStop(.62, '#08091b99');
  gradient.addColorStop(1, '#09123500');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 2, 2);
  return penumbra = canvas;
}

/** Steps and wheel motion only advance with distance travelled. */
export function strideFrame(car: Car): number {
  const stride = car.sprite === 'mammoth' ? 14 : car.sprite === 'dino-trex' ? 6.4 : 8.5;
  return Math.floor(((car.travelM ?? 0) / stride + car.id * .317) * 8) % 8;
}

export function tyreLoad(car: Car, curve: number): number {
  const speed = Math.min(1, car.speed / 6500);
  return clamp(Math.abs(curve) * speed * speed / 10 + (car.brake ?? 0) * .43, 0, 1);
}

const sprays = new Map<string, HTMLCanvasElement>();
function mist(colour: string): HTMLCanvasElement {
  let canvas = sprays.get(colour);
  if (canvas) return canvas;
  canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const c = canvas.getContext('2d')!;
  const grad = c.createRadialGradient(32,32,0,32,32,32);
  grad.addColorStop(0,colour+'d6');
  grad.addColorStop(.37,colour+'7c');
  grad.addColorStop(1,colour+'00');
  c.fillStyle = grad;
  c.fillRect(0,0,64,64);
  sprays.set(colour, canvas);
  return canvas;
}

const particles: Partial<Record<GroundKind,string>> = {
  snow:'#e9f8ff', salt:'#eee5da', ash:'#b8a9ab', sand:'#dec4a0',
};

function tyres(ctx: CanvasRenderingContext2D, car: Car, width: number, load: number,
  heading: number, ground: GroundKind): void {
  const alpha = ctx.globalAlpha;
  const phase = (car.travelM ?? 0) + car.id * 1.713;
  const speed = clamp(car.speed / 5300, 0, 1);
  // Snow and loose grit trail in a light spray. On clean tarmac a tyre
  // only hazes under heavy cornering or braking loads.
  const colour = particles[ground];
  const air = speed * (colour ? (ground === 'snow' ? .35 : .16) + .29 * load : Math.max(0,load-.57) * .68);
  const track = width * trackHalfWidth(car.sprite);
  const tread = width * treadWidth(car.sprite);
  for (let side = -1; side <= 1; side += 2) {
    const x = track * side;
    if (speed > .06) {
      // A rolling highlight on the rubber just above each contact point.
      const u = (phase * .53 + side * .13 + 1) % 1;
      ctx.globalAlpha = alpha * (.08 + .1 * load) * Math.sin(u*Math.PI);
      ctx.fillStyle = '#c7cfe1';
      ctx.fillRect(x - tread*.44,-width*(.047 - .038*u),tread*.88,width*.008);
    }
    if (air < .015) continue;
    const cloud = mist(colour ?? '#e8eaf3');
    for (let j = 0; j < 4; ++j) {
      const t = (phase * .113 + j * .25 + side * .16 + 1) % 1;
      const drift = (.16 * side - heading * .013 + Math.sin(j*5+car.id)*.09) * t;
      const radius = width * (.048 + t * .134);
      const dx = x + width * drift;
      const dy = width * t * (.08 - .12*t + Math.cos(j*3+side)*.038);
      ctx.globalAlpha = alpha * air * (1-t) * .9;
      ctx.drawImage(cloud, dx-radius, dy-radius*.57, radius*2, radius*1.14);
      if (colour) {
        ctx.fillStyle = colour;
        ctx.fillRect(dx+side*t*width*.08,dy-width*.09*Math.sin(t*Math.PI),width*.013,width*.007);
      }
    }
  }
  ctx.globalAlpha = alpha;
}

export function drawTraffic(
  ctx: CanvasRenderingContext2D, sprite: SpriteImage, x: number, y: number,
  width: number, heading: number, colour?: string, car?: Car, curve = 0,
  ground: GroundKind = 'grass', detail = true,
): void {
  const views = sprite.views;
  const yaw = views && width >= 12 ? heading : 0;
  const leaned = views?.length === 65;
  const lean = leaned ? car?.rival?.lean ?? 0 : 0;
  const bank = rivalBank(lean);
  const base = bank*13;
  const opposite = yaw < 0 && (views?.length === 13 || leaned);
  const angle = Math.min(16, Math.abs(yaw));
  let i = 0;
  while (i < angles.length-2 && angle > angles[i+1]) i++;
  const mix = (angle - angles[i]) / (angles[i+1] - angles[i]);
  const a = views?.[base + (opposite && i ? i+6 : i)] ?? sprite;
  const b = views?.[base + (opposite ? i+7 : i+1)] ?? sprite;
  const scale = width / sprite.w;
  // Keep the axle contact and the length of the flank moving continuously.
  const w = lerp(a.w, b.w, mix) * scale;
  const h = lerp(a.h, b.h, mix) * scale;
  // The opaque pose and its footprint share a pivot. Interpolating the
  // two crop offsets separately moved the axle sideways at view switches.
  const view = mix < .5 ? a : b;
  const sx = w/view.w, sy = h/view.h;
  const left = -(view.axleX ?? view.w/2) * sx;
  const top = -(view.axleY ?? view.h) * sy;
  ctx.save();
  ctx.translate(x,y);
  if (yaw < 0 && !opposite) ctx.scale(-1,1);
  // Draw one opaque frame. Blending two angles doubles the rims and lamps.
  const surface = colour ? painted(view, 'rival', colour) : view;
  const model = car?.sprite.startsWith('car-') && views?.length === 13;
  const nearby = detail && width >= 42 && model;
  if (car && nearby) {
    // Body roll transfers load to the outside tyre. The axle plane stays
    // fixed while the sprung mass compresses on a bump or pitches forward.
    const force = clamp(curve / 10, -1, 1) * Math.min(1, car.speed / 6200) ** 2;
    const roll = force * (car.sprite === 'car-formula' ? .009 : .041);
    const motion = (car.travelM ?? 0) * .23 + car.id;
    const squat = (car.brake ?? 0) * .014 + Math.sin(motion) * .003;
    ctx.save();
    ctx.transform(1, 0, roll, 1 + squat, 0, 0);
  }
  if (car && model && width >= 12) {
    const degrees = angles[mix < .5 ? i : i+1];
    drawFootprint(ctx, view, car.sprite, opposite ? -degrees : degrees, sx, sy);
  } else if (leaned) {
    ctx.drawImage(shadow(),-width*.56,-width*.22,width*1.12,width*.32);
    // Roll about the loaded rear tyre between the articulated stops.
    const baked = bank > 2 ? (2-bank)/2 : bank/2;
    ctx.rotate((lean-baked)*.45);
  } else {
    ctx.drawImage(shadow(),left-w*.09,-width*.175,w*1.18,width*.26);
  }
  ctx.drawImage(surface.canvas, left, top, w, h);
  if (car && nearby) {
    ctx.restore();
    tyres(ctx, car, sprite.w*sx, tyreLoad(car,curve), yaw, ground);
  }
  ctx.restore();
}
