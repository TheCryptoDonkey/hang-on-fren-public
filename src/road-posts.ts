// A pair of verge markers per setting. The viewer sees the road-facing side
// of each post, with the afternoon light coming from screen right.
import { ROAD, type Segment } from './road.js';
import type { GroundKind } from './stages.js';

export const POST_SPACING = ROAD.rumbleSegments * 3;
type Style = 'coastal' | 'city' | 'stone';
type Pair = readonly [HTMLCanvasElement[], HTMLCanvasElement[]];
const cache: Partial<Record<Style, Pair>> = {};

function post(style: Style, right: boolean): HTMLCanvasElement[] {
  const cv = document.createElement('canvas');
  cv.width = 96;
  cv.height = 160;
  const c = cv.getContext('2d')!;
  function paint(path: string, colour: string | CanvasGradient): void {
    c.fillStyle = colour;
    c.fill(new Path2D(path));
  }
  function gradient(x1: number, y1: number, x2: number, y2: number, ...tones: string[]): CanvasGradient {
    const g = c.createLinearGradient(x1, y1, x2, y2);
    tones.forEach((colour, i) => g.addColorStop(i / (tones.length - 1), colour));
    return g;
  }
  function halo(x: number, y: number, w: number, h: number, colour: string): void {
    c.save();
    c.translate(x, y);
    c.scale(w, h);
    const g = c.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, colour);
    g.addColorStop(1, 'transparent');
    c.fillStyle = g;
    c.fillRect(-1, -1, 2, 2);
    c.restore();
  }

  // Keep the shadow above the contact line. The next slice of road paints
  // over everything below it on the far-to-near pass.
  halo(41, 148, 41, 7, '#27181096');
  halo(48, 149, 22, 5, '#17131ad6');
  if (right) c.setTransform(-1, 0, 0, 1, 96, 0);

  if (style === 'stone') {
    // A split olive stake with ochre paint and a bleached bone lashed on.
    paint('M35 148L38 91L34 57L36 20L43 11L46 16L53 10L58 18L59 52L63 62L57 81L60 147L49 151Z',
      gradient(34, 0, 60, 0, '#412720', '#a16639', '#cc9057', '#70432d', '#42271c'));
    paint('M36 20L43 11L46 16L53 10L58 18L45 24Z', '#e3b778');
    paint('M40 34L43 56L42 64L44 92L38 133L40 93L38 69ZM51 91L55 123L53 141ZM45 22L49 20L48 39Z', '#4723159c');
    paint('M44 118L47 88L47 122L42 142ZM55 71L56 52L61 61Z', '#f8bc71a6');
    paint('M36 68L57 73L58 84L37 78ZM37 83L57 89L57 93L38 88Z', '#af361e');
    paint('M39 12C35 2 43 0 48 6C58 0 62 12 54 16Q47 36 54 51C63 62 53 68 47 61C38 68 32 57 40 52Q45 29 39 12Z',
      gradient(37, 0, 57, 0, '#97643f', '#fff4cf', '#e5c394', '#845438'));
    for (let i = 0; i < 4; i++) {
      const y = 29 + i * 5;
      paint(`M34 ${y}l25 -4v7l-25 4Z`, '#48271a');
      paint(`M34 ${y}l25 -4v4l-25 4Z`, gradient(34, 0, 59, 0, '#965031', '#ffcb7c', '#995935'));
    }
  } else {
    const neon = style === 'city';
    const lens = neon ? (right ? '#3ef4ff' : '#ff52ce') : (right ? '#ff482d' : '#ffcd66');
    const face = neon
      ? gradient(37, 0, 55, 0, '#363854', '#8085ae', '#646e9d', '#343851')
      : gradient(37, 0, 55, 0, '#899aa7', '#e6eced', '#fffdf2', '#f4f2e8', '#b1c1c9');
    // Slightly tapered moulding with a chamfered cap and a weighted foot.
    paint('M36 147L38 11Q38 8 42 7L53 3L58 7L60 146L53 150Z', neon ? '#20233c' : right ? '#738597' : '#bccbd2');
    paint('M36 147L38 11Q38 8 42 7L53 3L54 148Z', face);
    paint('M39 9L52 3L58 7L53 9Z', neon ? '#abbbea' : '#fffef6');
    paint('M36 148L37 94L59 93L60 146L53 150Z', gradient(0, 94, 0, 149, 'transparent', '#423b330d', '#231e2b88'));
    paint('M35 141L54 142L61 139L62 148L54 151L34 149Z', '#272936');
    paint('M36 142L53 143L53 146L36 145Z', '#697383');
    paint('M38 16L54 16L58 13L59 51L54 54L37 54Z', '#151b26');
    paint('M54 16L58 13L59 51L54 54Z', '#303a49');
    paint('M39 18H53V52H39Z', '#070b13');
    paint('M41 21H51L52 22V47L50 49H41L40 47V23Z', gradient(39, 20, 50, 49, '#ffffff', lens, lens, neon ? '#827bc0' : '#bc2c14'));
    for (let y = 24; y < 48; y += 4) {
      c.fillStyle = '#ffffff70';
      c.fillRect(41, y, 8, 1);
    }
    if (neon) {
      paint('M54 56L57 54L58 124L54 126Z', lens);
      halo(46, 34, 43, 35, lens + 'ad');
      halo(47, 144, 44, 11, lens + '74');
    }
  }

  // At distance the post is only a pixel wide. Pre-filter the silhouettes
  // so the nearest-neighbour ground pass cannot pick out a single highlight.
  const levels = [cv];
  for (let i = 1; i <= 4; i++) {
    const next = document.createElement('canvas');
    next.width = cv.width >> i;
    next.height = cv.height >> i;
    next.getContext('2d')!.drawImage(levels[i - 1], 0, 0, next.width, next.height);
    levels.push(next);
  }
  return levels;
}

export function drawPosts(ctx: CanvasRenderingContext2D, seg: Segment, fade: number, ground: GroundKind, cave: boolean): void {
  const p = seg.p1.screen;
  const h = p.w * .17;
  if (h < 2 || fade <= .02) return;
  const style = cave ? 'stone' : ground === 'asphalt' ? 'city' : 'coastal';
  const pair = cache[style] ??= [post(style, false), post(style, true)];
  const level = h > 80 ? 0 : h > 40 ? 1 : h > 20 ? 2 : h > 10 ? 3 : 4;
  const w = h * .6;
  const x = p.x - w * .5;
  const y = p.y - h * (151 / 160);
  const stand = p.w * 1.22;
  ctx.globalAlpha = fade * Math.min(1, (h - 2) * .25);
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(pair[0][level], x - stand, y, w, h);
  ctx.drawImage(pair[1][level], x + stand, y, w, h);
  ctx.imageSmoothingEnabled = false;
  ctx.globalAlpha = 1;
}
