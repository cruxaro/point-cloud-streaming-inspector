import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { Inspector } from '../src/core/inspector';

const scan = resolve('browser/fixtures/survey-offset.copc.laz');
const snapshot = (page: Page) => page.evaluate(() => window.inspector.snapshot());
const settled = async (page: Page) => {
  await expect.poll(async () => (await snapshot(page)).status, { timeout: 15_000 }).toMatch(/^(ready|limited)$/);
};
const draw = async (page: Page) => {
  await expect.poll(async () => (await snapshot(page)).pointsSubmitted).toBeGreaterThan(0);
};
async function pixels(page: Page) {
  return page.evaluate(() => new Promise<{ scan: number; cyan: number; hash: number }>(resolve => {
    requestAnimationFrame(() => {
      const canvas = document.querySelector('canvas')!;
      const gl = canvas.getContext('webgl2')!;
      const data = new Uint8Array(canvas.width * canvas.height * 4);
      gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, data);
      let scan = 0, cyan = 0, hash = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 2] >= 70 && data[i + 3] >= 110) scan++;
        if (data[i] < 130 && data[i + 1] > 165 && data[i + 2] > 175 && data[i + 3] > 185) cyan++;
        hash = (Math.imul(hash, 31) + data[i] + data[i + 1] * 3 + data[i + 2] * 5 + data[i + 3] * 7) | 0;
      }
      resolve({ scan, cyan, hash });
    });
  }));
}

test('production sample draws real pixels, uses only loopback, and reacts to a lower budget', async ({ page }) => {
  const urls = new Set<string>();
  page.context().on('request', request => urls.add(request.url()));
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  await settled(page);
  await draw(page);
  const high = await snapshot(page);
  expect((await pixels(page)).scan).toBeGreaterThan(2000);
  expect(high.bytesBeforeFirstDraw!).toBeLessThan(high.fileBytes!);
  await page.getByRole('button', { name: /^Low/ }).click();
  await expect(page.locator('#state')).toHaveText('Budget limited');
  const low = await snapshot(page);
  expect(low.charge.allocated).toBeLessThan(high.charge.allocated);
  expect(low.pointsSubmitted).toBeLessThan(high.pointsSubmitted);
  expect(low.charge.allocated).toBeLessThanOrEqual(low.charge.limit);
  expect(low.evictions).toBeGreaterThan(0);
  await page.getByRole('slider', { name: 'Target detail' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#detail-value')).toHaveText('3.25 px');
  expect([...urls].every(url => new URL(url).origin === new URL(page.url()).origin)).toBe(true);
  expect(errors).toEqual([]);
});

test('keyboard file picker opens a different local scan, highlights a chunk and exports a real trace', async ({ page }) => {
  await page.goto('/?empty');
  await page.getByRole('button', { name: 'Open sample' }).focus();
  await page.keyboard.press('Tab');
  const open = page.getByRole('button', { name: /Open file/ }).first();
  await expect(open).toBeFocused();
  expect(await open.evaluate(element => element.matches(':focus-visible'))).toBe(true);
  const chooser = page.waitForEvent('filechooser');
  await page.keyboard.press('o');
  await (await chooser).setFiles(scan);
  await settled(page);
  await draw(page);
  const before = await snapshot(page);
  expect(before.pointFormat).toBe(8);
  expect(before.origin![0]).toBeGreaterThan(90_000_000);
  expect(before.pointsSubmitted).toBeGreaterThan(1000);
  expect((await pixels(page)).scan).toBeGreaterThan(2000);
  const chunks = page.locator('#chunk-list button');
  await chunks.first().focus();
  await page.keyboard.press('ArrowDown');
  await expect(chunks.nth(1)).toBeFocused();
  const unselected = await pixels(page);
  await page.keyboard.press('Enter');
  await expect(chunks.nth(1)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('Projected spacing')).toBeVisible();
  await expect(page.locator('#selection-tag')).toBeVisible();
  await expect.poll(async () => (await pixels(page)).hash).not.toEqual(unselected.hash);
  const canvas = page.locator('canvas');
  await canvas.focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await snapshot(page)).pose.yaw).not.toBe(before.pose.yaw);
  await page.keyboard.press('f');
  await expect.poll(async () => (await snapshot(page)).pose.yaw).toBe(before.pose.yaw);
  const exporting = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export trace' }).click();
  const download = await exporting;
  const trace: ReturnType<Inspector['exportTrace']> = JSON.parse(await readFile((await download.path())!, 'utf8'));
  expect(trace.summary.dataset).toBe('survey-offset.copc.laz');
  expect(trace.summary.highlight).toHaveLength(4);
  expect(trace.events.some(e => e.type === 'page')).toBe(true);
  expect(trace.events.some(e => e.type === 'read' && e.read?.kind === 'chunk')).toBe(true);
  expect(trace.events.some(e => e.type === 'upload')).toBe(true);
  expect(trace.events.filter(e => e.type === 'upload').every(e => e.sourceSession === trace.summary.session && e.bytes! <= 4 * 1024 * 1024)).toBe(true);
  expect(trace.summary.invariant).toEqual({ budgetOverruns: 0, staleUploads: 0 });
  await page.getByRole('button', { name: 'Close scan' }).click();
  await expect(page.locator('#state')).toHaveText('No Scan');
  expect((await snapshot(page)).charge.allocated).toBe(0);
  expect((await snapshot(page)).charge.staged).toBe(0);
});

