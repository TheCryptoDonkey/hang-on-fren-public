// Contacts are measured from the evaluated Blender mesh. Dimensions in metres,
// positions in pixels relative to the rear axle (before sprite trimming).
import contacts from './vehicle-contacts.json';
import frames from './vehicle-frames.json';
import type { SpriteImage } from './sprites.js';

type Wheels = typeof contacts['car-bus'];
const fleet: Record<string, Wheels> = contacts;
const views: Record<string, number[][]> = frames;
export const angles = [0, 2, 4, 6, 9, 12, 16];

export function trackHalfWidth(key: string): number {
  const model = fleet[key];
  return model ? model.rear * model.ppm / views[key][0][2] : .39;
}

export function treadWidth(key: string): number {
  const model = fleet[key];
  return model ? model.tread * model.ppm / views[key][0][2] : .085;
}

export interface Contact {
  x: number;
  y: number;
  tread: number;
}

// Match render.py's shifted lens. All wheels on a given axle share depth,
// even when the exposed side of the body is strongly foreshortened.
export function roadContacts(key: string, angle: number): Contact[] {
  const { ppm, rear, front, tread, frontTread, base } = fleet[key];
  const slope = Math.tan(angle * Math.PI / 180);
  const distance = 3.4 / Math.max(.11, Math.abs(slope));
  const scale = ppm * distance / (distance + base);
  const x = scale * base * slope;
  const y = -scale * 1.55 * base / distance;
  const points = [
    { x:-rear*ppm, y:0, tread:tread*ppm },
    { x: rear*ppm, y:0, tread:tread*ppm },
    { x:x-front*scale, y, tread:frontTread*scale },
  ];
  if (front) points.push({ x:x+front*scale, y, tread:frontTread*scale });
  return points;
}

// The cart uses an orthographic chase camera pitched down eight degrees.
// Its wheels turn with the chassis, independent of the canopy's body roll.
export function cartContacts(lean: number): Contact[] {
  const yaw = -6 * lean * Math.PI / 180;
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const wheel = (x: number, y: number, tread: number) => ({
    x: 196 * (x*c - y*s),
    y: -196 * (x*s + y*c) * Math.sin(8 * Math.PI/180),
    tread: 196 * tread,
  });
  return [wheel(-.66,0,.22), wheel(.66,0,.22), wheel(-.825,1.2,.18), wheel(.825,1.2,.18)];
}

interface Footprint {
  canvas: HTMLCanvasElement;
  x: number;
  y: number;
  w: number;
  h: number;
}

const cache = new WeakMap<SpriteImage, Footprint>();

function makeFootprint(points: Contact[]): Footprint {
  const [a,b,c,d = c] = points;
  const span = b.x - a.x + a.tread;
  const front = (c.x + d.x) / 2;
  const rise = -(c.y + d.y) / 2;
  const x = Math.floor(Math.min(0,front) - span*.87);
  const y = Math.floor(-rise - span*.19);
  const w = Math.ceil(Math.abs(front) + span*1.74);
  const h = Math.ceil(rise + span*.38);
  // A small reusable texture per pose. No gradients or geometry on the
  // hot path, even for the paired rear tyres of the fire engine.
  const canvas = document.createElement('canvas');
  canvas.width = 224;
  canvas.height = Math.ceil(224 * h/w);
  const ctx = canvas.getContext('2d')!;
  ctx.scale(canvas.width/w, canvas.height/h);
  ctx.translate(-x,-y);
  const fade = ctx.createRadialGradient(0,0,0,0,0,1);
  fade.addColorStop(0,'#060912');
  fade.addColorStop(.48,'#060914c4');
  fade.addColorStop(.8,'#080c191f');
  fade.addColorStop(1,'#0a102000');
  ctx.fillStyle = fade;
  function shade(px: number, py: number, rx: number, ry: number, opacity: number) {
    ctx.save();
    ctx.translate(px,py);
    ctx.scale(rx,ry);
    ctx.globalAlpha = opacity;
    ctx.fillRect(-1,-1,2,2);
    ctx.restore();
  }
  // A tapered pool of occlusion between axles, then a dense core directly
  // under each tread. A broad, pale outer falloff ties the two together.
  for (let i = 0; i <= 4; i++) {
    const t = i/4;
    shade(front*t + span*.032, -rise*t, span*(.83-.09*t), span*.147, .24);
    shade(front*t, -rise*t, span*(.71-.1*t), span*.083, .37);
  }
  for (const p of points) {
    shade(p.x, p.y, p.tread*.89 + span*.078, span*.061, .82);
    shade(p.x, p.y + span*.003, p.tread*.91, span*.024, 1);
  }
  return { canvas, x, y, w, h };
}

/** Draw behind the matching pose, using exactly the same stretch and pivot. */
export function drawFootprint(ctx: CanvasRenderingContext2D, pose: SpriteImage,
  key: string, angle: number, sx: number, sy: number): void {
  let f = cache.get(pose);
  if (!f) {
    f = makeFootprint(key === 'stone-hero' ? cartContacts(angle) : roadContacts(key, angle));
    cache.set(pose, f);
  }
  ctx.drawImage(f.canvas, f.x*sx, f.y*sy, f.w*sx, f.h*sy);
}
