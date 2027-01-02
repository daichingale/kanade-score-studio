(function() {
  'use strict';
  const C = window.KanadeCore, S = window.KanadeVideoSync, R = window.KanadeRenderer;
  const $ = id => document.getElementById(id);
  const video = $('video'), preview = $('preview');
  const ctx = preview.getContext('2d', {alpha: false});
  const layout = {...R.MOBILE, prefix: 190, syncStrip: true};
  const accentStyle = '<style>g[data-sync-note] [fill]:not([fill="none"]) {fill:#c52e52!important} g[data-sync-note] [stroke]:not([stroke="none"]) {stroke:#c52e52!important}</style>';
  const formats = [
    ['video/mp4;codecs=avc1.420034,mp4a.40.2', 'MP4', 'mp4'],
    ['video/mp4', 'MP4', 'mp4'],
    ['video/webm;codecs=vp9,opus', 'WebM', 'webm'],
    ['video/webm;codecs=vp8,opus', 'WebM', 'webm'],
  ].filter(([mime]) => window.MediaRecorder?.isTypeSupported(mime))
    .filter((entry, i, available) => available.findIndex(item => item[2] === entry[2]) === i);

  let parts = [], clock, strip, mapper, anchors = [], proposal = null, videoFile, videoUrl;
  let expectedVideo, recording, analysis, frame, scoreRead = 0;
  let range = {}, loadingScore = false;
  let anchorsBeforeDelete = null;
  let editingAnchor = null;
  const readyVideo = () => video.readyState >= 1 && Number.isFinite(video.duration) && video.duration > 0;
  const status = (message, error = false) => {
    $('status').textContent = message;
    $('status').classList.toggle('error', error);
  };

  function imageFromSvg(markup) {
    const url = URL.createObjectURL(new Blob([markup], {type: 'image/svg+xml;charset=utf-8'}));
    const image = new Image();
    return new Promise((resolve, reject) => {
      image.onload = () => resolve(image);
      image.onerror = () => reject(Error('楽譜の描画に失敗しました。'));
      image.src = url;
    }).finally(() => URL.revokeObjectURL(url));
  }

  function makeStrip(part) {
    const style = {...layout, showGrand: C.isGrandStaff(part)};
    const offsets = C.measureOffsets(part), bars = [];
    const above = 76, height = style.showGrand ? 290 : 194;
    for (let i = 0, left = 0; i < part.measures.length; i++) {
      const geometry = R.measureGeometry(part, i, style);
      const prefix = !i || C.keyAt(part, i) !== C.keyAt(part, i - 1) ||
        !C.sameTime(C.timeAt(part, i), C.timeAt(part, i - 1)) ||
        C.clefAt(part, i, 1) !== C.clefAt(part, i - 1, 1);
      const crop = prefix ? style.staffX : geometry.x0;
      const width = geometry.x1 - crop;
      const bar = part.measures[i];
      const voices = [bar.events, bar.voice2, bar.staff2, bar.staff2Voice];
      let lastOnset = 0;
      for (const voice of voices) {
        let tick = 0;
        for (const event of voice || []) {
          if (event.type === 'note') lastOnset = Math.max(lastOnset, tick);
          tick += C.eventTicks(event);
        }
      }
      bars.push({left, width, crop, geometry, lastOnset});
      left += width;
    }

    const cache = new Map();
    function get(i) {
      if (cache.has(i)) {
        const entry = cache.get(i);
        cache.delete(i);
        cache.set(i, entry);
        return entry;
      }
      if (cache.size >= 20) cache.delete(cache.keys().next().value);
      const bar = bars[i], entry = {};
      const markup = R.render(part, null, style, i, 'sync');
      const svg = new DOMParser().parseFromString(markup, 'image/svg+xml').documentElement;
      entry.notes = Array.from(svg.querySelectorAll('[data-sync-note]'), note => ({
        tick: Number(note.dataset.syncNote), end: Number(note.dataset.end), x: Number(note.dataset.x),
      }));
      const {top} = bar.geometry;
      svg.setAttribute('viewBox', `${bar.crop} ${top - above} ${bar.width} ${height}`);
      svg.setAttribute('width', Math.ceil(bar.width * 2));
      svg.setAttribute('height', height * 2);
      svg.setAttribute('preserveAspectRatio', 'none');
      const xml = new XMLSerializer().serializeToString(svg);
      entry.ready = Promise.all([
        imageFromSvg(xml),
        entry.notes.length ? imageFromSvg(xml.replace('</svg>', accentStyle + '</svg>')) : null,
      ]).then(([image, active]) => {
        entry.image = image;
        entry.active = active;
        requestPaint();
      }).catch(error => {
        entry.error = error;
        if (!recording) status(error.message, true);
      });
      cache.set(i, entry);
      return entry;
    }

    function position(tick) {
      const end = offsets.at(-1);
      const clamped = Math.max(0, Math.min(tick, end - 0.000001));
      const {mi, tick: local} = C.locateTick(offsets, clamped);
      const {left, crop, geometry, lastOnset} = bars[mi];
      const following = bars[mi + 1];
      const origin = left - crop + geometry.notesStart;
      let x = origin + local / geometry.cap * geometry.usable;
      if (following && local > lastOnset) {
        const nextOrigin = following.left - following.crop + following.geometry.notesStart;
        const lastX = origin + lastOnset / geometry.cap * geometry.usable;
        x = lastX + (nextOrigin - lastX) * (local - lastOnset) / (geometry.cap - lastOnset);
      }
      return {mi, local, active: tick >= 0 && tick < end, x};
    }
    function visible(pos, half) {
      const first = Math.max(0, S.floorIndex(bars, pos.x - half, bar => bar.left));
      let end = pos.mi + 1;
      while (end < bars.length && bars[end].left < pos.x + half) end++;
      return [first, end];
    }

    function clearFailed() {
      for (const [index, entry] of cache) {
        if (entry.error) cache.delete(index);
      }
    }

    return {height, offsets, bars, get, position, visible, clearFailed};
  }

  function overlay(target, w, h, model, map, time, band, {placement, exporting}) {
    const {height, bars, get, position, visible} = model;
    const y = placement === 'top' ? 0 : h - band, scale = band / height;
    const pos = position(map.tickAt(time));
    const start = pos.x - w / 2 / scale;
    const [first, end] = visible(pos, w / 2 / scale);
    target.save();
    target.beginPath();
    target.rect(0, y, w, band);
    target.clip();
    target.fillStyle = '#fff';
    target.fillRect(0, y, w, band);
    for (let i = first; i < end; i++) {
      const bar = bars[i], entry = get(i);
      const x = (bar.left - start) * scale, width = bar.width * scale;
      if (exporting && entry.error) {
        target.restore();
        throw Error('楽譜の描画に失敗したため、書き出しを中止しました。もう一度お試しください。', {cause: entry.error});
      }
      if (entry.image) target.drawImage(entry.image, x, y, width, band);
      if (!entry.active || i !== pos.mi || !pos.active) continue;
      const clips = new Set(entry.notes.filter(n => n.tick <= pos.local && pos.local < n.end).map(n => n.x));
      target.save();
      target.beginPath();
      for (const onset of clips) target.rect(x + (onset - bar.crop - 20) * scale, y, 42 * scale, band);
      target.clip();
      target.drawImage(entry.active, x, y, width, band);
      target.restore();
    }
    if (pos.active) {
      target.fillStyle = '#df3558a0';
      target.fillRect(w / 2 - Math.max(1, w / 1200), y, Math.max(2, w / 600), band);
    }
    target.restore();
    if (end < bars.length) get(end);
    if (first > 0) get(first - 1);
    return [first, end];
  }

  function draw(target, media, model, map, options) {
    const {width: w, height: h} = target.canvas;
    const band = model ? Math.round(h * options.size) : 0, available = h - band;
    target.fillStyle = '#090f19';
    target.fillRect(0, 0, w, h);
    if (media.readyState >= 2 && media.videoWidth > 0) {
      const ratio = Math.min(w / media.videoWidth, available / media.videoHeight);
      const mw = media.videoWidth * ratio, mh = media.videoHeight * ratio;
      const top = model && options.placement === 'top' ? band : 0;
      target.drawImage(media, (w - mw) / 2, top + (available - mh) / 2, mw, mh);
    }
    if (model) return overlay(target, w, h, model, map, media.currentTime, band, options);
  }

  function options() {
    return {size: Number($('size').value), placement: $('placement').value};
  }

  function requestPaint() {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const loop = $('range-loop').checked && !recording && S.clipRange(range, video.duration);
      if (loop && !video.paused && !video.seeking &&
          (video.currentTime < loop.start - 0.001 || video.currentTime >= loop.end)) {
        seek(loop.start, false);
      }
      draw(ctx, video, strip, proposal?.map || mapper, options());
      $('seek').value = video.currentTime;
      const time = `${timeLabel(video.currentTime)} / ${timeLabel(readyVideo() ? video.duration : 0)}`;
      if ($('time').value !== time) $('time').value = time;
      if (!video.paused && !video.ended) requestPaint();
    });
  }

  function timeLabel(sec) {
    const digits = Math.floor(sec * 100 + 0.00001);
    return `${Math.floor(digits / 6000)}:${String(Math.floor(digits / 100) % 60).padStart(2, '0')}.${String(digits % 100).padStart(2, '0')}`;
  }

  function hasOutOfRangeAnchors() {
    return anchors.some(point => point.video > video.duration + 0.001);
  }

  function sameVideoFile(a, b) {
    return a.name === b.name && a.size === b.size;
  }

  function syncUI() {
    const usable = readyVideo() && !!strip && !recording;
    $('play').disabled = $('seek').disabled = !readyVideo() || !!recording;
    $('position-tools').disabled = $('play').disabled;
    $('range-tools').disabled = $('play').disabled;
    $('anchor-form').disabled = !usable;
    $('anchor-edit-controls').disabled = !usable;
    $('undo-anchor-delete').hidden = anchorsBeforeDelete === null;
    $('undo-anchor-delete').disabled = !!recording;
    $('beat').disabled = $('bar').value === 'end';
    $('auto').disabled = !!analysis || !usable;
    const anchorsOutOfRange = readyVideo() && hasOutOfRangeAnchors();
    $('export-anchor-notice').hidden = !anchorsOutOfRange;
    $('export').disabled = !usable || loadingScore || anchorsOutOfRange || !!proposal || !formats.length || !preview.captureStream || !window.AudioContext;
    $('export-sync-notice').hidden = !proposal;
    const clip = readyVideo() && S.clipRange(range, video.duration);
    $('export-range').disabled = $('export').disabled || !clip;
    $('range-clear').disabled = range.start === undefined && range.end === undefined;
    $('range-loop').disabled = !clip;
    if (!clip) $('range-loop').checked = false;
    $('range-time').value = `${range.start === undefined ? '開始未指定' : timeLabel(range.start)} ～ ${range.end === undefined ? '終了未指定' : timeLabel(range.end)}`;
    $('video-file').disabled = $('score-file').disabled = !!recording;
    $('part').disabled = !parts.length || !!recording;
    $('save-session').disabled = !parts.length || !!recording;
    $('proposal').hidden = !proposal || !!recording;
    $('cancel-export').hidden = $('export-progress').hidden = !recording;
    $('sources').textContent = [videoFile?.name || expectedVideo?.name && `再指定してください → ${expectedVideo.name}`,
      parts[0]?.title].filter(Boolean).join('  /  ') || '動画と楽譜を開いてください。';
    const mismatch = $('video-mismatch');
    const warning = expectedVideo && videoFile && !sameVideoFile(expectedVideo, videoFile)
      ? `保存時の動画（${expectedVideo.name || 'ファイル名不明'}）と名前またはサイズが異なります。同期点を確認してください。`
      : '';
    if (mismatch.textContent !== warning) mismatch.textContent = warning;
    mismatch.hidden = !warning;
    $('play').textContent = video.paused ? '再生' : '一時停止';
    for (const button of $('anchors').querySelectorAll('button')) {
      const time = button.dataset.videoTime;
      button.disabled = !!recording || (button.hasAttribute('data-edit-anchor') && !usable) ||
        (time !== undefined && (!readyVideo() || Number(time) > video.duration));
    }
  }

  function choosePart() {
    strip = makeStrip(parts[Number($('part').value)]);
    syncUI();
    requestPaint();
  }

  function setParts(input, index = 0, points = [], settings = {}, videoInfo) {
    if (!Array.isArray(input) || !input.length) throw Error('表示できる楽譜がありません。');
    const nextParts = input.map(part => C.migrateDocument(part));
    for (const part of nextParts) {
      const error = C.validateScore(part)[0];
      if (error) throw Error(error);
    }
    const nextClock = S.clock(nextParts[0]);
    const pointsInRange = S.validateAnchors(points, nextClock.offsets.at(-1));
    analysis = null;
    parts = nextParts;
    clock = nextClock;
    expectedVideo = videoInfo;
    $('part').replaceChildren(...parts.map((part, i) => new Option(part.instrument || `パート ${i + 1}`, i)));
    $('part').selectedIndex = Math.min(parts.length - 1, Math.max(0, Number.isInteger(index) ? index : 0));
    $('bar').replaceChildren(...parts[0].measures.map((_, i) => new Option(String(i + 1), i)), new Option('曲末', 'end'));
    if (settings.placement === 'top' || settings.placement === 'bottom') $('placement').value = settings.placement;
    if ([0.2, 0.27, 0.34].includes(settings.size)) $('size').value = settings.size.toFixed(2);
    if (videoInfo) {
      const matches = !videoFile || sameVideoFile(videoInfo, videoFile);
      range = matches && S.savedRange(settings.range, readyVideo() ? video.duration : Infinity) || {};
      $('range-loop').checked = false;
    }
    setAnchors(pointsInRange);
    choosePart();
  }

  function beatLength(mi) {
    return C.WHOLE / C.timeAt(parts[0], mi).den;
  }

  function targetTick() {
    if ($('bar').value === 'end') return clock.offsets.at(-1);
    const mi = Number($('bar').value);
    const tick = Math.round(($('beat').valueAsNumber - 1) * beatLength(mi) * 1e6) / 1e6;
    if (!Number.isFinite(tick) || tick < 0 || tick >= clock.offsets[mi + 1] - clock.offsets[mi]) {
      throw Error('拍は選んだ小節の範囲内で指定してください。');
    }
    return clock.offsets[mi] + tick;
  }

  function seek(time, pause = true) {
    if (!readyVideo() || recording) return;
    if (!Number.isFinite(time)) throw Error('動画時刻を秒で入力してください。');
    if (pause) video.pause();
    const target = Math.max(0, Math.min(video.duration, time));
    video.currentTime = target;
    $('exact-time').value = target.toFixed(2);
    requestPaint();
  }

  function setRangePoint(which) {
    video.pause();
    const next = {...range, [which]: video.currentTime};
    if (next.start !== undefined && next.end !== undefined && !S.clipRange(next, video.duration)) {
      throw Error('終了位置は開始位置より0.10秒以上あとに指定してください。');
    }
    range = next;
    syncUI();
  }

  async function playPreview() {
    if (!video.paused) { video.pause(); return; }
    const clip = $('range-loop').checked && S.clipRange(range, video.duration);
    if (clip && (video.currentTime < clip.start || video.currentTime >= clip.end)) seek(clip.start, false);
    await video.play();
  }

  function setAnchors(points, beforeDelete = null) {
    anchorsBeforeDelete = beforeDelete;
    closeAnchorEditor();
    anchors = points;
    mapper = S.mapping(clock, anchors);
    proposal = null;
    const items = anchors.map((point, index) => {
      const {mi, tick} = C.locateTick(clock.offsets, point.tick);
      const end = mi >= clock.offsets.length - 1;
      const label = end ? '曲末' : `${mi + 1}小節・${Number((1 + tick / beatLength(mi)).toFixed(3))}拍`;
      const li = document.createElement('li');
      const jump = document.createElement('button');
      jump.type = 'button';
      jump.dataset.videoTime = point.video;
      jump.textContent = `${label} ／ ${timeLabel(point.video)}`;
      jump.onclick = () => {
        seek(point.video);
        $('bar').value = end ? 'end' : String(mi);
        if (!end) $('beat').value = String(1 + tick / beatLength(mi));
        syncUI();
      };
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.dataset.editAnchor = index;
      edit.textContent = '編集';
      edit.setAttribute('aria-label', `${label}の動画時刻を編集`);
      edit.onclick = () => {
        video.pause();
        editingAnchor = index;
        $('anchor-edit-label').textContent = `${label}の動画時刻`;
        $('anchor-edit-error').textContent = '';
        const input = $('anchor-edit-time');
        input.value = point.video;
        input.max = video.duration;
        $('anchor-editor').hidden = false;
        $('anchor-edit-controls').focus();
      };
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = '削除';
      remove.setAttribute('aria-label', `${label}の同期点を削除`);
      remove.onclick = () => {
        setAnchors(anchors.filter((_, i) => i !== index), anchors);
        $('undo-anchor-delete').focus();
        status('同期点を削除しました。');
      };
      li.append(jump, edit, remove);
      return li;
    });
    $('anchors').replaceChildren(...items);
    syncUI();
    requestPaint();
  }

  function closeAnchorEditor(restoreFocus = false) {
    const previous = editingAnchor;
    editingAnchor = null;
    $('anchor-editor').hidden = true;
    if (restoreFocus && previous !== null) document.querySelector(`[data-edit-anchor="${previous}"]`)?.focus();
  }

  async function readScore(file, version) {
    const name = file.name.toLowerCase();
    if (name.endsWith('.pdf')) throw Error('PDFはKanadeで楽譜認識してから「演奏動画同期」を開いてください。');
    let data;
    if (name.endsWith('.json')) data = JSON.parse(await file.text());
    else if (/\.midi?$/.test(name)) data = window.KanadeMIDIImport.parse(await file.arrayBuffer()).score;
    else if (name.endsWith('.mxl')) data = window.KanadeMusicXMLImport.parse(await window.KanadeMusicXMLContainer.unpack(await file.arrayBuffer())).score;
    else if (/\.(?:xml|musicxml)$/.test(name)) data = window.KanadeMusicXMLImport.parse(await file.text()).score;
    else throw Error('対応形式はKanade／Stroke LabのJSON、MusicXML、MIDIです。');
    if (version !== scoreRead) return;
    if (data.schema === S.sessionSchema) setParts(data.parts, data.partIndex, data.anchors, data.settings, data.video);
    else setParts(C.scoreParts(data));
    status('楽譜を読み込みました。');
  }

  function download(blob, name) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  async function suggest() {
    const audioFile = videoFile, reference = clock;
    const compiled = window.KanadePlayback.compile(parts);
    const attacks = compiled.events.map(event => event.start);
    if (!S.syncAttacks(reference, attacks)) {
      throw Error('自動同期には1秒以上にわたる4か所以上の発音が必要です。同期点は手動で登録できます。');
    }
    const decoder = window.OfflineAudioContext;
    if (!decoder) throw Error('このブラウザでは動画音声を解析できません。');
    if (video.duration > 900 || audioFile.size > 240 * 1024 * 1024) throw Error('自動同期は15分・240 MBまでです。同期点は手動で登録できます。');
    const request = analysis = {};
    syncUI();
    status('演奏音と楽譜のアタックを比較しています…');
    try {
      const audio = await new decoder(1, 1, 16000).decodeAudioData(await audioFile.arrayBuffer()).catch(() => {
        throw Error('動画の音声を解析できません。音声コーデックを確認するか、同期点を手動で登録してください。');
      });
      if (request !== analysis || recording) return;
      const points = S.suggest(reference, attacks, S.audioEnvelope(audio), video.duration);
      if (!points) throw Error('はっきりした一致を検出できませんでした。手動で同期点を登録してください。');
      proposal = {points, map: S.mapping(reference, points)};
      $('proposal-text').textContent = points[0].tick > 0
        ? '動画の冒頭から同期できます。プレビューしてから採用できます。'
        : `曲頭の推定 ${timeLabel(points[0].video)}。プレビューしてから採用できます。`;
      seek(points[0].video);
      status('同期点候補を表示しています。採用すると現在の同期点が置き換わります。');
    } catch (error) {
      if (request === analysis && !recording) throw error;
    } finally {
      if (request === analysis) {
        analysis = null;
        syncUI();
      }
    }
  }

  function waitForMedia(media, signal, time = 0) {
    return new Promise((resolve, reject) => {
      const event = time > 0 ? 'seeked' : 'loadeddata';
      function finish(error) {
        media.removeEventListener(event, loaded);
        media.removeEventListener('error', failed);
        signal.removeEventListener('abort', aborted);
        clearTimeout(timeout);
        if (error) reject(error); else resolve();
      }
      const loaded = () => finish();
      const failed = () => finish(Error('書き出し用の動画を読み込めません。'));
      const aborted = () => finish(signal.reason);
      const timeout = setTimeout(failed, 12000);
      media.addEventListener(event, loaded, {once: true});
      media.addEventListener('error', failed, {once: true});
      signal.addEventListener('abort', aborted, {once: true});
      if (signal.aborted) aborted();
      else if (media.error) failed();
      else if (time > 0) media.currentTime = time;
      else if (media.readyState >= 2) loaded();
    });
  }

  async function waitForExportPreparation(pending, signal) {
    let timeout, cancel;
    const interrupted = new Promise((_, reject) => {
      cancel = () => reject(signal.reason);
      signal.addEventListener('abort', cancel, {once: true});
      timeout = setTimeout(() => reject(Error('書き出しの準備がタイムアウトしました。もう一度お試しください。')), 15000);
      if (signal.aborted) cancel();
    });
    try {
      return await Promise.race([pending, interrupted]);
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener('abort', cancel);
    }
  }

  async function exportVideo(clip = {start: 0, end: video.duration}) {
    if (recording || loadingScore) return;
    if (hasOutOfRangeAnchors()) throw Error('動画の範囲外にある同期点を調整してください。');
    if (proposal) throw Error('同期候補を採用または破棄してから書き出してください。');
    const selected = formats[Number($('format').value)];
    if (!selected) throw Error('このブラウザで書き出せる動画形式がありません。');
    const [mime, label, ext] = selected, fps = Number($('fps').value);
    const map = mapper, model = strip, settings = {...options(), exporting: true};
    const audio = new AudioContext();
    const controller = recording = new AbortController(), {signal} = controller;
    const sourceVideo = document.createElement('video');
    sourceVideo.playsInline = true;
    sourceVideo.preload = 'auto';
    sourceVideo.src = videoUrl;
    video.pause();
    syncUI();
    $('export-progress').value = 0;
    status(`${label}を書き出し中です。完了までこのタブを表示してください。`);
    let recorder, canvasStream, dst, raf = 0, progressTimer;
    const hidden = () => {
      if (document.hidden) controller.abort(Error('タブが非表示になったため書き出しを中止しました。'));
    };
    document.addEventListener('visibilitychange', hidden);
    try {
      model.clearFailed();
      await waitForExportPreparation(audio.resume(), signal);
      await waitForMedia(sourceVideo, signal);
      if (clip.start > 0) await waitForMedia(sourceVideo, signal, clip.start);
      const canvas = document.createElement('canvas');
      canvas.height = Number($('resolution').value);
      canvas.width = Math.round(canvas.height * 16 / 9);
      const target = canvas.getContext('2d', {alpha: false});
      const paint = () => draw(target, sourceVideo, model, map, settings);
      const [first, end] = paint();
      const barsReady = Promise.all(model.bars.slice(first, end).map((_, i) => model.get(first + i).ready));
      await waitForExportPreparation(barsReady, signal);
      signal.throwIfAborted();
      paint();
      canvasStream = canvas.captureStream(fps);
      dst = audio.createMediaStreamDestination();
      audio.createMediaElementSource(sourceVideo).connect(dst);
      const stream = new MediaStream([...canvasStream.getVideoTracks(), ...dst.stream.getAudioTracks()]);
      recorder = new MediaRecorder(stream, {mimeType: mime, videoBitsPerSecond: canvas.height >= 2160 ? 22000000 : 11000000, audioBitsPerSecond: 192000});
      const chunks = [];
      await new Promise((resolve, reject) => {
        let completed = false;
        const abort = () => reject(signal.reason);
        const stop = () => {
          sourceVideo.pause();
          if (recorder.state !== 'inactive') {
            completed = true;
            recorder.stop();
          }
        };
        function tick() {
          if (signal.aborted) return;
          try {
            if (sourceVideo.currentTime >= clip.end) { stop(); return; }
            paint();
            $('export-progress').value = (sourceVideo.currentTime - clip.start) / (clip.end - clip.start);
            raf = requestAnimationFrame(tick);
          } catch (error) {
            reject(error);
          }
        }
        recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
        recorder.onstop = () => {
          if (completed) resolve();
          else reject(Error('書き出しが途中で停止しました。解像度を下げるか、短い区間でお試しください。'));
        };
        recorder.onerror = event => reject(event.error || Error('録画中にエラーが発生しました。'));
        sourceVideo.onended = stop;
        sourceVideo.onerror = () => reject(Error('書き出し中に動画が停止しました。'));
        signal.addEventListener('abort', abort, {once: true});
        if (signal.aborted) abort();
        else {
          recorder.start(500);
          let lastTime = sourceVideo.currentTime;
          let lastProgress = performance.now();
          progressTimer = setInterval(() => {
            const now = performance.now(), time = sourceVideo.currentTime;
            if (time > lastTime) {
              lastTime = time;
              lastProgress = now;
            } else if (now - lastProgress >= 8000) {
              controller.abort(Error('書き出し中に動画の再生が止まりました。もう一度書き出してください。'));
            }
          }, 1000);
          sourceVideo.play().then(tick, reject);
        }
      });
      signal.throwIfAborted();
      const type = recorder.mimeType || mime;
      const result = new Blob(chunks, {type});
      if (!result.size) throw Error('動画を書き出せませんでした。解像度か形式を変更してください。');
      download(result, parts[0].title.replace(/[\\/:*?"<>|]/g, '_') + '-演奏動画.' + ext);
      status(`${label}を書き出しました。`);
    } finally {
      clearInterval(progressTimer);
      cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', hidden);
      sourceVideo.onended = sourceVideo.onerror = null;
      sourceVideo.pause();
      sourceVideo.removeAttribute('src');
      sourceVideo.load();
      if (recorder && recorder.state !== 'inactive') recorder.stop();
      canvasStream?.getTracks().forEach(track => track.stop());
      dst?.stream.getTracks().forEach(track => track.stop());
      await audio.close().catch(() => {});
      recording = null;
      syncUI();
      requestPaint();
    }
  }

  function run(action) {
    return async () => {
      try { await action(); }
      catch (error) { status(error.message, error.name !== 'AbortError'); }
    };
  }

  $('format').replaceChildren(...formats.map(([, label], i) => new Option(label, i)));
  $('score-file').onchange = run(async () => {
    const input = $('score-file'), file = input.files[0];
    input.value = '';
    if (!file || recording) return;
    const version = ++scoreRead;
    loadingScore = true;
    status('楽譜を読み込んでいます…');
    syncUI();
    try {
      await readScore(file, version);
    } catch (error) {
      if (version === scoreRead) throw error;
    } finally {
      if (version === scoreRead) {
        loadingScore = false;
        syncUI();
      }
    }
  });
  $('video-file').onchange = run(() => {
    const input = $('video-file'), file = input.files[0];
    input.value = '';
    if (!file) return;
    video.pause();
    closeAnchorEditor();
    anchorsBeforeDelete = null;
    const old = videoFile || expectedVideo;
    if (!old || !sameVideoFile(file, old)) {
      range = {};
      $('range-loop').checked = false;
    }
    if (videoUrl) URL.revokeObjectURL(videoUrl);
    analysis = null;
    videoFile = file;
    videoUrl = URL.createObjectURL(file);
    proposal = null;
    video.src = videoUrl;
    syncUI();
    status('動画を読み込んでいます…');
  });
  video.addEventListener('loadedmetadata', () => {
    $('seek').max = video.duration;
    $('exact-time').max = video.duration;
    $('exact-time').value = '0.00';
    if ((range.start ?? 0) > video.duration || (range.end ?? 0) > video.duration) range = {};
    if (hasOutOfRangeAnchors()) {
      status('動画の範囲外に同期点があります。対応する動画を指定するか、同期点を調整してください。', true);
    } else status('動画を読み込みました。');
    syncUI();
    requestPaint();
  });
  video.addEventListener('error', () => {
    syncUI();
    requestPaint();
    status('この動画を読み込めません。ブラウザで再生できるMP4またはWebMを選んでください。', true);
  });
  for (const event of ['loadeddata', 'seeked', 'play', 'pause', 'ended', 'emptied']) {
    video.addEventListener(event, () => { syncUI(); requestPaint(); });
  }
  video.addEventListener('ended', run(() => {
    if ($('range-loop').checked && !recording && S.clipRange(range, video.duration)) return playPreview();
  }));
  $('play').onclick = run(playPreview);
  $('range-start').onclick = run(() => setRangePoint('start'));
  $('range-end').onclick = run(() => setRangePoint('end'));
  $('range-clear').onclick = () => { range = {}; syncUI(); };
  $('seek').oninput = () => seek(Number($('seek').value), false);
  $('nudge-back').onclick = () => seek(video.currentTime - 0.05);
  $('nudge-forward').onclick = () => seek(video.currentTime + 0.05);
  $('go-time').onclick = run(() => seek($('exact-time').valueAsNumber));
  $('exact-time').onkeydown = event => { if (event.key === 'Enter') $('go-time').click(); };
  $('playback-speed').onchange = () => { video.playbackRate = Number($('playback-speed').value); };
  $('part').onchange = choosePart;
  $('bar').onchange = syncUI;
  $('go-score').onclick = run(() => seek((proposal?.map || mapper).videoAt(targetTick())));
  $('placement').onchange = $('size').onchange = requestPaint;
  $('add-anchor').onclick = run(() => {
    video.pause();
    const absolute = targetTick();
    const next = anchors.filter(p => Math.abs(p.tick - absolute) >= 0.000001);
    next.push({tick: absolute, video: video.currentTime});
    setAnchors(S.validateAnchors(next, clock.offsets.at(-1)));
    status('同期点を登録しました。');
  });
  const anchorTimeInput = $('anchor-edit-time');
  for (const button of document.querySelectorAll('[data-anchor-nudge]')) {
    button.onclick = () => {
      if (editingAnchor === null || recording || !readyVideo()) return;
      const time = Number.isFinite(anchorTimeInput.valueAsNumber)
        ? anchorTimeInput.valueAsNumber : anchors[editingAnchor].video;
      const adjusted = Number((time + Number(button.dataset.anchorNudge)).toFixed(9));
      const target = Math.max(0, Math.min(video.duration, adjusted));
      anchorTimeInput.value = target;
      seek(target);
      $('anchor-edit-error').textContent = '';
    };
  }
  $('undo-anchor-delete').onclick = () => {
    if (!anchorsBeforeDelete || recording) return;
    setAnchors(anchorsBeforeDelete);
    $('anchors').querySelector('button[data-edit-anchor]:enabled')?.focus();
    status('削除した同期点を復元しました。');
  };
  $('anchor-edit-use-position').onclick = () => {
    if (editingAnchor === null || recording || !readyVideo()) return;
    video.pause();
    $('anchor-edit-time').value = video.currentTime;
    $('anchor-edit-error').textContent = '';
  };
  $('anchor-edit-preview').onclick = () => {
    if (editingAnchor === null || recording || !readyVideo()) return;
    const time = anchorTimeInput.valueAsNumber;
    if (!Number.isFinite(time) || time < 0 || time > video.duration) {
      $('anchor-edit-error').textContent = '動画の範囲内で時刻を秒で入力してください。';
      return;
    }
    seek(time);
    $('anchor-edit-error').textContent = '';
  };
  $('anchor-edit-cancel').onclick = () => closeAnchorEditor(true);
  $('anchor-editor').onsubmit = event => {
    event.preventDefault();
    if (editingAnchor === null || recording || !readyVideo()) return;
    const index = editingAnchor, time = anchorTimeInput.valueAsNumber;
    try {
      setAnchors(S.updateAnchorTime(anchors, index, time, clock.offsets.at(-1), video.duration));
      seek(time);
      document.querySelector(`[data-edit-anchor="${index}"]`)?.focus();
      status('同期点の時刻を更新しました。');
    } catch (error) {
      $('anchor-edit-error').textContent = error.message;
    }
  };
  $('auto').onclick = run(suggest);
  $('apply-proposal').onclick = () => { setAnchors(proposal.points); status('同期点候補を採用しました。'); };
  $('discard-proposal').onclick = () => { proposal = null; syncUI(); requestPaint(); status('同期点候補を破棄しました。'); };
  $('save-session').onclick = () => {
    const info = videoFile ? {name: videoFile.name, size: videoFile.size} : expectedVideo;
    const save = {schema: S.sessionSchema, parts, partIndex: Number($('part').value), anchors,
      settings: {...options(), range: S.savedRange(range)}, video: info};
    download(new Blob([JSON.stringify(save)], {type: 'application/json'}), '演奏動画.sync.json');
    status('楽譜と同期設定を保存しました。次回は動画も開いてください。');
  };
  $('export').onclick = run(exportVideo);
  $('export-range').onclick = run(() => {
    const clip = S.clipRange(range, video.duration);
    if (clip) return exportVideo(clip);
  });
  $('cancel-export').onclick = () => recording?.abort(new DOMException('書き出しを中止しました。', 'AbortError'));
  run(() => {
    const transfer = sessionStorage.getItem(S.transferKey);
    sessionStorage.removeItem(S.transferKey);
    if (transfer) {
      const {parts, partIndex} = JSON.parse(transfer);
      setParts(parts, partIndex);
      status('編集中の楽譜を読み込みました。演奏動画を開いてください。');
    }
  })();
  syncUI();
  requestPaint();
})();