test('malformed hierarchy and truncated input recover through a local file drop on a narrow screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?empty');
  const data = await readFile(scan);
  await page.locator('#file').setInputFiles({ name: 'short.laz', mimeType: 'application/octet-stream', buffer: data.subarray(0, 200) });
  await expect(page.locator('#state')).toHaveText('Scan error');
  await expect(page.locator('#overlay-message')).toHaveText(/File is too short/);
  const unsupported = Buffer.from(data);
  unsupported.write('LASX', 0);
  await page.locator('#file').setInputFiles({ name: 'unsupported.laz', mimeType: 'application/octet-stream', buffer: unsupported });
  await expect(page.locator('#overlay-message')).toHaveText(/Unsupported file/);
  const malformed = Buffer.from(data);
  const offset = Number(malformed.readBigUInt64LE(469));
  const bytes = Number(malformed.readBigUInt64LE(477));
  for (let i = offset; i < offset + bytes; i += 32) {
    if (malformed.readInt32LE(i + 28) === -1) { malformed.writeBigUInt64LE(BigInt(malformed.length + 1), i + 16); break; }
  }
  await page.locator('#file').setInputFiles({ name: 'invalid-hierarchy.laz', mimeType: 'application/octet-stream', buffer: malformed });
  await expect(page.locator('#state')).toHaveText('Scan error');
  await expect(page.locator('#overlay-message')).toHaveText(/invalid byte range/i);
  await page.evaluate((base64) => {
    const buffer = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
    const drop = new DataTransfer();
    drop.items.add(new File([buffer], 'dropped-scan.laz', { type: 'application/octet-stream' }));
    document.querySelector('canvas')!.dispatchEvent(new DragEvent('drop', { dataTransfer: drop, bubbles: true, cancelable: true }));
  }, data.toString('base64'));
  await settled(page);
  await draw(page);
  await expect(page.getByRole('heading', { name: 'dropped-scan.laz' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Low 1' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('rapid movement and a switch during decode discard a deliberately delayed old result', async ({ page }) => {
  await page.addInitScript(() => {
    const NativeWorker = window.Worker;
    let holdNext = true;
    class DelayFirstDecode extends NativeWorker {
      set onmessage(handler: Worker['onmessage']) {
        super.onmessage = event => {
          if (holdNext && event.data.kind === 'decoded') {
            holdNext = false;
            Object.assign(window, { deliverSuperseded: () => handler?.call(this, event) });
          } else handler?.call(this, event);
        };
      }
    }
    window.Worker = DelayFirstDecode;
  });
  await page.goto('/');
  await page.waitForFunction(() => 'deliverSuperseded' in window);
  expect((await snapshot(page)).inFlight).toBe(1);
  await page.locator('#file').setInputFiles(scan);
  await page.evaluate(() => (window as unknown as { deliverSuperseded: () => void }).deliverSuperseded());
  await draw(page);
  const canvas = page.locator('canvas');
  await canvas.focus();
  for (const key of ['+', '+', 'ArrowLeft', 'ArrowDown', 'Shift+ArrowRight', '+', 'ArrowRight', 'F']) {
    await page.keyboard.press(key);
  }
  await settled(page);
  const trace = await page.evaluate(() => window.inspector.exportTrace());
  expect(trace.summary.session).toBe(2);
  expect(trace.summary.dataset).toBe('survey-offset.copc.laz');
  expect(trace.summary.invariant).toEqual({ budgetOverruns: 0, staleUploads: 0 });
  expect(trace.events.every(e => e.session === 2 && (e.type !== 'upload' || e.sourceSession === 2))).toBe(true);
});

test('WebGL context loss releases buffers and offers a successful retry', async ({ page }) => {
  await page.goto('/');
  await draw(page);
  await page.evaluate(() => {
    const gl = document.querySelector('canvas')!.getContext('webgl2')!;
    const loss = gl.getExtension('WEBGL_lose_context')!;
    loss.loseContext();
    Object.assign(window, { restoreContext: () => loss.restoreContext() });
  });
  await expect(page.locator('#state')).toHaveText('Graphics error');
  expect((await snapshot(page)).charge.allocated).toBe(0);
  await page.evaluate(() => (window as unknown as { restoreContext: () => void }).restoreContext());
  await expect(page.getByText(/WebGL is available again/)).toBeVisible();
  await page.getByRole('button', { name: 'Retry graphics' }).click();
  await draw(page);
});

test('unavailable WebGL2 explains how to recover', async ({ page }) => {
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      value(this: HTMLCanvasElement, kind: string, ...args: unknown[]) {
        return kind === 'webgl2' ? null : Reflect.apply(getContext, this, [kind, ...args]);
      },
    });
  });
  await page.goto('/');
  await expect(page.locator('#state')).toHaveText('Graphics error');
  await expect(page.getByText(/Enable hardware acceleration/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Retry graphics' })).toBeVisible();
});
