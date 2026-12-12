import { beforeEach, describe, expect, it, vi } from 'vitest';

const { load, decode, start, stop } = vi.hoisted(() => ({
  load: vi.fn<(url: string) => Promise<ArrayBuffer>>(),
  decode: vi.fn<(bytes: ArrayBuffer) => Promise<ArrayBuffer>>(),
  start: vi.fn(), stop: vi.fn(),
}));
vi.mock('./asset-url.js', () => ({ loadAssetBytes: load }));
vi.mock('../audio.js', () => ({
  getMusicGain: () => .3,
  getMusicDestination: () => ({
    gain: { value: .3 },
    context: {
      decodeAudioData: decode,
      createBufferSource: () => ({ start, stop, connect() {}, disconnect() {} }),
    },
  }),
}));

function deferred() {
  let resolve!: (bytes: ArrayBuffer) => void;
  const ready = new Promise<ArrayBuffer>(done => { resolve = done; });
  return { ready, release: () => resolve(new ArrayBuffer(4)) };
}

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  load.mockResolvedValue(new ArrayBuffer(4));
  decode.mockImplementation(async data => data);
});

describe('napplet soundtrack', () => {
  it('queues one transfer at a time and gives the current stage priority', async () => {
    const { initMusic, preloadMusic, startMusic } = await import('./music.js');
    const title = deferred();
    load.mockReturnValueOnce(title.ready);
    initMusic('title');
    preloadMusic('later');
    startMusic('dawn');
    preloadMusic('dawn');
    expect(load.mock.calls).toEqual([['title']]);
    title.release();
    await vi.waitFor(() => expect(start).toHaveBeenCalledOnce());
    expect(load.mock.calls).toEqual([['title'], ['dawn'], ['later']]);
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
    expect(load.mock.calls).toEqual([['dawn'], ['dawn'], ['night']]);
    expect(stop).toHaveBeenCalledTimes(2);
  });

  it('discards a late decode after a new selection and never doubles a loop', async () => {
    const { startMusic, currentMusicUrl } = await import('./music.js');
    const slow = deferred();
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
});
