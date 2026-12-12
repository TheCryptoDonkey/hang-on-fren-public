// Renders the pseudo-3D scene: sky/sea/hills parallax, the projected road with
// distance fog, roadside scenery and dynamic entities (roses + traffic) with
// hill occlusion, then the rider on top. Pure drawing over already-updated
// state — all physics lives in road.ts / world.ts.

import { ROAD, RIDER_FWD, RIDER_SCALE, RIDER_SCREEN_FRAC, UNITS_PER_M, project, findSegment, yawPan, riderScreenX, dashTailCover } from './road.js';
import type { Track, Player, Segment } from './road.js';
import type { World, Car } from './world.js';
import { lanePosition, DRAFT_RANGE, HIT_NOSE, SLING_MIN_CHARGE, sceneryBlocked, signedForward, wakeHalfWidth } from './world.js';
import type { SpriteStore, SpriteImage } from './sprites.js';
import {
  DEFAULT_PALETTE, DEFAULT_TERRAIN, mixHex, resolveScenerySprite,
  type GroundKind, type Palette, type SceneryKit, type SideKind, type Terrain, type TimeOfDay,
} from './stages.js';
import { pickupLift, sceneryOffset, spriteWorldWidth, VERGE } from './geometry.js';
import { drawHair, drawRider, leanCorrection, leanPose, riderSize } from './rider.js';
import { drawTraffic, strideFrame, trafficAngle, tyreLoad } from './traffic-art.js';
import { trackHalfWidth, treadWidth } from './vehicle-ground.js';
import { ghostVisibility } from './ghost.js';
import { rivalGapM } from './rival.js';
import { painted } from './paint.js';
import type { Smoke } from './smoke.js';
import { drawSmoke } from './smoke.js';
import { drawPosts, POST_SPACING } from './road-posts.js';
import { clamp, lerp, wrap } from './util.js';

/**
 * How far outside the viewport the full-width fills (sky, grass, fog) are drawn.
 * The whole scene is ROLLED about the horizon to bank into corners, which sweeps
 * the canvas corners in from off-screen — without the bleed you would see bare
 * canvas wedges at the edges of every bend.
 */
const ROLL_BLEED = 0.28;
/**
 * Roll smaller than this is drawn as no roll at all. Under a software-raster
 * canvas ANY rotation, however slight, costs two to three times the frame
 * (every axis-aligned fill becomes an anti-aliased quad), and the camera eases
 * towards level without ever quite arriving. 0.0005 rad is about a third of a
 * pixel at the edge of a phone screen, so the snap cannot be seen.
 */
const ROLL_EPS = 0.0005;

// Pickup kind → sprite id (kinds live in world.ts; art in sprites.ts).
const PICKUP_SPRITE: Record<string, string> = {
  petrol: 'pickup-petrol',
  rose: 'rose',
  cake: 'pickup-cake',
  wholecake: 'pickup-wholecake',
  meme: 'pickup-meme',
  ath: 'pickup-ath',
  timelock: 'pickup-timelock',
  fiatnam: 'pickup-fiatnam',
  fourtwenty: 'pickup-fourtwenty',
  shield: 'pickup-shield',
  beer: 'pickup-beer',
  shroom: 'pickup-shroom',
  joint: 'pickup-joint',
  pill: 'pickup-pill',
  crystal: 'pickup-crystal',
  sacredstone: 'pickup-sacredstone',
};

// Sprite widths (fraction of the full road width) live in geometry.ts — the
// single source of truth shared with collision, so the hitbox always matches the
// drawing.

// ---- colour helpers (local so render stays self-contained) -----------------
function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
function rgba(hex: string, a: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r},${g},${b},${a})`;
}
function mix(a: string, b: string, t: number): string {
  const [r1, g1, b1] = hexToRgb(a);
  const [r2, g2, b2] = hexToRgb(b);
  const c = (x: number, y: number): number => Math.round(x + (y - x) * t);
  return `rgb(${c(r1, r2)},${c(g1, g2)},${c(b1, b2)})`;
}
// Deterministic 0..1 hash (no per-frame RNG → the coastline never twinkles).
function hash(n: number): number {
  const x = Math.sin(n * 127.1 + 11.7) * 43758.5453;
  return x - Math.floor(x);
}

function rumbleWidth(projectedW: number): number {
  return projectedW / Math.max(6, ROAD.lanes * 2);
}
function laneMarkerWidth(projectedW: number): number {
  return projectedW / (ROAD.lanes * 12);
}

const CLOUDS = 11;
/**
 * Clouds drifting overhead. The painted backdrops carry gorgeous weather, but a
 * painted sky is a STILL sky — nothing up there moves and the eye clocks it. So
 * this is a light layer of soft wisps on their own slow drift, parallaxing with
 * the curve, fading into the haze toward the horizon so they never fight the
 * backdrop's own clouds. They thin out at night (`palette.star`) and vanish
 * under a tunnel roof (`cover`), so the neon city keeps its stars and a bore
 * keeps its ceiling. Each puff is a soft radial gradient — no hard edges to
 * accumulate into cotton balls, and no nested colour strings to go NaN.
 */
// Soft radial glows (clouds, sun halo, lens ghosts, tunnel lamps) were built
// as fresh canvas gradients EVERY frame — twenty-plus gradient allocations
// and (on a GPU canvas) texture uploads per frame. Each shape is baked once
// into a small sprite and stamped with drawImage; per-use brightness rides
// globalAlpha, so one sprite serves every intensity.
const glowCache = new Map<string, HTMLCanvasElement | null>();

function glowSprite(key: string, colour: string, stops: ReadonlyArray<readonly [number, number]>, inner = 0): HTMLCanvasElement | null {
  let cv = glowCache.get(key);
  if (cv === undefined) {
    cv = document.createElement('canvas');
    cv.width = 64;
    cv.height = 64;
    const c = cv.getContext('2d');
    if (!c) {
      cv = null;
    } else {
      const g = c.createRadialGradient(32, 32, 32 * inner, 32, 32, 32);
      for (const [offset, alpha] of stops) g.addColorStop(offset, rgba(colour, alpha));
      c.fillStyle = g;
      c.fillRect(0, 0, 64, 64);
    }
    if (glowCache.size > 64) glowCache.clear();
    glowCache.set(key, cv);
  }
  return cv;
}

// Full-screen vignettes (turbo, slingshot, crash). A fresh full-buffer radial
// gradient per frame, per active effect, is real fill cost under software
// raster, and because the alpha moves every frame the gradient object cannot be
// cached. Each effect is baked ONCE at full strength into a buffer-sized sprite
// (rebuilt only when the buffer size changes) and stamped 1:1 with the strength
// on globalAlpha. It has to be 1:1: a half-resolution sprite scaled up measured
// no cheaper than the live gradient.
const vignetteCache = new Map<string, { w: number; h: number; cv: HTMLCanvasElement }>();

function drawVignette(
  ctx: CanvasRenderingContext2D,
  key: string,
  width: number,
  height: number,
  cy: number,
  r0: number,
  r1: number,
  from: string,
  to: string,
  strength: number,
): void {
  let v = vignetteCache.get(key);
  if (!v || v.w !== width || v.h !== height) {
    const cv = v ? v.cv : document.createElement('canvas');
    cv.width = width;
    cv.height = height;
    const c = cv.getContext('2d');
    if (!c) return;
    const g = c.createRadialGradient(width / 2, cy, r0, width / 2, cy, r1);
    g.addColorStop(0, from);
    g.addColorStop(1, to);
    c.fillStyle = g;
    c.fillRect(0, 0, width, height);
    v = { w: width, h: height, cv };
    vignetteCache.set(key, v);
  }
  ctx.globalAlpha = strength;
  ctx.drawImage(v.cv, 0, 0);
  ctx.globalAlpha = 1;
}

// Rainbow pickup halo. Its own tiny cache (24 pre-baked hue discs) rather than
// the shared glowCache, so cycling the hue every frame can't thrash it — and
// because rgba() above only speaks hex, whereas these need hsl. A soft filled
// glow (bright centre, fading out): the pickup covers the middle, the colour
// spills out around it as a halo.
const RAINBOW_STEPS = 24;
const rainbowCache: (HTMLCanvasElement | null)[] = [];
function rainbowGlow(step: number): HTMLCanvasElement | null {
  const s = ((step % RAINBOW_STEPS) + RAINBOW_STEPS) % RAINBOW_STEPS;
  let cv = rainbowCache[s];
  if (cv === undefined) {
    cv = document.createElement('canvas');
    cv.width = 64;
    cv.height = 64;
    const c = cv.getContext('2d');
    if (!c) {
      cv = null;
    } else {
      const hue = (s / RAINBOW_STEPS) * 360;
      const g = c.createRadialGradient(32, 32, 4, 32, 32, 32);
      g.addColorStop(0, `hsla(${hue},100%,62%,0.9)`);
      g.addColorStop(0.5, `hsla(${hue},95%,58%,0.62)`);
      g.addColorStop(1, `hsla(${hue},95%,58%,0)`);
      c.fillStyle = g;
      c.fillRect(0, 0, 64, 64);
    }
    rainbowCache[s] = cv;
  }
  return cv ?? null;
}

function drawClouds(
  ctx: CanvasRenderingContext2D,
  w: number,
  horizon: number,
  drift: number,
  pan: number,
  palette: Palette,
  time: number,
  cover: number,
): void {
  const night = clamp(palette.star, 0, 1);
  const alpha = (1 - night * 0.72) * (1 - clamp(cover, 0, 1)) * 0.5;
  if (alpha <= 0.02 || horizon <= 0) return;

  const [hr, hg, hb] = hexToRgb(palette.skyHorizon);
  const cr = Math.round(255 + (hr - 255) * 0.22);
  const cg = Math.round(255 + (hg - 255) * 0.22);
  const cb = Math.round(255 + (hb - 255) * 0.22);
  const cloudHex = `#${((1 << 24) | (cr << 16) | (cg << 8) | cb).toString(16).slice(1)}`;
  const puff = glowSprite(`cloud|${cloudHex}`, cloudHex, [[0, 1], [1, 0]]);
  if (!puff) return;

  const span = w * 1.6;
  ctx.save();
  ctx.beginPath();
  ctx.rect(-w * ROLL_BLEED, -horizon * ROLL_BLEED, w * (1 + 2 * ROLL_BLEED), horizon * (1 + ROLL_BLEED));
  ctx.clip();
  for (let i = 0; i < CLOUDS; i += 1) {
    const depth = 0.4 + hash(i * 4.1) * 0.6; // high clouds bigger, drift faster
    const along = time * (3 + depth * 11) + hash(i * 9.7) * span;
    const cx = wrap(along - drift * depth * 0.5, span) - (span - w) / 2 + pan;
    const cy = horizon * (0.05 + hash(i * 2.3 + 3) * 0.5);
    // Fade toward the horizon so they melt into the haze, not stop at a line.
    const near = clamp(1 - cy / (horizon * 0.9), 0, 1);
    const a = alpha * (0.4 + 0.5 * depth) * (0.2 + 0.8 * near);
    if (a <= 0.01) continue;
    const cw = w * (0.09 + depth * 0.14);
    ctx.globalAlpha = a;
    for (let k = 0; k < 3; k += 1) {
      const lx = cx + (k - 1) * cw * 0.42;
      const ly = cy - hash(i * 13 + k) * cw * 0.12;
      const lr = cw * (0.34 + hash(i * 17 + k * 3) * 0.18);
      ctx.drawImage(puff, lx - lr, ly - lr * 0.72, lr * 2, lr * 1.44);
    }
  }
  ctx.globalAlpha = 1;
  ctx.restore();
}

// Reuse the same sparse field in the snowy pass, the two forests and on the
// volcano. Depth advances by metres, while the wind keeps blowing at a stop.
// Square flecks and two-tone leaves match the pixel textures on the road.
const MOTES = Array.from({ length: 48 }, (_, i) => ({
  phase: hash(i * 2.17), height: hash(i * 10.8), offset: (hash(i * 4.52) - 0.5) * 1.8,
  wind: 0.65 + hash(i * 6.7),
}));

function drawWeather(
  ctx: CanvasRenderingContext2D, width: number, height: number, horizon: number, centre: number,
  biome: TimeOfDay['a'], metres: number, time: number, visibility: number,
): void {
  const snow = biome === 'alpine';
  const embers = biome === 'volcano' || biome === 'jurassic-eruption';
  if (!snow && !embers && biome !== 'valley' && biome !== 'autumn') return;
  const light = snow ? '#ffffff' : embers ? '#ffe483' : biome === 'valley' ? '#fff5fa' : '#ffd267';
  const shade = embers ? '#ff6926' : biome === 'valley' ? '#ff98b9' : '#ce4b20';
  for (let i = 0; i < MOTES.length; i++) {
    const p = MOTES[i];
    const depth = (metres / 135 + p.phase) % 1;
    const scale = 0.12 + depth * depth;
    const wind = Math.sin(time * p.wind + i);
    const fall = (p.height + time * p.wind * 0.063) % 1;
    const dx = (p.offset + wind * 0.09) * scale;
    if (Math.abs(dx) < 0.08 || Math.abs(dx) > 0.78) continue;
    const x = centre + dx * width;
    const y = horizon + (embers ? 0.68 - fall : fall - 0.61) * height * scale;
    const s = Math.max(1, Math.round(height * scale * (snow ? 0.008 : 0.012)));
    // Leave the line of sight to traffic clear, and fade at the loop seams.
    ctx.globalAlpha = visibility * Math.min(0.92, (Math.abs(dx) - 0.08) * 8,
      (1 - depth) * 8, depth * 6, fall * 9, (1 - fall) * 9);
    ctx.fillStyle = light;
    ctx.fillRect(x, y, s, s * (snow ? 1 : 0.6));
    if (!snow) {
      ctx.fillStyle = shade;
      ctx.fillRect(x + s * wind * 0.5, y + s * 0.5, s * 0.78, s * 0.54);
    }
  }
  ctx.globalAlpha = 1;
}

/**
 * The PRIMAL NIGHT visitor: a classic saucer casually mooching across the
 * starfield on the prehistoric tour's night leg. Pure sky-dressing — it never
 * lands and never interacts, which is the joke: nobody in 600 billion years BC
 * looks up. It cruises a slow lap of the sky on a lazy sine wander with a
 * gentle tilt, fades in as the night falls (palette.star carries the day-arc)
 * and vanishes under cave cover like everything else up there.
 */
function drawUfo(
  ctx: CanvasRenderingContext2D,
  w: number,
  horizon: number,
  palette: Palette,
  time: number,
  cover: number,
  store: SpriteStore,
  stoneAge: boolean,
): void {
  if (!stoneAge || horizon <= 0) return;
  // Only the deep-night stretch of the day-arc (star ramps 0 → 0.85 → 0.3).
  const night = clamp((palette.star - 0.35) / 0.4, 0, 1);
  const alpha = night * (1 - clamp(cover, 0, 1));
  if (alpha <= 0.02) return;
  const art = store.get('ufo');
  if (!art) return;
  // The casual wander: a right-to-left cruise that takes the best part of a
  // minute to cross, riding two slow sines so it drifts rather than flies a rail.
  const span = w * 1.5;
  const x = span - wrap(time * (w / 38), span) - (span - w) / 2;
  const y = horizon * (0.24 + 0.1 * Math.sin(time * 0.23) + 0.04 * Math.sin(time * 0.71));
  const uw = w * 0.058;
  const uh = uw * (art.h / art.w);
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(Math.sin(time * 0.45) * 0.05);
  // Under-glow lives HERE, not in the art: painted glows kept dragging a whole
  // painted sky in with them (see the ufo spec in tools/gen-art.mjs).
  const glow = glowSprite('ufo-glow', '#7ce8b0', [[0, 0.5], [1, 0]]);
  if (glow) {
    ctx.globalAlpha = alpha * 0.5;
    ctx.drawImage(glow, -uw * 0.7, -uh * 0.4, uw * 1.4, uh * 1.7);
  }
  ctx.globalAlpha = alpha * 0.94;
  ctx.drawImage(art.canvas, -uw / 2, -uh / 2, uw, uh);
  ctx.restore();
}

function polygon(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number, x3: number, y3: number, x4: number, y4: number, color: string): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.lineTo(x3, y3);
  ctx.lineTo(x4, y4);
  ctx.closePath();
  ctx.fill();
}

// The sea-meets-sky horizon sits at roughly this fraction down each generated
// backdrop; we anchor that line to the road's horizon.
const BACKDROP_HORIZON_FRAC = 0.55;
const MAX_HORIZON = 0.62;

/**
 * Draw the gpt-image Amalfi horizon: crossfade the two time-of-day backdrops for
 * the current distance and scroll them horizontally for parallax, anchoring each
 * image's sea-horizon to the road horizon. Returns false (so the caller can fall
 * back to the code-drawn seascape) if the backdrop art isn't available.
 */
function drawHorizonArt(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  horizon: number,
  curveShift: number,
  xPan: number,
  store: SpriteStore,
  tod: TimeOfDay | undefined,
  palette: Palette,
): boolean {
  const a = store.get(`horizon-${tod?.a ?? 'riviera'}`);
  const b = store.get(`horizon-${tod?.b ?? 'riviera'}`);
  if (!a || !b) return false;

  const draw = (img: SpriteImage, alpha: number): void => {
    if (alpha <= 0) return;
    // Cover the width with generous headroom: the backdrop has to survive both
    // the curve parallax AND a full camera-yaw pan without showing an edge.
    // On a tall screen fitting only by width exposed a hard seam halfway up
    // the sky. Cover the greatest possible rise plus camera bank and impact.
    // Use the viewport bound so the picture never zooms while cresting a hill.
    const skyHeight = h * MAX_HORIZON + w * 0.03 + 16;
    const scale = Math.max(w * 1.5 / img.w, skyHeight / (img.h * BACKDROP_HORIZON_FRAC));
    const dw = img.w * scale;
    const dh = img.h * scale;
    const margin = (dw - w) / 2;
    // The curve parallax is an artistic drift (half strength, opposed); the yaw
    // pan is geometry and must land at FULL strength, exactly as it does on the
    // road — otherwise the horizon slides against the tarmac through a corner.
    const dx = -margin + clamp(-curveShift * 0.5 + xPan, -margin, margin);
    const dy = horizon - BACKDROP_HORIZON_FRAC * dh; // align sea-horizon to road horizon
    ctx.globalAlpha = alpha;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(img.canvas, dx, dy, dw, dh);
  };
  // Sky fill above the backdrop top, in case the road horizon sits low and the
  // scaled image doesn't quite reach y=0. Bled well past the frame so the bank
  // never rotates bare canvas into the top corners.
  ctx.fillStyle = palette.skyTop;
  ctx.fillRect(-w * ROLL_BLEED, -h * ROLL_BLEED, w * (1 + 2 * ROLL_BLEED), Math.max(0, horizon) + h * ROLL_BLEED);
  draw(a, 1);
  draw(b, tod?.t ?? 0);
  ctx.globalAlpha = 1;
  return true;
}


