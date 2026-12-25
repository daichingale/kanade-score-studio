(function(root, factory) {
  const api = factory(root.KanadeCore || (typeof require === 'function' ? require('./core.js') : null));
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.KanadeVideoSync = api;
  const launch = root.document?.getElementById('openVideoSync');
  if (launch) launch.onclick = () => {
    try {
      const parts = root.KanadeCore.scoreParts(root.KanadeSession.get());
      api.open(parts, parts.findIndex(part => part.id === root.KanadeSession.position().partId));
    } catch (error) {
      root.alert(error.message);
    }
  };
})(globalThis, function(C) {
  'use strict';
  const transferKey = 'kanade.video-sync.transfer';
  const sessionSchema = 'kanade.video-sync.v1';

  function open(parts, partIndex = 0) {
    // A new same-origin tab receives its own copy of the opener's session storage.
    sessionStorage.setItem(transferKey, JSON.stringify({parts, partIndex}));
    try {
      const tab = window.open('video-sync.html', '_blank');
      if (!tab) throw Error('ポップアップを許可してからもう一度開いてください。');
      tab.focus();
    } finally {
      sessionStorage.removeItem(transferKey);
    }
  }

  function floorIndex(items, value, key) {
    let low = 0, high = items.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (key(items[mid]) <= value) low = mid + 1;
      else high = mid;
    }
    return low - 1;
  }

  function clock(score) {
    const offsets = C.measureOffsets(score);
    const tempos = [{tick: 0, sec: 0, bpm: score.tempo}];
    score.measures.forEach((bar, mi) => {
      if (!Number.isInteger(bar.tempo)) return;
      const tick = offsets[mi];
      const prev = tempos.at(-1);
      if (prev.tick === tick) prev.bpm = bar.tempo;
      else tempos.push({tick, bpm: bar.tempo, sec: prev.sec + (tick - prev.tick) * 60 / (C.TPQ * prev.bpm)});
    });
    function seconds(tick) {
      const p = tempos[Math.max(0, floorIndex(tempos, tick, p => p.tick))];
      return p.sec + (tick - p.tick) * 60 / (C.TPQ * p.bpm);
    }
    function ticks(sec) {
      const p = tempos[Math.max(0, floorIndex(tempos, sec, p => p.sec))];
      return p.tick + (sec - p.sec) * C.TPQ * p.bpm / 60;
    }
    return {offsets, seconds, ticks, duration: seconds(offsets.at(-1))};
  }

  function validateAnchors(points, endTick, endVideo = Infinity) {
    if (!Array.isArray(points)) throw Error('同期点の形式が正しくありません。');
    const sorted = points.map(point => {
      if (!point || !Number.isFinite(point.tick) || point.tick < 0 || point.tick > endTick ||
          !Number.isFinite(point.video) || point.video < 0 || point.video > endVideo + 0.001) {
        throw Error('同期点を楽譜・動画の範囲内に指定してください。');
      }
      return {tick: point.tick, video: point.video};
    }).sort((a, b) => a.tick - b.tick);
    if (sorted.some((point, index) => index && (
      point.tick - sorted[index - 1].tick < 0.000001 || point.video <= sorted[index - 1].video
    ))) throw Error('楽譜位置と動画時刻が同じ順序になるように指定してください。');
    return sorted;
  }

  function clipRange(range, duration = Infinity) {
    if (!range || !Number.isFinite(range.start) || !Number.isFinite(range.end) ||
        range.start < 0 || range.end > duration || range.end - range.start < 0.099999) return null;
    return {start: range.start, end: range.end};
  }

  function savedRange(range, duration = Infinity) {
    if (!range) return null;
    const {start, end} = range;
    if (start !== undefined && end !== undefined) return clipRange(range, duration);
    if (Number.isFinite(start) && start >= 0 && start <= duration) return {start};
    if (Number.isFinite(end) && end >= 0 && end <= duration) return {end};
    return null;
  }

  function updateAnchorTime(points, index, video, endTick, duration) {
    if (!points[index]) throw Error('編集する同期点が見つかりません。');
    if (!Number.isFinite(video) || video < 0 || video > duration) {
      throw Error('動画の範囲内で時刻を秒で入力してください。');
    }
    const next = points.map((point, i) => i === index ? {...point, video} : point);
    return validateAnchors(next, endTick);
  }

  function mapping(clock, anchors) {
    const points = anchors.map(p => ({score: clock.seconds(p.tick), video: p.video}));
    function convert(value, from, to) {
      if (!points.length) return value;
      if (points.length === 1) return value - points[0][from] + points[0][to];
      const i = Math.max(0, Math.min(points.length - 2, floorIndex(points, value, p => p[from])));
      const a = points[i], b = points[i + 1];
      return a[to] + (value - a[from]) / (b[from] - a[from]) * (b[to] - a[to]);
    }
    return {
      tickAt: video => clock.ticks(convert(video, 'video', 'score')),
      videoAt: tick => convert(clock.seconds(tick), 'score', 'video'),
    };
  }

  function audioEnvelope(audio) {
    const rate = 100;
    const hop = Math.max(1, Math.round(audio.sampleRate / rate));
    const edges = new Float32Array(Math.floor(audio.length / hop));
    const channels = Array.from({length: audio.numberOfChannels}, (_, index) => audio.getChannelData(index));
    const previous = new Float64Array(channels.length);
    const samplesPerFrame = hop * channels.length;
    let slow = 0, oldLevel = 0;
    for (let frame = 0; frame < edges.length; frame++) {
      let energy = 0, treble = 0;
      // Measure power before combining channels so opposite phases cannot cancel an attack.
      for (let ch = 0; ch < channels.length; ch++) {
        const channel = channels[ch];
        let last = previous[ch];
        for (let i = frame * hop; i < (frame + 1) * hop; i++) {
          const sample = channel[i];
          const diff = sample - last;
          energy += sample * sample;
          treble += diff * diff;
          last = sample;
        }
        previous[ch] = last;
      }
      const level = Math.log1p(70 * Math.sqrt(energy / samplesPerFrame) + 150 * Math.sqrt(treble / samplesPerFrame));
      edges[frame] = Math.max(0, level - oldLevel) + Math.max(0, level - slow - 0.1) * 0.2;
      slow = slow * 0.86 + level * 0.14;
      oldLevel = level;
    }
    return {edges, rate: audio.sampleRate / hop};
  }

  function syncAttacks(clock, attacks) {
    const sounding = [...new Set(attacks.map(tick => Math.round(clock.seconds(tick) * 100) / 100))].sort((a, b) => a - b);
    return sounding.length >= 4 && sounding.at(-1) - sounding[0] >= 1 ? sounding : null;
  }

  function suggest(clock, attacks, envelope, duration) {
    const sounding = syncAttacks(clock, attacks);
    if (!sounding) return null;
    const {edges, rate} = envelope;
    const span = sounding.at(-1) - sounding[0];
    const sampleCount = Math.min(96, sounding.length);
    const notes = Array.from({length: sampleCount}, (_, i) => sounding[Math.round(i * (sounding.length - 1) / (sampleCount - 1))]);
    const sampled = Array.from({length: Math.ceil(edges.length / 3)}, (_, i) => edges[i * 3]).sort((a, b) => a - b);
    const ceiling = Math.max(0.035, sampled[Math.floor(sampled.length * 0.98)] || 0);
    const normalized = Float32Array.from(edges, e => Math.min(1, e / ceiling));
    const attackWindow = 6;
    const nearby = normalized.map((value, i) => {
      for (let delta = -attackWindow; delta <= attackWindow; delta++) value = Math.max(value, (normalized[i + delta] || 0) * (1 - Math.abs(delta) / 9));
      return value;
    });
    const maxOffset = 90;
    const firstAttack = sounding[0];
    const limit = Math.min(maxOffset, duration - span * 0.75);
    function fit(offset, scale) {
      let sum = 0, firstMatch = Infinity, lastMatch = -Infinity;
      for (const note of notes) {
        const index = Math.round((offset + note * scale) * rate);
        const strength = nearby[index] || 0;
        if (strength >= 0.20) {
          firstMatch = Math.min(firstMatch, index);
          lastMatch = Math.max(lastMatch, index);
        }
        sum += strength - ((nearby[index - 9] || 0) + (nearby[index + 9] || 0)) * 0.35;
      }
      // A single audio peak may support several adjacent score notes.
      if (lastMatch - firstMatch <= 2 * attackWindow) return 0;
      return sum / notes.length;
    }
    let best = {quality: -Infinity};
    function tryFit(offset, scale) {
      if (offset < -maxOffset || offset + firstAttack * scale < 0 || offset > limit || scale < 0.75 || scale > 1.3 || offset + sounding.at(-1) * scale > duration) return;
      const quality = fit(offset, scale);
      if (quality > best.quality) best = {quality, offset, scale};
    }
    for (let factor = 75; factor <= 130; factor++) {
      const scale = factor / 100;
      const firstOffsetStep = Math.ceil(-Math.min(maxOffset, firstAttack * scale) * 20);
      for (let step = firstOffsetStep; step / 20 <= limit; step++) tryFit(step / 20, scale);
    }
    if (!Number.isFinite(best.quality)) return null;
    const coarse = best;
    for (let step = -12; step <= 12; step++) {
      for (let delta = -6; delta <= 6; delta++) tryFit(coarse.offset + step * 0.01, coarse.scale + delta * 0.002);
    }
    if (best.quality < 0.20) return null;
    const start = Math.max(0, -best.offset / best.scale);
    const end = Math.min(clock.duration, (duration - best.offset) / best.scale);
    return validateAnchors([
      {tick: clock.ticks(start), video: Math.max(0, best.offset)},
      {tick: Math.min(clock.offsets.at(-1), clock.ticks(end)), video: Math.min(duration, best.offset + end * best.scale)},
    ], clock.offsets.at(-1), duration);
  }

  return {transferKey, sessionSchema, open, clock, mapping, validateAnchors, updateAnchorTime, clipRange, savedRange, audioEnvelope, syncAttacks, suggest, floorIndex};
});
