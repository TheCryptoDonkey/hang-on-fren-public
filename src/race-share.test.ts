import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { dailyRace, GhostRecorder } from './competition.js';
import { shareChallenge, shareRaceCard } from './race-share.js';
import { createScore, summarise } from './scoring.js';
import type { Identity } from './nostr.js';

const identity: Identity = { name: 'Nina', mode: 'guest', pubkey: null };
const race = dailyRace(Date.parse('2026-12-12'));
const summary = summarise({ ...createScore(), score: 4200, distance: 4200, topSpeed: 254, bestDriftS: 3.4 }, 60, 'finish');
const recorder = new GhostRecorder();
for (let i = 1; i <= 60 * 240; i++) recorder.sample(i / 240, 70 * i / 240, 0, 0);
const ghost = recorder.finish(race, summary)!;

beforeEach(() => vi.stubGlobal('location', new URL('https://example.test/game/?private#handoff=private')));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('sends only the clean play URL through the native sharing sheet', async () => {
  const share = vi.fn().mockResolvedValue(undefined);
  const writeText = vi.fn();
  vi.stubGlobal('navigator', { share, clipboard: { writeText } });
  expect(await shareChallenge(ghost, identity)).toBe('Challenge shared');
  const payload = share.mock.calls[0][0];
  expect(payload.url).toMatch(/^https:\/\/example.test\/game\/#fren=/);
  expect(payload.url).not.toContain('private');
  expect(writeText).not.toHaveBeenCalled();
});

it('respects cancellation and offers copy only when sharing is unavailable', async () => {
  const share = vi.fn().mockRejectedValueOnce(new DOMException('dismissed', 'AbortError'))
    .mockRejectedValueOnce(new DOMException('denied', 'NotAllowedError'));
  const writeText = vi.fn();
  vi.stubGlobal('navigator', { share, clipboard: { writeText } });
  expect(await shareChallenge(ghost, identity)).toBe('Share cancelled');
  expect(writeText).not.toHaveBeenCalled();
  expect(await shareChallenge(ghost, identity)).toBe('Challenge link copied');
  expect(writeText).toHaveBeenCalledWith(expect.stringContaining('#fren='));
  const prompt = vi.fn(() => 'ok');
  vi.stubGlobal('window', { prompt });
  vi.stubGlobal('navigator', {});
  expect(await shareChallenge(ghost, identity)).toBe('Challenge link ready');
  expect(prompt).toHaveBeenCalledWith(expect.any(String), expect.stringContaining('#fren='));
  vi.stubGlobal('location', new URL('about:srcdoc'));
  expect(await shareChallenge(ghost, identity)).toBe('Challenge unavailable here');
  expect(prompt).toHaveBeenCalledTimes(1);
});

function cardFixture() {
  const fillText = vi.fn();
  const canvas = {
    getContext: () => ({
      fillText, fill: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), beginPath: vi.fn(), closePath: vi.fn(),
      createLinearGradient: () => ({ addColorStop: vi.fn() }), drawImage: vi.fn(), fillRect: vi.fn(),
    }),
    toBlob: (cb: BlobCallback, type: string) => cb(new Blob(['fixture'], { type })),
  };
  const link = { download: '', href: '', click: vi.fn() };
  vi.stubGlobal('document', { createElement: (tag: string) => tag === 'a' ? link : canvas });
  const art = { width: 1440, height: 960 } as HTMLCanvasElement;
  return { link, fillText, share: () => shareRaceCard(race, summary, 'RIVAL WIN', identity, art) };
}

it('exports the race and all headline stats as a PNG and never auto-downloads on cancellation', async () => {
  const { link, fillText, share } = cardFixture();
  const native = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new DOMException('dismissed', 'AbortError'));
  vi.stubGlobal('navigator', { share: native, canShare: () => true });
  expect(await share()).toBe('Race card shared');
  expect(native.mock.calls[0][0].files[0]).toMatchObject({ type: 'image/png', name: 'hang-on-fren-2026-12-12.png' });
  const labels = fillText.mock.calls.map(args => args[0]);
  expect(labels).toEqual(expect.arrayContaining(['Nina', 'DAILY FREN  /  2026-12-12 UTC', 'CLASSIC  /  FINISHED',
    '4,200', '4.20 km', '254 km/h', '3.4 s', '1:00', 'RIVAL WIN']));
  expect(await share()).toBe('Share cancelled');
  expect(link.click).not.toHaveBeenCalled();
});

it('requests an image download, then disposes of the object URL on browsers without file sharing', async () => {
  vi.useFakeTimers();
  const { link, share } = cardFixture();
  vi.stubGlobal('navigator', { canShare: () => false, share: vi.fn() });
  const revoke = vi.spyOn(URL, 'revokeObjectURL');
  expect(await share()).toBe('Race card download requested');
  expect(link.click).toHaveBeenCalledOnce();
  expect(link.download).toBe('hang-on-fren-2026-12-12.png');
  expect(link.href.startsWith('blob:')).toBe(true);
  vi.runAllTimers();
  expect(revoke).toHaveBeenCalledWith(link.href);
});