/**
 * Code-drawn fallback seascape (used only if the gpt-image backdrops fail to
 * load): sky, sun/moon with a glittering reflection, a sea band, hazy coastal
 * mountains and a pastel cliff-town — parallax-shifted and palette-tinted.
 */
function drawBackground(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  horizon: number,
  curveShift: number,
  xPan: number,
  palette: Palette,
  time: number,
): void {
  const night = clamp(palette.star, 0, 1); // 0 = bright day … 1 = full night
  const seaTop = horizon - h * 0.13; // the shoreline: sea below it, mountains above
  const bleedX = -w * ROLL_BLEED;
  const bleedW = w * (1 + 2 * ROLL_BLEED);

  // --- sky -------------------------------------------------------------------
  const sky = ctx.createLinearGradient(0, 0, 0, seaTop);
  sky.addColorStop(0, palette.skyTop);
  sky.addColorStop(1, palette.skyHorizon);
  ctx.fillStyle = sky;
  ctx.fillRect(bleedX, -h * ROLL_BLEED, bleedW, seaTop + 2 + h * ROLL_BLEED);

  // stars — fixed scatter, brightening with night
  if (night > 0.02) {
    for (let i = 0; i < 80; i += 1) {
      const sx = hash(i * 1.7) * w;
      const sy = hash(i * 3.9 + 5) * seaTop * 0.85;
      const tw = 0.55 + 0.45 * Math.sin(time * 1.5 + i); // gentle twinkle
      ctx.fillStyle = `rgba(255,255,255,${night * (i % 4 === 0 ? 0.9 : 0.5) * tw})`;
      const s = i % 5 === 0 ? 2 : 1;
      ctx.fillRect(sx, sy, s, s);
    }
  }

  // --- sun / moon ------------------------------------------------------------
  const sunX = w * 0.68 - curveShift * 0.45 + xPan;
  const sunY = seaTop - h * 0.16;
  const sunR = h * (night > 0.5 ? 0.055 : 0.085);
  ctx.save();
  // soft outer glow / haze halo
  const halo = ctx.createRadialGradient(sunX, sunY, sunR * 0.4, sunX, sunY, sunR * 4);
  halo.addColorStop(0, rgba(palette.sun, night > 0.5 ? 0.5 : 0.8));
  halo.addColorStop(1, rgba(palette.sun, 0));
  ctx.fillStyle = halo;
  ctx.fillRect(sunX - sunR * 4, sunY - sunR * 4, sunR * 8, sunR * 8);
  ctx.fillStyle = palette.sun;
  ctx.globalAlpha = 0.97;
  ctx.beginPath();
  ctx.arc(sunX, sunY, sunR, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // --- distant mountain ranges (far, hazy → nearer, defined) -----------------
  // A big massif on the left tapering to open sea on the right, echoing the
  // title art. Two layers with different haze + parallax give real depth.
  const drawRange = (
    amp: number,
    freq: number,
    seed: number,
    colour: string,
    haze: number,
    parallax: number,
  ): void => {
    const shift = curveShift * parallax + xPan;
    ctx.fillStyle = mix(colour, palette.skyHorizon, haze);
    ctx.beginPath();
    ctx.moveTo(0, seaTop); // mountains stand on the shoreline (seaTop)
    const N = 48;
    for (let i = 0; i <= N; i += 1) {
      const t = i / N;
      const x = t * w + shift;
      // left-weighted envelope: mountains high on the left, sinking to the right
      const envelope = Math.pow(1 - t, 1.3) * 0.8 + 0.2;
      const ridge = (Math.sin(t * freq + seed) * 0.5 + 0.5) * 0.6
        + (Math.sin(t * freq * 2.3 + seed * 1.7) * 0.5 + 0.5) * 0.3
        + hash(Math.floor(t * 24) + seed) * 0.1;
      const y = seaTop - ridge * amp * envelope;
      ctx.lineTo((x % (w + 200)), y);
    }
    ctx.lineTo(w, seaTop);
    ctx.closePath();
    ctx.fill();
  };
  drawRange(h * 0.26, 5.5, 2.0, palette.hillsFar, 0.5, 0.18);
  drawRange(h * 0.19, 8.0, 7.3, palette.hillsFar, 0.24, 0.3);

  // --- sea band --------------------------------------------------------------
  // Keep it reading as water even at sunset: bias toward the sea hue, only a
  // little sky haze at the far shoreline.
  const sea = ctx.createLinearGradient(0, seaTop, 0, horizon);
  sea.addColorStop(0, mix(palette.sea, palette.skyHorizon, 0.4));
  sea.addColorStop(0.25, mix(palette.sea, palette.skyHorizon, 0.12));
  sea.addColorStop(1, palette.sea);
  ctx.fillStyle = sea;
  ctx.fillRect(bleedX, seaTop, bleedW, horizon - seaTop + 2);

  // sun/moon glitter: broken shimmer streaks widening down the sun's reflection
  // path — reads as scattered reflected light rather than a solid column.
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, seaTop, w, horizon - seaTop);
  ctx.clip();
  const rows = 20;
  const rowH = Math.max(1, (horizon - seaTop) / rows);
  for (let i = 0; i < rows; i += 1) {
    const yy = seaTop + i * rowH;
    const spread = sunR * (0.5 + i * 0.28); // path fans out toward the shore
    const flick = 0.3 + 0.7 * Math.abs(Math.sin(time * 2.4 + i * 1.7));
    const baseA = (night > 0.5 ? 0.3 : 0.55) * flick * (1 - i / (rows + 4));
    // 1-3 short dashes scattered across the reflection width
    const dashes = 1 + (i % 3);
    for (let d = 0; d < dashes; d += 1) {
      const off = (hash(i * 3 + d * 7) - 0.5) * spread * 2;
      const dw = spread * (0.18 + hash(i * 5 + d) * 0.4);
      ctx.fillStyle = rgba(palette.sun, baseA);
      ctx.fillRect(sunX + off - dw / 2, yy, dw, Math.max(1, rowH * 0.7));
    }
  }
  ctx.restore();

  // --- coastal cliff-town on the left promontory -----------------------------
  drawCoastTown(ctx, w, h, seaTop, curveShift * 0.32 + xPan, palette, night);

  // thin bright horizon line where sea meets the shore haze
  ctx.fillStyle = rgba(palette.fog, 0.5);
  ctx.fillRect(bleedX, horizon - 1, bleedW, 2);
}

/** Pastel Amalfi town stacked up a headland on the left, windows lit at dusk. */
function drawCoastTown(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  seaTop: number,
  shift: number,
  palette: Palette,
  night: number,
): void {
  const pastels = ['#f4d9b0', '#e8b89a', '#e6a4a0', '#d9c27e', '#efe3c4', '#c98f7a'];
  // Positano-style cascade down the LEFT headland only: houses highest at the
  // back-left, tumbling down to the waterline (seaTop) at the right of the town.
  const baseX = w * 0.012 + shift;
  const townW = w * 0.17;
  const hillTop = seaTop - h * 0.17; // top of the inhabited slope
  const count = 34;
  ctx.save();
  for (let i = 0; i < count; i += 1) {
    const t = hash(i * 2.3 + 1); // 0 = high/left … 1 = low/right (shoreline)
    const r2 = hash(i * 5.1 + 9);
    const tx = baseX + t * townW;
    // base sits on the slope: a straight-ish cascade with a little jitter
    const slopeY = lerp(hillTop, seaTop, Math.pow(t, 0.85)) + (r2 - 0.5) * h * 0.02;
    const bw = w * (0.011 + r2 * 0.017);
    const bh = h * (0.02 + hash(i * 7.7) * 0.04);
    const by = slopeY - bh;
    let colour = pastels[i % pastels.length];
    colour = mix(colour, palette.hillsNear, 0.2 + night * 0.5); // haze + dusk dimming
    ctx.fillStyle = colour;
    ctx.fillRect(tx, by, bw, bh);
    // terracotta roof cap
    ctx.fillStyle = mix('#c26b45', palette.hillsNear, night * 0.55);
    ctx.fillRect(tx - bw * 0.06, by, bw * 1.12, Math.max(1, bh * 0.16));
    // windows — small dots, warmly lit at dusk/night
    const cols = Math.max(1, Math.round(bw / (w * 0.0055)));
    const rows = Math.max(1, Math.round(bh / (h * 0.016)));
    for (let cx = 0; cx < cols; cx += 1) {
      for (let cy = 0; cy < rows; cy += 1) {
        const lit = night > 0.22 && hash(i * 31 + cx * 7 + cy * 3) > 0.45;
        ctx.fillStyle = lit ? rgba('#ffdf9a', 0.95) : rgba('#4a3a44', 0.3 + night * 0.25);
        ctx.fillRect(
          tx + (cx + 0.5) * (bw / cols) - bw * 0.05,
          by + bh * 0.24 + cy * (bh * 0.62 / rows),
          Math.max(1, bw * 0.1),
          Math.max(1, bh * 0.09),
        );
      }
    }
  }
  ctx.restore();
}

interface EntityDraw {
  sx: number; // screen x of the road point the sprite stands on
  sy: number; // screen y (road contact)
  scale: number;
  clip: number; // hill-occlusion y-clip from its segment
  offset: number;
  sprite: string;
  bobY: number;
  fwd: number;
  rivalColour?: string;
  heading?: number;
  car?: Car;
  curve?: number;
  ground?: GroundKind;
  ghostLean?: number;
  ghostOpacity?: number;
  seed: number; // stable per-entity value (its world z) — decorrelates the pickup
  //               glow WITHOUT tying its animation rate to how fast you approach.
}

export interface Scene {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  track: Track;
  player: Player;
  world: World;
  store: SpriteStore;
  time: number;
  wipeout: number;
  boost: number; // 0..1 turbo intensity
  sling?: number; // 0..1 slipstream slingshot intensity
  draft?: number; // 0..1 banked draft charge while tucked in a wake
  /** The replay distance is relative to the bike, never a looping track z. */
  ghost?: { distanceM: number; x: number; lean: number };
  livery?: string;
  wobble?: number; // 0..1 beer intensity — drunken camera sway + double vision
  trip?: number; // 0..1 fly-agaric intensity — full psychedelic colour trip
  palette?: Palette; // time-of-day colours; defaults to bright day
  scenery?: SceneryKit; // per-stage roadside prop kit; resolves scenery slots
  timeOfDay?: TimeOfDay; // which gpt-image horizon backdrops to crossfade
  // ---- camera (main.ts owns the smoothing; see CAM in main) ----
  camYaw?: number; // radians the eye is turned INTO the corner / along the slide
  camRoll?: number; // radians the whole view banks
  camLag?: number; // road-offset units the eye trails the bike by
  smoke?: Smoke[]; // tyre-smoke puffs, drawn under the rider
  enclosure?: number; // 0..1 how deep under a tunnel/bridge the bike is
  terrain?: Terrain; // what the ground does either side of the verge (cliff/sea/drop)
  /** Clear the racing line for the finish portrait, preserving the landscape. */
  hideRider?: boolean;
  /** Which player sprite family to draw: 'hero' (the Vespa, default) or
   *  'caveman' (the prehistoric tour's log car). */
  heroSet?: string;
  /** The prehistoric tour's tunnels are MOUNTAIN CAVES: rock strata walls, a
   *  jagged rocky mouth, and candle flames lining the sides instead of strip
   *  lights. */
  cave?: boolean;
  /** 'low' drops the ground texture passes, sun flare and speed streaks —
   *  the flat Mega Drive fills remain. Flipped by main.ts when a device still
   *  janks at the resolution floor (i.e. Canvas2D is likely software-rastered
   *  and fill cost, not pixel count, is the wall). */
  detail?: 'full' | 'low';
}

/** Frame-wide low-detail switch, set from scene.detail each renderScene. */
let LOW_DETAIL = false;
const SKY_LOOKAHEAD = 48;

// Offscreen frame snapshots reused by the pickup effects (no per-frame alloc).
let effectSnap: HTMLCanvasElement | null = null;
let tripSnap: HTMLCanvasElement | null = null;

