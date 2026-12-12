// Video export: records the canvas + the song while the chosen section plays.
// Prefers MP4 (H.264 + AAC) where the browser supports it (recent Chrome/Edge/Safari),
// then H.264 + Opus in MP4 (Linux Chrome has no AAC encoder), otherwise falls back to WebM.
MV.exporter = (function () {
  const TYPES = [
    'video/mp4;codecs=avc1.640028,mp4a.40.2',
    'video/mp4;codecs=avc1.640028,opus',
    'video/mp4;codecs=avc1,opus',
    'video/mp4;codecs=avc1,mp4a',
    'video/mp4',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ];
  let rec = null, chunks = [], job = null, ending = false;

  function bestType() {
    if (!window.MediaRecorder) return null;
    return TYPES.find(t => MediaRecorder.isTypeSupported(t)) || '';
  }

  // job: { start, len, filename, onDone(blob, ext), onProgress(0..1) }
  function start(canvas, j) {
    const type = bestType();
    if (type === null) throw new Error('This browser cannot record video. Please use Chrome or Edge.');
    const v = canvas.captureStream(30);
    const stream = new MediaStream([...v.getVideoTracks(), ...MV.audio.recordStream.getAudioTracks()]);
    chunks = [];
    rec = new MediaRecorder(stream, { mimeType: type || undefined, videoBitsPerSecond: 40e6, audioBitsPerSecond: 192e3 });
    rec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
    rec.onstop = () => {
      const mt = rec.mimeType || type || 'video/webm';
      const blob = new Blob(chunks, { type: mt });
      const ext = mt.includes('mp4') ? 'mp4' : 'webm';
      v.getVideoTracks().forEach(t => t.stop());   // keep the audio track: it's reused next time
      const done = job.onDone; job = null; rec = null;
      done(blob, ext);
    };
    job = j;
    MV.audio.setSolo('none');
    MV.audio.pause();
    MV.audio.seek(j.start);
    rec.start(250);
    MV.audio.play(j.start);
  }

  // Called every frame by the main loop.
  function tick(t) {
    if (!job) return 0;
    const p = MV.util.clamp((t - job.start) / job.len, 0, 1);
    job.onProgress && job.onProgress(p);
    if ((p >= 1 || !MV.audio.playing) && !ending) {
      // hold the last (faded) frame a moment so the recorder captures it before stopping
      ending = true; MV.audio.pause();
      setTimeout(stop, 400);
    }
    return p;
  }

  function stop() {
    ending = false;
    if (rec && rec.state !== 'inactive') { rec.stop(); MV.audio.pause(); }
  }

  // ---------- offline: frame by frame with the browser's video + audio encoders ----------
  // Every frame is drawn at a fixed time step and handed to the encoder, so the video is perfectly smooth
  // however slow the laptop is (it just takes longer). Chrome, Edge and recent Safari / Firefox.
  const VCODECS = ['avc1.64002A', 'avc1.640033', 'avc1.640028', 'avc1.4D402A', 'avc1.42E02A'];   // H.264 high, then simpler
  const SR = 48000;
  const toBytes = d => (ArrayBuffer.isView(d) ? new Uint8Array(d.buffer, d.byteOffset, d.byteLength) : new Uint8Array(d)).slice();
  const breathe = () => new Promise(r => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0); });

  async function offlineConfig(w, h, fps) {
    if (!window.VideoEncoder || !window.AudioEncoder || !window.VideoFrame || !window.AudioData || !window.OfflineAudioContext) return null;
    let video = null, audio = null;
    for (const codec of VCODECS) {
      const c = { codec, width: w, height: h, bitrate: fps >= 60 ? 36e6 : 24e6, framerate: fps,
        avc: { format: 'avc' }, latencyMode: 'quality', bitrateMode: 'variable' };
      try { const r = await VideoEncoder.isConfigSupported(c); if (r.supported) { video = Object.assign({}, c, r.config, { avc: { format: 'avc' } }); break; } } catch (e) {}
    }
    for (const [codec, kind] of [['mp4a.40.2', 'aac'], ['opus', 'opus']]) {
      const c = { codec, sampleRate: SR, numberOfChannels: 2, bitrate: 256000 };
      if (kind === 'aac') c.aac = { format: 'aac' };
      try { const r = await AudioEncoder.isConfigSupported(c); if (r.supported) { audio = { config: Object.assign({}, c, r.config), kind }; break; } } catch (e) {}
    }
    return video && audio ? { video, audio } : null;
  }

  // the clip's music, resampled to 48 kHz stereo, with the same fades as the picture
  async function renderAudio(a) {
    const n = Math.max(1, Math.ceil(a.len * SR));
    const ctx = new OfflineAudioContext(2, n, SR);
    const src = ctx.createBufferSource(), g = ctx.createGain();
    src.buffer = a.buffer;
    src.connect(g); g.connect(ctx.destination);
    const steps = Math.max(2, Math.ceil(a.len * 200)), curve = new Float32Array(steps);
    for (let i = 0; i < steps; i++) curve[i] = 0.9 * (1 - a.fadeAt(i / (steps - 1) * a.len));   // 0.9: the same level as playback
    g.gain.setValueCurveAtTime(curve, 0, a.len);
    src.start(0, a.start, a.len);
    return ctx.startRendering();
  }

  async function encodeAudio(ab, cfg) {
    const samples = []; let desc = null, err = null;
    const enc = new AudioEncoder({
      output: (chunk, meta) => {
        if (meta && meta.decoderConfig && meta.decoderConfig.description) desc = toBytes(meta.decoderConfig.description);
        const d = new Uint8Array(chunk.byteLength); chunk.copyTo(d);
        samples.push({ data: d, dur: chunk.duration ? Math.round(chunk.duration * SR / 1e6) : (cfg.kind === 'aac' ? 1024 : 960) });
      },
      error: e => { err = e; },
    });
    enc.configure(cfg.config);
    const L = ab.getChannelData(0), R = ab.getChannelData(1), STEP = 4800;
    for (let i = 0; i < ab.length; i += STEP) {
      const m = Math.min(STEP, ab.length - i), data = new Float32Array(m * 2);
      data.set(L.subarray(i, i + m), 0); data.set(R.subarray(i, i + m), m);
      const ad = new AudioData({ format: 'f32-planar', sampleRate: SR, numberOfFrames: m, numberOfChannels: 2, timestamp: Math.round(i / SR * 1e6), data });
      enc.encode(ad); ad.close();
      if (enc.encodeQueueSize > 16) await breathe();
    }
    await enc.flush(); enc.close();
    if (err) throw err;
    const out = { codec: cfg.kind, sampleRate: SR, channels: 2, bitrate: 256000, samples };
    if (cfg.kind === 'aac') out.description = desc && desc.length ? desc : new Uint8Array([0x11, 0x90]);   // AAC-LC, 48 kHz, stereo
    else out.preSkip = desc && desc.length >= 12 ? desc[10] | (desc[11] << 8) : 312;                      // from the OpusHead
    return out;
  }

  // j: { cfg, canvas, width, height, fps, frames, draw(i), audio: { buffer, start, len, fadeAt(e) }, onProgress(p), cancelled() }
  // resolves to an MP4 Blob, or null if it was stopped
  async function offline(j) {
    const audio = await encodeAudio(await renderAudio(j.audio), j.cfg.audio);
    j.onProgress(0.02);
    const TS = 90000, dur = Math.round(TS / j.fps), samples = [];
    let desc = null, err = null;
    const enc = new VideoEncoder({
      output: (chunk, meta) => {
        if (meta && meta.decoderConfig && meta.decoderConfig.description) desc = toBytes(meta.decoderConfig.description);
        const d = new Uint8Array(chunk.byteLength); chunk.copyTo(d);
        samples.push({ data: d, key: chunk.type === 'key', pts: Math.round(chunk.timestamp * TS / 1e6) });
      },
      error: e => { err = e; },
    });
    enc.configure(j.cfg.video);
    for (let i = 0; i < j.frames; i++) {
      if (j.cancelled() || err) { try { enc.close(); } catch (e) {} if (err) throw err; return null; }
      j.draw(i);
      const vf = new VideoFrame(j.canvas, { timestamp: Math.round(i * 1e6 / j.fps), duration: Math.round(1e6 / j.fps) });
      enc.encode(vf, { keyFrame: i % (j.fps * 2) === 0 });     // a keyframe every 2 s, so editors can scrub it
      vf.close();
      j.onProgress(0.02 + 0.96 * (i + 1) / j.frames);
      while (enc.encodeQueueSize > 2) await breathe();
      await breathe();
    }
    await enc.flush(); enc.close();
    if (err) throw err;
    if (!desc) throw new Error('the video encoder gave no H.264 settings');
    samples.forEach((s, k) => { s.dur = dur; s.cts = s.pts - k * dur; });
    return MV.mp4.mux({ width: j.width, height: j.height, timescale: TS, description: desc, samples }, audio);
  }

  function download(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }

  return { start, tick, stop, download, bestType, offlineConfig, offline, get active() { return !!job; }, get job() { return job; } };
})();
