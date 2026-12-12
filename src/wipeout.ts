// Each shot is rendered at a fixed scale. The crop can double in height as
// DNI leaves the scooter, so only the first, seated pose sets the scale.
import { painted } from './paint.js';
import type { SpriteImage } from './sprites.js';
import { clamp } from './util.js';

export function wipeoutPose(progress: number, count: number): number {
  return Math.round(clamp(progress,0,1) * (count-1));
}

const puffs = new Map<string, HTMLCanvasElement>();
function puff(colour: string): HTMLCanvasElement {
  let image = puffs.get(colour);
  if (image) return image;
  image = document.createElement('canvas');
  image.width = image.height = 96;
  const ctx = image.getContext('2d')!;
  const gradient = ctx.createRadialGradient(48,48,0,48,48,48);
  gradient.addColorStop(0, colour);
  gradient.addColorStop(.47, colour+'8e');
  gradient.addColorStop(1, colour+'00');
  ctx.fillStyle = gradient;
  ctx.fillRect(0,0,96,96);
  puffs.set(colour,image);
  return image;
}

const CART_IMPACTS = [2,14,21];
const SCOOTER_IMPACTS = [9,15,19];

// Emit from the measured contact *at impact*, so a spark stays behind
// when a different part of the chassis swings into view. No mutable
// particle state. Pausing, replaying and skipping frames are free.
function spray(ctx: CanvasRenderingContext2D, frames: SpriteImage[], t: number, stone: boolean): void {
  const size = frames[0].h;
  const dust = puff(stone ? '#dbaf7d' : '#c1cddd');
  const impacts = stone ? CART_IMPACTS : SCOOTER_IMPACTS;
  for (let burst=0; burst<impacts.length; burst++) {
    const when = impacts[burst];
    const hit = frames[when].contact!;
    const age = t-when/(frames.length-1);
    if (age < 0 || age >= .32) continue;
    const fade = 1-age/.32;
    for (let i=0; i<8; i++) {
      const u = age*3.13;
      const x = hit.x+size*(i%2 ? -1 : 1)*(.11+u*(.28+i*.063));
      const y = hit.y-size*u*(.16+.08*Math.sin(i*8));
      const r = size*(.047+.17*u);
      ctx.globalAlpha = fade*.33;
      ctx.drawImage(dust,x-r,y-r*.6,r*2,r*1.2);
    }
    ctx.lineCap = 'round';
    for (let i=0; i<21; i++) {
      const u = age*(3.3+2*Math.abs(Math.sin(i*1.67)));
      if (u >= 1) continue;
      const dx = size*(.21+.74*Math.sin(3.67*i+burst));
      const dy = size*(.18+.15*Math.cos(9.35*i));
      const x = hit.x+dx*u;
      const y = hit.y-dy*4*u*(1-u);
      ctx.globalAlpha = (1-u)*.95;
      ctx.strokeStyle = stone ? (i%2 ? '#8e5936' : '#ffe3ab') : (i%2 ? '#ff942a' : '#fff5a0');
      ctx.lineWidth = size*(stone ? .016 : .008);
      const tail = stone ? .009 : .052;
      ctx.beginPath();
      ctx.moveTo(x,y);
      ctx.lineTo(x-dx*tail,y+dy*4*tail*(1-2*u));
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
}

export function drawWipeout(ctx: CanvasRenderingContext2D, frames: SpriteImage[],
  x: number, y: number, size: number, progress: number, stone: boolean, livery?: string): void {
  const frame = frames[wipeoutPose(progress, frames.length)];
  const hit = frame.contact!;
  const h = frames[0].h;
  const scale = size/h;
  ctx.save();
  ctx.translate(x,y);
  ctx.scale(scale,scale);
  ctx.imageSmoothingEnabled = true;
  const shade = puff('#080718');
  const rise = clamp(hit.lift/h*10,0,1);
  const skid = Math.sin(progress*Math.PI);
  const radius = h*(stone ? .73 : .33+.29*skid);
  const centre = stone ? (frame.w*.5-frame.axleX!)*.64 : h*.28*skid;
  ctx.globalAlpha = .68-.39*rise;
  ctx.drawImage(shade,centre-radius,-h*.134,2*radius,h*.196);
  ctx.globalAlpha = .8*(1-rise);
  ctx.drawImage(shade,hit.x-h*.19,hit.y-h*.041,h*.38,h*.082);
  ctx.globalAlpha = 1;
  spray(ctx,frames,progress,stone);
  const sprite = livery ? painted(frame, stone ? 'cart' : 'scooter', livery) : frame;
  ctx.drawImage(sprite.canvas,-frame.axleX!,-frame.axleY!);
  ctx.restore();
}
