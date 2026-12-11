declare module 'laz-perf/lib/worker/index.js' {
  interface ChunkDecoder {
    open(format: number, length: number, pointer: number): void;
    getPoint(pointer: number): void;
    delete(): void;
  }
  export interface Codec {
    HEAPU8: Uint8Array;
    _malloc(bytes: number): number;
    _free(pointer: number): void;
    ChunkDecoder: new () => ChunkDecoder;
  }
  export function createLazPerf(options: { locateFile: (name: string) => string }): Promise<Codec>;
}
