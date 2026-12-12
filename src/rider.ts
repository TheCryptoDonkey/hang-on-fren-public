// DNI on the mint scooter. Nine articulated Blender poses keep both wheels
// planted, with the satchel on the same shoulder through a direction change.

import type { SpriteStore, SpriteImage } from './sprites.js';
import { clamp } from './util.js';
import { drawWipeout } from './wipeout.js';
import { painted } from './paint.js';
import { drawFootprint } from './vehicle-ground.js';
import { drawRollers } from './stone-rollers.js';

export interface RiderVisual {
  x: number; // screen x of the wheel contact
  y: number; // screen y of the wheel contact
  size: number; // target rider HEIGHT in px (frames normalise to this)
  lean: number; // -1..1 (negative = leaning left)
  yaw: number; // slip angle in radians (+ = nose swung right) — the powerslide
  bob: number; // small vertical bob in px
  wipeout: number; // 0..1 crash animation progress (0 = riding)
  spin: number; // accumulated wheel rotation in radians
  travelM?: number; // continuous cart distance, independent of the camera
  speedMps?: number;
  speed: number; // 0..1, drives motion blur + wind
  time: number; // seconds, drives the hair flutter
  hair?: number;
  /** 'hero' (default) or 'caveman' (the prehistoric tour). */
  set?: string;
  /** Optional #RRGGBB enamel, shared with the garage preview. */
  livery?: string;
}

/** On-screen height of the bike. Shared with the smoke, which scales off it. */
export function riderSize(width: number, height: number): number {
  return Math.min(height * 0.3, width * 0.32);
}

export function leanPose(lean: number): number {
  const pose = Math.round(Math.abs(clamp(lean, -1, 1)) * 4);
  return lean < 0 && pose ? 4 + pose : pose;
}

// Most of the bank comes from the pose. Apply only the difference between
// its baked angle and the current steering input so the tyre never jumps.
export function leanCorrection(lean: number): number {
  const value = clamp(lean, -1, 1);
  const baked = Math.sign(value) * Math.round(Math.abs(value)*4) / 4;
  return value * .48 - baked * .42;
}

/** The 17 Blender poses sweep from the left shoulder to the right. */
export function hairPose(sweep: number, speed: number, time: number): number {
  const gust = Math.sin(time * 8.1) * .09 + Math.sin(time * 13.7 + 1) * .045;
  const wind = Math.min(1, speed) * (gust - .18 * (1 - Math.abs(sweep)));
  return Math.round(8 + 8 * clamp(sweep + wind, -1, 1));
}

/** Position the wind animation at the projected crown of this exact pose. */
export function drawHair(ctx: CanvasRenderingContext2D, store: SpriteStore, rider: SpriteImage,
  scale: number, lean: number, speed: number, time: number, sweep = -lean, ghost = false): void {
  if (rider.headX === undefined || rider.headY === undefined) return;
  const locks = store.get('hero-hair')?.views?.[hairPose(sweep, speed, time)];
  if (!locks) return;
  const hair = ghost ? painted(locks, 'ghost', '#67ffe2') : locks;
  ctx.save();
  ctx.translate(rider.headX * scale, rider.headY * scale);
  ctx.rotate(lean * .27 + .032 * speed * Math.sin(time * 14));
  ctx.drawImage(hair.canvas, -hair.axleX!*scale, -hair.axleY!*scale, hair.w*scale, hair.h*scale);
  ctx.restore();
}

// A yawed bike seen from BEHIND does not rotate in-plane — it swings its tail
// out. With one rear-view sprite the honest cheap read is a shear: pin the
// contact patch and lay the machine over against the slide, so the bike is
// visibly crossed up under a rider who is still hanging off the inside.
const YAW_SHEAR = 0.42;
const YAW_TILT = 0.2;

