// Surface coordinates baked by tools/blender/rollers.py. Each pose occupies
// two 128×144 strips, with the cylindrical flint texture below all nine.
import type { SpriteImage } from './sprites.js';

const WIDTH = 256;
const HEIGHT = 144;
const POSES = 9;
const RADII = [.294, .266];
const HALF_SHUTTER = [0, 2, 5, 10, 18, 29, 44];

export function rollerTurns(metres: number, front: boolean): number {
  return metres / (2 * Math.PI * RADII[front ? 1 : 0]);
}

// Integrate over a short exposure along the circumference. At race pace
// the moving veins soften without smearing light or the wheel silhouette.
function exposure(source: Uint8Array, radius: number): Uint8Array {
  if (!radius) return source;
  const blurred = new Uint8Array(source.length);
  for (let row = 0; row < source.length; row += WIDTH) {
    let sum = 0;
    for (let i = -radius; i <= radius; i++) sum += source[row + (i & 255)];
    for (let i = 0; i < WIDTH; i++) {
      blurred[row+i] = Math.round(sum / (2*radius+1));
      sum += source[row + ((i+radius+1) & 255)] - source[row + ((i-radius) & 255)];
    }
  }
  return blurred;
}

function prepare(map: SpriteImage) {
  const pixels = map.canvas.getContext('2d')!.getImageData(0,0,map.w,map.h).data;
  const stone = new Uint8Array(64*WIDTH);
  for (let i = 0; i < stone.length; i++) stone[i] = pixels[(POSES*WIDTH*HEIGHT+i)*4];
  const textures = HALF_SHUTTER.map(radius => exposure(stone, radius));
  // Pre-sort visible pixels by axle. A nearer log, hub or wheel completely
  // masks the stone behind it. Only the two wheel bands need uploading.
  const poses = Array.from({length: POSES}, (_, pose) => {
    const counts = [0,0];
    const start = pose*WIDTH*HEIGHT*4;
    for (let p = start; p < start+WIDTH*HEIGHT*4; p += 4) {
      const u = pixels[p];
      if (u && u <= 128) counts[(u-1) >> 6] += 4;
    }
    const lists = counts.map(n => new Uint16Array(n));
    const next = [0,0];
    for (let i = 0; i < WIDTH*HEIGHT; i++) {
      const p = start + i*4;
      if (!pixels[p] || pixels[p] > 128) continue;
      const u = pixels[p]-1;
      const axle = u >> 6;
      const offset = ((i & 128) ? 107 : 0) + axle*61;
      const list = lists[axle];
      const at = next[axle];
      list[at] = i;
      list[at+1] = (u & 63)*WIDTH;
      list[at+2] = (pixels[p+1]+offset) & 255;
      list[at+3] = pixels[p+2];
      next[axle] += 4;
    }
    return lists;
  });
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext('2d')!;
  return { canvas, ctx, image:ctx.createImageData(WIDTH, HEIGHT), textures, poses, last:-1 };
}
const cache = new WeakMap<SpriteImage, ReturnType<typeof prepare>>();

// Decode alongside the other artwork so starting the race needs no readback.
export function prepareRollers(map: SpriteImage): void {
  if (map.w === WIDTH && map.h === POSES*HEIGHT+64) cache.set(map,prepare(map));
}

export function drawRollers(ctx: CanvasRenderingContext2D, map: SpriteImage, pose: number,
  scale: number, metres: number, speedMps: number): void {
  const surface = cache.get(map);
  if (!surface) return;
  const out = surface.image.data;
  if (surface.last !== pose) out.fill(0);
  surface.last = pose;
  for (let axle = 0; axle < 2; axle++) {
    // The rear face of a rolling wheel moves up. Sample the stone that
    // was below this ray, at a phase fixed by travel even across lap wraps.
    const shift = -rollerTurns(metres, axle === 1)*WIDTH;
    const step = Math.floor(shift);
    const mix = shift-step;
    const half = rollerTurns(Math.abs(speedMps), axle === 1)*WIDTH/480;
    let level = 0;
    while (level < HALF_SHUTTER.length-1 && half > (HALF_SHUTTER[level]+HALF_SHUTTER[level+1])/2) level++;
    const band = surface.textures[level];
    const points = surface.poses[pose][axle];
    for (let j = 0; j < points.length; j += 4) {
      const at = points[j]*4, row = points[j+1], v = points[j+2]+step;
      const a = band[row+(v & 255)], b = band[row+((v+1) & 255)];
      const grain = a + (b-a)*mix - 128;
      const light = points[j+3] + grain;
      out[at] = light + grain*.11;
      out[at+1] = light;
      out[at+2] = light + 12 - grain*.22;
      out[at+3] = 216;
    }
  }
  surface.ctx.putImageData(surface.image,0,0);
  ctx.drawImage(surface.canvas,0,0,128,HEIGHT,-224*scale,-140*scale,128*scale,HEIGHT*scale);
  ctx.drawImage(surface.canvas,128,0,128,HEIGHT,96*scale,-140*scale,128*scale,HEIGHT*scale);
}
