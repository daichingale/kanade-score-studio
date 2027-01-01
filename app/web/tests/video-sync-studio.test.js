const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const {parseHTML} = require('linkedom');
const C = require('../src/core.js');
const R = require('../src/renderer.js');
const S = require('../src/video-sync.js');

test('opening an anchor keeps numeric focus optional and nudging previews until saved', async () => {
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
  const time = byId('anchor-edit-time');
  Object.defineProperty(time, 'valueAsNumber', {get: () => time.value ? Number(time.value) : NaN});
  const controls = byId('anchor-edit-controls');
  let focusedElement;
  time.focus = controls.focus = function() { focusedElement = this; };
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