export function drawRider(ctx: CanvasRenderingContext2D, store: SpriteStore, v: RiderVisual): void {
  const cx = v.x;
  const baseY = v.y;
  const set = v.set ?? 'hero';
  const wheelX = cx;

  const scooter = set === 'hero';
  const straight = store.get(`${set}-straight`);
  if (v.wipeout > 0) {
    const tumble = store.get(`${set}-wipeout`)?.views;
    if (tumble) {
      drawWipeout(ctx, tumble, cx, baseY, v.size, v.wipeout, !scooter, v.livery);
      return;
    }
  }
  const pose = leanPose(v.lean);
  const cart = !scooter ? straight?.views?.[pose] : undefined;
  if (!cart) {
    ctx.save();
    ctx.globalAlpha = .26;
    ctx.fillStyle = '#0a1a10';
    ctx.beginPath();
    ctx.ellipse(wheelX, baseY - 2, v.size * (scooter ? .26 : .53), v.size * (scooter ? .06 : .087), 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  let sprite = straight?.views?.[pose] ?? straight;
  if (!sprite) {
    drawFallbackRider(ctx, cx, baseY, v.size, v.lean, v.wipeout, v.livery);
    return;
  }
  if (v.livery) {
    sprite = painted(sprite, scooter ? 'scooter' : 'cart', v.livery);
  }

  // A leaning rider gets lower but retains the upright metres-to-pixels scale.
  const scale = v.size / (straight?.h ?? sprite.h);
  const h = sprite.h * scale;
  const w = sprite.w * scale;
  ctx.save();
  ctx.translate(cx, baseY);
  ctx.imageSmoothingEnabled = true;
  if (v.wipeout > 0) {
    // A missing sheet still keeps the rider and their current machine.
    ctx.rotate(Math.sin(v.wipeout * Math.PI * 2) * (1-v.wipeout) * .52);
  }
  // The stone cart's four wheels stay on the road. Suspension roll and
  // the occupants' weight transfer are already in the model.
  if (scooter) ctx.rotate(leanCorrection(v.lean) + v.yaw * YAW_TILT);
  if (v.yaw !== 0) ctx.transform(1, 0, v.yaw * (scooter ? YAW_SHEAR : .17), 1, 0, 0);
  // Suspension compresses about the tyre contact, never lifting the wheels.
  ctx.scale(1, 1 + v.bob / Math.max(1,v.size));
  if (cart) {
    const lean = pose > 4 ? (4-pose)/4 : pose/4;
    drawFootprint(ctx, cart, 'stone-hero', lean, scale, scale);
  }
  ctx.drawImage(sprite.canvas, -(sprite.axleX ?? sprite.w/2)*scale, -(sprite.axleY ?? sprite.h)*scale, w, h);
  if (cart && v.travelM !== undefined) {
    const map = store.get('stone-rollers');
    if (map) drawRollers(ctx, map, pose, scale, v.travelM, v.speedMps ?? 0);
  }
  if (scooter) drawHair(ctx, store, sprite, scale, v.lean, v.speed, v.time, v.hair);
  ctx.restore();

  // The hero's single rear wheel gets the centred wheel-blur.
  if (v.wipeout === 0 && scooter) drawWheelBlur(ctx, wheelX, baseY, v.size * .43, v.spin, v.speed);
}

/**
 * Subtle spinning-wheel impression: a couple of faint horizontal light streaks
 * over the rear wheel whose vertical position cycles with `spin`, plus a light
 * ground-blur at speed. Deliberately low-key so it never reads as a stuck-on
 * hub — just enough to say "the wheel is turning".
 */
function drawWheelBlur(ctx: CanvasRenderingContext2D, cx: number, baseY: number, spriteW: number, spin: number, speed: number): void {
  if (speed < 0.06) return;
  const wheelW = spriteW * 0.16;
  const wheelH = spriteW * 0.2;
  const top = baseY - wheelH;
  ctx.save();
  ctx.beginPath();
  ctx.rect(cx - wheelW / 2, top, wheelW, wheelH);
  ctx.clip();
  ctx.strokeStyle = `rgba(210, 216, 226, ${0.1 + speed * 0.28})`;
  ctx.lineWidth = Math.max(1, wheelH * 0.05);
  ctx.lineCap = 'round';
  const streaks = 3;
  for (let i = 0; i < streaks; i += 1) {
    // cycle each streak's vertical position with the wheel rotation
    const phase = (spin * 0.5 + i / streaks) % 1;
    const y = top + phase * wheelH;
    ctx.beginPath();
    ctx.moveTo(cx - wheelW * 0.42, y);
    ctx.lineTo(cx + wheelW * 0.42, y);
    ctx.stroke();
  }
  ctx.restore();
}

/** Minimal code-drawn DNI + Vespa so the game renders with no art. */
function drawFallbackRider(ctx: CanvasRenderingContext2D, cx: number, baseY: number, size: number, lean: number, wipeout: number, livery = '#8fdcc0'): void {
  const s = size / 260;
  ctx.save();
  ctx.translate(cx, baseY);
  if (wipeout > 0) ctx.rotate(Math.sin(wipeout * Math.PI * 2) * .44);
  ctx.rotate(clamp(lean, -1, 1) * 0.14);
  ctx.scale(s, s);
  ctx.translate(-110, -260);
  ctx.fillStyle = livery;
  ctx.fillRect(60, 150, 100, 90);
  ctx.fillStyle = '#1a1a1a';
  ctx.fillRect(96, 236, 28, 24);
  ctx.fillStyle = '#14181d';
  ctx.beginPath();
  ctx.moveTo(72, 150);
  ctx.quadraticCurveTo(110, 70, 148, 150);
  ctx.lineTo(148, 160);
  ctx.lineTo(72, 160);
  ctx.fill();
  ctx.fillStyle = '#a5561f';
  ctx.beginPath();
  ctx.ellipse(110, 78, 34, 44, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}
