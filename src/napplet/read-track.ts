import { resourceBytes } from '@napplet/nap/resource/sdk';

async function asBuffer(data: Blob | Uint8Array | ArrayBuffer): Promise<ArrayBuffer> {
  if (data instanceof Blob) return data.arrayBuffer();
  if (data instanceof ArrayBuffer) return data;
  return new Uint8Array(data).buffer;
}

// Both routes go through the shell. The normal Blossom lookup has a short
// per-server deadline. The HTTPS retry uses the same public store, but must
// check the bytes itself before they reach the audio decoder.
export async function readTrack(hash: string, signal?: AbortSignal, https = false): Promise<ArrayBuffer> {
  if (!/^[0-9a-f]{64}$/.test(hash)) throw new Error('Invalid track digest');
  const url = https ? 'https://blossom.napplet.soy/' + hash : 'blossom:sha256:' + hash;
  const bytes = await asBuffer(await resourceBytes(url, {signal}));
  if (https) {
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    const actual = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
    if (actual !== hash) throw new Error('Soundtrack digest mismatch');
  }
  return bytes;
}
