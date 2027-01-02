const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const {parseHTML} = require('linkedom');
const C = require('../src/core.js');
const R = require('../src/renderer.js');
const S = require('../src/video-sync.js');

async function openStudio(globals = {}) {
  const webRoot = path.join(__dirname, '..');
  const {document} = parseHTML(readFileSync(path.join(webRoot, 'video-sync.html'), 'utf8'));
  const byId = id => document.getElementById(id);
  const video = byId('video');
  Object.assign(video, {
    duration: 4,
    readyState: 2,
    currentTime: 0,
    paused: true,
    pause() { this.paused = true; },
  });
  byId('preview').getContext = () => ({});
  const partSelect = byId('part');
  Object.defineProperty(partSelect, 'value', {get: () => String(partSelect.selectedIndex)});
  const sandbox = {
    document,
    KanadeCore: C,
    KanadeRenderer: R,
    KanadeVideoSync: S,
    Option: function(label, value) {
      const option = document.createElement('option');
      option.textContent = label;
      option.value = value;
      return option;
    },
    requestAnimationFrame: () => 1,
    sessionStorage: {getItem: () => null, removeItem() {}},
    ...globals,
  };
  sandbox.window = sandbox;
  vm.runInNewContext(readFileSync(path.join(webRoot, 'src/video-sync-studio.js'), 'utf8'), sandbox);

  byId('score-file').files = [{
    name: 'fixture.sync.json',
    text: async () => JSON.stringify({
      schema: S.sessionSchema,
      parts: [C.createScore()],
      anchors: [{tick: 0, video: 0.02}],
    }),
  }];
  await byId('score-file').onchange();
  return {document, byId, video};
}

test('opening an anchor keeps numeric focus optional and nudging previews until saved', async () => {
  const {document, byId, video} = await openStudio();
  const time = byId('anchor-edit-time');
  Object.defineProperty(time, 'valueAsNumber', {get: () => time.value ? Number(time.value) : NaN});
  const controls = byId('anchor-edit-controls');
  let focusedElement;
  time.focus = controls.focus = function() { focusedElement = this; };
  const edit = () => document.querySelector('[data-edit-anchor="0"]').click();
  const nudge = delta => document.querySelector(`[data-anchor-nudge="${delta}"]`).click();
  const savedTime = () => Number(document.querySelector('[data-video-time]').dataset.videoTime);

  edit();
  assert.ok(focusedElement === controls, 'opening the editor should not focus the numeric input');
  assert.equal(controls.getAttribute('tabindex'), '-1');
  nudge(-0.05);
  assert.equal(video.currentTime, 0);
  assert.equal(time.valueAsNumber, 0);
  video.paused = false;
  nudge(0.05);
  assert.equal(video.currentTime, 0.05);
  assert.equal(video.paused, true);
  assert.equal(savedTime(), 0.02);
  byId('anchor-edit-cancel').click();
  assert.equal(savedTime(), 0.02);

  edit();
  time.value = '3.99';
  nudge(0.05);
  assert.equal(video.currentTime, 4);
  assert.equal(time.valueAsNumber, 4);
  byId('anchor-editor').onsubmit({preventDefault() {}});
  assert.equal(savedTime(), 4);
});

test('export reports a decoder error that occurred before the media wait without timing out', async () => {
  let waitedForTimeout = false;
  let releaseAudio;
  const audioReady = new Promise(resolve => { releaseAudio = resolve; });
  const {document, byId} = await openStudio({
    MediaRecorder: {isTypeSupported: () => true},
    AudioContext: class {
      resume() { return audioReady; }
      async close() {}
    },
    AbortController,
    cancelAnimationFrame() {},
    clearInterval,
    clearTimeout(timer) { timer.cleared = true; },
    setTimeout(callback, delay) {
      const timer = {cleared: false};
      if (delay === 12000) queueMicrotask(() => {
        if (timer.cleared) return;
        waitedForTimeout = true;
        callback();
      });
      return timer;
    },
  });
  const createElement = document.createElement.bind(document);
  const source = createElement('video');
  Object.assign(source, {readyState: 0, pause() {}, load() {}});
  document.createElement = tag => tag === 'video' ? source : createElement(tag);
  byId('format').querySelector('option').selected = true;
  byId('preview').captureStream = () => {};
  const exportRun = byId('export').onclick();

  // The decoder fails while the audio context is still resuming.
  source.error = {code: 3};
  source.dispatchEvent(new document.defaultView.Event('error'));
  releaseAudio();
  await exportRun;

  assert.equal(byId('status').textContent, '書き出し用の動画を読み込めません。');
  assert.equal(waitedForTimeout, false);
  assert.equal(byId('cancel-export').hidden, true);
  assert.equal(byId('export').disabled, false);
});
