import { beforeEach, describe, expect, it, vi } from 'vitest';

const { load, opening, decode, start, stop, clock } = vi.hoisted(() => ({
  load: vi.fn<(url: string, signal: AbortSignal, https: boolean) => Promise<ArrayBuffer>>(),
  opening: vi.fn<(url: string) => Blob | undefined>(),
  clock: {now: 0},
  decode: vi.fn<(bytes: ArrayBuffer) => Promise<{duration: number}>>(),
  start: vi.fn(), stop: vi.fn(),
}));
vi.mock('./asset-url.js', () => ({ loadAssetBytes: load, openingFor: opening }));
vi.mock('../audio.js', () => ({
  getMusicGain: () => .3,
  getMusicDestination: () => ({
    gain: { value: .3 },
    context: {
      get currentTime() { return clock.now; },
      decodeAudioData: decode,
      createBufferSource: () => ({ start, stop, connect() {}, disconnect() {} }),
    },
  }),
}));

function deferred<T>(value: T) {
  let resolve!: (value: T) => void;
  const ready = new Promise<T>(done => { resolve = done; });
  return { ready, release: () => resolve(value) };
}

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  load.mockResolvedValue(new ArrayBuffer(4));
  clock.now = 0;
  decode.mockResolvedValue({duration: 168});
});

describe('napplet soundtrack', () => {
  it('queues one transfer at a time and gives the current stage priority', async () => {
    const { initMusic, preloadMusic, startMusic } = await import('./music.js');
    const title = deferred(new ArrayBuffer(4));
    load.mockReturnValueOnce(title.ready);
    initMusic('title');
    preloadMusic('later');
    startMusic('dawn');
    preloadMusic('dawn');
    expect(load.mock.calls.map(([url]) => url)).toEqual(['title']);
    expect(load.mock.calls[0][1].aborted).toBe(true);
    title.release();
    await vi.waitFor(() => expect(start).toHaveBeenCalledOnce());
    expect(load.mock.calls.map(([url]) => url)).toEqual(['title', 'dawn', 'later']);
    expect(decode).toHaveBeenCalledOnce();
  });

  it('retries the active track and reuses its compressed bytes', async () => {
    const { startMusic } = await import('./music.js');
    load.mockRejectedValueOnce(new Error('timeout'));
    startMusic('dawn');
    await vi.waitFor(() => expect(start).toHaveBeenCalledOnce());
    startMusic('night');
    await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(2));
    startMusic('dawn');
    await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(3));
    expect(load.mock.calls.map(([url,,https]) => [url,https])).toEqual([['dawn',false], ['dawn',true], ['night',false]]);
    expect(stop).toHaveBeenCalledTimes(2);
  });

  it('discards a late decode after a new selection and never doubles a loop', async () => {
    const { startMusic, currentMusicUrl } = await import('./music.js');
    const slow = deferred({duration: 75});
    decode.mockReturnValueOnce(slow.ready);
    startMusic('grand');
    await vi.waitFor(() => expect(decode).toHaveBeenCalledOnce());
    startMusic('stone');
    slow.release();
    await vi.waitFor(() => expect(start).toHaveBeenCalledOnce());
    startMusic('stone');
    expect(currentMusicUrl()).toBe('stone');
    expect(decode).toHaveBeenCalledTimes(2);
    expect(stop).not.toHaveBeenCalled();
  });

  it('starts with bundled audio and joins the full song in time after two loops', async () => {
    const { startMusic } = await import('./music.js');
    const track = deferred(new ArrayBuffer(4));
    opening.mockReturnValueOnce(new Blob(['opening']));
    load.mockReturnValueOnce(track.ready);
    decode.mockResolvedValueOnce({duration:9.625});
    clock.now = 7;
    startMusic('dawn');
    await vi.waitFor(() => expect(start).toHaveBeenCalledWith(7, 0));
    clock.now = 29;
    track.release();
    await vi.waitFor(() => expect(start).toHaveBeenLastCalledWith(29, 2.75));
    expect(stop).toHaveBeenCalledExactlyOnceWith(29);
  });

  it('keeps local playback on a policy denial without trying another route', async () => {
    const { startMusic } = await import('./music.js');
    opening.mockReturnValue(new Blob(['opening']));
    load.mockRejectedValue({code:'blocked-by-policy'});
    startMusic('grand');
    await vi.waitFor(() => expect(start).toHaveBeenCalledOnce());
    expect(load).toHaveBeenCalledOnce();
    expect(stop).not.toHaveBeenCalled();
  });
});
