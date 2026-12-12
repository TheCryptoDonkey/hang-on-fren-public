import { expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { resourceBytes } from '@napplet/nap/resource/sdk';
import { readTrack } from './read-track.js';

vi.mock('@napplet/nap/resource/sdk', () => ({resourceBytes: vi.fn()}));

it('uses the shell for both routes and rejects a substituted HTTPS response', async () => {
  const hash = createHash('sha256').update('track').digest('hex');
  const signal = new AbortController().signal;
  vi.mocked(resourceBytes).mockResolvedValue(new Blob(['track']));
  const track = await readTrack(hash,signal);
  expect(resourceBytes).toHaveBeenCalledWith('blossom:sha256:' + hash, {signal});
  expect(await readTrack(hash,signal,true)).toEqual(track);
  expect(resourceBytes).toHaveBeenCalledWith('https://blossom.napplet.soy/' + hash, {signal});
  vi.mocked(resourceBytes).mockResolvedValueOnce(new Blob(['wrong']));
  await expect(readTrack(hash,signal,true)).rejects.toThrow('digest mismatch');
});
