import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { Camera, divePose, projectSpacing } from '../src/core/camera';
import { localPosition, nodeBounds, parsePage, readHeader, ROOT, validateChunk, type Header, type NodeInfo } from '../src/core/copc';
import { Hierarchy } from '../src/core/hierarchy';
import { acceptsSession, Ledger, Planner, pointBytes, QUEUE_CAP, stageBytes, STAGE_CAP } from '../src/core/scheduler';
import { checkRange, MAX_READ, MiB, RangeSource, type ReadNote } from '../src/core/source';
import { percentiles, Telemetry } from '../src/core/telemetry';

const fixture = await readFile(new URL('../browser/fixtures/survey-offset.copc.laz', import.meta.url));
function sourceFor(file = fixture, notes: ReadNote[] = []) {
  return new RangeSource(file.length, async (offset, length) => Uint8Array.from(file.subarray(offset, offset + length)).buffer,
    note => notes.push(note));
}
async function openRoot() {
  const source = sourceFor();
  const header = await readHeader(source);
  const data = await source.read(header.root.offset, header.root.bytes, 'hierarchy');
  const entries = parsePage(data, header, [0, 0, 0, 0]);
  const tree = new Hierarchy(header);
  tree.insert(entries, header.root);
  return { source, header, data, entries, tree };
}

test('ranges reject invalid offsets, oversized ranges, and provider truncation', async () => {
  checkRange(100, 99, 1);
  for (const [offset, length] of [[-1, 2], [4, 0], [97, 4], [Infinity, 1], [1.5, 2], [0, MAX_READ + 1]]) {
    assert.throws(() => checkRange(100, offset, length), /byte range/);
  }
  const source = new RangeSource(100, async () => new ArrayBuffer(3), () => {});
  await assert.rejects(source.read(8, 4, 'chunk'), /ended during/);
});

test('opening reads a bounded header and metadata; truncated files fail cleanly', async () => {
  const reads: ReadNote[] = [];
  const header = await readHeader(sourceFor(fixture, reads));
  assert.equal(header.format, 8);
  assert.equal(header.count, 16_384);
  assert.equal(reads[0].bytes, 589);
  assert.ok(reads.every(n => n.bytes < 1024));
  assert.ok(reads.reduce((total, n) => total + n.bytes, 0) < fixture.length / 15);
  await assert.rejects(readHeader(sourceFor(fixture.subarray(0, 430))), /too short/);
  await assert.rejects(readHeader(sourceFor(fixture.subarray(0, fixture.length - 1))), /offset|record|range/i);
});

test('hierarchy follows a child page and preserves entries without point payload', async () => {
  const { source, header, entries, tree } = await openRoot();
  const ref = entries.find(n => n.count === -1)!;
  assert.ok(ref);
  assert.ok(entries.some(n => n.count === 0 && n.offset === 0));
  const data = await source.read(ref.offset, ref.bytes, 'hierarchy', ref.id);
  const children = parsePage(data, header, ref.key);
  tree.insert(children, ref, ref.id);
  assert.ok(tree.nodes.get(ref.id)!.count > 0);
  assert.ok(tree.children.get(ref.id)!.length > 0);
  assert.equal([...tree.nodes.values()].reduce((sum, node) => sum + node.count, 0), header.count);
  assert.throws(() => tree.insert(children, ref, ref.id), /Unexpected/);
});

test('hierarchy rejects out-of-file, overlapping, and parentless references', async () => {
  const { header, data, entries } = await openRoot();
  const j = entries.findIndex(node => node.count < 0);
  data.setBigUint64(j * 32 + 16, BigInt(header.hierarchyEnd + 16), true);
  assert.throws(() => parsePage(data, header, [0, 0, 0, 0]), /byte range/);
  data.setBigUint64(j * 32 + 16, BigInt(header.root.offset), true);
  const overlapping = parsePage(data, header, [0, 0, 0, 0]);
  assert.throws(() => new Hierarchy(header).insert(overlapping, header.root), /Overlapping/);
  data.setInt32(j * 32, 12, true);
  assert.throws(() => parsePage(data, header, [0, 0, 0, 0]), /no parent/);
});

test('chunk preflight detects inconsistent counts and compressed layers', async () => {
  const { source, header, entries } = await openRoot();
  const node = entries.find(n => n.id === ROOT)!;
  const chunk = await source.read(node.offset, node.bytes, 'chunk', node.id);
  validateChunk(chunk, header, node);
  chunk.setUint32(header.length, node.count + 1, true);
  assert.throws(() => validateChunk(chunk, header, node), /count or length/);
  chunk.setUint32(header.length, node.count, true);
  chunk.setUint32(header.length + 4, 0xffffffff, true);
  assert.throws(() => validateChunk(chunk, header, node), /layer sizes/);
});

