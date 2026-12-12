// Song loading, playback, band solo filters, and a built-in demo song.
MV.audio = (function () {
  let ctx = null;
  let buffer = null;
  let source = null;
  let hp, lp, master, recordDest;
  let startedAt = 0;      // ctx time when playback (re)started
  let offset = 0;         // song time at that moment
  let playing = false;
  let onEnded = null;

  function ensureCtx() {
    if (ctx) return ctx;
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 10; hp.Q.value = 0.7;
    lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 22000; lp.Q.value = 0.7;
    master = ctx.createGain(); master.gain.value = 0.9;
    recordDest = ctx.createMediaStreamDestination();
    hp.connect(lp); lp.connect(master);
    master.connect(ctx.destination);
    master.connect(recordDest);
    return ctx;
  }

  async function loadFile(file) {
    ensureCtx();
    const data = await file.arrayBuffer();
    buffer = await ctx.decodeAudioData(data);
    stop(); offset = 0;
    return buffer;
  }

  function setBuffer(b) { ensureCtx(); stop(); buffer = b; offset = 0; }

  function play(from) {
    if (!buffer) return;
    ensureCtx();
    if (ctx.state === 'suspended') ctx.resume();
    stopSource();
    if (from !== undefined) offset = from;
    if (offset >= buffer.duration - 0.05) offset = 0;
    source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(hp);
    const s = source;
    source.onended = () => {
      if (s !== source) return;            // replaced by a seek, ignore
      playing = false; offset = buffer.duration;
      if (onEnded) onEnded();
    };
    source.start(0, offset);
    startedAt = ctx.currentTime;
    playing = true;
  }

  function stopSource() {
    if (source) { source.onended = null; try { source.stop(); } catch (e) {} source.disconnect(); source = null; }
  }

  function pause() {
    if (!playing) return;
    offset = time();
    stopSource();
    playing = false;
  }

  function stop() { stopSource(); playing = false; }

  function seek(t) {
    const was = playing;
    offset = MV.util.clamp(t, 0, buffer ? buffer.duration : 0);
    if (was) play(offset);
  }

  function time() {
    if (!buffer) return 0;
    if (!playing) return offset;
    return Math.min(offset + (ctx.currentTime - startedAt), buffer.duration);
  }

  // Export fades: 1 = full volume, 0 = silent.
  function setFade(v) { if (master) master.gain.setTargetAtTime(0.9 * v, ctx.currentTime, 0.01); }

  // Band solo: hear only the bass / mids / highs. This is the "aha" teaching button.
  const SOLO = { none: [10, 22000], bass: [10, 250], mids: [250, 4000], highs: [4000, 22000] };
  function setSolo(band) {
    ensureCtx();
    const r = SOLO[band] || SOLO.none;
    const t = ctx.currentTime;
    hp.frequency.setTargetAtTime(r[0], t, 0.02);
    lp.frequency.setTargetAtTime(r[1], t, 0.02);
  }

  // ---- Built-in demo song: a cozy lo-fi loop with a build and a drop. ----
  // Generated on the fly, so there is no copyright and nothing to download.
  async function makeDemoSong() {
    ensureCtx();
    const sr = 44100, bpm = 112, beat = 60 / bpm, bar = beat * 4, bars = 22;
    const n = Math.ceil((bars * bar + 2) * sr);
    const L = new Float32Array(n), R = new Float32Array(n);
    const rnd = MV.util.rng(7);
    const mtof = m => 440 * Math.pow(2, (m - 69) / 12);

    // Render one sound into the mix. fn(localTime, sampleIndex) -> sample value.
    function add(t, len, pan, fn) {
      const i0 = Math.floor(t * sr), i1 = Math.min(n, i0 + Math.floor(len * sr));
      const gl = Math.cos((pan + 1) * Math.PI / 4), gr = Math.sin((pan + 1) * Math.PI / 4);
      for (let i = i0; i < i1; i++) { const v = fn((i - i0) / sr, i - i0); L[i] += v * gl; R[i] += v * gr; }
    }
    function kick(t, v) {
      let ph = 0;
      add(t, 0.5, 0, x => { ph += 2 * Math.PI * (45 + 105 * Math.exp(-x * 28)) / sr; return Math.sin(ph) * v * Math.exp(-x * 6.5); });
    }
    function snare(t, v) {
      let prev = 0, ph = 0;
      add(t, 0.25, 0.1, x => {
        const w = rnd() * 2 - 1, hp = w - prev; prev = w;     // crude high-pass = bright noise
        ph += 2 * Math.PI * 185 / sr;
        return (hp * 0.45 * Math.exp(-x * 16) + Math.sin(ph) * 0.5 * Math.exp(-x * 30)) * v;
      });
    }
    function hat(t, v) {
      let p1 = 0, p2 = 0;
      add(t, 0.06, -0.3, x => { const w = rnd() * 2 - 1, a = w - p1; p1 = w; const b = a - p2; p2 = a; return b * 0.35 * v * Math.exp(-x * 70); });
    }
    // oscillator through a one-pole low-pass, with attack and a soft release
    function tone(t, m, len, v, type, cutoff, attack, pan) {
      const f = mtof(m) * (1 + (rnd() - 0.5) * 0.004);
      const k = 1 - Math.exp(-2 * Math.PI * cutoff / sr);
      let ph = rnd(), lp = 0;
      const total = len + 0.6;
      add(t, total, pan || 0, x => {
        ph += f / sr; ph -= Math.floor(ph);
        const raw = type === 'saw' ? ph * 2 - 1 : 1 - 4 * Math.abs(ph - 0.5);
        lp += (raw - lp) * k;
        const env = x < attack ? x / attack : x < len ? 1 : Math.exp(-(x - len) * 8);
        return lp * env * v;
      });
    }
    function riser(t, len, v) {
      let lp = 0, prev = 0;
      add(t, len, 0, x => {
        const p = x / len, w = rnd() * 2 - 1;
        const k = 1 - Math.exp(-2 * Math.PI * (500 + 7000 * p * p) / sr);
        lp += (w - lp) * k; const hp = lp - prev * 0.6; prev = lp;
        return hp * v * p;
      });
    }

    const chords = [[53, 57, 60, 64], [57, 60, 64, 67], [50, 53, 57, 60, 64], [46, 50, 53, 57]];
    const roots = [41, 45, 38, 46];
    for (let b = 0; b < bars; b++) {
      const t0 = b * bar, ci = b % 4;
      const intro = b < 4, groove = b >= 4 && b < 12, build = b === 12 || b === 13, drop = b >= 14 && b < 21, outro = b >= 21;
      chords[ci].forEach((m, j) => tone(t0, m, bar * 0.92, drop ? 0.045 : 0.06, 'saw', drop ? 2200 : 1100, 0.35, (j / 2 - 1) * 0.5));
      if (outro) continue;
      for (let q = 0; q < 4; q++) {
        const t = t0 + q * beat;
        if ((groove || drop) && (q === 0 || q === 2 || (drop && q === 3 && b % 2))) kick(t, drop ? 0.95 : 0.8);
        if ((groove || drop) && (q === 1 || q === 3)) snare(t, drop ? 0.55 : 0.4);
        if (b >= 2 && !build) { hat(t + beat * 0.5, 0.7); if (drop) hat(t, 0.45); }
        if (groove || drop) tone(t, roots[ci] - 12 + (q === 3 ? 12 : 0), beat * 0.75, 0.3, 'tri', 500, 0.01);
        if (drop) for (let e = 0; e < 2; e++) {
          const m = chords[ci][(q * 2 + e) % chords[ci].length] + 12;
          tone(t + e * beat / 2, m, beat * 0.25, 0.09, 'tri', 6000, 0.004, e ? 0.4 : -0.4);
        }
      }
      if (build) {   // snare roll + rising noise into the drop
        const k = b === 12 ? 8 : 16;
        for (let i = 0; i < k; i++) snare(t0 + i * bar / k, 0.12 + 0.35 * (i / k) * (b - 11));
        riser(t0, bar, 0.25 * (b - 11));
      }
      if (intro && b >= 2) hat(t0, 0.3);
      if (b % 2 === 0) await new Promise(r => setTimeout(r, 0));   // keep the page responsive
    }
    // gentle limiter
    for (let i = 0; i < n; i++) { L[i] = Math.tanh(L[i] * 0.9); R[i] = Math.tanh(R[i] * 0.9); }
    const rendered = ctx.createBuffer(2, n, sr);
    rendered.copyToChannel(L, 0); rendered.copyToChannel(R, 1);
    setBuffer(rendered);
    return rendered;
  }

  return {
    ensureCtx, loadFile, makeDemoSong, play, pause, stop, seek, time, setSolo, setFade,
    get buffer() { return buffer; },
    get duration() { return buffer ? buffer.duration : 0; },
    get playing() { return playing; },
    get recordStream() { ensureCtx(); return recordDest.stream; },
    set onEnded(f) { onEnded = f; },
  };
})();
