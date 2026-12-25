const assert = require('node:assert/strict');
const test = require('node:test');
const C = require('../src/core.js');
const S = require('../src/video-sync.js');
const R = require('../src/renderer.js');

test('tempo changes and fractional beats survive round trips', () => {
  const score = C.createScore();
  score.tempo = 120;
  score.measures = [
    {...score.measures[0]},
    {...score.measures[0], tempo: 60, time: {num: 3, den: 4}},
  ];
  const clock = S.clock(score);
  assert.deepEqual(clock.offsets, [0, C.TPQ * 4, C.TPQ * 7]);
  assert.equal(clock.duration, 5);
  assert.equal(clock.seconds(C.TPQ * 5.5), 3.5);
  const map = S.mapping(clock, [
    {tick: 0, video: 1}, {tick: C.TPQ * 4, video: 4}, {tick: C.TPQ * 7, video: 6},
  ]);
  assert.equal(map.videoAt(C.TPQ * 5.5), 5);
  assert.equal(map.tickAt(5), C.TPQ * 5.5);
  assert.ok(map.tickAt(0) < 0);
  assert.equal(S.mapping(clock, [{tick: C.TPQ * 4, video: 6}]).videoAt(0), 4);
});

test('anchors accept sorting and reject crossing, duplicate, and out-of-range points', () => {
  const first = {tick: 0, video: 2}, last = {tick: 300, video: 4};
  assert.deepEqual(S.validateAnchors([last, first], 300, 4), [first, last]);
  assert.throws(() => S.validateAnchors([first, last], 300, 3.8), /範囲/);
  assert.throws(() => S.validateAnchors([first, {...last, video: 1}], 300), /順序/);
  assert.throws(() => S.validateAnchors([first, {...last, tick: 0}], 300), /順序/);
});

test('auto sync finds an offset and tempo scale from a non-repeating rhythm', () => {
  let score = C.createScore();
  score = C.addMeasure(C.addMeasure(score));
  score.tempo = 120;
  const clock = S.clock(score);
  const attacks = [0, 1, 2.75, 4.5, 5, 7.25, 10.5].map(beat => C.TPQ * beat);
  const rate = 100;
  const duration = 9;
  const edges = new Float32Array(duration * rate);
  for (const tick of attacks) edges[Math.round((1.37 + clock.seconds(tick) * 1.11) * rate)] = 1;
  const proposal = S.suggest(clock, attacks, {edges, rate}, duration);
  assert.ok(proposal);
  const map = S.mapping(clock, proposal);
  assert.ok(Math.abs(map.videoAt(0) - 1.37) < 0.04);
  assert.ok(Math.abs(map.videoAt(C.TPQ * 10.5) - (1.37 + 5.25 * 1.11)) < 0.06);
  assert.equal(S.suggest(clock, attacks, {edges: new Float32Array(edges.length), rate}, duration), null);
});

test('auto sync finds the performance after a minute of pre-roll', () => {
  let score = C.createScore();
  score = C.addMeasure(C.addMeasure(score));
  score.tempo = 120;
  const clock = S.clock(score);
  const attacks = [0, 1, 2.75, 4.5, 5, 7.25, 10.5].map(beat => C.TPQ * beat);
  const rate = 100;
  const duration = 72;
  const offset = 63.37;
  const edges = new Float32Array(duration * rate);
  // A few isolated sounds during setup should not beat the performance rhythm.
  for (const time of [2, 13.5, 41]) edges[Math.round(time * rate)] = 1;
  for (const tick of attacks) edges[Math.round((offset + clock.seconds(tick) * 1.11) * rate)] = 1;
  const proposal = S.suggest(clock, attacks, {edges, rate}, duration);
  assert.ok(proposal);
  const map = S.mapping(clock, proposal);
  assert.ok(Math.abs(map.videoAt(0) - offset) < 0.04);
  assert.ok(Math.abs(map.videoAt(attacks.at(-1)) - (offset + 5.25 * 1.11)) < 0.06);
});

test('auto sync recovers the same attacks from mono and opposite-phase stereo', () => {
  let score = C.createScore();
  score = C.addMeasure(C.addMeasure(score));
  score.tempo = 120;
  const clock = S.clock(score);
  const attacks = [0, 1, 2.75, 4.5, 5, 7.25, 10.5].map(beat => C.TPQ * beat);
  const sampleRate = 16000, duration = 9, offset = 1.37;
  const left = new Float32Array(sampleRate * duration);
  for (const attack of attacks) {
    const start = Math.round((offset + clock.seconds(attack) * 1.11) * sampleRate);
    for (let i = 0; i < 300; i++) left[start + i] = Math.sin(i * Math.PI / 11) * (1 - i / 300);
  }
  function envelope(...channels) {
    return S.audioEnvelope({sampleRate, length: left.length, numberOfChannels: channels.length,
      getChannelData: index => channels[index]});
  }
  const mono = S.suggest(clock, attacks, envelope(left), duration);
  assert.ok(mono && Math.abs(mono[0].video - offset) < 0.04);
  assert.deepEqual(S.suggest(clock, attacks, envelope(left, left.map(sample => -sample)), duration), mono);
});

test('the synchronized strip marks note onset without changing default SVG output', () => {
  const score = C.createScore();
  score.measures[0].events = [C.makeRest(4), C.makeNote({step: 'G', octave: 4, alter: 0}, 4)];
  assert.doesNotMatch(R.render(score, null, R.MOBILE, 0), /data-sync-note/);
  assert.match(R.render(score, null, {...R.MOBILE, syncStrip: true}, 0),
    new RegExp(`data-sync-note="${C.TPQ}" data-end="${C.TPQ * 2}" data-x="`));
});

