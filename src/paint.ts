// Bake a material palette once per source frame. The trimmed source canvas is
// immutable and still used by the default bike. Weak keys let a discarded tour
// (or a fallback replaced by real art) take all its variants away with it.
import type { SpriteImage } from './sprites.js';

type Material = 'scooter' | 'cart' | 'rival' | 'ghost';
const variants = new WeakMap<SpriteImage, Map<string, SpriteImage>>();

// The Vespa's mint enamel is unique across straight, lean and wipeout frames.
// On the cart the passengers share the wood's colours, so confine the paint to
// the log below the seats. Keep the original sun glints, dark outlines and grain.
function tone(material: Material, r: number, g: number, b: number, y: number): number {
  switch (material) {
    case 'scooter':
      return g > r + 12 && g > b + 4 ? g / 202 : 0;
    case 'cart':
      return y > 0.586 && y < 0.86 && r > g * 1.45 && g > b * 1.4 ? r / 186 : 0;
    case 'rival':
      if (y < 0.18 && r > g * 2) return r / 238; // helmet
      if (y < 0.57 && b > r * 1.8 && b > g * 1.25) return b / 255; // leathers
      if (y > 0.57 && y < 0.84 && g > 165 && b > 105 && r > b + 20) return g / 232; // fairing
      return 0;
    case 'ghost':
      return 0.42 + (r + g + b) / 665;
  }
}

export function painted(source: SpriteImage, material: Material, colour: string): SpriteImage {
  let cache = variants.get(source);
  if (!cache) {
    cache = new Map();
    variants.set(source, cache);
  }
  const key = material + colour;
  const ready = cache.get(key);
  if (ready) return ready;

  const { w, h } = source;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(source.canvas, 0, 0);
  const image = ctx.getImageData(0, 0, w, h);
  const px = image.data;
  const tint = [1, 3, 5].map(i => parseInt(colour.slice(i, i + 2), 16));
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] === 0) continue;
    let shade = tone(material, px[i], px[i + 1], px[i + 2], i / px.length);
    if (shade === 0) continue;
    // A thin bright rim holds the ghost together on light tarmac. Sampling
    // the unmodified alpha costs nothing on subsequent frames.
    if (material === 'ghost') {
      const a = i + 3;
      if (!px[a - 16] || !px[a + 16] || !px[a - 16 * w] || !px[a + 16 * w]) shade = 1.55;
    }
    for (let c = 0; c < 3; c++) {
      px[i + c] = shade <= 1 ? tint[c] * shade : tint[c] + (255 - tint[c]) * (shade - 1);
    }
  }
  ctx.putImageData(image, 0, 0);
  const sprite = { canvas, w, h, axleX: source.axleX, axleY: source.axleY, headX: source.headX, headY: source.headY };
  cache.set(key, sprite);
  return sprite;
}
