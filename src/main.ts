import '@fontsource-variable/inter/index.css';
import '@fontsource/ibm-plex-mono/latin-400.css';
import '@fontsource/ibm-plex-mono/latin-500.css';
import './style.css';
import { Inspector, type ChunkState } from './core/inspector';
import { MiB } from './core/source';
import { percentiles, type TraceEvent } from './core/telemetry';
import type { Reason } from './core/scheduler';
import { icon } from './icons';
import sample from './sample.json';

const root = document.querySelector<HTMLDivElement>('#app')!;
root.innerHTML = `
  <header class="topbar">
    <div class="brand"><span class="brand-mark">${icon('brand', 25)}</span><h1>Point Cloud <span>Streaming Inspector</span></h1></div>
    <div class="top-actions">
      <button id="sample" class="button secondary">${icon('cube')} <span>Open sample</span></button>
      <button id="open" class="button primary">${icon('folder')} <span>Open file</span><kbd>O</kbd></button>
      <input id="file" type="file" accept=".laz,application/octet-stream" aria-label="Open local COPC file" hidden>
    </div>
  </header>
  <main class="workspace">
    <div class="left">
      <section class="panel viewport-panel" aria-labelledby="viewport-title">
        <div class="viewport-header">
          <div class="dataset"><div class="dataset-icon">${icon('cube', 19)}</div><div class="dataset-text">
            <h2 id="viewport-title">Viewport</h2><div id="dataset-meta" class="dataset-meta">COPC viewport</div>
          </div></div>
          <div class="viewport-actions">
            <div class="select-shell color-select"><select id="color" aria-label="Point colors"><option value="elevation">Elevation</option><option value="rgb">Source RGB</option></select>${icon('chevron', 13)}</div>
            <button id="close" title="Close scan" aria-label="Close scan" class="icon-button">${icon('close')}</button>
          </div>
        </div>
        <div id="view" class="view">
          <canvas id="canvas" tabindex="0" aria-label="3D point cloud viewport. Arrow keys orbit, Shift with arrows pans, plus and minus zoom, and F fits the scan."></canvas>
          <div class="viewport-label"><span class="mini-grid">${icon('grid', 14)}</span><span>PERSPECTIVE</span></div>
          <div class="view-tools" aria-label="Viewport controls">
            <button id="fit" class="icon-button" title="Fit scan (F)" aria-label="Fit scan">${icon('fit', 17)}</button>
            <button id="zoom-in" class="icon-button" title="Zoom in (+)" aria-label="Zoom in">${icon('plus', 17)}</button>
            <button id="zoom-out" class="icon-button" title="Zoom out (−)" aria-label="Zoom out">${icon('minus', 17)}</button>
          </div>
          <div id="selection-tag" class="selection-tag" hidden></div>
          <div class="view-bottom">
            <svg id="axes" viewBox="0 0 76 76" width="71" height="71" aria-label="World axes" role="img">
              <circle cx="38" cy="38" r="28" fill="#101820" fill-opacity=".68" stroke="#283641" stroke-dasharray="2 4"/>
              <line x1="38" y1="38" id="axis-x"/><line x1="38" y1="38" id="axis-y"/><line x1="38" y1="38" id="axis-z"/>
              <circle cx="38" cy="38" r="2.8" fill="#b5c3cf"/><text id="label-x">X</text><text id="label-y">Y</text><text id="label-z">Z</text>
            </svg>
            <div class="elevation-key" id="legend"><span id="legend-max">High</span><i></i><span id="legend-min">Low</span></div>
          </div>
          <div id="overlay" class="overlay" hidden>
            <div class="overlay-content"><div id="overlay-icon" class="overlay-icon">${icon('cube', 27)}</div>
              <h3 id="overlay-title"></h3><p id="overlay-message"></p>
              <button id="recovery" class="button primary"></button>
            </div>
          </div>
          <div id="drop" class="drop" hidden>${icon('folder', 26)}<strong>Drop a COPC scan here</strong></div>
        </div>
        <div class="viewport-footer"><span><b>Drag</b> Orbit <b>Shift + drag</b> Pan <b>Scroll</b> Zoom</span>
          <button id="replay" class="text-button">${icon('play', 13)} <span>Dive-and-Orbit</span></button>
        </div>
      </section>
      <section class="stats" aria-label="Run metrics">
        <div class="stat"><div class="stat-label">${icon('database', 13)} Bytes read</div><strong id="bytes">—</strong><small id="read-count">No ranges read</small></div>
        <div class="stat"><div class="stat-label">${icon('layers', 13)} Points submitted for drawing</div><strong id="points">—</strong><small id="chunk-count">No resident chunks</small></div>
        <div class="stat"><div class="stat-label">${icon('cube', 13)} Point-buffer capacity</div><strong id="memory">—</strong><small id="memory-cap">Allocated on GPU</small></div>
        <div class="stat"><div class="stat-label">${icon('activity', 13)} Frame interval</div><div class="frame-stat"><strong id="frame-time">—</strong><svg id="spark" viewBox="0 0 70 24" width="63" height="24" aria-hidden="true"><polyline fill="none" stroke="currentColor" stroke-width="1.4"/></svg></div><small>rAF median · last 120 frames</small></div>
      </section>
      <section class="panel activity" aria-labelledby="activity-title">
        <div class="section-head"><h2 id="activity-title">${icon('activity', 16)} Activity</h2><button id="trace" class="button secondary compact">${icon('download', 14)} Export trace</button></div>
        <div id="events" class="events" aria-label="Recent streaming events"></div>
      </section>
    </div>
    <aside class="sidebar" aria-label="Streaming inspector">
      <section class="panel streaming" aria-labelledby="streaming-title">
        <div class="section-head"><h2 id="streaming-title">${icon('sliders', 16)} Streaming</h2><span id="state" class="state" role="status"></span></div>
        <div class="controls">
          <label class="control-label" for="budget">Point-buffer budget <output id="budget-value">24 MiB</output></label>
          <input id="budget" type="range" min="0.25" max="128" step="0.25" value="24">
          <div class="segment" aria-label="Budget presets">
            <button data-budget="1">Low <span>1</span></button><button data-budget="24">Balanced <span>24</span></button><button data-budget="96">High <span>96</span></button>
          </div>
          <label class="control-label detail-label" for="detail">Target detail <output id="detail-value">3 px</output></label>
          <input id="detail" type="range" min="1" max="20" step="0.25" value="3">
          <div class="slider-ends"><span>Finer</span><span>Coarser</span></div>
          <div id="condition" class="condition"></div>
          <div class="work-status"><span>Queue <b id="queue">0</b></span><span>In flight <b id="in-flight">0</b></span></div>
        </div>
      </section>
      <section class="panel chunks" aria-labelledby="chunk-title">
        <div class="section-head"><h2 id="chunk-title">${icon('layers', 16)} Chunks</h2>
          <div class="select-shell"><select id="filter" aria-label="Filter chunks"><option value="view">In view</option><option value="all">All known</option><option value="resident">Resident</option><option value="limited">Limited</option></select>${icon('chevron', 12)}</div>
        </div>
        <div class="chunk-table">
          <div class="chunk-columns" aria-hidden="true"><span>Octree key</span><span>Points</span><span>State</span></div>
          <div id="chunk-list" class="chunk-list" aria-label="Octree chunks"></div>
        </div>
        <div class="details" id="details"><div class="empty-details">Select a chunk to inspect its bounds and streaming state.</div></div>
      </section>
      <div class="local-note">${icon('shield', 15)} Local scan processing <span>v0.1.0</span></div>
    </aside>
  </main>`;

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id)! as T;
const app = new Inspector($<HTMLCanvasElement>('canvas'));
const fileControl = $<HTMLInputElement>('file');
const budget = $<HTMLInputElement>('budget');
const detail = $<HTMLInputElement>('detail');
const filter = $<HTMLSelectElement>('filter');
const list = $('chunk-list');
const canvas = app.canvas;
const integer = new Intl.NumberFormat('en-US');
const fmt = (n: number) => integer.format(n);
const short = (n: number) => n >= 1e6 ? `${(n / 1e6).toFixed(2)} M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)} k` : fmt(n);
function size(n: number, digits = 2) {
  if (n >= MiB) return `${(n / MiB).toFixed(digits)} MiB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KiB`;
  return `${fmt(n)} B`;
}
function write(id: string, value: string) {
  const element = $(id);
  if (element.textContent !== value) element.textContent = value;
}
function html(id: string, value: string) {
  const element = $(id);
  if (element.dataset.content !== value) {
    element.innerHTML = value;
    element.dataset.content = value;
  }
}
const escape = (value: string) => value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const reasonText: Record<Reason, [string, string]> = {
  'outside-view': ['Outside view', 'The chunk’s bounds are outside the current view.'],
  'below-detail': ['Below threshold', 'The current view can use the coarser parent. Zoom in or choose a finer target to request this chunk.'],
  'hierarchy': ['Hierarchy', 'The octree entry points to a hierarchy page that must load before its chunks can be requested.'],
  'empty': ['Empty', 'This node has no point payload. Its children can still provide detail.'],
  'queued': ['Waiting', 'The view needs this chunk. It is waiting for a read and decode slot.'],
  'reading': ['Reading', 'Reading this chunk’s compressed byte range.'],
  'decoding': ['Decoding', 'The worker is decoding this chunk. Coarser resident points stay visible.'],
  'uploading': ['Uploading', 'Decoded points are waiting for the next GPU upload slot.'],
  'resident': ['Resident', 'This chunk is allocated in a point buffer and serves the current detail plan.'],
  'cached': ['Cached', 'This chunk is resident and can be reused when the camera moves.'],
  'budget-limited': ['Budget limited', 'The point-buffer budget is used by higher-priority chunks. Raise it or choose a coarser target.'],
  'staging-limit': ['Staging limit', 'This chunk exceeds the decoder staging allowance for a single job.'],
  'evicted': ['Evicted', 'The point buffer was released to make room for another chunk.'],
  'view-changed': ['Reprioritized', 'The camera or detail target changed before this job was needed.'],
  'malformed': ['Invalid chunk', 'The chunk failed validation.'],
};
const eventNames: Record<string, string> = {
  open: 'Open requested', header: 'Hierarchy ready', job: 'Read requested', decode: 'Decode started',
  decoded: 'Decode complete', page: 'Hierarchy page loaded', upload: 'Upload submitted', evict: 'Buffer evicted',
  discard: 'Job discarded', budget: 'Budget changed', detail: 'Detail target changed', error: 'Scan error',
  'replay-start': 'Dive-and-Orbit started', 'camera-stop': 'Camera stopped', converged: 'Detail target reached',
  limited: 'Replay settled with a limit', inspect: 'Chunk selected',
};