export function renderScene(scene: Scene): void {
  const { track, player, world, store } = scene;
  const output = scene.ctx;
  const outputWidth = scene.width;
  const outputHeight = scene.height;
  const wobble = scene.wobble ?? 0;
  const trip = scene.trip ?? 0;
  const effectScale = trip > 0 ? 0.75 : wobble > 0 ? 0.85 : 1;
  let width = Math.round(outputWidth * effectScale);
  let height = Math.round(outputHeight * effectScale);
  let ctx = output;
  if (wobble > 0 || trip > 0) {
    if (!effectSnap) effectSnap = document.createElement('canvas');
    if (effectSnap.width !== width || effectSnap.height !== height) {
      effectSnap.width = width;
      effectSnap.height = height;
    }
    ctx = effectSnap.getContext('2d')!;
    ctx.clearRect(0, 0, width, height);
  }
  LOW_DETAIL = scene.detail === 'low';
  groundArt = store; // ground tiles pull their generated textures from here
  const palette = scene.palette ?? DEFAULT_PALETTE;
  const terrain = scene.terrain ?? DEFAULT_TERRAIN;
  const cave = scene.cave ?? false;
  const camYaw = scene.camYaw ?? 0;
  // The potato tier is by definition a software-raster device, where banking
  // is the single dearest thing in the frame — it rides level.
  const rawRoll = scene.camRoll ?? 0;
  const camRoll = LOW_DETAIL || Math.abs(rawRoll) < ROLL_EPS ? 0 : rawRoll;
  const camLag = scene.camLag ?? 0;

  const baseSegment = findSegment(track, player.z);
  const basePercent = (player.z % ROAD.segmentLength) / ROAD.segmentLength;
  const playerY = lerp(baseSegment.p1.world.y, baseSegment.p2.world.y, basePercent);
  const cameraY = playerY + ROAD.cameraHeight;
  // The eye TRAILS the bike laterally, so a hard steer or a slide swings the bike
  // across the frame instead of pinning it dead-centre like a cardboard cut-out.
  const cameraX = (player.x - camLag) * ROAD.roadWidth;
  // A camera yaw is a pure horizontal pan at every depth (see yawPan in road.ts).
  const xPan = yawPan(camYaw, width);

  // Project the road, accumulating the curve offset (x, dx) like Hang-On.
  let x = 0;
  let dx = -(baseSegment.curve * basePercent);
  let bend = 0;
  let maxY = height;
  const drawn: Segment[] = [];

  for (let n = 0; n < ROAD.drawDistance; n += 1) {
    const seg = track.segments[(baseSegment.index + n) % track.segments.length];
    const looped = seg.index < baseSegment.index;
    const camZ = player.z - (looped ? track.length : 0);
    project(seg.p1, cameraX - x, cameraY, camZ, width, height, ROAD.roadWidth, xPan);
    project(seg.p2, cameraX - x - dx, cameraY, camZ, width, height, ROAD.roadWidth, xPan);
    // Interpolate both ends of a 96 m window. A far-off switchback used to
    // throw the panorama across its full scroll range before the first turn.
    if (n === SKY_LOOKAHEAD) bend = (dx + basePercent * seg.curve) / SKY_LOOKAHEAD;
    x += dx;
    dx += seg.curve;

    seg.clip = maxY;
    if (seg.p1.screen.y <= seg.p2.screen.y) continue; // facing away / degenerate
    if (seg.p2.screen.y >= maxY) continue; // occluded by nearer ground
    drawn.push(seg);
    maxY = seg.p2.screen.y;
  }

  // Off-road rumble + crash impact: shake the whole view (but not the HUD,
  // drawn later). The impact kick is hardest at the moment of the wipeout and
  // dies away as the spin animation plays out.
  const speedPct0 = player.speed / player.maxSpeed;
  const impact = scene.wipeout > 0 ? Math.pow(1 - scene.wipeout, 1.6) : 0;
  const shake = (player.offRoad ? 2 + speedPct0 * 8 : 0) + impact * 16;
  ctx.save();
  if (shake > 0) ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);

  const horizon = clamp(drawn.length ? drawn[drawn.length - 1].p2.screen.y : height * 0.5, height * 0.18, height * MAX_HORIZON);

  // BANK. The whole view rolls about the horizon, so the world tilts as the bike
  // leans — the single cheapest thing that stops a pseudo-3D road reading as a
  // flat scrolling texture. Everything below is drawn with ROLL_BLEED of
  // overscan so the rotated corners never expose bare canvas.
  if (camRoll !== 0) {
    ctx.translate(width / 2, horizon);
    ctx.rotate(camRoll);
    ctx.translate(-width / 2, -horizon);
  }

  // Primary path: the gpt-image horizon backdrops, crossfaded per region and
  // gently scrolled with the curve. The flat panorama IS the far world — no
  // detail planes over it (cardboard-cutout layers fought the 32-bit look).
  // Falls back to the code-drawn seascape only if the backdrop art isn't loaded.
  // The yaw pans the horizon by exactly as much as it pans the road, so the two
  // stay locked together through a corner.
  const horizonShift = width * (bend * 0.032 + player.x * 0.045);
  if (!drawHorizonArt(ctx, width, height, horizon, horizonShift, xPan, store, scene.timeOfDay, palette)) {
    drawBackground(ctx, width, height, horizon, horizonShift, xPan, palette, scene.time);
  }
  // Weather drifts over the painted sky — but not through a tunnel roof.
  drawClouds(ctx, width, horizon, horizonShift, xPan, palette, scene.time, scene.enclosure ?? 0);
  // …and on the prehistoric night leg, something else is up there too.
  drawUfo(ctx, width, horizon, palette, scene.time, scene.enclosure ?? 0, store, cave);

  // Glare over the sky, behind opaque structures and traffic — a
  // flare that washes out the car you are about to hit is a lens effect that has
  // started playing the game for you. Killed under cover, where there is no sun.
  const sunlit = 1 - clamp(scene.enclosure ?? 0, 0, 1);
  if (sunlit > 0.02 && !LOW_DETAIL) {
    drawSunFlare(ctx, width, height, horizon, xPan, horizonShift, palette, scene.boost, sunlit);
    const sky = scene.timeOfDay;
    if (sky && sky.t < 1) drawWeather(ctx, width, height, horizon, width / 2 + xPan, sky.a, world.odometerM, scene.time, sunlit * (1 - sky.t));
    if (sky && sky.t > 0) drawWeather(ctx, width, height, horizon, width / 2 + xPan, sky.b, world.odometerM, scene.time, sunlit * sky.t);
  }

  // Road, far to near so nearer segments overwrite fog on farther ones.
  // Anything at or past a tunnel mouth is drawn THROUGH it — see findAperture.
  const aperture = findAperture(track, baseSegment.index, height);
  const lamps: Lamp[] = [];
  let clipped = false;
  // Ground tiles have dedicated mips. Sprites set their own smoothing below.
  ctx.imageSmoothingEnabled = false;
  // Resolve the frame's ground patterns once — the per-band loop below runs
  // hundreds of times and must never touch the tile cache or allocate.
  const groundTiles = resolveGroundTiles(ctx, palette, terrain);
  const sponsor = !cave ? store.get('sign-sponsors')?.canvas : undefined;
  const boreShade = boreShadeColour(scene.enclosure ?? 0, cave);
  for (let i = drawn.length - 1; i >= 0; i -= 1) {
    const seg = drawn[i];
    const n = (seg.index - baseSegment.index + track.segments.length) % track.segments.length;
    if (aperture) {
      const past = n >= aperture.fromN;
      if (past && !clipped) {
        ctx.save();
        aperture.apply(ctx);
        clipped = true;
      } else if (!past && clipped) {
        ctx.restore(); // back out into the open before drawing the road up to it
        clipped = false;
      }
    }
    renderSegment(ctx, width, height, seg, n / ROAD.drawDistance, palette, lamps, terrain, scene.time, groundTiles, sponsor, cave, boreShade, scene.boost);
  }
  if (clipped) ctx.restore();
  ctx.imageSmoothingEnabled = true;

  // Cap the ceiling. The road pass culls the nearest segments — their tarmac
  // projects off the bottom of the screen, so they are skipped — and their
  // CEILINGS are culled along with them. Those are precisely the ones whose roof
  // sits above the top of the frame, so without this you drive through a hundred
  // metres of hillside with a clear strip of blue sky overhead. Fill from the top
  // of the frame down to the nearest ceiling that DID survive.
  if (baseSegment.overhead?.kind === 'tunnel' && drawn.length) {
    const nearest = drawn[0]; // the road loop pushes near-to-far
    const roofY = upFrom(nearest.p1.screen, ROOF_Y, height);
    if (roofY > -height * ROLL_BLEED) {
      ctx.fillStyle = cave ? '#1f150f' : '#131720';
      ctx.fillRect(-width * ROLL_BLEED, -height * ROLL_BLEED, width * (1 + 2 * ROLL_BLEED), roofY + height * ROLL_BLEED);
    }
  }

  // Keep fittings in the same banked coordinate system as the ceiling.
  // Draw before the traffic and the rider so a light never floats over them.
  const masks = structureMasks(track, baseSegment.index, player.z, width, height, cave);
  drawLamps(ctx, lamps, masks, player.z, track.length, scene.time);

  // Project the headlamp pool onto the road, behind the bike and the
  // other vehicles. Fall off towards the horizon and stay below the roof.
  if ((scene.enclosure ?? 0) > .01) {
    const beam = glowSprite('headlamp', '#ffe6ae', [[0,.34],[.6,.15],[1,0]]);
    if (beam) {
      const span = Math.min(width*.72, height*1.12);
      ctx.globalAlpha = scene.enclosure ?? 0;
      ctx.drawImage(beam, riderScreenX(width, camYaw, camLag)-span/2, height*.51, span, height*.38);
      ctx.globalAlpha = 1;
    }
  }

  // Entities: gather within the drawn window, sort far -> near, draw with clip.
  const entities: EntityDraw[] = [];
  const maxFwd = ROAD.drawDistance * ROAD.segmentLength * 0.92;
  // Project an entity at its EXACT z by interpolating across its home segment,
  // so sprites glide smoothly instead of snapping a whole segment at a time —
  // the old cause of the "flickering / jittering cars". Both p1 and p2 of that
  // segment were projected this frame (it's inside the draw window), so this is
  // never stale. Entities behind the camera (fwd < 0) are dropped outright.
  const pushEntity = (z: number, offset: number, sprite: string, bobY: number): EntityDraw | undefined => {
    const fwd = signedForward(z, player.z, track.length);
    if (fwd < 0 || fwd > maxFwd) return;
    const seg = findSegment(track, z);
    const p1 = seg.p1.screen;
    const p2 = seg.p2.screen;
    const frac = clamp((wrap(z, track.length) - seg.index * ROAD.segmentLength) / ROAD.segmentLength, 0, 1);
    const scale = lerp(p1.scale, p2.scale, frac);
    if (scale <= 0) return;
    // A normal segment shares its upper clip edge with its near end.
    // Only clip on a true crest, leaving space for tyre contact and shadows.
    const clip = seg.clip < p1.y - .01 || p2.y >= p1.y ? seg.clip : height * (1 + ROLL_BLEED);
    const entity = { sx: lerp(p1.x, p2.x, frac), sy: lerp(p1.y, p2.y, frac), scale, clip, offset, sprite, bobY, fwd, seed: z };
    entities.push(entity);
    return entity;
  };

  // Draw the wake on the surface, below hazards and passing vehicles. Preserve
  // Fren's original red helmet and blue jacket in the opening duel.
  if (!scene.hideRider) for (const car of world.traffic) {
    // The road loops. A rival far ahead on a different lap must never
    // reappear on our start line, or ride into the trailing camera.
    if (car.rival) {
      const gap = rivalGapM(car.rival,world.odometerM);
      if (gap < -4 || gap > maxFwd/UNITS_PER_M) continue;
    }
    const e = pushEntity(car.z, lanePosition(car), car.sprite, 0);
    if (!e) continue;
    e.car = car;
    // Follow the local road tangent. Looking towards the screen centre
    // incorrectly showed the whole side of a coach as the camera panned.
    if (e.fwd < 220 * UNITS_PER_M) {
      const probeZ = wrap(car.z + 6 * UNITS_PER_M, track.length);
      const probe = findSegment(track, probeZ);
      const t = (probeZ % ROAD.segmentLength) / ROAD.segmentLength;
      const a = probe.p1.screen, b = probe.p2.screen;
      const frontScale = lerp(a.scale, b.scale, t);
      const lane = e.offset * ROAD.roadWidth * width / 2;
      const steering = (lanePosition(car,6) - e.offset) * ROAD.roadWidth * width * .5;
      const travel = lerp(a.x, b.x, t) - e.sx + (frontScale - e.scale) * lane + steering * frontScale;
      e.heading = trafficAngle(travel, 1 - frontScale / e.scale, width);
      e.curve = probe.curve;
      e.ground = probe.overhead ? 'asphalt' : palette.ground;
      if (!LOW_DETAIL && e.fwd < 95 * UNITS_PER_M && car.sprite.startsWith('car-')) {
        drawTracks(ctx, width, track, player, e, car);
      }
    }
    if (car.rival && car.rival.duel.name !== 'Fren') e.rivalColour = car.rival.duel.colour;
    if (car.speed > 0 && e.fwd > HIT_NOSE && e.fwd < HIT_NOSE + DRAFT_RANGE * 1.6) {
      drawWake(ctx, width, track, player, e, wakeHalfWidth(car), scene.time);
    }
  }
  // Test the absolute race gap before wrapping so a distant replay cannot
  // reappear a lap away. Depth sort and crest clipping are shared with traffic.
  const ghost = scene.ghost;
  if (ghost && !scene.hideRider && ghost.distanceM >= 0 && ghost.distanceM * UNITS_PER_M + RIDER_FWD < maxFwd) {
    const z = wrap(player.z + RIDER_FWD + ghost.distanceM * UNITS_PER_M, track.length);
    const frame = scene.cave ? 'caveman-straight' : 'hero-straight';
    // A replay is allowed to take exactly our line or drive through today's
    // traffic. Dissolve it at close quarters so no solid vehicle is obscured.
    let alpha = ghostVisibility(ghost.distanceM, ghost.x-player.x, scene.cave ? .45 : .22);
    for (const car of world.traffic) {
      const distance = signedForward(z,car.z,track.length) / UNITS_PER_M;
      if (Math.abs(distance) < 10) alpha = Math.min(alpha,
        ghostVisibility(distance, ghost.x-lanePosition(car), spriteWorldWidth(car.sprite)/2+(scene.cave ? .24 : .12)));
    }
    const e = alpha > 0 && pushEntity(z, ghost.x, frame, 0);
    if (e) {
      e.ghostLean = ghost.lean;
      e.ghostOpacity = alpha;
    }
  }

  // Potholes lie IN the road surface, so they go down before any entity: a
  // dark crater decal squashed into the ground plane, clipped like everything
  // else so a hill crest can still hide one until the last moment.
  if (!scene.hideRider) for (const hole of world.hazards) {
    const fwd = signedForward(hole.z, player.z, track.length);
    if (fwd < 0 || fwd > maxFwd) continue;
    const seg = findSegment(track, hole.z);
    const p1 = seg.p1.screen;
    const p2 = seg.p2.screen;
    const frac = clamp((wrap(hole.z, track.length) - seg.index * ROAD.segmentLength) / ROAD.segmentLength, 0, 1);
    const hScale = lerp(p1.scale, p2.scale, frac);
    if (hScale <= 0) continue;
    const hx = lerp(p1.x, p2.x, frac) + hScale * hole.offset * ROAD.roadWidth * (width / 2);
    const hy = lerp(p1.y, p2.y, frac);
    const hw = hScale * spriteWorldWidth('hazard-hole') * ROAD.roadWidth * (width / 2);
    if (hw < 1.5) continue;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, width, Math.max(0, seg.clip));
    ctx.clip();
    const art = store.get('hazard-hole');
    if (art) {
      // The generated top-down crater, squashed into the road's perspective.
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(art.canvas, hx - hw / 2, hy - hw * 0.36, hw, hw * 0.4);
    } else {
      ctx.fillStyle = 'rgba(30,22,16,0.92)';
      ctx.beginPath();
      ctx.ellipse(hx, hy - hw * 0.14, hw * 0.5, hw * 0.16, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(240,225,190,0.5)'; // cracked lip catching the light
      ctx.beginPath();
      ctx.ellipse(hx, hy - hw * 0.2, hw * 0.5, hw * 0.15, 0, Math.PI, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  if (!scene.hideRider) for (const pickup of world.pickups) {
    if (pickup.taken) continue;
    pushEntity(pickup.z, pickup.offset, PICKUP_SPRITE[pickup.kind] ?? 'pickup-petrol', Math.sin(pickup.bob * 3) * 0.05);
  }
  // Gate / finish arches — centred over the road so the rider drives through them.
  // The crew stands outside the racing line, clear of through traffic.
  if (!scene.hideRider) for (const m of world.markers) pushEntity(m.z, m.sprite.startsWith('finish-line-') ? 2.04 : 0, m.sprite, 0);
  // Static scenery, gathered from the WHOLE iterated window (not just the
  // road-drawn set) so trees/houses don't flicker as their segment flips in and
  // out of the road-polygon culling near hill crests. Each sits at its segment
  // start (frac 0 → p1); hill occlusion is still handled by each segment's clip.
  for (let n = 0; n < ROAD.drawDistance; n += 1) {
    const seg = track.segments[(baseSegment.index + n) % track.segments.length];
    if (!seg.scenery.length) continue;
    const p1 = seg.p1.screen;
    if (p1.scale <= 0 || seg.p1.screen.y <= seg.p2.screen.y) continue; // behind/degenerate
    const fwd = (n-basePercent) * ROAD.segmentLength;
    if (fwd <= 0 || fwd >= 390 * UNITS_PER_M) continue;
    // Reserve sight lines for the columns, the crew and both sides of the
    // timing arch. A trunk right next to a post can mask it almost entirely.
    if (sceneryBlocked(seg, world.markers, track.length)) continue;
    for (const item of seg.scenery) {
      const sprite = resolveScenerySprite(item.name, scene.scenery, seg.index + (item.offset > 0 ? 0.5 : 0));
      if (!sprite) continue;
      const side = item.offset < 0 ? terrain.left : terrain.right;
      const offset = sceneryOffset(sprite, item.offset, side);
      entities.push({ sx: p1.x, sy: p1.y, scale: p1.scale, clip: seg.clip, offset, sprite, bobY: 0, fwd, seed: seg.index * ROAD.segmentLength });
    }
  }
  entities.sort((a, b) => b.fwd - a.fwd);
  let depth = pushMasks(ctx, masks);
  for (const e of entities) {
    depth = popMasks(ctx, masks, depth, e.fwd);
    drawEntity(ctx, width, height, store, e, scene.time);
  }
  popMasks(ctx, masks, depth, -Infinity);
  // drawEntity no longer save/restores unconditionally, so the last sprite's
  // smoothing choice must not leak into the smoke/rider pass.
  ctx.imageSmoothingEnabled = true;

  // Rider. Held at a fixed screen HEIGHT (RIDER_SCREEN_FRAC is shared with
  // road.ts's RIDER_FWD, so collision happens exactly where the bike is drawn),
  // but free to swing ACROSS the frame: it sits wherever its true road position
  // projects to under the trailing camera. Sized by height so the lean frames
  // never jump scale between poses.
  const speedPct = player.speed / player.maxSpeed;
  const size = riderSize(width, height);
  const riderX = riderScreenX(width, camYaw, camLag);
  const riderY = height * RIDER_SCREEN_FRAC;

  // Tyre smoke pours out from behind the bike, so it goes down before the rider.
  if (scene.smoke) drawSmoke(ctx, scene.smoke);

  if (!scene.hideRider) {
    // Turbo exhaust flame — under the rider so it licks out from the rear wheel.
    if (scene.boost > 0 && scene.wipeout === 0) {
      drawBoostFlame(ctx, riderX, riderY, size, scene.time, scene.boost);
    }
    if (scene.draft && scene.wipeout === 0) {
      drawDraftGauge(ctx, riderX, riderY, size, cave, player.lean, scene.draft, scene.time, width / height);
    }
    drawRider(ctx, store, {
      x: riderX,
      y: riderY,
      size,
      lean: player.lean,
      hair: player.hair,
      yaw: player.yaw,
      bob: Math.sin(scene.time * 26) * speedPct * (cave ? .65 : 1.15),
      wipeout: scene.wipeout,
      spin: player.z * 0.03,
      travelM: world.odometerM,
      speedMps: player.speed / UNITS_PER_M,
      speed: speedPct,
      time: scene.time,
      set: scene.heroSet,
      livery: scene.livery,
    });

    // Speed rush: streaks raked out of the vanishing point. Always in turbo or a
    // slingshot, and building as a draft charges so the wake FEELS like something.
    const streak = Math.max(speedPct, scene.boost, scene.sling ?? 0, (scene.draft ?? 0) * 0.8);
    if (streak > 0.5 && scene.wipeout === 0 && !LOW_DETAIL) {
      drawSpeedStreaks(ctx, width, height, width / 2 + xPan, horizon, streak, world.odometerM, scene.boost, scene.sling ?? 0);
    }
  }

  ctx.restore(); // end bank + off-road shake transform

  // Under cover: the light goes. Drawn over the finished scene rather than by
  // tinting every palette lookup — one multiply beats threading a light level
  // through the road, the scenery, the traffic and the rider. A cool cast, not
  // just a dimmer. The beam on the road stays behind the traffic.
  const enclosure = scene.enclosure ?? 0;
  if (enclosure > 0.01) {
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    // Eased back deliberately. The tunnel SEGMENTS already carry their own gloom
    // (so the bore looks dark from outside), and this rides on top of that — the
    // two multiplying at full strength took the interior to near-black, which is
    // atmospheric for about a second and unplayable thereafter. Concrete goes
    // COOL under a hillside; candle-lit cave rock goes WARM.
    ctx.fillStyle = cave ? `rgba(150,118,86,${enclosure * 0.42})` : `rgba(96,112,140,${enclosure * 0.42})`;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }

  // Transform one finished blit, not every road polygon, sprite and text path.
  if (wobble > 0) {
    const t = scene.time;
    output.save();
    output.translate(outputWidth / 2, outputHeight / 2);
    output.rotate((Math.sin(t * 1.8) * 0.028 + Math.sin(t * 0.9 + 1.3) * 0.014) * wobble);
    const overscan = 1 + 0.14 * wobble;
    const breathe = overscan * (1 + Math.sin(t * 1.3) * 0.02 * wobble);
    output.scale(breathe, overscan * (1 + Math.cos(t * 1.7) * 0.02 * wobble));
    output.translate(
      -outputWidth / 2 + Math.sin(t * 2.2) * outputWidth * 0.02 * wobble,
      -outputHeight / 2 + Math.cos(t * 1.5) * outputHeight * 0.014 * wobble,
    );
    output.drawImage(ctx.canvas, 0, 0, outputWidth, outputHeight);
    output.restore();
    ctx = output;
    width = outputWidth;
    height = outputHeight;
  } else if (trip > 0) {
    ctx = output;
    width = outputWidth;
    height = outputHeight;
  }

  // Beer double vision: ghost the finished scene back over itself, drifting on
  // its own slow sinusoid, then wash it with a gently cycling colour.
  if (wobble > 0) {
    const t = scene.time;
    ctx.save();
    ctx.globalAlpha = 0.22 * wobble;
    ctx.drawImage(effectSnap!, 0, 0, effectSnap!.width, effectSnap!.height, Math.sin(t * 2.6) * width * 0.016 * wobble, Math.cos(t * 1.9) * height * 0.008 * wobble, width, height);
    ctx.globalAlpha = 0.12 * wobble;
    ctx.fillStyle = `hsl(${(t * 40) % 360}, 80%, 55%)`;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }

  // Fly-agaric trip: the world gently MELTS. The frame is redrawn in vertical
  // slivers, each stretching downward and swaying on its own drifting phase so
  // the scene runs like warm wax (tops stay anchored — the sky holds while the
  // road drips). A dreamy echo doubles the edges, then multi-coloured bands
  // slide across the melt so every part of the scene cycles through a different
  // colour. HUD still drawn clean above. (Blend modes + strip blits, not
  // ctx.filter — Safari didn't support canvas filters.)
  if (trip > 0) {
    const t = scene.time;
    let source = wobble > 0 ? null : effectSnap!;
    if (!source) {
      if (!tripSnap) tripSnap = document.createElement('canvas');
      if (tripSnap.width !== ctx.canvas.width || tripSnap.height !== ctx.canvas.height) {
        tripSnap.width = ctx.canvas.width;
        tripSnap.height = ctx.canvas.height;
      }
      tripSnap.getContext('2d')!.drawImage(ctx.canvas, 0, 0);
      source = tripSnap;
    }
    ctx.save();
    // melt: two beat frequencies per sliver keep the drip organic, not
    // metronomic; the phases change slowly across neighbouring slivers so the
    // surface reads as liquid rather than torn strips
    const cols = 40;
    const phaseStep = 80 / cols;
    const sourceCw = Math.ceil(source.width / cols);
    const cw = Math.ceil(width / cols);
    const overlap = 4;
    for (let i = 0; i < cols; i += 1) {
      const x = i * cw;
      const phase = i * phaseStep;
      const sway = (Math.sin(t * 1.6 + phase * 0.21) + Math.sin(t * 0.9 + phase * 0.09) * 0.6) * width * 0.006 * trip;
      const sag = (Math.sin(t * 1.1 + phase * 0.16) + 1.4) * height * 0.028 * trip;
      ctx.drawImage(source, i * sourceCw, 0, Math.min(sourceCw, source.width - i * sourceCw), source.height, x + sway - overlap / 2, 0, cw + overlap, height + sag);
    }
    // dreamy echo orbiting the frame — double vision without the beer hangover
    ctx.globalAlpha = 0.2 * trip;
    ctx.drawImage(source, 0, 0, source.width, source.height, Math.sin(t * 1.3) * width * 0.012, Math.cos(t * 1.7) * height * 0.009, width, height);
    // multi-coloured: rainbow bands slide diagonally across the melt
    ctx.globalAlpha = 0.28 * trip;
    const bands = ctx.createLinearGradient(0, 0, width, height * 0.8);
    for (let i = 0; i <= 8; i += 1) {
      bands.addColorStop(i / 8, `hsl(${(i * 90 + t * 110) % 360}, 100%, 55%)`);
    }
    ctx.fillStyle = bands;
    ctx.fillRect(0, 0, width, height);
    // breathing rainbow rings rippling out from the horizon
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 4; i += 1) {
      const p = (t * 0.55 + i / 4) % 1;
      ctx.globalAlpha = 0.16 * trip * (1 - p);
      ctx.strokeStyle = `hsl(${(t * 200 + i * 90) % 360}, 100%, 65%)`;
      ctx.lineWidth = 6 + p * 26;
      ctx.beginPath();
      ctx.arc(width / 2, height * 0.55, p * width * 0.6 + 10, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Turbo warm-speed vignette (drawn un-shaken, over the scene, under the HUD).
  if (scene.boost > 0) {
    drawVignette(ctx, 'turbo', width, height, height * 0.62, height * 0.18, width * 0.72, 'rgba(255,150,70,0)', 'rgb(255,95,45)', scene.boost * 0.3);
  }

  // Slingshot vignette: a cool rush of air, distinct from the warm rose turbo.
  const sling = scene.sling ?? 0;
  if (sling > 0) {
    drawVignette(ctx, 'sling', width, height, height * 0.62, height * 0.2, width * 0.72, 'rgba(120,200,255,0)', 'rgb(90,170,255)', sling * 0.22);
  }

  // Crash impact vignette: a red pulse that fades with the spin-out.
  if (impact > 0) {
    drawVignette(ctx, 'crash', width, height, height * 0.55, height * 0.2, width * 0.75, 'rgba(255,40,60,0)', 'rgb(255,30,50)', impact * 0.42);
  }
}

/**
 * Flickering nitro cone behind the rear wheel during a rose boost — three
 * additive layers (orange shell, amber body, near-white core) whose length and
 * width jitter at different rates so it reads as fire, not a static decal.
 */
function drawBoostFlame(ctx: CanvasRenderingContext2D, cx: number, baseY: number, size: number, time: number, boost: number): void {
  const flick = 0.8 + 0.2 * Math.sin(time * 47) + 0.1 * Math.sin(time * 89 + 1.7);
  const len = size * (0.45 + 0.45 * boost) * flick;
  const w = size * 0.2 * (0.85 + 0.25 * Math.sin(time * 61));
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const layers: [number, number, string][] = [
    [1, 1, 'rgba(255,90,30,0.5)'],
    [0.62, 0.7, 'rgba(255,170,50,0.65)'],
    [0.34, 0.45, 'rgba(255,240,180,0.85)'],
  ];
  for (const [lw, ll, color] of layers) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(cx - w * lw, baseY - size * 0.03);
    ctx.quadraticCurveTo(cx, baseY + len * ll, cx + w * lw, baseY - size * 0.03);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

// ---- tunnels and overpasses -------------------------------------------------
// Everything else in the scenery kit stands BESIDE the road. Nothing crosses it,
// and a road you never pass under reads as flat however densely you decorate its
// verges — you get no sense of a ceiling, so you get no sense of a world.
//
// Sizes are in the same units as the road, so projection scales them for free:
// x in road half-widths, y in world units above the tarmac.

/** Walls stand just outside the verge. */
const WALL_X = 1.34;
/** Roof height above the road. The camera eye is at 1150, so this clears it. */
const ROOF_Y = 1750;
/** How thick a bridge deck looks head-on. */
const DECK_THICK = 480;
/** Ceiling lamps every this many segments — the strobe IS the speed cue. */
const LAMP_SPACING = 4;

/** Screen y of a point `worldUp` above the road at a projected road point. */
function upFrom(p: { y: number; scale: number }, worldUp: number, canvasHeight: number): number {
  return p.y - p.scale * worldUp * (canvasHeight / 2);
}

/**
 * The one thing a tunnel MUST do: everything past the mouth is visible only
 * THROUGH the mouth.
 *
 * Without this the bore leaks. A villa standing beside the road a hundred metres
 * inside the tunnel sits far outside the walls in world space — but it is also
 * further away, so it projects to a SMALLER screen offset than the mouth does,
 * and it lands inside the aperture. You end up looking down a tunnel at trees and
 * grass and coastline, lit by a sun that cannot possibly reach them. Filling
 * around the walls does not fix it, because the leak is in front of the walls in
 * screen space, not behind them.
 *
 * So the aperture becomes a clip. Everything at or beyond it is drawn through the
 * hole, which is exactly the constraint the real geometry imposes.
 */
interface Aperture {
  /**
   * The FIRST camera-relative offset that must be drawn through the hole. The
   * mouth plane itself is NOT clipped — it is the thing the hole is cut in, and
   * clipping the entrance segment to its own aperture erases the hillside around
   * it, leaving a tunnel that appears to float in mid-air with no portal at all.
   */
  fromN: number;
  /** The mouth, as a screen-space path. */
  apply: (ctx: CanvasRenderingContext2D) => void;
}

function findAperture(track: Track, baseIndex: number, height: number): Aperture | null {
  const segments = track.segments;
  const here = segments[baseIndex].overhead;

  // Inside a tunnel already: the thing to look through is the far END, and the
  // same leak applies in reverse — the world beyond the exit would otherwise be
  // painted straight over the walls you are still between.
  if (here?.kind === 'tunnel' && baseIndex <= here.end) {
    if (here.end - baseIndex >= ROAD.drawDistance) return null;
    const exit = segments[here.end % segments.length];
    return apertureAt(exit.p2.screen, height, here.end - baseIndex + 1);
  }

  // Otherwise, the nearest tunnel mouth ahead of us inside the draw window.
  for (let n = 0; n < ROAD.drawDistance; n += 1) {
    const seg = segments[(baseIndex + n) % segments.length];
    const overhead = seg.overhead;
    if (overhead?.kind !== 'tunnel') continue;
    if (seg.index !== overhead.start) continue; // only the mouth, not mid-bore
    return apertureAt(seg.p1.screen, height, n + 1);
  }
  return null;
}

function apertureAt(
  face: { x: number; y: number; w: number; scale: number },
  height: number,
  fromN: number,
): Aperture | null {
  if (face.w <= 0 || face.scale <= 0) return null;
  const l = face.x - face.w * WALL_X;
  const r = face.x + face.w * WALL_X;
  const roof = upFrom(face, ROOF_Y, height);
  const floor = face.y;
  return {
    fromN,
    apply: (ctx: CanvasRenderingContext2D): void => {
      ctx.beginPath();
      ctx.moveTo(l, floor);
      ctx.lineTo(l, roof);
      ctx.lineTo(r, roof);
      ctx.lineTo(r, floor);
      ctx.closePath();
      ctx.clip();
    },
  };
}

/**
 * The tunnel bore for one segment: two walls and a ceiling, drawn straight after
 * that segment's tarmac so it paints over the sky.
 *
 * This works ONLY because segments are drawn far-to-near. The mouth (below) is
 * painted during the ENTRANCE segment's turn, by which point every segment deeper
 * in has already gone down — so the facade can be laid over the lot with a hole
 * punched through it, and the interior shows through the hole rather than being
 * buried under the hillside.
 */
/**
 * One horizontal course of a receding tunnel wall, between height fractions
 * t0..t1 (0 = ceiling, 1 = road). The vertical edges stay put; only the band's
 * top and bottom slide down each edge, so a stack of these paints a tiled wall
 * in true perspective for free.
 */
function wallBand(
  ctx: CanvasRenderingContext2D,
  xNear: number,
  xFar: number,
  roofN: number,
  floorN: number,
  roofF: number,
  floorF: number,
  t0: number,
  t1: number,
  color: string,
): void {
  polygon(
    ctx,
    xNear, lerp(roofN, floorN, t0),
    xFar, lerp(roofF, floorF, t0),
    xFar, lerp(roofF, floorF, t1),
    xNear, lerp(roofN, floorN, t1),
    color,
  );
}

function drawBore(
  ctx: CanvasRenderingContext2D,
  h: number,
  seg: Segment,
  overhead: NonNullable<Segment['overhead']>,
  fog: number,
  palette: Palette,
  cave = false,
): void {
  const p1 = seg.p1.screen;
  const p2 = seg.p2.screen;
  if (p1.w <= 0 || p2.w <= 0) return;

  const l1 = p1.x - p1.w * WALL_X;
  const r1 = p1.x + p1.w * WALL_X;
  const l2 = p2.x - p2.w * WALL_X;
  const r2 = p2.x + p2.w * WALL_X;
  const roof1 = upFrom(p1, ROOF_Y, h);
  const roof2 = upFrom(p2, ROOF_Y, h);
  const tunnel = overhead.kind === 'tunnel';
  const haze = (1 - fog) * 0.8;

  // A road-tunnel wall reads in COURSES, not one flat grey: a shadow line under
  // the ceiling, a grey upper wall, a lit ceramic dado, an amber service stripe,
  // and a dark skirting kerb at the road. Each is hazed toward the region fog
  // with depth so the bore recedes into its own gloom. This is what lifts the
  // interior from "flat concrete box" to something with 32-bit surface.
  //
  // A CAVE (the prehistoric tour) wears the same course machinery as rock STRATA:
  // dark earth in the roof shadow, banded sandstone down the wall, a candle
  // ledge, and a warm candle-lit lower band the flames actually sit in.
  if (tunnel) {
    const courses: Array<[number, number, string]> = cave
      ? [
        [0.0, 0.12, mix('#170e08', palette.fog, haze)],
        [0.12, 0.34, mix('#4a3626', palette.fog, haze)],
        [0.34, 0.5, mix('#5d4430', palette.fog, haze)],
        [0.5, 0.55, mix('#7d5a3a', palette.fog, haze)], // the candle ledge
        [0.55, 0.9, mix('#8a6544', palette.fog, haze)], // candle-warmed lower wall
        [0.9, 1.0, mix('#1d1410', palette.fog, haze)],
      ]
      : [
        [0.0, 0.1, mix('#191c22', palette.fog, haze)],
        [0.1, 0.52, mix('#39404a', palette.fog, haze)],
        [0.52, 0.56, mix('#5a626e', palette.fog, haze)],
        [0.56, 0.62, mix('#c98a2e', palette.fog, haze)], // sodium-amber safety band
        [0.62, 0.92, mix('#9aa2ae', palette.fog, haze)], // lit ceramic tiling
        [0.92, 1.0, mix('#141117', palette.fog, haze)],
      ];
    for (const [xn, xf] of [[l1, l2], [r1, r2]] as const) {
      for (const [t0, t1, color] of courses) {
        wallBand(ctx, xn, xf, roof1, p1.y, roof2, p2.y, t0, t1, color);
      }
    }
  }

  // A bridge's FAR face gets its own piers (the portal draws the near pair) —
  // legs at one end only left the deck floating when seen from an angle.
  if (!tunnel && seg.index === overhead.end) drawBridgeLegs(ctx, p2, roof2, palette);

  // Ceiling: dark, with a slightly lifted rib down the centre where the strip
  // lights hang — gives the roof a spine to read the speed against. The cave's
  // roof is warm earth rather than concrete.
  const roof = mix(cave ? '#241812' : '#20242b', palette.fog, haze);
  polygon(ctx, l1, roof1, r1, roof1, r2, roof2, l2, roof2, roof);
  if (tunnel) {
    const rib = mix(cave ? '#33241a' : '#2b303c', palette.fog, haze);
    const c1 = (l1 + r1) / 2;
    const c2 = (l2 + r2) / 2;
    const rw1 = (r1 - l1) * 0.16;
    const rw2 = (r2 - l2) * 0.16;
    polygon(ctx, c1 - rw1, roof1, c1 + rw1, roof1, c2 + rw2, roof2, c2 - rw2, roof2, rib);
  }
}

/**
 * Strip lights on the ceiling. A tunnel's whole job, visually, is to turn your
 * speed into something you can COUNT — outside there is scenery for that, in here
 * there is nothing else at all.
 *
 * Drawn AFTER the gloom and additively, because they are the light source. Painted
 * under the shading (as they first were) they get dimmed along with the concrete
 * they are supposed to be lighting, and the tunnel goes from dark to pitch black
 * with nothing left to read your speed against.
 */
interface Lamp {
  x: number;
  y: number;
  w: number;
  h: number;
  tunnel: boolean;
  /** 'strip' = the road tunnels' ceiling lights; 'candle' = the cave's
   *  wall-mounted flames. */
  kind: 'strip' | 'candle';
  /** Stable per-flame phase so every candle flickers to its own beat. */
  seed: number;
  z: number;
}

function collectLamp(lamps: Lamp[], w: number, h: number, seg: Segment, tunnel: boolean): void {
  if (seg.index % LAMP_SPACING !== 0 || seg.index === seg.overhead?.start) return;
  const p = seg.p1.screen;
  if (p.w <= 0) return;
  lamps.push({
    x: p.x,
    y: upFrom(p, ROOF_Y, h),
    // CAPPED. Sized purely off the projected road width, the nearest lamps come
    // out hundreds of pixels across — and their glow, scaled from that, blows the
    // whole corner of the frame into one white hotspot. A light fitting is a light
    // fitting; it does not grow to the size of a house because you are close to it.
    w: clamp(p.w * 0.09, 2, w * 0.05),
    h: Math.max(1, Math.min(p.w * 0.02, h * 0.012)),
    tunnel,
    kind: 'strip',
    seed: seg.index,
    z: seg.index * ROAD.segmentLength,
  });
}

/** Candles line BOTH walls of a cave, denser than the strip lights (a cave lit
 *  every fourth segment reads as abandoned, not cosy), standing on the ledge
 *  course the bore paints at ~52% of the wall height. */
function collectCandles(lamps: Lamp[], w: number, h: number, seg: Segment): void {
  if (seg.index % 3 !== 0) return;
  const p = seg.p1.screen;
  if (p.w <= 0) return;
  const roofY = upFrom(p, ROOF_Y, h);
  const ledgeY = roofY + (p.y - roofY) * 0.52;
  for (const side of [-1, 1] as const) {
    lamps.push({
      x: p.x + side * p.w * (WALL_X * 0.96),
      y: ledgeY,
      w: clamp(p.w * 0.05, 1.5, w * 0.018),
      h: 0,
      tunnel: true,
      kind: 'candle',
      seed: seg.index * 7.3 + side * 1.7,
      z: seg.index * ROAD.segmentLength,
    });
  }
}

/** Fittings are collected far to near, in road order. */
function drawLamps(ctx: CanvasRenderingContext2D, lamps: readonly Lamp[], masks: StructureMask[],
                   playerZ: number, length: number, time: number): void {
  if (!lamps.length) return;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const glow = glowSprite('lampglow', '#ffde96', [[0, 1], [1, 0]]);
  const candleGlow = glowSprite('candleglow', '#ffb45a', [[0, 1], [1, 0]]);
  let depth = pushMasks(ctx, masks);
  for (const lamp of lamps) {
    depth = popMasks(ctx, masks, depth, signedForward(lamp.z, playerZ, length));
    if (lamp.kind === 'candle') {
      // A candle is a live flame: it breathes on its own beat, throws a warm
      // pool onto the rock, and reads as wax + wick + teardrop even small.
      const flicker = 0.72 + 0.28 * Math.sin(time * 11 + lamp.seed * 5.1) * Math.cos(time * 4.7 + lamp.seed);
      const s = lamp.w;
      if (candleGlow) {
        const reach = s * 5 * flicker;
        ctx.globalAlpha = 0.42 * flicker;
        ctx.drawImage(candleGlow, lamp.x - reach, lamp.y - s * 1.5 - reach, reach * 2, reach * 2);
        ctx.globalAlpha = 1;
      }
      ctx.fillStyle = 'rgba(232,220,194,0.9)'; // wax stub on the ledge
      ctx.fillRect(lamp.x - s * 0.45, lamp.y - s * 0.9, s * 0.9, s * 0.9);
      ctx.fillStyle = `rgba(255,157,60,${0.9 * flicker})`; // flame body
      ctx.fillRect(lamp.x - s * 0.32, lamp.y - s * 2.1, s * 0.64, s * 1.25);
      ctx.fillStyle = `rgba(255,242,192,${flicker})`; // hot core
      ctx.fillRect(lamp.x - s * 0.16, lamp.y - s * 1.85, s * 0.32, s * 0.8);
      continue;
    }
    const reach = lamp.w * 1.6;
    if (glow) {
      ctx.globalAlpha = lamp.tunnel ? 0.34 : 0.2;
      ctx.drawImage(glow, lamp.x - reach, lamp.y - reach, reach * 2, reach * 2);
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = `rgba(255,244,214,${lamp.tunnel ? 0.95 : 0.55})`;
    ctx.fillRect(lamp.x - lamp.w / 2, lamp.y - lamp.h / 2, lamp.w, lamp.h);
  }
  popMasks(ctx, masks, depth, -Infinity);
  ctx.restore();
}

/**
 * A pair of concrete piers holding a bridge deck up: drawn from just above the
 * deck underside (the overlap kills any rounding seam) down into a footing at
 * the ground line. Called for BOTH faces of an overpass — a deck with legs
 * only at its near face reads as a floating slab from any offset vantage.
 */
function drawBridgeLegs(
  ctx: CanvasRenderingContext2D,
  p: { x: number; y: number; w: number },
  roof: number,
  palette: Palette,
): void {
  const drop = p.y - roof;
  if (p.w <= 0 || drop <= 0) return;
  const legW = Math.max(3, p.w * 0.14);
  const inset = p.w * 0.06;
  const c = mix('#3f454d', palette.fog, 0.2);
  const tile = groundPattern(ctx, 'rock', c);
  const pier = tile?.levels[0] ?? null;
  for (const x of [p.x - p.w * WALL_X + inset, p.x + p.w * WALL_X - inset - legW]) {
    ctx.fillStyle = c;
    ctx.fillRect(x, roof - 2, legW, drop + 2);
    // footing block where the pier meets the ground
    const footH = Math.max(2, legW * 0.4);
    const footPad = Math.max(1, legW * 0.18);
    ctx.fillRect(x - footPad, p.y - footH, legW + footPad * 2, footH);
    // concrete grain, then the lit edge over it
    if (pier) {
      const s = Math.max(0.5, p.w / 110);
      pier.pat.setTransform(new DOMMatrix([s, 0, 0, s, x, roof]));
      ctx.globalAlpha = 0.4;
      ctx.fillStyle = pier.pat;
      ctx.fillRect(x, roof - 2, legW, drop + 2);
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    ctx.fillRect(x, roof - 2, Math.max(1, legW * 0.2), drop + 2);
  }
}

function portalHole(l: number, r: number, floor: number, roof: number, index: number, cave: boolean): Path2D {
  const mouthW = r-l;
  const openH = floor-roof;
  const hole = new Path2D();
  if (cave) {
    const jag = (i: number): number => hash(index * 3.1 + i * 17.7) * mouthW * 0.055;
    hole.moveTo(l, floor);
    hole.lineTo(l + jag(1), floor - openH * 0.3);
    hole.lineTo(l + jag(2) * 0.4, floor - openH * 0.55);
    hole.lineTo(l + jag(3), floor - openH * 0.8);
    hole.lineTo(l + mouthW * 0.22, roof + jag(4)); // arch shoulder
    hole.lineTo(l + mouthW * 0.38, roof + jag(5) * 0.5);
    hole.lineTo(l + mouthW * 0.55, roof + jag(6));
    hole.lineTo(l + mouthW * 0.78, roof + jag(7) * 0.7);
    hole.lineTo(r - jag(8), floor - openH * 0.78);
    hole.lineTo(r - jag(9) * 0.4, floor - openH * 0.5);
    hole.lineTo(r - jag(10), floor - openH * 0.26);
    hole.lineTo(r, floor);
    hole.closePath();
  } else {
    hole.moveTo(l, floor);
    hole.lineTo(l, roof);
    hole.lineTo(r, roof);
    hole.lineTo(r, floor);
    hole.closePath();
  }
  return hole;
}

// Each nearer solid constrains the image of every sprite beyond it. Clip once
// per face for each far-to-near pass, then release as we pass that depth. Two
// adjacent bridges and a cave entrance can all be in the same draw window.
interface StructureMask {
  fwd: number;
  path: Path2D;
}

function pushMasks(ctx: CanvasRenderingContext2D, masks: StructureMask[]): number {
  for (const mask of masks) {
    ctx.save();
    ctx.clip(mask.path, 'evenodd');
  }
  return masks.length;
}

function popMasks(ctx: CanvasRenderingContext2D, masks: StructureMask[], depth: number, fwd: number): number {
  while (depth > 0 && fwd < masks[depth-1].fwd) {
    ctx.restore();
    depth--;
  }
  return depth;
}

function structureMasks(track: Track, base: number, z: number, width: number, height: number, cave: boolean): StructureMask[] {
  const result: StructureMask[] = [];
  // Negative masks retain the sky and the land on either side of a bridge.
  const outside = () => {
    const path = new Path2D();
    path.rect(-width, -height, 3*width, 3*height);
    return path;
  };
  for (const span of track.overheads) {
    for (const entrance of [true, false]) {
      const index = entrance ? span.start : span.end;
      if ((index - base + track.segments.length) % track.segments.length >= ROAD.drawDistance) continue;
      const seg = track.segments[index];
      const p = entrance ? seg.p1.screen : seg.p2.screen;
      const fwd = signedForward((index + (entrance ? 0 : 1))*ROAD.segmentLength, z, track.length);
      if (fwd <= 0 || p.w <= 0) continue;
      const l = p.x - p.w*WALL_X, r = p.x + p.w*WALL_X;
      const roof = upFrom(p, ROOF_Y, height);
      if (span.kind === 'tunnel') {
        result.push({fwd, path: portalHole(l, r, p.y, roof, index, cave && entrance)});
        continue;
      }
      // Trace the underside to the far pair of piers as well as the fascia.
      const path = outside();
      const legW = Math.max(3, p.w*.14);
      const inset = p.w*.06;
      path.rect(l+inset, roof, legW, p.y-roof);
      path.rect(r-inset-legW, roof, legW, p.y-roof);
      if (entrance) {
        const deck = upFrom(p, ROOF_Y + DECK_THICK, height);
        path.rect(l, deck, r-l, roof-deck);
      }
      result.push({fwd, path});
      if (entrance && (span.end-base+track.segments.length)%track.segments.length < ROAD.drawDistance) {
        const far = track.segments[span.end].p2.screen;
        const y = upFrom(far, ROOF_Y, height);
        const underside = outside();
        underside.moveTo(l, roof);
        underside.lineTo(r, roof);
        underside.lineTo(far.x+far.w*WALL_X, y);
        underside.lineTo(far.x-far.w*WALL_X, y);
        underside.closePath();
        result.push({fwd, path: underside});
      }
    }
  }
  return result.sort((a,b) => a.fwd-b.fwd);
}

/**
 * The mouth. A rock face across the whole frame with the bore's cross-section cut
 * out of it, so you drive INTO something rather than at a floating ceiling.
 *
 * The hole is a genuine hole — an even-odd fill, not a dark rectangle with a
 * lighter one on top — because the tunnel interior is already on the canvas
 * underneath and has to survive.
 */
function drawPortal(
  ctx: CanvasRenderingContext2D,
  h: number,
  seg: Segment,
  overhead: NonNullable<Segment['overhead']>,
  palette: Palette,
  terrain: Terrain,
  sponsor: HTMLCanvasElement | undefined,
  cave = false,
): void {
  const p = seg.p1.screen;
  if (p.w <= 0 || p.scale <= 0) return;
  const l = p.x - p.w * WALL_X;
  const r = p.x + p.w * WALL_X;
  const roof = upFrom(p, ROOF_Y, h);
  const deck = upFrom(p, ROOF_Y + DECK_THICK, h);
  const face = mix(cave ? terrain.cliffDark : '#4a5058', palette.fog, 0.25);

  function fascia(midY: number, thickness: number): void {
    if (!sponsor || thickness < 3 || midY + thickness < -h * ROLL_BLEED) return;
    const size = Math.min(thickness * .8,(r-l)/14);
    const span = Math.min(r-l,size * 16);
    ctx.drawImage(sponsor, p.x-span/2, midY-size/2, span, size);
  }

  if (overhead.kind === 'overpass') {
    // A bridge, not a hillside: the deck's front face on two proper piers. You
    // can still see the sky and the land either side of it, which is the whole
    // difference between passing under a bridge and entering a tunnel.
    drawBridgeLegs(ctx, p, roof, palette);
    polygon(ctx, l, roof, r, roof, r, deck, l, deck, face);
    // Concrete texture over the face — the flat grey slab read as unfinished
    // next to the textured world.
    const deckTile = groundPattern(ctx, 'rock', face)?.levels[0] ?? null;
    if (deckTile) {
      const s = Math.max(0.75, p.w / 90);
      deckTile.pat.setTransform(new DOMMatrix([s, 0, 0, s, l, deck]));
      ctx.globalAlpha = 0.55;
      ctx.fillStyle = deckTile.pat;
      ctx.fillRect(l, deck, r - l, roof - deck);
      ctx.globalAlpha = 1;
    }
    // Expansion joints — the vertical shadow lines that make a deck read as
    // cast concrete sections rather than one extruded band.
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    const jointStep = Math.max(24, p.w * 0.55);
    for (let jx = l + jointStep; jx < r - 4; jx += jointStep) {
      ctx.fillRect(jx, deck, Math.max(1, p.w * 0.008), roof - deck);
    }
    // Sun-caught top lip and a shadowed soffit, so the deck reads as a solid slab
    // with thickness rather than a flat grey band.
    const lip = Math.max(1, (roof - deck) * 0.16);
    ctx.fillStyle = mix('#767d86', palette.fog, 0.2);
    ctx.fillRect(l, deck, r - l, lip);
    ctx.fillStyle = 'rgba(0,0,0,0.34)'; // shadow under the deck
    ctx.fillRect(l, roof - lip, r - l, lip);
    fascia((deck+roof)/2,roof-deck);
    return;
  }

  // A BUILT concrete portal that FRAMES the mouth, sized off the opening itself —
  // wing walls the width of half the mouth, a header beam above it, a coping cap.
  // The old design was a full hillside sized off ROOF_Y and the canvas height; on
  // a tall phone screen that mountain swallowed the entire coast — sky, sea and
  // all — which is the "on mobile it's all wall" complaint. Tying every dimension
  // to the on-screen opening makes the facade grow WITH the mouth (small and
  // distant, then filling the frame as you plunge in) and, crucially, leaves the
  // painted backdrop visible above and to the sides at every aspect ratio.
  const mouthW = r - l;
  const openH = Math.max(1, p.y - roof);
  const wing = mouthW * 0.4; // wall each side of the opening
  const headH = openH * 0.36; // header kept low so more sky/coast shows above it —
                              // on a tall phone that top band IS the backdrop
  const batter = wing * 0.18; // sides lean in toward the top → retaining-wall look
  const oL = l - wing;
  const oR = r + wing;
  const topY = roof - headH;
  // The cave face sits between the terrain's rock tones and takes far less
  // haze than concrete — washed out it read as plaster, not mountain.
  const base = cave
    ? mix(mix(terrain.cliffLight, terrain.cliffDark, 0.45), palette.fog, 0.12)
    : mix('#565d67', palette.fog, 0.22);

  // Facade silhouette (battered trapezoid) with the bore's cross-section wound as
  // a second sub-path: even-odd leaves the opening a genuine HOLE, so the interior
  // already on the canvas survives. A CAVE mouth's hole is a JAGGED ARCH — broken
  // rock, not shuttered concrete — carved with stable hash() jags that lean INTO
  // the rectangular aperture, so the overhang covers the clip edge rather than
  // exposing it.
  const facade = new Path2D();
  facade.moveTo(oL, p.y);
  facade.lineTo(oL + batter, topY);
  facade.lineTo(oR - batter, topY);
  facade.lineTo(oR, p.y);
  facade.closePath();
  const hole = portalHole(l, r, p.y, roof, seg.index, cave);
  facade.addPath(hole);
  ctx.fillStyle = base;
  ctx.fill(facade, 'evenodd');

  // Surface detail, all clipped to the facade so it can't bleed onto sky or road.
  ctx.save();
  ctx.clip(facade, 'evenodd');
  // top-lit vertical ramp: bright coping, shadowed toward the road
  const lit = ctx.createLinearGradient(0, topY, 0, p.y);
  lit.addColorStop(0, 'rgba(255,255,255,0.14)');
  lit.addColorStop(0.4, 'rgba(255,255,255,0)');
  lit.addColorStop(1, 'rgba(0,0,0,0.28)');
  ctx.fillStyle = lit;
  ctx.fillRect(oL, topY, oR - oL, p.y - topY);
  // horizontal courses: block joints on concrete, sediment STRATA on rock
  ctx.strokeStyle = cave ? rgba(terrain.cliffDark, 0.55) : 'rgba(0,0,0,0.16)';
  ctx.lineWidth = Math.max(1, openH * (cave ? 0.02 : 0.012));
  const course = Math.max(6, openH * 0.15);
  for (let y = topY + course; y < p.y; y += course) {
    ctx.beginPath();
    ctx.moveTo(oL, y + (cave ? hash(y) * course * 0.3 : 0));
    ctx.lineTo(oR, y + (cave ? hash(y * 1.7) * course * 0.3 : 0));
    ctx.stroke();
  }
  if (!cave) {
    // vertical control joints down the wing walls
    ctx.beginPath();
    ctx.moveTo(l - wing * 0.5, topY); ctx.lineTo(l - wing * 0.5, p.y);
    ctx.moveTo(r + wing * 0.5, topY); ctx.lineTo(r + wing * 0.5, p.y);
    ctx.stroke();
  } else {
    // Rock pocks scattered over the face — the mottle that makes it stone
    // rather than rendered plaster.
    for (let i = 0; i < 26; i += 1) {
      const px = oL + hash(seg.index * 1.3 + i * 5.1) * (oR - oL);
      const py = topY + hash(i * 9.7 + 2) * (p.y - topY);
      const ps = Math.max(1, mouthW * 0.008 * (0.5 + hash(i * 3.7)));
      ctx.fillStyle = hash(i * 13.9) > 0.5 ? rgba(terrain.cliffDark, 0.5) : 'rgba(255,255,255,0.10)';
      ctx.fillRect(px, py, ps * 2, ps);
    }
    // a little greenery clinging to the rock over the mouth
    ctx.fillStyle = 'rgba(74,127,74,0.8)';
    for (let i = 0; i < 7; i += 1) {
      const gx = l + hash(seg.index + i * 3.3) * mouthW;
      const gy = roof - openH * 0.06 - hash(i * 7.7) * headH * 0.6;
      const gs = Math.max(1.5, mouthW * 0.012 * (0.6 + hash(i * 11.1)));
      ctx.fillRect(gx, gy, gs * 2, gs);
    }
  }
  ctx.restore();

  if (cave) {
    // A deep rock rim around the jagged mouth — the broken edge reads as
    // metre-thick stone, and the overhang swallows the interior clip line.
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(18,10,5,0.6)';
    ctx.lineWidth = Math.max(2, mouthW * 0.045);
    ctx.stroke(hole);
    return;
  }

  fascia(topY + headH * .46,headH * .88);

  // Recessed reveal: a dark inner shadow just outside the opening + a bright
  // chamfer catching the light, so the mouth reads as a thick portal, not a
  // sticker. Drawn as strokes hugging the opening edges (top and two jambs).
  ctx.lineJoin = 'miter';
  ctx.strokeStyle = 'rgba(0,0,0,0.55)';
  ctx.lineWidth = Math.max(2, mouthW * 0.05);
  ctx.beginPath();
  ctx.moveTo(l, p.y); ctx.lineTo(l, roof); ctx.lineTo(r, roof); ctx.lineTo(r, p.y);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.16)';
  ctx.lineWidth = Math.max(1, mouthW * 0.02);
  const inset = Math.max(1, mouthW * 0.03);
  ctx.beginPath();
  ctx.moveTo(l + inset, p.y); ctx.lineTo(l + inset, roof + inset); ctx.lineTo(r - inset, roof + inset); ctx.lineTo(r - inset, p.y);
  ctx.stroke();

  // Coping cap: a lipped beam across the top edge, lighter than the wall, with a
  // shadow line under it — the portal's crown.
  const cap = openH * 0.08;
  ctx.fillStyle = mix('#6b727c', palette.fog, 0.2);
  ctx.fillRect(oL + batter - wing * 0.12, topY - cap, oR - oL - 2 * batter + wing * 0.24, cap);
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.fillRect(oL + batter - wing * 0.12, topY, oR - oL - 2 * batter + wing * 0.24, Math.max(1, cap * 0.22));
}

// ---- sun glare and lens flare ----------------------------------------------
// Where the sun sits on screen. The backdrops are painted art, so nothing here can
// know where the real sun is in the picture — but the code-drawn fallback puts it
// at 0.68 across and a little above the shoreline, and matching that keeps the
// flare honest against either. It rides the camera yaw like everything else, so it
// swings through a corner instead of being stuck to the glass.
const SUN_X_FRAC = 0.68;

/**
 * Glare, and the ghosts it throws down the lens.
 *
 * This is not a "bloom" in the post-processing sense — a real one needs the frame
 * read back, thresholded and blurred, which on a 2D canvas costs more than the
 * whole rest of the scene put together and would tank a phone. What actually sells
 * a bright sun is far cheaper: a hot core, a wide halo, and a handful of ghost
 * discs marching along the line from the sun THROUGH the centre of the frame,
 * which is where a real lens puts them. Additive, so it only ever brightens.
 */
function drawSunFlare(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  horizon: number,
  xPan: number,
  curveShift: number,
  palette: Palette,
  boost: number,
  visibility: number,
): void {
  // The sun is out in the daytime and at sunset; there is nothing to flare at
  // midnight, and a moon that throws lens ghosts is a bug, not a feature.
  // Every region on this journey is bright daylight, so the flare has to hold its
  // own against a blazing sky — at the first, physically-demure strength it was
  // simply invisible, which is a feature that costs frames and delivers nothing.
  const day = 1 - clamp(palette.star, 0, 1);
  // Eased back from the first cut: the halo and lens ghosts were bright enough to
  // wash out the road and the traffic on the run into a low sun — which reads as
  // "the finish went murky and slow" rather than "what a sunset". Keep the sunset
  // character (halo + streak) but take the edge off the wash, most of all the
  // ghosts marching down the frame toward the bike.
  const strength = day * (0.7 + boost * 0.3) * clamp(visibility, 0, 1);
  if (strength <= 0.02) return;

  const sx = w * SUN_X_FRAC - curveShift * 0.45 + xPan;
  const sy = horizon - h * 0.16;
  const r = h * 0.085;

  ctx.save();
  ctx.globalCompositeOperation = 'lighter';

  // Halo — the wide, soft bloom of light scattering in the air around it.
  const halo = glowSprite(`halo|${palette.sun}`, palette.sun, [[0, 1], [0.25, 0.31], [1, 0]], 0.033);
  if (halo) {
    ctx.globalAlpha = 0.58 * strength;
    ctx.drawImage(halo, sx - r * 6, sy - r * 6, r * 12, r * 12);
  }

  // Ghosts: reflections between the elements of the lens, so they fall on the
  // line through the frame's centre, on the OPPOSITE side to the sun.
  const cx = w / 2;
  const cy = h / 2;
  const dx = cx - sx;
  const dy = cy - sy;
  const ghosts: Array<[number, number, string]> = [
    [0.42, 0.30, palette.sun],
    [0.78, 0.16, '#8fd0ff'],
    [1.15, 0.24, '#ffd76b'],
    [1.55, 0.13, '#8fe6c4'],
    [1.9, 0.2, palette.sun],
  ];
  ctx.globalAlpha = 0.08 * strength;
  for (const [t, size, colour] of ghosts) {
    const ghost = glowSprite(`ghost|${colour}`, colour, [[0, 1], [0.7, 0.44], [1, 0]]);
    if (!ghost) continue;
    const gx = sx + dx * t * 2;
    const gy = sy + dy * t * 2;
    const gr = r * size * 2.4;
    ctx.drawImage(ghost, gx - gr, gy - gr, gr * 2, gr * 2);
  }

  // A horizontal streak across the sun — the anamorphic smear every arcade racer
  // has ever put over its sunset, and the thing that reads as "bright" fastest.
  // The baked glow is radial; squashing it 100:1 flat IS the anamorphic smear.
  const streak = glowSprite(`streak|${palette.sun}`, palette.sun, [[0, 1], [0.6, 0.5], [1, 0]]);
  if (streak) {
    ctx.globalAlpha = 0.34 * strength;
    ctx.drawImage(streak, sx - r * 9, sy - r * 0.09, r * 18, r * 0.18);
  }

  ctx.globalAlpha = 1;
  ctx.restore();
}

function shade(hex: string, amount: number): string {
  const [r, g, b] = hexToRgb(hex);
  const f = 1 + amount;
  const c = (v: number): number => Math.round(clamp(v * f, 0, 255));
  return `rgb(${c(r)},${c(g)},${c(b)})`;
}

// --- 32-bit ground texture ---------------------------------------------------
// The ground is TEXTURED, not tinted: each material gets a hand-authored pixel
// tile (painted live from the biome palette), drawn in perspective per segment
// with nearest-neighbour sampling, so the texels swell into fat chunky pixels
// as they rush the camera — the Mega Drive ground that flat fills never were.
// Tiles are deterministic (hashed art, keyed off the palette colour) and the
// vertical phase rides the segment index, so the texture STREAMS under the
// bike with the road instead of sticking to the glass. Distant bands — where
// a texel would be sub-pixel mush — stay flat colour under the fog.

const TILE = 48;
/** The texture pass covers EVERY visible band, right to the horizon — a fade
 *  or cutover reads as a seam across the world, worst on portrait phones
 *  where the horizon sits high and you can see furthest. What keeps full
 *  coverage affordable is that the hot loop does no cache lookups or matrix
 *  allocation at all: the frame's tiles are resolved once (GroundTiles) and
 *  one DOMMatrix is reused for every fill. Only sub-pixel bands skip. */
function bandTextured(seg: Segment): boolean {
  return seg.p1.screen.y - seg.p2.screen.y >= 1;
}

/** The frame's resolved ground patterns, indexed [light, dark] — looked up
 *  once per frame in renderScene so renderSegment never touches the cache. */
interface GroundTiles {
  ground: GroundKind;
  slab: readonly [GroundTile | null, GroundTile | null];
  tarmac: readonly [GroundTile | null, GroundTile | null];
  rock: readonly [GroundTile | null, GroundTile | null];
  water: readonly [GroundTile | null, GroundTile | null];
}

function resolveGroundTiles(ctx: CanvasRenderingContext2D, palette: Palette, terrain: Terrain): GroundTiles {
  return {
    ground: palette.ground,
    slab: [
      groundPattern(ctx, palette.ground, palette.grassLight, palette.rumbleDark, false),
      groundPattern(ctx, palette.ground, palette.grassDark, palette.rumbleDark, true),
    ],
    tarmac: [
      groundPattern(ctx, 'tarmac', mixHex(palette.roadDark,palette.roadLight,.42)),
      groundPattern(ctx, 'tarmac', mixHex(palette.roadDark,palette.roadLight,.30)),
    ],
    rock: [
      groundPattern(ctx, 'rock', terrain.cliffLight, '', false),
      groundPattern(ctx, 'rock', terrain.cliffDark, '', true),
    ],
    water: [
      groundPattern(ctx, 'water', palette.sea, '', false),
      groundPattern(ctx, 'water', shade(palette.sea, -0.08), '', true),
    ],
  };
}

/** Per-material texture styling.
 *  - `tint`: 'palette' swaps the art's hue for the band colour (luminosity
 *    blend) so one texture serves every biome; 'natural' keeps the art's own
 *    colours (autumn leaf reds, ember orange, wave blues) — used where the
 *    material only appears under palettes it already matches.
 *  - `texels`: how many texture pixels span half the road — the zoom. 48 is
 *    fat chunky ground; the tarmac runs much finer or it reads as cobbles.
 *  - `rows`: texture rows per segment (scales vertical texel to match).
 *  - `strength`: how loudly the texture reads over the flat band colour. */
const TILE_STYLE: Record<TileKind, { tint: 'palette' | 'natural'; texels: number; rows: number; strength: number }> = {
  grass: { tint: 'palette', texels: 132, rows: 9, strength: 0.48 },
  sand: { tint: 'palette', texels: 108, rows: 7, strength: 0.46 },
  snow: { tint: 'palette', texels: 48, rows: 3, strength: 0.55 },
  salt: { tint: 'palette', texels: 48, rows: 3, strength: 0.55 },
  leaves: { tint: 'natural', texels: 48, rows: 3, strength: 0.95 },
  ash: { tint: 'natural', texels: 48, rows: 3, strength: 0.9 },
  asphalt: { tint: 'palette', texels: 64, rows: 4, strength: 0.6 },
  rock: { tint: 'palette', texels: 56, rows: 3, strength: 0.65 },
  tarmac: { tint: 'palette', texels: 256 * ROAD.lanes / 2, rows: 21, strength: 0.22 },
  water: { tint: 'natural', texels: 64, rows: 4, strength: 0.8 },
};

/** Perspective transform mapping tile texels onto this segment's ground band:
 *  texel width tracks the projected road width, and the material's row count
 *  spans the band so the pattern scrolls with z and foreshortens with depth.
 *  `texH` is the tile's pixel height (the generated art tiles are taller than
 *  the procedural ones — same texel size, longer repeat). One shared matrix,
 *  mutated per call — setTransform copies it, and this runs for every band. */
const PAT_MAT = new DOMMatrix();
function groundMatrix(seg: Segment, level: GroundTileLevel, kind: TileKind): DOMMatrix {
  const style = TILE_STYLE[kind];
  const p1 = seg.p1.screen;
  const rowT = (p1.y - seg.p2.screen.y) / style.rows;
  // One mip pixel spans k base texels, so everything scales by k; the phase
  // divides by k (fractional is fine — the pattern tiles continuously).
  PAT_MAT.a = Math.max(0.5, (p1.w / style.texels) * level.k);
  PAT_MAT.b = 0;
  PAT_MAT.c = 0;
  PAT_MAT.d = -rowT * level.k;
  PAT_MAT.e = p1.x;
  PAT_MAT.f = p1.y + (((seg.index * style.rows) / level.k) % level.h) * rowT * level.k;
  if (kind === 'tarmac') {
    // Centre the worn strip on the local lane tangent. Halfway through
    // this band the tile spans exactly one lane at the mean road width.
    const p2 = seg.p2.screen;
    PAT_MAT.a = Math.max(.5,(p1.w+p2.w)*.5*level.k/style.texels);
    PAT_MAT.c = (p2.x-p1.x)*level.k/style.rows;
    PAT_MAT.e -= ((seg.index*style.rows/level.k) % level.h)*PAT_MAT.c;
  }
  return PAT_MAT;
}

// Tinted tiles are cached per (material, colour). Palette transitions retint
// every frame for ~a fifth of a leg, so the cache is bounded and just cleared
// when it fills — rebuilding a tile is trivia next to a frame.
const tileCache = new Map<string, GroundTile | null>();

type TileKind = GroundKind | 'rock' | 'tarmac' | 'water';
/** One mip of a ground tile: `k` texels of the base tile per pattern pixel. */
interface GroundTileLevel { pat: CanvasPattern; h: number; k: number }
/** A tinted tile with its mip chain [1x, 1/4, 1/16]. Far bands sample the
 *  pre-averaged mips: full-res texels at sub-pixel scale alias differently
 *  every frame — the "texture visibly redrawing toward the horizon" crawl.
 *  A mip IS the texture, compressed; the horizon gets smooth stable grain. */
interface GroundTile { levels: readonly GroundTileLevel[] }

/** Pick the mip whose texels land nearest 1px on screen for this band. */
function tileLevel(tile: GroundTile, seg: Segment, kind: TileKind): GroundTileLevel {
  const a = seg.p1.screen.w / TILE_STYLE[kind].texels;
  const want = a >= 1.4 ? 0 : a >= 0.35 ? 1 : 2;
  return tile.levels[Math.min(want, tile.levels.length - 1)];
}

/** The generated texture each material wears; set by renderScene each frame
 *  (the store loads async — until a texture lands, the procedural tile runs). */
let groundArt: SpriteStore | null = null;

const ART_TEX: Record<TileKind, string> = {
  grass: 'texture-grass',
  sand: 'texture-sand',
  snow: 'texture-snow',
  salt: 'texture-snow', // the lilac tint does the salt
  leaves: 'texture-leaves',
  ash: 'texture-ash',
  asphalt: 'texture-asphalt',
  rock: 'texture-rock',
  tarmac: 'texture-tarmac',
  water: 'texture-water',
};

function groundPattern(ctx: CanvasRenderingContext2D, kind: TileKind, base: string, warm = '', dark = false): GroundTile | null {
  const art = groundArt?.get(ART_TEX[kind]) ?? null;
  const key = `${kind}|${base}|${warm}|${dark ? 'd' : 'l'}|${art ? 'a' : 'p'}`;
  let tile = tileCache.get(key);
  if (tile === undefined) {
    const cv = document.createElement('canvas');
    cv.width = art ? art.w : TILE;
    cv.height = art ? art.h : TILE;
    const c = cv.getContext('2d');
    if (!c) {
      tile = null;
    } else {
      if (art) {
        const style = TILE_STYLE[kind];
        c.fillStyle = base;
        c.fillRect(0, 0, cv.width, cv.height);
        // 'palette' materials get a palette swap: keep the ART's luminance
        // (the pixel art), take the band colour's hue — one texture serves
        // every biome and still morphs through region transitions. 'natural'
        // materials keep their own colours (leaf reds, ember orange).
        c.globalCompositeOperation = style.tint === 'palette' ? 'luminosity' : 'source-over';
        c.drawImage(art.canvas, 0, 0, cv.width, cv.height);
        c.globalCompositeOperation = 'source-over';
        if (style.strength < 1) {
          // Pull the texture back toward the flat band colour — the tarmac
          // wants a whisper of aggregate, not crazy paving.
          c.globalAlpha = 1 - style.strength;
          c.fillStyle = base;
          c.fillRect(0, 0, cv.width, cv.height);
          c.globalAlpha = 1;
        }
        if (kind === 'tarmac') {
          // Bake rubber scuffing and the lighter aggregate between wheel
          // paths into the existing mip chain. No extra per-segment blits.
          const wear = c.createLinearGradient(0,0,cv.width,0);
          for (const [x, colour] of [[0,'#fff5d213'],[.09,'#fff6ed04'],[.21,'#13132319'],
            [.29,'#1513221e'],[.46,'#29223404'],[.54,'#29223404'],[.71,'#1513221e'],
            [.79,'#13132319'],[.91,'#fff6ed04'],[1,'#fff5d213']] as const) wear.addColorStop(x,colour);
          c.fillStyle = wear;
          c.fillRect(0,0,cv.width,cv.height);
        } else if (dark) {
          // The light/dark segment banding lives in the base colour's
          // luminance, which the palette swap discards — put it back.
          c.globalCompositeOperation = 'multiply';
          c.fillStyle = 'rgba(14,16,26,.08)';
          c.fillRect(0, 0, cv.width, cv.height);
          c.globalCompositeOperation = 'source-over';
        }
      } else {
        paintTile(c, kind, base, warm);
      }
      // Mip chain: 1x, 1/4, 1/16 — each level chain-halved with smoothing on,
      // so a mip pixel is the area average of the texels it stands in for.
      const levels: GroundTileLevel[] = [];
      let src: HTMLCanvasElement = cv;
      let k = 1;
      for (let li = 0; li < 3; li += 1) {
        const pat = ctx.createPattern(src, 'repeat');
        if (!pat) break;
        levels.push({ pat, h: src.height, k });
        if (src.width <= 8) break;
        for (let halving = 0; halving < 2; halving += 1) {
          const half = document.createElement('canvas');
          half.width = Math.max(4, Math.floor(src.width / 2));
          half.height = Math.max(4, Math.floor(src.height / 2));
          const hc = half.getContext('2d');
          if (!hc) break;
          hc.imageSmoothingEnabled = true;
          hc.drawImage(src, 0, 0, half.width, half.height);
          src = half;
        }
        k *= 4;
      }
      tile = levels.length ? { levels } : null;
    }
    if (tileCache.size > 160) tileCache.clear();
    tileCache.set(key, tile);
  }
  return tile;
}

/** The pixel art itself — one 48x48 tile per material, built from the band's
 *  base colour. All placement is hash()-driven, so the art is stable. */
function paintTile(c: CanvasRenderingContext2D, kind: TileKind, base: string, warm: string): void {
  c.fillStyle = base;
  c.fillRect(0, 0, TILE, TILE);
  const dot = (x: number, y: number, w: number, h: number, col: string): void => {
    c.fillStyle = col;
    c.fillRect(Math.round(x), Math.round(y), w, h);
  };
  const rx = (i: number): number => hash(i * 7.13 + 3.7) * TILE;
  const ry = (i: number): number => hash(i * 3.71 + 9.1) * TILE;
  const rv = (i: number): number => hash(i * 5.39 + 1.3);
  switch (kind) {
    case 'grass': {
      const dk = shade(base, -0.14);
      const dk2 = shade(base, -0.3);
      const lt = shade(base, 0.16);
      for (let i = 0; i < 130; i += 1) dot(rx(i), ry(i), 1, 1, rv(i) > 0.24 ? dk : lt);
      for (let i = 200; i < 212; i += 1) { // tufts
        const x = rx(i);
        const y = ry(i);
        dot(x, y, 1, 2, dk2);
        dot(x + 1, y + 1, 1, 2, dk2);
        if (rv(i) > 0.5) dot(x, y - 1, 1, 1, lt);
      }
      break;
    }
    case 'sand': {
      const dk = shade(base, -0.12);
      const dk2 = shade(base, -0.28);
      const lt = shade(base, 0.14);
      // wind ripples: broken wavy lines that tile horizontally
      for (let r = 0; r < 5; r += 1) {
        const yBase = r * (TILE / 5) + 3;
        for (let x = 0; x < TILE; x += 1) {
          if (hash(r * 131 + x * 17.7) > 0.72) continue; // broken line
          const y = yBase + Math.round(Math.sin(((x / TILE) * 4 + r * 0.7) * Math.PI) * 1.8);
          dot(x, y, 1, 1, dk);
        }
      }
      for (let i = 0; i < 46; i += 1) dot(rx(i), ry(i), 1, 1, rv(i) > 0.5 ? lt : dk);
      for (let i = 300; i < 304; i += 1) { // pebbles
        const x = rx(i);
        const y = ry(i);
        dot(x, y, 2, 2, dk2);
        dot(x, y, 1, 1, lt);
      }
      break;
    }
    case 'snow':
    case 'salt': {
      const sh = shade(base, -0.09);
      const sh2 = shade(base, -0.18);
      for (let i = 0; i < 48; i += 1) dot(rx(i), ry(i), rv(i) > 0.5 ? 2 : 1, 1, sh);
      for (let i = 100; i < 116; i += 1) dot(rx(i), ry(i), 1, 1, sh2);
      for (let i = 400; i < 412; i += 1) dot(rx(i), ry(i), 1, 1, '#ffffff');
      for (let i = 500; i < 503; i += 1) { // sparkle crosses
        const x = rx(i);
        const y = ry(i);
        dot(x, y, 1, 1, '#ffffff');
        dot(x - 1, y, 3, 1, kind === 'salt' ? '#fff0f4' : '#f4faff');
        dot(x, y - 1, 1, 3, kind === 'salt' ? '#fff0f4' : '#f4faff');
      }
      break;
    }
    case 'leaves': {
      const c1 = shade(base, -0.26);
      const c2 = shade(base, 0.2);
      const c3 = warm ? mix(base, warm, 0.55) : shade(base, -0.4);
      const twig = shade(base, -0.48);
      for (let i = 0; i < 40; i += 1) {
        const col = rv(i) > 0.62 ? c2 : rv(i) > 0.28 ? c1 : c3;
        dot(rx(i), ry(i), 2, 1, col);
      }
      for (let i = 600; i < 607; i += 1) dot(rx(i), ry(i), rv(i) > 0.5 ? 2 : 1, 1, twig);
      break;
    }
    case 'ash': {
      const g1 = shade(base, -0.26);
      const g2 = shade(base, 0.34);
      for (let i = 0; i < 64; i += 1) dot(rx(i), ry(i), 1, 1, rv(i) > 0.72 ? g2 : g1);
      for (let i = 700; i < 704; i += 1) { // embers caught in the grit
        dot(rx(i), ry(i), 1, 1, '#ff8a3c');
        if (rv(i) > 0.6) dot(rx(i) + 1, ry(i), 1, 1, '#ffb44d');
      }
      break;
    }
    case 'asphalt': {
      const lt = shade(base, 0.3);
      const dk = shade(base, -0.2);
      for (let i = 0; i < 40; i += 1) dot(rx(i), ry(i), 1, 1, rv(i) > 0.45 ? lt : dk);
      break;
    }
    case 'rock': {
      const dk = shade(base, -0.18);
      const dk2 = shade(base, -0.36);
      const lt = shade(base, 0.16);
      for (let i = 0; i < 90; i += 1) dot(rx(i), ry(i), rv(i) > 0.7 ? 2 : 1, 1, rv(i) > 0.28 ? dk : lt);
      for (let i = 800; i < 808; i += 1) dot(rx(i), ry(i), 1, 2, dk2); // crack pits
      break;
    }
    case 'tarmac': {
      const lt = shade(base, 0.09);
      const dk = shade(base, -0.11);
      const dk2 = shade(base, -0.26);
      for (let i = 0; i < 76; i += 1) dot(rx(i), ry(i), 1, 1, rv(i) > 0.5 ? lt : dk);
      for (let i = 900; i < 906; i += 1) dot(rx(i), ry(i), 1, 1, dk2);
      break;
    }
    case 'water': {
      const lt = shade(base, 0.18);
      const dk = shade(base, -0.12);
      for (let r = 0; r < 6; r += 1) { // broken wave rows that tile sideways
        const yBase = r * (TILE / 6) + 2;
        for (let x = 0; x < TILE; x += 1) {
          if (hash(r * 97 + x * 13.1) > 0.6) continue;
          const y = yBase + Math.round(Math.sin(((x / TILE) * 3 + r * 1.3) * Math.PI) * 1.4);
          dot(x, y, 1, 1, rv(r * 61 + x) > 0.85 ? '#ffffff' : lt);
        }
      }
      for (let i = 0; i < 24; i += 1) dot(rx(i), ry(i), 1, 1, dk);
      break;
    }
  }
}

/** The colour of the ground BEYOND the verge on one side, banded like the road. */
function sideColor(kind: SideKind, terrain: Terrain, palette: Palette, dark: boolean): string {
  switch (kind) {
    case 'sea': return dark ? shade(palette.sea, -0.08) : palette.sea;
    case 'drop': return dark ? shade(terrain.dropColor, -0.08) : terrain.dropColor;
    case 'cliff': return dark ? terrain.cliffDark : terrain.cliffLight;
    default: return dark ? palette.grassDark : palette.grassLight;
  }
}

/**
 * The ground either side of the verge: a rock wall climbing away on one
 * shoulder, the land falling into the sea/canyon on the other (stages.ts decides
 * which, per region). Drawn per segment far→near WITH the road, so nearer
 * terrain paints over farther terrain and the coastline stacks up correctly.
 * Skipped inside a tunnel bore, which fills its own walls.
 */
function renderSides(
  ctx: CanvasRenderingContext2D,
  width: number,
  seg: Segment,
  palette: Palette,
  terrain: Terrain,
  time: number,
  tiles: GroundTiles,
): void {
  const p1 = seg.p1.screen;
  const p2 = seg.p2.screen;
  const dark = seg.color === 'dark';
  const edgeL = -width * ROLL_BLEED;
  const edgeR = width * (1 + ROLL_BLEED);

  // Verge lips: where the roadside ends and sea / cliff / canyon begins.
  const l1 = p1.x - VERGE * p1.w;
  const l2 = p2.x - VERGE * p2.w;
  const r1 = p1.x + VERGE * p1.w;
  const r2 = p2.x + VERGE * p2.w;

  // The ground beyond the lip on each side. A `flat` side is the SAME ground
  // as the verge, so it skips its fill and lets the textured slab run to the
  // frame edge; sea / canyon / rock repaint over the texture past the lip.
  const sideTextured = bandTextured(seg) && !LOW_DETAIL;
  const fillSide = (kind: SideKind, x1: number, y1: number, x2: number, y2: number, x3: number, y3: number, x4: number, y4: number): void => {
    if (kind === 'flat') return;
    polygon(ctx, x1, y1, x2, y2, x3, y3, x4, y4, sideColor(kind, terrain, palette, dark));
    // Rock mottle over an open cliff shoulder; the water texture over the sea
    // (the animated surf rolls over the top of it).
    const tex: 'rock' | 'water' | null = kind === 'cliff' ? 'rock' : kind === 'sea' ? 'water' : null;
    if (tex && sideTextured && (tex === 'water' || p1.w >= 8)) {
      const tile = tiles[tex][dark ? 1 : 0];
      if (tile) {
        const lvl = tileLevel(tile, seg, tex);
        lvl.pat.setTransform(groundMatrix(seg, lvl, tex));
        ctx.fillStyle = lvl.pat;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.lineTo(x3, y3);
        ctx.lineTo(x4, y4);
        ctx.closePath();
        ctx.fill();
      }
    }
  };
  fillSide(terrain.left, edgeL, p1.y, l1, p1.y, l2, p2.y, edgeL, p2.y);
  fillSide(terrain.right, r1, p1.y, edgeR, p1.y, edgeR, p2.y, r2, p2.y);

  // A bright line of surf / rock lip where the ground gives way — what makes a
  // drop read as a DROP rather than a change of paint.
  const lip = (x1: number, x2: number, kind: SideKind): void => {
    if (kind !== 'sea' && kind !== 'drop') return;
    const c = kind === 'sea' ? rgba('#ffffff', 0.5) : rgba(palette.fog, 0.45);
    const t = Math.max(1, (p1.y - p2.y) * 0.35);
    polygon(ctx, x1, p1.y, x1, p1.y - t, x2, p2.y - t * 0.5, x2, p2.y, c);
  };
  lip(l1, l2, terrain.left);
  lip(r1, r2, terrain.right);

  // Animated material beyond the lip: rolling surf on the water, static pocks
  // over a canyon floor. Far bands are a couple of pixels tall and stay flat.
  const h = p1.y - p2.y;
  if (h < 2) return;
  const detail = (lip1: number, lip2: number, side: -1 | 1, kind: SideKind): void => {
    if (kind !== 'sea' && kind !== 'drop') return; // flat/cliff use the tile pass
    // Water gets a denser pass than rock — waves are the whole point of it.
    const n = kind === 'sea' ? Math.min(12, Math.ceil(h / 2.5)) : Math.min(16, Math.ceil(h / 3.5));
    const seaLite = shade(palette.sea, 0.3);
    const base = kind === 'sea' ? palette.sea : terrain.dropColor;
    for (let k = 0; k < n; k += 1) {
      const seed = seg.index * 5.77 + side * 91.3 + k * 37.1;
      const t = hash(seed);
      const w = lerp(p1.w, p2.w, t);
      const y = lerp(p1.y, p2.y, t);
      const lipX = lerp(lip1, lip2, t);
      const edge = side < 0 ? edgeL : edgeR;
      // Concentrate the action in the water the eye actually reads — the first
      // few road-widths off the lip; past that fog and flat colour take over.
      const span = Math.min(Math.abs(edge - lipX), w * 8);
      if (span < 2) continue;
      if (kind === 'sea') {
        // Surf dashes rolling TOWARD the shore, brightest as they arrive.
        const roll = (hash(seed + 2.9) + time * (0.10 + 0.14 * hash(seed + 8.3))) % 1;
        const off = (1 - roll) * span;
        const len = Math.min(span, Math.max(2, w * (0.4 + 0.7 * hash(seed + 4.2))));
        const th = Math.max(1, Math.round(h * 0.18));
        ctx.globalAlpha = 0.25 + 0.5 * roll;
        ctx.fillStyle = roll > 0.75 ? '#ffffff' : seaLite;
        ctx.fillRect(side < 0 ? lipX - off - len : lipX + off, y, len, th);
        ctx.globalAlpha = 1;
      } else {
        // Static mottling: darker pocks over the drop / rock shoulder.
        const off = hash(seed + 2.9) * span;
        const px = Math.max(1, Math.round(w * 0.024));
        ctx.globalAlpha = 0.5;
        ctx.fillStyle = hash(seed + 4.2) > 0.6 ? shade(base, 0.16) : shade(base, -0.2);
        ctx.fillRect(lipX + side * off, y, px + 1, px);
        ctx.globalAlpha = 1;
      }
    }
  };
  detail(l1, l2, -1, terrain.left);
  detail(r1, r2, 1, terrain.right);

  // (The old `cliff` rock/retaining wall — a flat two-tone vertical face rising
  // from the verge — has been removed. It read as a flat grey slab that clashed
  // with the pixel-art and, worse, buried the painted horizon backdrop behind a
  // featureless wall. A `cliff` side now stays open ground, so the coast / city /
  // valley art shows through where the wall used to stand.)
}

// Full-depth multiply colour for a tunnel bore, eased by how deep the rider is.
// From outside the bore has to read dark (about 30% of lit) but never black, so
// the lamps and the far exit still show; once the rider is inside it eases to
// about 40% so walls, markings and traffic stay readable (the enclosure tint in
// renderScene then rides on top). Caves stay warmer and a touch brighter.
const BORE_OUT: ReadonlyArray<number> = [66, 76, 94];
const BORE_IN: ReadonlyArray<number> = [93, 100, 109];
const CAVE_OUT: ReadonlyArray<number> = [110, 92, 70];
const CAVE_IN: ReadonlyArray<number> = [127, 112, 93];

function boreShadeColour(enclosure: number, cave: boolean): string {
  const e = clamp(enclosure, 0, 1);
  const a = cave ? CAVE_OUT : BORE_OUT;
  const b = cave ? CAVE_IN : BORE_IN;
  return `rgb(${Math.round(a[0] + (b[0] - a[0]) * e)},${Math.round(a[1] + (b[1] - a[1]) * e)},${Math.round(a[2] + (b[2] - a[2]) * e)})`;
}

function renderSegment(ctx: CanvasRenderingContext2D, width: number, height: number, seg: Segment, fogT: number, palette: Palette, lamps: Lamp[], terrain: Terrain, time: number, tiles: GroundTiles, sponsor: HTMLCanvasElement | undefined, cave = false, boreShade = '', boost = 0): void {
  const p1 = seg.p1.screen;
  const p2 = seg.p2.screen;
  const dark = seg.color === 'dark';
  const grass = dark ? palette.grassDark : palette.grassLight;
  const road = dark ? palette.roadDark : palette.roadLight;
  const rumble = dark ? palette.rumbleDark : palette.rumbleLight;
  // The view banks, so every full-width fill has to bleed past the frame or the
  // rotation exposes bare canvas in the corners.
  const bleedX = -width * ROLL_BLEED;
  const bleedW = width * (1 + 2 * ROLL_BLEED);

  // Grass slab, then the sides reclaim everything past the verge with rock /
  // sea / canyon (but a tunnel bore fills its own walls). Where a side WILL
  // repaint (any non-flat kind), painting the slab out to the frame edge is
  // pure overdraw — twice over, once flat and once textured — so the slab is
  // clamped to the widest lip position plus a seam pixel. A 'flat' side skips
  // its repaint, so on that side the slab still runs to the bleed edge.
  const tunnelSeg = seg.overhead?.kind === 'tunnel';
  const slabL = !tunnelSeg && terrain.left !== 'flat'
    ? Math.max(bleedX, Math.min(p1.x - VERGE * p1.w, p2.x - VERGE * p2.w) - 1)
    : bleedX;
  const slabR = !tunnelSeg && terrain.right !== 'flat'
    ? Math.min(bleedX + bleedW, Math.max(p1.x + VERGE * p1.w, p2.x + VERGE * p2.w) + 1)
    : bleedX + bleedW;
  ctx.fillStyle = grass;
  ctx.fillRect(slabL, p2.y, slabR - slabL, p1.y - p2.y + 1);
  const textured = bandTextured(seg) && !LOW_DETAIL;
  if (textured && !tunnelSeg) {
    // The biome's pixel tile over the slab; the sides repaint whatever lies
    // beyond a sea / canyon / rock lip on top of it.
    const tile = tiles.slab[dark ? 1 : 0];
    if (tile) {
      const lvl = tileLevel(tile, seg, tiles.ground);
      lvl.pat.setTransform(groundMatrix(seg, lvl, tiles.ground));
      ctx.fillStyle = lvl.pat;
      ctx.fillRect(slabL, p2.y, slabR - slabL, p1.y - p2.y + 1);
    }
  }
  if (seg.overhead?.kind !== 'tunnel') renderSides(ctx, width, seg, palette, terrain, time, tiles);

  const r1 = rumbleWidth(p1.w);
  const r2 = rumbleWidth(p2.w);
  polygon(ctx, p1.x - p1.w - r1, p1.y, p1.x - p1.w, p1.y, p2.x - p2.w, p2.y, p2.x - p2.w - r2, p2.y, rumble);
  polygon(ctx, p1.x + p1.w + r1, p1.y, p1.x + p1.w, p1.y, p2.x + p2.w, p2.y, p2.x + p2.w + r2, p2.y, rumble);
  // The slab painted under this segment can otherwise show through the
  // antialiased join, especially where Alpine snow meets dark asphalt.
  const farY = p2.y - Math.min(1, (p1.y - p2.y) * 0.2);
  polygon(ctx, p1.x - p1.w, p1.y, p1.x + p1.w, p1.y, p2.x + p2.w, farY, p2.x - p2.w, farY, road);
  if (textured && p1.w >= 8) {
    // Asphalt wears the same chunky texels as the ground; lane paint goes on
    // over the top so the markings stay crisp. Below ~16px of road there is
    // nothing to see and the fill still costs — skip it.
    const tile = tiles.tarmac[dark ? 1 : 0];
    if (tile) {
      const lvl = tileLevel(tile, seg, 'tarmac');
      lvl.pat.setTransform(groundMatrix(seg, lvl, 'tarmac'));
      ctx.fillStyle = lvl.pat;
      ctx.beginPath();
      ctx.moveTo(p1.x - p1.w, p1.y);
      ctx.lineTo(p1.x + p1.w, p1.y);
      ctx.lineTo(p2.x + p2.w, p2.y);
      ctx.lineTo(p2.x - p2.w, p2.y);
      ctx.closePath();
      ctx.fill();
    }
  }

  if (!dark) {
    const l1 = laneMarkerWidth(p1.w);
    const l2 = laneMarkerWidth(p2.w);
    const lanes = ROAD.lanes;
    for (let lane = 1; lane < lanes; lane += 1) {
      const t = lane / lanes;
      const lx1 = p1.x - p1.w + 2 * p1.w * t;
      const lx2 = p2.x - p2.w + 2 * p2.w * t;
      polygon(ctx, lx1 - l1, p1.y, lx1 + l1, p1.y, lx2 + l2, p2.y, lx2 - l2, p2.y, palette.lane);
    }
  } else if (boost > 0) {
    // Turbo stretches each dash forward into the gap after it: only the near
    // part of this dark segment is painted, up to where the dash now ends.
    const cover = dashTailCover(seg.index, boost);
    if (cover > 0) {
      const w1 = p1.w;
      const w2 = lerp(p1.w, p2.w, cover);
      const x2 = lerp(p1.x, p2.x, cover);
      const y2 = lerp(p1.y, p2.y, cover);
      const l1 = laneMarkerWidth(w1);
      const l2 = laneMarkerWidth(w2);
      for (let lane = 1; lane < ROAD.lanes; lane += 1) {
        const t = lane / ROAD.lanes;
        const lx1 = p1.x - w1 + 2 * w1 * t;
        const lx2 = x2 - w2 + 2 * w2 * t;
        polygon(ctx, lx1 - l1, p1.y, lx1 + l1, p1.y, lx2 + l2, y2, lx2 - l2, y2, palette.lane);
      }
    }
  }

  const fog = 1 / Math.exp((fogT * fogT * ROAD.fogDensity));
  // Posts sit on the tarmac (so the fog washes over them like everything else)
  // but are hidden in the far haze, where they would only shimmer.
  if (!tunnelSeg && seg.index % POST_SPACING === 0) drawPosts(ctx, seg, fog, palette.ground, cave);

  // Overhead structure, over this segment's tarmac and sky. Order is everything
  // here: the bore for every segment inside the span, and then — on the entrance
  // segment, which far-to-near ordering guarantees is drawn LAST of the lot — the
  // mouth, with the bore cut out of it.
  const overhead = seg.overhead;
  if (overhead) {
    drawBore(ctx, height, seg, overhead, fog, palette, cave);
    // Shade the INTERIOR by how deep into the bore this segment sits — not by
    // where the rider is. The rider's own darkness (main.ts `enclosure`) only
    // lands once they are already inside, which leaves a tunnel that is as
    // brightly lit as the coast right up until you enter it: you approach an open
    // road with a lid on. It has to look dark in there from OUT here, and that
    // means the segments themselves carry the dark, deepening as they recede.
    const depth = clamp(Math.min(seg.index - overhead.start, overhead.end - seg.index) / 6, 0, 1);
    const tunnel = overhead.kind === 'tunnel';
    const gloom = tunnel ? depth : depth * 0.45;
    if (gloom > 0.01) {
      // From the roof down to this segment's near edge. At the mouth itself depth
      // is 0, so nothing is shaded there and the portal stays crisp; deeper
      // segments are already clipped to the aperture, so this can never spill out
      // across the sky. Concrete darkens COOL; the candle-lit cave darkens WARM
      // and less deeply — the flames are meant to be doing some of the lighting.
      const top = Math.min(upFrom(p1, ROOF_Y, height), upFrom(p2, ROOF_Y, height));
      ctx.save();
      ctx.globalCompositeOperation = 'multiply';
      if (tunnel && boreShade) {
        // Each part of the bore is darkened ONCE, by its own depth: the far
        // aperture is cut out (even-odd) because the farther segments, drawn
        // earlier, already carry their own gloom. A full-width rect from the roof
        // would re-multiply everything behind it and take the far bore to black.
        ctx.globalAlpha = gloom;
        ctx.fillStyle = boreShade;
        // Edges snap to whole pixels so neighbouring segments tile exactly: a
        // fractional shared edge multiplies twice and draws a pale hairline.
        const y0 = Math.floor(top);
        const fr = Math.floor(upFrom(p2, ROOF_Y, height));
        const fx = Math.round(p2.x - p2.w * WALL_X);
        ctx.beginPath();
        ctx.rect(bleedX, y0, bleedW, Math.floor(p1.y) - y0);
        ctx.rect(fx, fr, Math.round(p2.x + p2.w * WALL_X) - fx, Math.floor(p2.y) - fr);
        ctx.fill('evenodd');
      } else {
        ctx.fillStyle = cave ? `rgba(172,138,102,${gloom * 0.5})` : `rgba(88,102,128,${gloom * 0.62})`;
        ctx.fillRect(bleedX, top, bleedW, p1.y - top + 1);
      }
      ctx.restore();
    }
    // A cave is lit by candles down both walls; a road tunnel by strip lights.
    if (cave && overhead.kind === 'tunnel') collectCandles(lamps, width, height, seg);
    else collectLamp(lamps, width, height, seg, overhead.kind === 'tunnel');
    if (seg.index === overhead.start) drawPortal(ctx, height, seg, overhead, palette, terrain, sponsor, cave);
  }

  // distance fog
  if (fog < 1) {
    ctx.globalAlpha = 1 - fog;
    ctx.fillStyle = palette.fog;
    ctx.fillRect(bleedX, p2.y, bleedW, p1.y - p2.y + 1);
    ctx.globalAlpha = 1;
  }
}

// Six samples of the axle centre and half-track, reused for both ribbons.
const trail = new Float32Array(6*3);

/** Follow the tyre contact points back along the projected road. Fade each
 * strip into the surface, clipping at crests and keeping it below traffic. */
function drawTracks(ctx: CanvasRenderingContext2D, width: number, track: Track, player: Player,
  e: EntityDraw, car: Car): void {
  if (e.sy > e.clip || car.speed < 400) return;
  const load = tyreLoad(car, e.curve ?? 0);
  const loose = e.ground === 'snow' || e.ground === 'salt' || e.ground === 'sand' || e.ground === 'ash';
  const strength = loose ? .13 + .18*load : Math.max(0, load - .51)*.57;
  const length = Math.min((4 + 5*load)*UNITS_PER_M, e.fwd - RIDER_FWD*.78, (car.travelM ?? 0)*UNITS_PER_M);
  if (strength < .02 || length <= 0) return;
  const road = ROAD.roadWidth * width * .5;
  const axle = spriteWorldWidth(car.sprite) * trackHalfWidth(car.sprite);
  const halfTread = .5 * treadWidth(car.sprite) / trackHalfWidth(car.sprite);
  trail[0] = e.sx + e.scale * road * e.offset;
  trail[1] = e.sy;
  trail[2] = e.scale * road * axle;
  let end = 0;
  for (let i=1; i<=5; ++i) {
    const behind = i * length / 5;
    const z = wrap(player.z + e.fwd - behind, track.length);
    const seg = findSegment(track,z);
    const a = seg.p1.screen, b = seg.p2.screen;
    const t = (z % ROAD.segmentLength) / ROAD.segmentLength;
    const nextY = lerp(a.y,b.y,t);
    if (nextY > seg.clip || nextY < trail[end+1]) break;
    const lane = lerp(a.scale,b.scale,t) * road;
    end += 3;
    trail[end] = lerp(a.x,b.x,t) + lane * lanePosition(car,-behind/UNITS_PER_M);
    trail[end+1] = nextY;
    trail[end+2] = lane * axle;
  }
  if (!end || trail[end+1] - e.sy < 1) return;
  // One continuous fill avoids dark dots where round stroke caps overlap.
  const fade = ctx.createLinearGradient(0,e.sy,0,trail[end+1]);
  fade.addColorStop(0, '#111728');
  fade.addColorStop(1, '#11172800');
  ctx.save();
  ctx.fillStyle = fade;
  ctx.globalAlpha = strength;
  ctx.beginPath();
  for (const side of [-1,1]) {
    ctx.moveTo(trail[0]+trail[2]*(side-halfTread), trail[1]);
    for (let j=3; j<=end; j+=3) ctx.lineTo(trail[j]+trail[j+2]*(side-halfTread), trail[j+1]);
    for (let j=end; j>=0; j-=3) ctx.lineTo(trail[j]+trail[j+2]*(side+halfTread), trail[j+1]);
    ctx.closePath();
  }
  ctx.fill();
  ctx.restore();
}

/** Trace the two edges of the actual slipstream along the projected tarmac.
 * A car over a crest cannot advertise a wake through the hill. */
const WAKE_DASH = [18, 10];
function drawWake(
  ctx: CanvasRenderingContext2D, width: number, track: Track, player: Player,
  car: EntityDraw, halfWidth: number, time: number,
): void {
  if (car.sy > car.clip) return;
  const depth = car.fwd - HIT_NOSE;
  const active = depth < DRAFT_RANGE && Math.abs(car.offset - player.x) <= halfWidth && player.speed > player.maxSpeed * 0.6;
  const fade = clamp((1.6 - depth / DRAFT_RANGE) / 0.6, 0, 1);
  const length = Math.min(DRAFT_RANGE, car.fwd - RIDER_FWD * 0.94);
  ctx.save();
  ctx.beginPath();
  for (let side = -1; side <= 1; side += 2) {
    const lane = (car.offset + side * halfWidth) * ROAD.roadWidth * width * 0.5;
    ctx.moveTo(car.sx + lane * car.scale, car.sy);
    for (let i = 1; i <= 8; i++) {
      const z = wrap(player.z + car.fwd - length * i / 8, track.length);
      const seg = findSegment(track, z);
      const a = seg.p1.screen;
      const b = seg.p2.screen;
      const t = (z % ROAD.segmentLength) / ROAD.segmentLength;
      const y = lerp(a.y, b.y, t);
      if (y > seg.clip) break;
      ctx.lineTo(lerp(a.x, b.x, t) + lane * lerp(a.scale, b.scale, t), y);
    }
  }
  const scale = Math.max(1, Math.min(2, width / 920));
  ctx.lineCap = 'round';
  ctx.globalAlpha = fade * (active ? 0.72 : 0.32);
  ctx.lineWidth = 4 * scale;
  ctx.strokeStyle = active ? '#27c9fc' : '#9eeeff';
  ctx.stroke();
  ctx.lineWidth = 1.6 * scale;
  ctx.strokeStyle = '#e4ffff';
  WAKE_DASH[0] = 18 * scale;
  WAKE_DASH[1] = 10 * scale;
  ctx.setLineDash(WAKE_DASH);
  ctx.lineDashOffset = -time * 86 * scale;
  ctx.stroke();
  ctx.restore();
}

/** Twin charge arcs leave the road ahead and the rider's silhouette clear.
 * At the release threshold they turn gold and point out of the wake. */
function drawDraftGauge(
  ctx: CanvasRenderingContext2D, x: number, y: number, size: number, cart: boolean, lean: number, charge: number, time: number, aspect: number,
): void {
  const ready = charge >= SLING_MIN_CHARGE;
  // In portrait the touch paddles flank the wheels. Frame the shoulders
  // higher up, keeping the release arrows between the two HUD panels.
  const radius = size * (aspect < 1 ? (cart ? 0.42 : 0.32) : (cart ? 0.62 : 0.37 + 0.14 * Math.abs(lean)));
  const lift = aspect < 0.5 ? (cart ? 0.51 : 0.87) : aspect < 1 ? 0.65 : 0.32;
  const arc = Math.PI * 0.48;
  ctx.save();
  ctx.translate(x, y - size * lift);
  ctx.lineCap = ctx.lineJoin = 'round';
  for (let side = 1; side >= -1; side -= 2) {
    ctx.scale(side, 1);
    ctx.beginPath();
    ctx.arc(0, 0, radius, -arc / 2, arc / 2);
    ctx.lineWidth = Math.max(5, size * 0.046);
    ctx.strokeStyle = '#092031ce';
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, radius, arc / 2, arc / 2 - arc * charge, true);
    ctx.lineWidth *= 0.55;
    ctx.strokeStyle = ready ? '#ffda57' : '#54f2ff';
    ctx.stroke();
    if (ready) {
      const push = radius + size * (0.07 + 0.018 * Math.sin(time * 9));
      ctx.beginPath();
      ctx.moveTo(push, -size * 0.06);
      ctx.lineTo(push + size * 0.05, 0);
      ctx.lineTo(push, size * 0.06);
      ctx.stroke();
    }
  }
  ctx.restore();
}

// Trunk coordinates within the trimmed art, measured at ground level. The
// leaning coconut and maple would miss their collision masks if centred.
const TREE_BASE: Record<string, number> = {
  'prop-palm': .5, 'prop-coconut': .22, 'prop-cypress': .52, 'prop-stonepine': .42,
  'prop-fir': .52, 'prop-blossom': .4, 'prop-maple': .29, 'prop-deadtree': .47,
};
const treeShadows = new WeakMap<SpriteImage, HTMLCanvasElement>();
const CONTACT = [[0,.62],[.45,.4],[1,0]] as const;
const ROSE_LIGHT = [[0,1],[.4,.74],[.73,.26],[1,0]] as const;

// Use the actual branch silhouette, flattened on the verge and cast away
// from the sun. Each species needs just one small, reusable shadow texture.
function treeShadow(image: SpriteImage, anchor: number): HTMLCanvasElement {
  const cached = treeShadows.get(image);
  if (cached) return cached;
  const cv = document.createElement('canvas');
  cv.width = 192;
  cv.height = 40;
  const c = cv.getContext('2d')!;
  c.setTransform(86/image.w, 0, 99/image.h, -36/image.h, 86*(1-anchor), 38);
  c.drawImage(image.canvas, 0, 0);
  c.resetTransform();
  c.globalCompositeOperation = 'source-in';
  c.fillStyle = 'rgba(3,25,46,.34)';
  c.fillRect(0,0,192,40);
  treeShadows.set(image,cv);
  return cv;
}

let stripe: HTMLCanvasElement | undefined;
function timingLine(ctx: CanvasRenderingContext2D, cx: number, y: number, w: number): void {
  if (!stripe) {
    stripe = document.createElement('canvas');
    stripe.width = 336;
    stripe.height = 24;
    const c = stripe.getContext('2d')!;
    c.fillStyle = '#fff6d9';
    c.fillRect(0,0,336,24);
    c.fillStyle = '#142334';
    for (let i=0; i<28; i++) c.fillRect(i*12, (i%2)*12, 12,12);
  }
  const h = Math.max(1,w*.021);
  ctx.drawImage(stripe, cx - w*.37, y-h, w*.74,h);
}

function needsContactShadow(sprite: string): boolean {
  return sprite.startsWith('pickup-')
    || sprite === 'rose' || sprite.startsWith('dino-') || sprite === 'mammoth';
}

function drawEntity(ctx: CanvasRenderingContext2D, width: number, height: number, store: SpriteStore, e: EntityDraw, time: number): void {
  let sprite = store.get(e.sprite);
  if (!sprite) return;
  if (e.scale <= 0) return;
  const anchor = TREE_BASE[e.sprite];
  const tree = anchor !== undefined;
  const rose = e.sprite === 'rose';
  const car = e.sprite.startsWith('car-') || e.sprite === 'scooter-rival';
  const arch = e.sprite === 'prop-gate' || e.sprite === 'prop-finish';
  const cx = e.sx + e.scale * e.offset * ROAD.roadWidth * (width / 2);
  const span = e.scale * spriteWorldWidth(e.sprite) * ROAD.roadWidth * (width / 2);
  // Vary height and crown spread consistently for a physical slot. The tyre
  // line, trunk position and timing line still use the road's projection.
  let destW = e.ghostLean === undefined && e.sprite !== 'scooter-rival' ? span
    : e.scale / RIDER_SCALE * riderSize(width, height) * (sprite.w / sprite.h);
  if (tree) destW *= .85 + .32 * hash(e.seed + 1.5);
  // The flower is the first target. Give it a readable silhouette for the
  // last two seconds even on a narrow phone, fading in from the horizon.
  if (rose) destW = Math.max(destW, Math.hypot(width,height) * .034 * clamp((280-e.fwd/UNITS_PER_M)/136,0,1));
  if (destW < 1) return;
  const destH = destW * (sprite.h / sprite.w) * (tree ? .99 + hash(e.seed+.23)*.32 : 1);
  const destX = cx - destW * (anchor ?? .5);
  // The full period of the bob must clear the projected contact plane.
  const lift = rose || e.sprite.startsWith('pickup-') ? pickupLift(e.bobY) : 0;
  const destY = e.sy - destH * (1 + lift);
  // Include the length of passing cars, cast shadows and camera bank.
  const bleed = width * ROLL_BLEED + destW * (tree || car ? 1.6 : .4);
  if (destX > width + bleed || destX + destW < -bleed) return;

  // The clip exists solely so a hill crest can occlude the sprite's lower half —
  // but a save/clip/restore per sprite is real raster state churn, and MOST
  // sprites are nowhere near their crest line. Bound everything this entity can
  // paint (sprite, pickup glow box, contact shadow) and only pay for the clip
  // when that box actually crosses the line; skip entirely when it's all under.
  const clipY = Math.max(0, e.clip);
  const paintTop = destY - destH * 0.35; // pickup glow reaches above the sprite
  const paintBottom = tree ? e.sy : Math.max(destY + destH * 1.35, e.sy + Math.max(1.5, destW * 0.12));
  if (paintTop >= clipY) return; // fully hidden behind a crest
  const needsClip = paintBottom > clipY;
  if (needsClip) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, width, clipY);
    ctx.clip();
  }
  // Purpose-built chevrons use hard pixel clusters; bilinear filtering turns
  // them back into the flat blurry boards they replaced. Set BEFORE the glow —
  // without the old unconditional save/restore the previous sprite's choice
  // would otherwise still be live while the halo draws.
  ctx.imageSmoothingEnabled = !e.sprite.startsWith('prop-chevron-');
  if (tree || e.sprite === 'prop-villa' || e.sprite === 'prop-terrace' || e.sprite === 'prop-flowers' || e.sprite === 'prop-beachhut') {
    const range = e.fwd / UNITS_PER_M;
    if (tree && range < 115 && !LOW_DETAIL) {
      const shadow = treeShadow(sprite, anchor);
      const sw = destW * 2.2;
      const sh = Math.min(destH * .115, destW*.25);
      ctx.globalAlpha = clamp((115-range)/42,0,1);
      ctx.drawImage(shadow, cx - (99+86*anchor)*sw/192, e.sy-sh*.95, sw, sh);
      ctx.globalAlpha = 1;
    }
    if (range < 130) {
      const occlusion = glowSprite('trunk', '#041429', CONTACT);
      const radius = destW * (tree ? .39 : .76);
      if (occlusion) ctx.drawImage(occlusion, cx-radius, e.sy-radius*.17, radius*2, radius*.29);
    }
    // Atmospheric perspective. Thin out the dense line of trees before
    // the far clipping plane, without touching the outline of any vehicle.
    ctx.globalAlpha = 1 - clamp((range-100)/290,0,1);
    const level = destH < 92 ? sprite.small : destH < 230 ? sprite.medium : undefined;
    ctx.drawImage(level ?? sprite.canvas, destX,destY,destW,destH);
    ctx.globalAlpha = 1;
    if (needsClip) ctx.restore();
    return;
  }
  if (arch) timingLine(ctx, cx, e.sy, destW);
  if (rose) {
    const halo = glowSprite('rose-light','#ffd577',ROSE_LIGHT);
    if (halo) ctx.drawImage(halo,cx-destW, destY+destH*.33-destW, destW*2,destW*2);
  }
  if (e.sprite.startsWith('pickup-')) {
    // Phase from the pickup's FIXED world position (seed), not its shrinking
    // distance-ahead — otherwise the animation rate scaled with your speed and
    // strobed at pace. Only the pure `time` terms below animate, always slowly.
    const phase = e.seed * 0.02 + e.offset * 7;
    // Each pickup gets a FIXED hue (a static rainbow spread across the field —
    // no cycling, so nothing ever flashes) and only a whisper of a pulse on a
    // very long ~80s sine. Effectively a steady, gentle glow.
    const glow = rainbowGlow(Math.floor(phase));
    if (glow) {
      const gw = destW * 1.7;
      const gh = destH * 1.7;
      // source-over (not additive): over the bright daytime road an additive
      // glow desaturates to white and loses the rainbow. A plain saturated aura
      // keeps its hue on any backdrop.
      ctx.globalAlpha = 0.6 + 0.05 * Math.sin(time * 0.08 + phase);
      ctx.drawImage(glow, destX + destW / 2 - gw / 2, destY + destH / 2 - gh / 2, gw, gh);
      ctx.globalAlpha = 1;
    }
  }
  // Cars have their own perspective shadows.
  if (needsContactShadow(e.sprite)) {
    ctx.globalAlpha = 0.26;
    ctx.fillStyle = '#08131a';
    ctx.beginPath();
    ctx.ellipse(destX + destW / 2, e.sy, destW * 0.44, Math.max(1.5, destW * 0.07), 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  if (car) {
    // Traffic on the far side of a bend must disappear into the same
    // haze as its strip of tarmac, before the road merges with the sea.
    ctx.globalAlpha = 1 - clamp((e.fwd/UNITS_PER_M - 145)/215, 0, 1);
    if (e.car?.rival) ctx.globalAlpha *= clamp(((e.fwd-RIDER_FWD)/UNITS_PER_M + 4)/1.7, 0, 1);
    drawTraffic(ctx, sprite, cx, e.sy, destW, e.heading ?? 0, e.rivalColour, e.car, e.curve, e.ground, !LOW_DETAIL);
    ctx.globalAlpha = 1;
  } else if (e.car && sprite.views?.length === 8) {
    // A creature's feet move independently of its mass. Anchor every pose
    // to the same origin, including the airborne portion of a stride.
    const pose = sprite.views[strideFrame(e.car)];
    const scale = destW / sprite.w;
    ctx.globalAlpha = 1 - clamp((e.fwd/UNITS_PER_M - 145)/215, 0, 1);
    ctx.drawImage(pose.canvas, cx - pose.axleX!*scale, e.sy - pose.axleY!*scale, pose.w*scale, pose.h*scale);
    ctx.globalAlpha = 1;
  } else if (e.ghostLean !== undefined) {
    const factor = destH / sprite.h;
    sprite = painted(sprite.views?.[leanPose(e.ghostLean)] ?? sprite, 'ghost', '#67ffe2');
    const cart = e.sprite.startsWith('caveman');
    ctx.save();
    ctx.translate(destX + destW / 2, e.sy);
    if (!cart) ctx.rotate(leanCorrection(e.ghostLean));
    ctx.globalAlpha = .64 * (e.ghostOpacity ?? 1);
    ctx.drawImage(sprite.canvas, -(sprite.axleX ?? sprite.w/2)*factor, -(sprite.axleY ?? sprite.h)*factor,
      sprite.w*factor, sprite.h*factor);
    if (!cart) drawHair(ctx, store, sprite, factor, e.ghostLean, 1, time, -e.ghostLean, true);
    ctx.restore();
  } else {
    if (!arch) ctx.globalAlpha = 1 - clamp((e.fwd/UNITS_PER_M - 180)/210, 0, 1);
    ctx.drawImage(sprite.canvas, destX, destY, destW, destH);
    ctx.globalAlpha = 1;
  }
  if (needsClip) ctx.restore();
}

/**
 * The speed rush: streaks raked radially OUT of the vanishing point, accelerating
 * as they fly toward the edges of the frame. Anchoring them to the vanishing
 * point (which itself swings with the camera yaw) is what makes them read as the
 * world tearing past you, rather than the flat horizontal ticks sliding down the
 * screen borders they replaced — those looked pasted on because they had no
 * relationship to the perspective they were drawn over.
 */
const STREAK_COUNT = 26;
const STREAKS = Array.from({ length: STREAK_COUNT }, (_, i) => {
  const angle = i / STREAK_COUNT * Math.PI * 2 + hash(i) * 0.4;
  return { x: Math.cos(angle), y: Math.sin(angle), phase: hash(i * 7.3) };
}).filter(ray => Math.abs(ray.x) >= 0.25);

function drawSpeedStreaks(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  vanishX: number,
  vanishY: number,
  speedPct: number,
  metres: number,
  boost: number,
  sling: number,
): void {
  const reach = Math.hypot(width, height) * 0.75;
  const rush = Math.max(boost, sling);
  const accent = sling > boost ? '#64f6ff' : '#ffba56';
  ctx.save();
  ctx.lineCap = 'round';
  for (let i = 0; i < STREAKS.length; i++) {
    const ray = STREAKS[i];
    // Travel with the road. Multiplying the entire elapsed time by the
    // instantaneous speed made the streaks scramble under braking or turbo.
    const p = (metres / 36 + ray.phase) % 1;
    const near = (0.12 + p * p * 0.78) * reach;
    const len = (0.05 + speedPct * 0.052 + rush * 0.11) * reach * (0.35 + p);
    ctx.globalAlpha = (0.34 + 0.36 * rush) * speedPct * Math.sin(p * Math.PI) * Math.abs(ray.x);
    ctx.lineWidth = 1 + (speedPct * 2.2 + rush * 1.5) * p;
    ctx.strokeStyle = rush > 0.1 && i % 3 === 0 ? accent : '#ffffff';
    ctx.beginPath();
    ctx.moveTo(vanishX + ray.x * near, vanishY + ray.y * near);
    ctx.lineTo(vanishX + ray.x * (near + len), vanishY + ray.y * (near + len));
    ctx.stroke();
  }
  ctx.restore();
}

// Exposed for the title screen backdrop.
export function drawTitleArt(ctx: CanvasRenderingContext2D, w: number, h: number, art: SpriteImage): void {
  const scale = Math.max(w / art.w, h / art.h);
  const dw = art.w * scale;
  const dh = art.h * scale;
  ctx.drawImage(art.canvas, (w - dw) / 2, (h - dh) / 2, dw, dh);
}
