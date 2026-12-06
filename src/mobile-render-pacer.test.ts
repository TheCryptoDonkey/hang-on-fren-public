import { describe, expect, it } from 'vitest';
import { MobileRenderPacer } from './mobile-render-pacer.js';

function display() {
  const pacer = new MobileRenderPacer();
  let now = 0;
  return (intervals: number[]) => intervals.flatMap((interval, tick) => {
    now += interval;
    return pacer.shouldPaint(now, interval) ? [tick] : [];
  });
}

const intervals = (hz: number, frames: number) => Array<number>(frames).fill(1000 / hz);

describe('mobile render pacing', () => {
  it.each([
    [60, 1], [90, 1], [120, 2], [144, 2],
  ])('paints every %i Hz display at one paint per %i ticks', (hz, stride) => {
    const advance = display();
    advance(intervals(hz, 24));
    const paints = advance(intervals(hz, 120));
    expect(paints).toHaveLength(120 / stride);
    expect(paints.slice(1).every((tick, index) => tick - paints[index] === stride)).toBe(true);
  });

  it('recovers full-rate painting when the display switches from 120 to 90 Hz', () => {
    const advance = display();
    advance(intervals(120, 24));
    const paints = advance(intervals(90, 24));
    expect(paints.slice(-16)).toEqual(Array.from({ length: 16 }, (_, index) => index + 8));
  });

  it('ignores isolated short intervals on a 90 Hz display', () => {
    const advance = display();
    advance(intervals(90, 24));
    expect(advance([9.8, 12.4, 11.1, 9.9, 12.3, 11.1])).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('paints immediately after a missed tick on a 120 Hz display', () => {
    const advance = display();
    advance(intervals(120, 24));
    expect(advance([1000 / 60, 1000 / 120, 1000 / 120])).toEqual([0, 2]);
  });
});