let isSample = false;
function openSample() {
  isSample = true;
  app.open({ kind: 'sample', url: new URL('samples/autzen.copc.laz', document.baseURI).href, bytes: sample.bytes }, sample.name, sample.bytes);
}
function openFile(file?: File) {
  if (!file) return;
  isSample = false;
  app.open({ kind: 'file', file }, file.name, file.size);
}
$('open').onclick = () => fileControl.click();
$('sample').onclick = openSample;
fileControl.onchange = () => { openFile(fileControl.files?.[0]); fileControl.value = ''; };
$('close').onclick = () => app.close();
$('fit').onclick = () => { app.camera.reset(); app.moved(); };
$('zoom-in').onclick = () => { app.camera.zoom(-240); app.moved(); };
$('zoom-out').onclick = () => { app.camera.zoom(240); app.moved(); };
$('replay').onclick = () => app.isReplaying ? app.moved() : app.startReplay();
$('trace').onclick = () => {
  const url = URL.createObjectURL(new Blob([JSON.stringify(app.exportTrace(), null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `copc-trace-${app.trace?.session ?? 'run'}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
};
budget.oninput = () => app.setBudget(budget.valueAsNumber);
detail.oninput = () => app.setDetail(detail.valueAsNumber);
filter.onchange = () => render();
$<HTMLSelectElement>('color').onchange = e => { app.rgb = (e.target as HTMLSelectElement).value === 'rgb'; render(); };
for (const button of document.querySelectorAll<HTMLButtonElement>('[data-budget]')) {
  button.onclick = () => app.setBudget(Number(button.dataset.budget));
}
list.addEventListener('click', e => {
  const id = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-node]')?.dataset.node;
  if (id) app.choose(id);
});
list.addEventListener('keydown', e => {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  const button = e.target as HTMLButtonElement;
  if (button.parentElement !== list) return;
  e.preventDefault();
  const next = (e.key === 'ArrowDown' ? button.nextElementSibling : button.previousElementSibling) as HTMLElement | null;
  next?.focus();
});

let pointers = new Map<number, { x: number; y: number }>();
canvas.addEventListener('pointerdown', e => {
  if (e.button !== 0 && e.button !== 1 && e.button !== 2) return;
  canvas.focus({ preventScroll: true });
  canvas.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
});
canvas.addEventListener('pointermove', e => {
  const old = pointers.get(e.pointerId);
  if (!old || !app.header) return;
  const dx = e.clientX - old.x, dy = e.clientY - old.y;
  const other = [...pointers].find(([id]) => id !== e.pointerId)?.[1];
  if (other) {
    const oldDistance = Math.hypot(old.x - other.x, old.y - other.y);
    const newDistance = Math.hypot(e.clientX - other.x, e.clientY - other.y);
    if (oldDistance > 0 && newDistance > 0) app.camera.zoom(Math.log(oldDistance / newDistance) / 0.0014);
    app.camera.pan(dx / 2, dy / 2);
  } else if (e.shiftKey || (e.buttons & 6)) app.camera.pan(dx, dy);
  else app.camera.orbit(dx, dy);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  app.moved();
});
for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(event, e => pointers.delete((e as PointerEvent).pointerId));
}
canvas.addEventListener('wheel', e => {
  if (!app.header) return;
  e.preventDefault();
  app.camera.zoom(e.deltaY * (e.deltaMode === 1 ? 15 : e.deltaMode === 2 ? 300 : 1));
  app.moved();
}, { passive: false });
canvas.addEventListener('contextmenu', e => e.preventDefault());
document.addEventListener('keydown', e => {
  const target = e.target as HTMLElement;
  if (e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName)) return;
  if (e.key.toLowerCase() === 'o') { e.preventDefault(); fileControl.click(); }
  if (!app.header) return;
  if (e.key.toLowerCase() === 'f') { e.preventDefault(); app.camera.reset(); app.moved(); }
  if (target !== canvas) return;
  const motion: Record<string, [number, number]> = { ArrowLeft: [-24, 0], ArrowRight: [24, 0], ArrowUp: [0, -24], ArrowDown: [0, 24] };
  if (motion[e.key]) {
    e.preventDefault();
    if (e.shiftKey) app.camera.pan(...motion[e.key]);
    else app.camera.orbit(...motion[e.key]);
    app.moved();
  } else if (['+', '=', '-', '_'].includes(e.key)) {
    e.preventDefault();
    app.camera.zoom(e.key === '+' || e.key === '=' ? -200 : 200);
    app.moved();
  }
});
let dragCount = 0;
document.addEventListener('dragenter', e => {
  if (!e.dataTransfer?.types.includes('Files')) return;
  e.preventDefault();
  dragCount++;
  $('drop').hidden = false;
});
document.addEventListener('dragover', e => {
  if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
});
document.addEventListener('dragleave', () => { if (--dragCount <= 0) { $('drop').hidden = true; dragCount = 0; } });
document.addEventListener('drop', e => {
  if (!e.dataTransfer?.files.length) return;
  e.preventDefault();
  dragCount = 0;
  $('drop').hidden = true;
  openFile(e.dataTransfer.files[0]);
});

function chunkRow({ node, reason }: ChunkState) {
  return `<button class="chunk-row ${node.id === app.selected ? 'selected' : ''}" data-node="${node.id}" aria-pressed="${node.id === app.selected}">
    <span>${node.id}</span><span>${node.count >= 0 ? short(node.count) : '—'}</span>
    <span class="chunk-state ${reason}"><i></i>${reasonText[reason][0]}</span></button>`;
}
function displayEvent(event: TraceEvent) {
  const elapsed = Math.max(0, (event.time - (app.trace?.started ?? event.time)) / 1000);
  let value = event.bytes !== undefined ? size(event.bytes) : event.ms !== undefined ? `${event.ms.toFixed(1)} ms` : '';
  if (event.note) value = event.note;
  return `<div class="event-row"><time>${elapsed.toFixed(3)} s</time><i class="event-dot ${event.type}"></i>
    <strong>${eventNames[event.type] ?? event.type}</strong><span class="event-node">${event.node ?? ''}</span><span class="event-value">${escape(value)}</span></div>`;
}
function slider(input: HTMLInputElement, value: number) {
  input.value = String(value);
  input.style.setProperty('--fill', `${100 * (value - Number(input.min)) / (Number(input.max) - Number(input.min))}%`);
}
function render() {
  const trace = app.trace;
  const h = app.header;
  const open = !!h;
  const filename = trace?.dataset;
  write('viewport-title', isSample && filename ? 'Autzen Stadium' : filename ?? 'Viewport');
  write('dataset-meta', h ? `${fmt(h.count)} points · ${size(h.size)}` : filename ?? 'Local COPC viewer');
  const stateLabel = { idle: 'No Scan', opening: 'Opening', streaming: 'Streaming', ready: 'Detail ready',
    limited: 'Budget limited', error: 'Scan error', graphics: 'Graphics error' }[app.status];
  const state = $('state');
  state.className = `state ${app.status}`;
  write('state', stateLabel);
  const overlay = $('overlay');
  overlay.hidden = !(app.status === 'idle' || app.status === 'graphics' || app.status === 'error' || app.status === 'opening');
  if (!overlay.hidden) {
    const error = app.status === 'graphics' || app.status === 'error';
    const opening = app.status === 'opening';
    html('overlay-icon', icon(error ? 'warning' : 'cube', 27));
    write('overlay-title', error ? (app.status === 'graphics' ? 'Graphics unavailable' : 'Could not open scan') : opening ? 'Opening scan' : 'Open a COPC scan');
    write('overlay-message', error ? app.message : opening ? 'Reading the header and root hierarchy.' : 'Choose a .laz file or drop it into the viewport.');
    const recovery = $<HTMLButtonElement>('recovery');
    recovery.hidden = opening;
    write('recovery', app.status === 'graphics' ? 'Retry graphics' : 'Open file');
    recovery.onclick = () => app.status === 'graphics' ? app.retry() : fileControl.click();
  }
  $<HTMLButtonElement>('replay').disabled = !trace?.firstDraw;
  html('replay', `${icon(app.isReplaying ? 'pause' : 'play', 13)} <span>${app.isReplaying ? 'Stop replay' : 'Dive-and-Orbit'}</span>`);
  for (const id of ['fit', 'zoom-in', 'zoom-out']) $<HTMLButtonElement>(id).disabled = !open;
  $<HTMLButtonElement>('close').disabled = !(open || filename || app.canRetry);
  $<HTMLButtonElement>('trace').disabled = !trace;
  const colorSelect = $<HTMLSelectElement>('color');
  colorSelect.disabled = !open;
  colorSelect.options[1].textContent = h?.format === 6 ? 'Intensity' : 'Source RGB';
  $('legend').hidden = app.rgb || !open;
  if (h) {
    write('legend-max', `${fmt(Math.round(h.bounds.max[2] + h.origin[2]))}`);
    write('legend-min', `${fmt(Math.round(h.bounds.min[2] + h.origin[2]))}`);
  }
  write('budget-value', `${app.ledger.limit / MiB} MiB`);
  write('detail-value', `${app.detail} px`);
  slider(budget, app.ledger.limit / MiB);
  slider(detail, app.detail);
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-budget]')) {
    button.setAttribute('aria-pressed', String(Number(button.dataset.budget) * MiB === app.ledger.limit));
  }
  write('queue', fmt(app.queue));
  write('in-flight', fmt(app.activeCount));
  const limited = app.limitedCount;
  $('condition').className = `condition${limited ? ' constrained' : ''}`;
  write('condition', limited ? `${fmt(limited)} requested chunks exceed the active limits.` : app.status === 'ready'
    ? 'Requested detail is resident.' : app.status === 'streaming' ? 'Prioritizing coarse coverage and visible detail.' : 'Finer targets request smaller octree chunks.');
  write('bytes', trace ? size(trace.bytes) : '—');
  write('read-count', trace ? `${fmt(trace.reads)} bounded range reads` : 'No ranges read');
  write('points', trace ? fmt(trace.points) : '—');
  write('chunk-count', `${fmt(app.residentCount)} resident chunks`);
  write('memory', trace ? size(app.ledger.allocated) : '—');
  write('memory-cap', `Allocated of ${app.ledger.limit / MiB} MiB budget`);
  const median = percentiles(trace?.frames ?? []).p50;
  write('frame-time', median === null ? '—' : `${median.toFixed(1)} ms`);
  const recent = trace?.frames.slice(-29) ?? [];
  const maxFrame = Math.max(22, ...recent);
  $('spark').querySelector('polyline')!.setAttribute('points', recent.map((n, i) => `${i * 2.5},${23 - 20 * n / maxFrame}`).join(' '));
  html('events', trace?.recent(5).map(displayEvent).join('') || '<p class="empty-list">Streaming events will appear here.</p>');

  const rows = app.nodes(filter.value, 120);
  if (!open || !list.contains(document.activeElement)) {
    html('chunk-list', rows.map(chunkRow).join('') || '<p class="empty-list">No chunks in this view.</p>');
  } else {
    for (const row of list.querySelectorAll<HTMLButtonElement>('button')) {
      const isSelected = app.selected === row.dataset.node;
      row.classList.toggle('selected', isSelected);
      row.setAttribute('aria-pressed', String(isSelected));
      const current = rows.find(item => item.node.id === row.dataset.node);
      const status = row.querySelector<HTMLElement>('.chunk-state');
      if (status && current && !status.classList.contains(current.reason)) {
        status.className = `chunk-state ${current.reason}`;
        status.innerHTML = `<i></i>${reasonText[current.reason][0]}`;
      }
    }
  }
  const selected = app.selected && app.state(app.selected);
  if (selected) {
    const { reason, node, pixels } = selected;
    const latest = trace?.latest.get(node.id);
    const keyTag = $('selection-tag');
    keyTag.hidden = false;
    keyTag.textContent = `L${node.key[0]} · ${node.id}`;
    html('details', `<div class="detail-head"><h3>${node.id}</h3><span class="chunk-state ${reason}"><i></i>${reasonText[reason][0]}</span></div>
      <dl><div><dt>Octree level</dt><dd>${node.key[0]}</dd></div><div><dt>Point count</dt><dd>${node.count < 0 ? 'Pending page' : fmt(node.count)}</dd></div>
      <div><dt>Byte range</dt><dd title="${node.offset} through ${node.offset + node.bytes - 1}">${node.bytes ? `${fmt(node.offset)}–${fmt(node.offset + node.bytes - 1)}` : 'None'}</dd></div>
      <div><dt>Projected spacing</dt><dd>${pixels < 0 ? 'Outside view' : `≈ ${pixels.toFixed(2)} px`}</dd></div>
      <div><dt>Latest event</dt><dd>${latest ? eventNames[latest.type] ?? latest.type : 'Hierarchy entry found'}</dd></div></dl>
      <p class="chunk-reason">${reasonText[reason][1]}</p>`);
  } else {
    $('selection-tag').hidden = true;
    html('details', '<div class="empty-details">Select a chunk to inspect its bounds and find out why it is coarse or waiting.</div>');
  }

  const view = app.camera.view();
  for (const [axis, i] of [['x', 0], ['y', 1], ['z', 2]] as const) {
    const x = 38 + view.right[i] * 22, y = 38 - view.up[i] * 22;
    const line = document.getElementById(`axis-${axis}`)!;
    const label = document.getElementById(`label-${axis}`)!;
    line.setAttribute('x2', String(x));
    line.setAttribute('y2', String(y));
    label.setAttribute('x', String(x + 7 * Math.sign(x - 38)));
    label.setAttribute('y', String(y + 5 * Math.sign(y - 38)));
  }
}
app.onChange = render;
setInterval(render, 125);
render();

declare global { interface Window { inspector: {
  snapshot: () => ReturnType<Inspector['snapshot']>;
  exportTrace: () => ReturnType<Inspector['exportTrace']>;
  startReplay: () => void;
  setBudget: (mib: number) => void;
  setDetail: (px: number) => void;
}; } }
window.inspector = {
  snapshot: () => app.snapshot(), exportTrace: () => app.exportTrace(), startReplay: () => app.startReplay(),
  setBudget: n => app.setBudget(n), setDetail: n => app.setDetail(n),
};
if (!new URLSearchParams(location.search).has('empty')) openSample();
