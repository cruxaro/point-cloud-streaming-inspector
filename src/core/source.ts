export const MiB = 1024 * 1024;
export const MAX_READ = 12 * MiB;
export type ReadKind = 'header' | 'metadata' | 'hierarchy' | 'chunk';
export type ReadNote = { kind: ReadKind; offset: number; bytes: number; node?: string };

export function checkRange(size: number, offset: number, bytes: number, limit = MAX_READ) {
  if (![size, offset, bytes].every(Number.isSafeInteger) ||
      offset < 0 || bytes <= 0 || bytes > limit || offset > size - bytes) {
    throw new Error('Truncated file or invalid byte range.');
  }
}

export class RangeSource {
  constructor(
    readonly size: number,
    private readonly get: (offset: number, bytes: number, signal?: AbortSignal) => Promise<ArrayBuffer>,
    private readonly onRead: (note: ReadNote) => void,
  ) {}
  async read(offset: number, bytes: number, kind: ReadKind, node?: string, signal?: AbortSignal) {
    checkRange(this.size, offset, bytes);
    signal?.throwIfAborted();
    const result = await this.get(offset, bytes, signal);
    this.onRead({ kind, offset, bytes: result.byteLength, node });
    if (result.byteLength !== bytes) throw new Error('The file ended during a byte-range read.');
    signal?.throwIfAborted();
    return new DataView(result);
  }
}

export type Input = { kind: 'file'; file: File } | { kind: 'sample'; url: string; bytes: number };

export function openSource(input: Input, onRead: (note: ReadNote) => void) {
  if (input.kind === 'file') {
    const file = input.file;
    return new RangeSource(file.size, (offset, bytes, signal) => new Promise((resolve, reject) => {
      const reader = new FileReader();
      const abort = () => reader.abort();
      const finish = () => signal?.removeEventListener('abort', abort);
      reader.onload = () => { finish(); resolve(reader.result as ArrayBuffer); };
      reader.onerror = () => { finish(); reject(new Error('The local file could not be read.')); };
      reader.onabort = () => { finish(); reject(new DOMException('Read cancelled', 'AbortError')); };
      signal?.addEventListener('abort', abort, { once: true });
      reader.readAsArrayBuffer(file.slice(offset, offset + bytes));
    }), onRead);
  }
  const url = new URL(input.url);
  if (url.origin !== location.origin) throw new Error('The included sample must be served by this app.');
  return new RangeSource(input.bytes, async (offset, bytes, signal) => {
    const end = offset + bytes - 1;
    const response = await fetch(url, { headers: { Range: `bytes=${offset}-${end}` }, signal, redirect: 'error' });
    if (response.status !== 206 || response.headers.get('Content-Range') !== `bytes ${offset}-${end}/${input.bytes}`) {
      await response.body?.cancel();
      throw new Error('The sample server did not return the requested range. Use the included loopback server.');
    }
    return response.arrayBuffer();
  }, onRead);
}