test('playback and export ranges require ordered endpoints within the video', () => {
  assert.deepEqual(S.clipRange({start: 0.3, end: 0.4}, 3), {start: 0.3, end: 0.4});
  assert.equal(S.clipRange({start: 0, end: 0.05}, 3), null);
  assert.equal(S.clipRange({start: 2, end: 1}, 3), null);
  assert.equal(S.clipRange({start: 1, end: 3.1}, 3), null);
  assert.equal(S.clipRange({start: 1}, 3), null);
});

test('editing a timestamp preserves the score position and rejects out-of-order edits', () => {
  const points = [{tick: 0, video: 1}, {tick: 120, video: 2}, {tick: 240, video: 3}];
  const edited = S.updateAnchorTime(points, 1, 2.125, 240, 3);
  assert.deepEqual(edited[1], {tick: 120, video: 2.125});
  assert.equal(points[1].video, 2);
  assert.throws(() => S.updateAnchorTime(points, 1, 3, 240, 3), /順序/);
  assert.throws(() => S.updateAnchorTime(points, 1, 0.95, 240, 3), /順序/);
  assert.throws(() => S.updateAnchorTime(points, 2, 3.001, 240, 3), /範囲/);
  assert.throws(() => S.updateAnchorTime(points, 1, NaN, 240, 3), /範囲/);
});

test('saved sync projects retain a single range marker without creating a playable clip', () => {
  assert.deepEqual(S.savedRange({start: 0}, 3), {start: 0});
  assert.deepEqual(S.savedRange({end: 2}, 3), {end: 2});
  assert.deepEqual(S.savedRange({start: 0.5, end: 2}, 3), {start: 0.5, end: 2});
  assert.equal(S.savedRange({end: 4}, 3), null);
  assert.equal(S.savedRange({start: 2, end: 1}, 3), null);
  assert.equal(S.clipRange(S.savedRange({end: 2}, 3), 3), null);
});

test('auto sync refines a weak coarse match before rejecting the performance', () => {
  const clock = {
    offsets: [0, 7000],
    duration: 70,
    seconds: tick => tick / 100,
    ticks: seconds => seconds * 100,
  };
  const attacks = [
    0, 93, 339, 586, 816, 887, 1017, 1220, 1400, 1619,
    1889, 1972, 2274, 2427, 2607, 2802, 3120, 3427, 3593, 3860,
    3954, 4025, 4095, 4414, 4718, 4933, 5125, 5432, 5688,
  ];
  const rate = 100, duration = 70, offset = 1.37, scale = 1.106;
  const edges = new Float32Array(duration * rate);
  for (const tick of attacks) edges[Math.round((offset + clock.seconds(tick) * scale) * rate)] = 1;
  const proposal = S.suggest(clock, attacks, {edges, rate}, duration);
  assert.ok(proposal);
  const map = S.mapping(clock, proposal);
  for (const tick of [0, attacks.at(-1)]) {
    assert.ok(Math.abs(map.videoAt(tick) - (offset + clock.seconds(tick) * scale)) < 0.08);
  }
});

test('auto sync rejects an isolated noise spike in a four-note performance', () => {
  const score = C.createScore();
  score.tempo = 120;
  const clock = S.clock(score);
  const attacks = [0, 1, 2, 3].map(beat => beat * C.TPQ);
  const rate = 100, duration = 4;
  const edges = new Float32Array(duration * rate);
  edges[100] = 1;
  assert.equal(S.suggest(clock, attacks, {edges, rate}, duration), null);

  for (const tick of attacks) edges[Math.round((1 + clock.seconds(tick)) * rate)] = 1;
  const proposal = S.suggest(clock, attacks, {edges, rate}, duration);
  assert.ok(proposal);
  assert.ok(Math.abs(proposal[0].video - 1) < 0.03);
});

test('auto sync can align a recording that starts inside the opening rests', () => {
  const score = C.addMeasure(C.addMeasure(C.createScore()));
  score.tempo = 120;
  const clock = S.clock(score);
  const attacks = [2, 2.5, 3.75, 5.5, 7.25, 9].map(beat => beat * C.TPQ);
  const rate = 100, duration = 5, offset = -0.6;
  const edges = new Float32Array(duration * rate);
  for (const tick of attacks) edges[Math.round((offset + clock.seconds(tick)) * rate)] = 1;
  const proposal = S.suggest(clock, attacks, {edges, rate}, duration);
  assert.ok(proposal);
  assert.equal(proposal[0].video, 0);
  assert.ok(Math.abs(clock.seconds(proposal[0].tick) + offset) < 0.04);
  const map = S.mapping(clock, proposal);
  for (const tick of attacks) assert.ok(Math.abs(map.videoAt(tick) - (offset + clock.seconds(tick))) < 0.05);
});

test('auto sync preflight counts distinct attack times across at least one second', () => {
  const score = C.createScore();
  score.tempo = 120;
  const clock = S.clock(score);
  const ticks = beats => beats.map(beat => beat * C.TPQ);
  assert.equal(S.syncAttacks(clock, []), null);
  assert.equal(S.syncAttacks(clock, ticks([0, 0, 1, 2])), null);
  assert.equal(S.syncAttacks(clock, ticks([0, 0.5, 1, 1.5])), null);
  assert.deepEqual(S.syncAttacks(clock, ticks([2, 0, 1, 0.5, 1])), [0, 0.25, 0.5, 1]);
});
