import type { ReadNote } from './source';
import type { Reason } from './scheduler';

export type EventName = 'open' | 'header' | 'read' | 'queued' | 'job' | 'decode' | 'decoded' | 'page' |
  'upload' | 'evict' | 'discard' | 'budget' | 'detail' | 'error' | 'replay-start' | 'camera-stop' |
  'converged' | 'limited' | 'frame' | 'close' | 'inspect';
export type TraceEvent = {
  type: EventName; time: number; session: number; node?: string; reason?: Reason | string;
  read?: ReadNote; points?: number; interval?: number; moving?: boolean; note?: string;
  bytes?: number; ms?: number; queue?: number; allocated?: number; reserved?: number; staged?: number;
  limit?: number; wasm?: number; sourceSession?: number;
};
const EVENT_CAP = 8192;
const LATEST_CAP = 8192;

export class Telemetry {
  private events: TraceEvent[] = [];
  private index = 0;
  readonly latest = new Map<string, TraceEvent>();
  readonly started = performance.timeOrigin + performance.now();
  bytes = 0;
  reads = 0;
  firstDraw?: { time: number; bytes: number; points: number };
  points = 0;
  peakPoints = 0;
  evictions = 0;
  frames: number[] = [];
  moveFrames: number[] = [];
  maxWasm = 0;
  staleUploads = 0;
  constructor(readonly session: number, readonly dataset: string) {}

  record(type: EventName, options: Partial<Omit<TraceEvent, 'type' | 'session'>> = {}) {
    const event: TraceEvent = { time: performance.timeOrigin + performance.now(), session: this.session, ...options, type };
    if (this.events.length < EVENT_CAP) this.events.push(event);
    else { this.events[this.index] = event; this.index = (this.index + 1) % EVENT_CAP; }
    if (event.node && type !== 'read' && type !== 'inspect') {
      this.latest.delete(event.node);
      this.latest.set(event.node, event);
      if (this.latest.size > LATEST_CAP) this.latest.delete(this.latest.keys().next().value!);
    }
    if (event.read) { this.bytes += event.read.bytes; this.reads++; }
    if (type === 'evict') this.evictions++;
    if (type === 'upload' && event.sourceSession !== event.session) this.staleUploads++;
    if (event.wasm) this.maxWasm = Math.max(this.maxWasm, event.wasm);
    if (type === 'frame') {
      this.points = event.points ?? 0;
      this.peakPoints = Math.max(this.peakPoints, this.points);
      if (this.points && !this.firstDraw) this.firstDraw = { time: event.time, bytes: this.bytes, points: this.points };
      if (event.interval !== undefined) {
        this.frames.push(event.interval);
        if (this.frames.length > 120) this.frames.shift();
        if (event.moving && this.moveFrames.length < 3600) this.moveFrames.push(event.interval);
      }
    }
    return event;
  }
  history() { return this.events.slice(this.index).concat(this.events.slice(0, this.index)); }
  recent(limit: number) {
    const output: TraceEvent[] = [];
    for (let i = 0; i < this.events.length && output.length < limit; i++) {
      const event = this.events[(this.index + this.events.length - 1 - i) % this.events.length];
      if (!['frame', 'read', 'queued'].includes(event.type)) output.push(event);
    }
    return output;
  }
}

export function percentiles(values: number[]) {
  if (!values.length) return { count: 0, p50: null, p95: null, p99: null };
  const sorted = [...values].sort((a, b) => a - b);
  const at = (p: number) => sorted[Math.ceil(sorted.length * p) - 1];
  return { count: values.length, p50: at(0.50), p95: at(0.95), p99: at(0.99) };
}