test('large survey origin retains millimetre differences after float32 upload', () => {
  const origin = 95_000_000.012;
  const a = Math.fround(localPosition(12, 0.001, 95_000_000, origin));
  const b = Math.fround(localPosition(13, 0.001, 95_000_000, origin));
  assert.ok(Math.abs(b - a - 0.001) < 1e-9);
  assert.equal(Math.fround(origin + a), Math.fround(origin + b));
});

test('planner reprioritizes after rapid movement, limits queue and keeps coarse coverage', async () => {
  const { header, tree } = await openRoot();
  const planner = new Planner(), camera = new Camera();
  camera.width = 1100; camera.height = 640;
  camera.fit(header.bounds);
  const view = camera.view();
  const plan = planner.plan(tree, header, view, 1, 24 * MiB, new Set());
  assert.ok(plan.queue.length > 1 && plan.queue.length <= QUEUE_CAP);
  assert.equal(plan.queue[0].node.id, ROOT);
  assert.ok(plan.wanted.size > plan.queue.length);
  camera.pose.target = [1e5, 1e5, 1e5];
  const moved = planner.plan(tree, header, camera.view(), 1, 24 * MiB, new Set());
  assert.equal(moved.queue.length, 0);
  camera.reset();
  const low = planner.plan(tree, header, camera.view(), 1, 32, new Set());
  assert.equal(low.limited.get(ROOT), 'budget-limited');
  const again = planner.plan(tree, header, camera.view(), 1, 32, new Set());
  assert.ok(!again.queue.some(item => item.node.id === ROOT));
});

test('frustum culls rear and off-axis boxes, and refinement has hysteresis', async () => {
  const { header, tree } = await openRoot();
  const camera = new Camera();
  camera.width = 1000; camera.height = 600; camera.fit(header.bounds);
  const root = tree.nodes.get(ROOT)!;
  const planner = new Planner();
  const view = camera.view();
  const spacing = planner.spacing(header, view, root);
  const threshold = spacing / 1.1;
  assert.equal(planner.plan(tree, header, view, threshold, 24 * MiB, new Set()).wanted.size, 1);
  assert.ok(planner.plan(tree, header, view, threshold * .8, 24 * MiB, new Set()).wanted.size > 1);
  assert.ok(planner.plan(tree, header, view, threshold, 24 * MiB, new Set()).wanted.size > 1);
  assert.equal(planner.plan(tree, header, view, threshold * 1.5, 24 * MiB, new Set()).wanted.size, 1);
  assert.ok(projectSpacing(view, nodeBounds(header, [0, 0, 0, 0]), header.spacing) > 0);
  assert.equal(projectSpacing(view, { min: [1e6, 0, 0], max: [1e6 + 10, 10, 10] }, 1), -1);
});

test('reservation charges the compressed copy and releases cancelled/staged and resident capacities', async () => {
  const { tree } = await openRoot();
  const node = tree.nodes.get(ROOT)!;
  const bytes = pointBytes(node), stage = stageBytes(node);
  assert.equal(stage, node.bytes * 2 + bytes + 512);
  const ledger = new Ledger(bytes * 2);
  assert.equal(ledger.admit(bytes, STAGE_CAP + 1), false);
  assert.equal(ledger.admit(bytes * 3, stage), false);
  assert.ok(ledger.admit(bytes, stage));
  assert.equal(ledger.admit(bytes, 1), false);
  ledger.allocate();
  ledger.finish();
  assert.equal(ledger.allocated, bytes);
  assert.equal(ledger.staged, 0);
  assert.ok(ledger.admit(bytes, stage));
  ledger.discardReservation();
  assert.equal(ledger.staged, stage);
  ledger.finish();
  ledger.release(bytes);
  assert.equal(ledger.allocated, 0);
  assert.equal(ledger.overruns, 0);
  assert.equal(ledger.peakCommitted, bytes * 2);
});

test('session gate and trace track actual draw and upload invariants', () => {
  assert.equal(acceptsSession(2, 1), false);
  assert.equal(acceptsSession(2, 2), true);
  const trace = new Telemetry(2, 'fixture.laz');
  trace.record('read', { read: { kind: 'header', offset: 0, bytes: 589 } });
  trace.record('frame', { points: 18, moving: true, interval: 16 });
  trace.record('upload', { sourceSession: 2, node: ROOT });
  assert.equal(trace.staleUploads, 0);
  assert.equal(trace.firstDraw?.bytes, 589);
  assert.equal(trace.peakPoints, 18);
  for (let i = 0; i < 9000; i++) trace.record('frame', { points: 18, interval: 16 + i % 3 });
  assert.equal(trace.history().length, 8192);
  assert.equal(trace.frames.length, 120);
  assert.equal(percentiles([16, 17, 19, 34]).p95, 34);
});

test('camera replay has a deterministic final pose independent of sampling', () => {
  const camera = new Camera();
  const focus: [number, number, number] = [2, -3, 1];
  assert.deepEqual(divePose(camera.overview, focus, 5.05), divePose(camera.overview, focus, 8.4));
  assert.deepEqual(divePose(camera.overview, focus, 5.05).target, focus);
});
