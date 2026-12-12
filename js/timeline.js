// Bottom song bar: a simple waveform scrubber (played part bright), the playhead,
// the draggable Unfold pill and the yellow trim frame for the export clip.
MV.timeline = (function () {
  const U = MV.util;
  const PEAKS = 1200;
  const WARM = '#ffd28c', TRIM = '#ffd60a';
  let cv, ctx, peaks = null, cb = {};
  let drag = null;
  let view = { t: 0, unfold: null, range: null, duration: 0 };

  function init(canvas, callbacks) {
    cv = canvas; ctx = cv.getContext('2d'); cb = callbacks;
    cv.addEventListener('pointerdown', down);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', () => { drag = null; });
  }

  // Loudest sample per slice of the song, for the waveform.
  function setData(r) {
    const b = MV.audio.buffer;
    if (!r || !b) { peaks = null; return; }
    peaks = new Float32Array(PEAKS);
    const step = b.length / PEAKS;
    for (let c = 0; c < b.numberOfChannels; c++) {
      const d = b.getChannelData(c);
      for (let i = 0; i < PEAKS; i++) {
        let m = peaks[i];
        for (let j = Math.floor(i * step), z = Math.floor((i + 1) * step); j < z; j += 4) m = Math.max(m, Math.abs(d[j]));
        peaks[i] = m;
      }
    }
    const top = Math.max(1e-4, ...peaks);
    for (let i = 0; i < PEAKS; i++) peaks[i] = Math.pow(peaks[i] / top, 0.7);   // < 1 so quiet parts still show
  }

  // Layout (in canvas pixels): the pill row on top, the waveform below.
  const geo = () => {
    const dpr = cv.width / Math.max(1, cv.clientWidth);
    const pad = 8 * dpr;
    // rows, top to bottom: time labels, the unfold pill, the waveform
    return { dpr, pad, labelH: 14 * dpr, pillTop: 16 * dpr, pillH: 34 * dpr, waveTop: 40 * dpr, waveBot: cv.height - 4 * dpr };
  };
  const tx = t => { const g = geo(); return view.duration ? g.pad + t / view.duration * (cv.width - 2 * g.pad) : 0; };
  const xt = x => { const g = geo(); return view.duration ? U.clamp((x - g.pad) / (cv.width - 2 * g.pad), 0, 1) * view.duration : 0; };

  function hit(e) {
    const r = cv.getBoundingClientRect();
    return { x: (e.clientX - r.left) * cv.width / r.width, y: (e.clientY - r.top) * cv.height / r.height };
  }
  function down(e) {
    if (!view.duration) return;
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();   // so arrow keys go to the unfold, not a slider
    const { x, y } = hit(e), g = geo();
    const near = (t, tol) => t !== null && t !== undefined && Math.abs(tx(t) - x) < tol * g.dpr;
    if (view.unfold !== null && near(view.unfold, 32) && y < g.waveTop) drag = 'unfold';
    else if (view.range && near(view.range.start, 10)) drag = 'rangeStart';
    else if (view.range && near(view.range.start + view.range.len, 10)) drag = 'rangeEnd';
    else drag = 'seek';
    move(e);
  }
  function move(e) {
    if (!drag) return;
    const t = xt(hit(e).x);
    if (drag === 'seek') cb.onSeek && cb.onSeek(t);
    if (drag === 'unfold') cb.onUnfold && cb.onUnfold(t);
    if (drag === 'rangeStart') cb.onRange && cb.onRange(t, null);
    if (drag === 'rangeEnd') cb.onRange && cb.onRange(null, t);
  }

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.roundRect ? ctx.roundRect(x, y, w, h, r) : ctx.rect(x, y, w, h);
  }

  function draw(t, unfoldTime, range, r) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.round(cv.clientWidth * dpr), h = Math.round(cv.clientHeight * dpr);
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    view = { t, unfold: unfoldTime, range, duration: r ? r.duration : 0 };
    ctx.clearRect(0, 0, w, h);
    const g = geo(), font = s => `${s * dpr}px -apple-system, "SF Pro Text", "Segoe UI", "Helvetica Neue", sans-serif`;
    if (!r || !peaks) {
      ctx.fillStyle = 'rgba(255,255,255,0.35)'; ctx.font = font(12); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('Load a song to see it here', w / 2, h / 2);
      return;
    }

    // faint phrase marks (every 8 bars), behind the waveform
    const gr = MV.analysis.grid, phraseLen = 60 / gr.bpm * 32;
    const first = gr.firstBeat + gr.barBeat * 60 / gr.bpm;
    if (phraseLen / r.duration * (w - 2 * g.pad) > 12 * dpr) {
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      for (let k = Math.ceil(-first / phraseLen), tt; (tt = first + k * phraseLen) < r.duration; k++)
        if (tt >= 0) ctx.fillRect(Math.round(tx(tt)), g.waveTop, dpr, g.waveBot - g.waveTop);
    }

    // waveform: rounded bars mirrored around the centre line
    const mid = (g.waveTop + g.waveBot) / 2, half = (g.waveBot - g.waveTop) / 2;
    const barW = 3 * dpr, gap = 1.5 * dpr, px = tx(t);
    for (let x = g.pad; x < w - g.pad; x += barW + gap) {
      const i = Math.min(PEAKS - 1, Math.floor((x - g.pad) / (w - 2 * g.pad) * PEAKS));
      const bh = Math.max(barW, peaks[i] * half * 2 * 0.92);
      ctx.fillStyle = x < px ? '#fff' : 'rgba(255,255,255,0.55)';
      roundRect(x, mid - bh / 2, barW, bh, barW / 2); ctx.fill();
    }

    // export clip: dim outside, yellow trim frame with thick handles
    if (range) {
      const a = tx(range.start), b = tx(range.start + range.len), hw = 7 * dpr, top = g.waveTop - 2 * dpr, fh = g.waveBot - top + 2 * dpr;
      ctx.fillStyle = 'rgba(20,20,24,0.35)';
      ctx.fillRect(0, top, a, fh); ctx.fillRect(b, top, w - b, fh);
      ctx.strokeStyle = TRIM; ctx.lineWidth = 2 * dpr;
      roundRect(a, top, b - a, fh, 5 * dpr); ctx.stroke();
      ctx.fillStyle = TRIM;
      roundRect(a - hw / 2, top, hw, fh, 3 * dpr); ctx.fill();
      roundRect(b - hw / 2, top, hw, fh, 3 * dpr); ctx.fill();
      ctx.fillStyle = 'rgba(0,0,0,0.55)';   // grip lines on the handles
      for (const x of [a, b]) ctx.fillRect(x - 0.5 * dpr, mid - 5 * dpr, dpr, 10 * dpr);
    }

    // Unfold: a small pill above the waveform with a hairline down through it
    if (unfoldTime !== null && unfoldTime !== undefined) {
      const x = tx(unfoldTime);
      ctx.fillStyle = WARM; ctx.fillRect(x - 0.5 * dpr, g.pillH, dpr, g.waveBot - g.pillH);
      ctx.font = font(11); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const label = 'unfold', pw = ctx.measureText(label).width + 16 * dpr;
      const pxl = U.clamp(x - pw / 2, 0, w - pw);
      roundRect(pxl, g.pillTop, pw, g.pillH - g.pillTop, (g.pillH - g.pillTop) / 2); ctx.fill();
      ctx.fillStyle = '#2a1d0a'; ctx.fillText(label, pxl + pw / 2, (g.pillTop + g.pillH) / 2);
    }

    // time labels along the top: the bracket's start and end (yellow) and the playhead (white, on top)
    ctx.font = font(10.5); ctx.textBaseline = 'middle';
    const tag = (x, text, col, align) => {
      const tw = ctx.measureText(text).width, left = align === 'left' ? x : align === 'right' ? x - tw : x - tw / 2;
      const lx = U.clamp(left, 0, w - tw);
      ctx.fillStyle = 'rgba(20,20,24,0.85)'; ctx.fillRect(lx - 3 * dpr, 0, tw + 6 * dpr, g.labelH);
      ctx.fillStyle = col; ctx.textAlign = 'left'; ctx.fillText(text, lx, g.labelH / 2 + 0.5 * dpr);
    };
    if (range) {
      tag(tx(range.start), U.formatTime(range.start), TRIM, 'left');
      tag(tx(range.start + range.len), U.formatTime(range.start + range.len), TRIM, 'right');
    }
    tag(px, U.formatTime(t), '#fff', 'center');

    // playhead
    ctx.shadowColor = 'rgba(0,0,0,0.6)'; ctx.shadowBlur = 4 * dpr;
    ctx.fillStyle = '#fff'; roundRect(px - dpr, g.waveTop - 4 * dpr, 2 * dpr, g.waveBot - g.waveTop + 6 * dpr, dpr); ctx.fill();
    ctx.shadowBlur = 0;
  }

  return { init, setData, draw };
})();
