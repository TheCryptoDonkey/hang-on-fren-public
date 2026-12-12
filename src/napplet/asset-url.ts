// Napplet replacement for ../asset-url.ts. A napplet ships as one HTML
// file in an opaque-origin sandbox. The shell fetches individual music
// beds via Blossom (NAP-RESOURCE). All artwork and effects are local.
import manifest from 'virtual:hof-napplet-assets';

interface ShellResource {
  bytes(url: string): Promise<Blob | Uint8Array | ArrayBuffer>;
}

const PACK_MAGIC = 'HOFP';
const EXTERNAL_PREFIX = 'napplet-asset:';

const blobs = new Map<string, Blob>(); // blob: URL -> Blob
const urls = new Map<string, string>(); // asset path -> blob: URL
const missing = new Set<string>();

function shellResource(): ShellResource | null {
  const napplet = (window as { napplet?: { resource?: ShellResource } }).napplet;
  return typeof napplet?.resource?.bytes === 'function' ? napplet.resource : null;
}

function fetchByHash(sha256: string): Promise<Blob | Uint8Array | ArrayBuffer> {
  const resource = shellResource();
  if (!resource) return Promise.reject(new Error('resource domain unavailable'));
  return resource.bytes(`blossom:sha256:${sha256}`);
}

function addAsset(path: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  blobs.set(url, blob);
  urls.set(path, url);
}

// Boot before main evaluates its synchronous assetUrl calls. Modern engines
// can decode into the buffer directly, avoiding a second 15 MB string.
export function loadPack(): void {
  const native = (Uint8Array as typeof Uint8Array & {
    fromBase64?: (source: string) => Uint8Array<ArrayBuffer>;
  }).fromBase64;
  let bytes: Uint8Array<ArrayBuffer>;
  if (native) {
    bytes = native(manifest.embedded);
  } else {
    const binary = atob(manifest.embedded);
    bytes = new Uint8Array(binary.length);
    for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (new TextDecoder().decode(bytes.subarray(0, 4)) !== PACK_MAGIC) throw new Error('not an asset pack');
  const indexLength = view.getUint32(4, true);
  const index = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + indexLength))) as
    Array<{ path: string; mime: string; offset: number; length: number }>;
  const base = 8 + indexLength;
  for (const entry of index) {
    addAsset(entry.path, new Blob([bytes.subarray(base + entry.offset, base + entry.offset + entry.length)], { type: entry.mime }));
  }
}

/** A blob: URL for a packed asset, a placeholder for an external music bed
 *  (loadAssetBytes resolves it), or '' when the asset is not available. */
export function assetUrl(path: string): string {
  const key = path.replace(/^\/+/, '');
  const known = urls.get(key);
  if (known) return known;
  if (manifest.external[key]) return EXTERNAL_PREFIX + key;
  if (!missing.has(key)) {
    missing.add(key);
    console.warn(`[napplet] asset not available: ${key}`);
  }
  return '';
}

export async function loadAssetBytes(url: string): Promise<ArrayBuffer> {
  if (url.startsWith(EXTERNAL_PREFIX)) {
    const entry = manifest.external[url.slice(EXTERNAL_PREFIX.length)];
    const data = await fetchByHash(entry.sha256);
    if (data instanceof ArrayBuffer) return data;
    if (data instanceof Uint8Array) return new Uint8Array(data).buffer;
    return data.arrayBuffer();
  }
  const blob = blobs.get(url);
  if (!blob) throw new Error('asset not available');
  return blob.arrayBuffer();
}
