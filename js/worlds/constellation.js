// World: Dot constellation.
// Hand-pricked dots along circles, on mottled paper. Draws on its own 2D canvas (#view2),
// using the same song analysis, music connections, Unfold timing and export as Paper Layers.
MV.constellation = (function () {
  const TAU = Math.PI * 2;
  const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const hex = h => { h = h.replace('#', ''); return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)); };
  const mix = (a, b, t) => '#' + hex(a).map((v, i) => Math.round(lerp(v, hex(b)[i], clamp(t))).toString(16).padStart(2, '0')).join('');
  const rgba = (h, a) => { const c = hex(h); return `rgba(${c[0]},${c[1]},${c[2]},${clamp(a)})`; };
  const hash = n => { n = Math.sin(n * 127.1 + 311.7) * 43758.5453; return n - Math.floor(n); };
  const vnoise = x => { const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f); return lerp(hash(i), hash(i + 1), u); };
  const rng = seed => { let s = seed >>> 0 || 1; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; };
  const mkCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

  // ---------- palettes: its own two, plus the six Paper Layers palettes translated ----------
  const OWN = [
    { name: 'Indigo', kind: 'paper', base: ['#565b90', '#474c80'], tints: ['#435089', '#6e6a9f'], tide: '#2f3263', dot: '#fcf4e0', line: '#ece8ff', lineA: 0.085, sizeX: 1.18, haloX: 1.3 },
    { name: 'Deep blue', kind: 'print', base: ['#5c609e', '#4b4f8a'], tints: ['#8890cf', '#3a4170'], tide: '#1e2430', dark: '#222a1e', leak: '#c3c8ee', dot: '#fbfbff', line: '#f1f1ff', lineA: 0.11, haloX: 1.7 },
  ];
  function fromPaperPalette(p) {
    return { name: p.name, kind: 'paper', base: [mix(p.paper[4], p.paper[3], 0.35), mix(p.sky[0], p.paper[4], 0.3)], tints: [p.paper[3], mix(p.paper[2], p.sky[0], 0.35)],
      tide: mix(p.sky[0], '#000000', 0.25), dot: mix(p.lights[0], '#ffffff', 0.35), line: p.paper[0], lineA: 0.085, sizeX: 1.15, haloX: 1.2 };
  }
  function palettes() { return OWN.concat(MV.palettes.map(fromPaperPalette)); }

  // ---------- music connections this World offers ----------
  const OBJECTS = [
    { id: 'rings', label: 'Rings', props: [
      { id: 'wobble', label: 'Wobble (A)', range: 1 },
      { id: 'spin', label: 'Turn', range: 0.25 },
      { id: 'breathe', label: 'Breathe (size)', range: 0.05 },
      { id: 'run', label: 'Send a light round', range: 1, flash: true },
    ] },
    { id: 'dots', label: 'Dots', props: [
      { id: 'twinkle', label: 'Twinkle', range: 1 },
      { id: 'size', label: 'Size', range: 0.6 },
      { id: 'bright', label: 'Brightness', range: 0.6, flash: true },
    ] },
    { id: 'glow', label: 'Glow', props: [{ id: 'bright', label: 'Halo brightness', range: 1, flash: true }] },
  ];
  const DEFAULT_MODS = [
    { src: 'bass', obj: 'rings', prop: 'wobble', amt: 0.8, smooth: 0.45 },
    { src: 'bass', obj: 'rings', prop: 'breathe', amt: 0.5, smooth: 0.5 },
    { src: 'mids', obj: 'rings', prop: 'spin', amt: 0.6, smooth: 0.6 },
    { src: 'kick', obj: 'rings', prop: 'run', amt: 1, smooth: 0.35 },
    { src: 'highs', obj: 'dots', prop: 'twinkle', amt: 0.8, smooth: 0.3 },
    { src: 'beat', obj: 'glow', prop: 'bright', amt: 0.35, smooth: 0.4 },
  ];
  function defaults() { return { palette: 0, density: 1, lobes: 6, wobble: 0.25, spin: 0.2, glow: 0.6, grain: 0.6, photoBright: 0.55, photoTint: 0.35, photoBlur: 0.25, photoGrain: 0.8 }; }

  // ---------- textures ----------
  let grainTex = null;
  function grain() {
    if (grainTex) return grainTex;
    grainTex = mkCanvas(256, 256); const g = grainTex.getContext('2d'), d = g.createImageData(256, 256), r = rng(7);
    for (let i = 0; i < d.data.length; i += 4) { const v = 128 + (r() - 0.5) * 255; d.data[i] = d.data[i + 1] = d.data[i + 2] = v; d.data[i + 3] = 255; }
    g.putImageData(d, 0, 0); return grainTex;
  }
  function fbm(w, h, seed, scale, oct) {
    const v2 = (x, y) => { const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, hh = (a, b) => hash(a * 57.3 + b * 131.1 + seed * 7.7), u = xf * xf * (3 - 2 * xf), w2 = yf * yf * (3 - 2 * yf);
      return lerp(lerp(hh(xi, yi), hh(xi + 1, yi), u), lerp(hh(xi, yi + 1), hh(xi + 1, yi + 1), u), w2); };
    const f = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0, a = 0.5, fr = scale, n = 0; for (let o = 0; o < oct; o++) { s += a * v2(x * fr, y * fr); n += a; a *= 0.5; fr *= 2.03; } f[y * w + x] = s / n; }
    return f;
  }
  function maskCanvas(w, h, f, col, alphaFn) {
    const c = mkCanvas(w, h), x = c.getContext('2d'), d = x.createImageData(w, h), c3 = hex(col);
    for (let i = 0; i < w * h; i++) { d.data[i * 4] = c3[0]; d.data[i * 4 + 1] = c3[1]; d.data[i * 4 + 2] = c3[2]; d.data[i * 4 + 3] = Math.round(clamp(alphaFn(f[i], i)) * 255); }
    x.putImageData(d, 0, 0); return c;
  }
  // irregular dots: wobbly outline, pooled pigment, tiny gaps, a soft halo
  const spriteCache = {};
  function sprites(col) {
    if (spriteCache[col]) return spriteCache[col];
    const list = [], R0 = 12;
    for (let k = 0; k < 28; k++) {
      const r = rng(400 + k), c = mkCanvas(64, 64), x = c.getContext('2d');
      const harm = [1, 2, 3, 5].map(f => [f, (r() - 0.5) * (f === 1 ? 0.16 : f === 2 ? 0.2 : 0.11), r() * TAU]), sq = 0.82 + r() * 0.18, rot = r() * TAU;
      const blob = sc => { x.beginPath(); for (let i = 0; i <= 64; i++) { const a = (i / 64) * TAU; let rr = R0 * sc; for (const [f, amp, p] of harm) rr *= 1 + amp * Math.sin(f * a + p);
        const px = Math.cos(a) * rr, py = Math.sin(a) * rr * sq, X = 32 + px * Math.cos(rot) - py * Math.sin(rot), Y = 32 + px * Math.sin(rot) + py * Math.cos(rot); i ? x.lineTo(X, Y) : x.moveTo(X, Y); } x.closePath(); };
      x.save(); x.shadowColor = rgba(col, 0.55); x.shadowBlur = 6; blob(0.85); x.fillStyle = rgba(col, 0.35); x.fill(); x.restore();
      const gr = x.createRadialGradient(32 + (r() - 0.5) * 4, 32 + (r() - 0.5) * 4, 0, 32, 32, R0 * 1.2); gr.addColorStop(0, rgba(col, 1)); gr.addColorStop(0.7, rgba(col, 0.92)); gr.addColorStop(1, rgba(col, 0.72));
      blob(1); x.fillStyle = gr; x.fill();
      if (r() < 0.3) { const a = r() * TAU; x.beginPath(); x.ellipse(32 + Math.cos(a) * R0 * 0.75, 32 + Math.sin(a) * R0 * 0.75, R0 * 0.38, R0 * 0.25, a, 0, TAU); x.fillStyle = rgba(col, 0.8); x.fill(); }
      x.globalCompositeOperation = 'destination-out';
      for (let i = 0; i < 26; i++) { const a = r() * TAU, dd = Math.sqrt(r()) * R0; x.fillStyle = `rgba(0,0,0,${0.15 + r() * 0.35})`; x.beginPath(); x.arc(32 + Math.cos(a) * dd, 32 + Math.sin(a) * dd, 0.6 + r() * 1.6, 0, TAU); x.fill(); }
      list.push(c);
    }
    return (spriteCache[col] = list);
  }
  let softTex = null;
  function soft() { if (softTex) return softTex; softTex = mkCanvas(64, 64); const x = softTex.getContext('2d'), gr = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(255,255,255,0.55)'); gr.addColorStop(0.3, 'rgba(255,255,255,0.18)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = gr; x.fillRect(0, 0, 64, 64); return softTex; }

  // the paper: watercolor mottling, tide lines, two grains (and for the print: a shadow, light leaks, scratches)
  function paper(W, H, pal) {
    const c = mkCanvas(W, H), g = c.getContext('2d'), mw = 320, mh = 180, f1 = fbm(mw, mh, 3, 0.018, 5), f2 = fbm(mw, mh, 9, 0.03, 5);
    if (pal.kind === 'paper') { const gr = g.createRadialGradient(W * 0.45, H * 0.45, 0, W / 2, H / 2, Math.hypot(W, H) * 0.6); gr.addColorStop(0, pal.base[0]); gr.addColorStop(1, pal.base[1]); g.fillStyle = gr; g.fillRect(0, 0, W, H); }
    else {
      g.fillStyle = pal.base[0]; g.fillRect(0, 0, W, H);
      let gr = g.createLinearGradient(0, 0, W * 0.42, 0); gr.addColorStop(0, rgba(pal.leak, 0.75)); gr.addColorStop(1, rgba(pal.leak, 0)); g.fillStyle = gr; g.fillRect(0, 0, W, H);
      gr = g.createRadialGradient(W * 0.08, H, 0, W * 0.08, H, H * 0.7); gr.addColorStop(0, rgba(pal.leak, 0.8)); gr.addColorStop(1, rgba(pal.leak, 0)); g.fillStyle = gr; g.fillRect(0, 0, W, H);
      g.drawImage(maskCanvas(mw, mh, f2, pal.dark, (v, i) => { const x = (i % mw) / mw, y = Math.floor(i / mw) / mh, dd = Math.hypot((x - 0.86) * 1.25, (y - 0.38) * 0.75); return clamp(1.55 - dd * 1.6 + (v - 0.5) * 1.1); }), 0, 0, W, H);
      gr = g.createRadialGradient(W * 0.5, H * 0.62, 0, W * 0.5, H * 0.62, H * 0.6); gr.addColorStop(0, rgba(pal.base[1], 0.45)); gr.addColorStop(1, rgba(pal.base[1], 0)); g.fillStyle = gr; g.fillRect(0, 0, W, H);
    }
    g.globalAlpha = pal.kind === 'paper' ? 0.5 : 0.3; g.drawImage(maskCanvas(mw, mh, f1, pal.tints[0], v => Math.pow(clamp((v - 0.42) * 3), 1.5)), 0, 0, W, H);
    if (pal.kind === 'print') g.globalAlpha = 0.16; g.drawImage(maskCanvas(mw, mh, f2, pal.tints[1], v => Math.pow(clamp((0.56 - v) * 3), 1.5)), 0, 0, W, H);
    g.globalAlpha = pal.kind === 'paper' ? 0.13 : 0.07; g.drawImage(maskCanvas(mw, mh, f1, pal.tide, v => Math.exp(-Math.pow((v - 0.5) / 0.018, 2)) * 0.8), 0, 0, W, H);
    g.globalCompositeOperation = 'overlay'; g.globalAlpha = 0.2; g.fillStyle = g.createPattern(grain(), 'repeat'); g.fillRect(0, 0, W, H); g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
    if (pal.kind === 'print') { const d = H / 720, scratch = (x0, y0, x1, y1, a) => { g.beginPath(); for (let i = 0; i <= 60; i++) { const t = i / 60; g.lineTo(lerp(x0, x1, t) + (vnoise(t * 9 + x0) - 0.5) * 1.5 * d, lerp(y0, y1, t)); }
      g.strokeStyle = rgba('#eef0ff', a); g.lineWidth = 1.1 * d; g.stroke(); g.strokeStyle = rgba('#eef0ff', a * 0.25); g.lineWidth = 3 * d; g.stroke(); };
      scratch(W * 0.47, -2, W * 1.02, H * 0.56, 0.55); scratch(W * 0.6, H * 1.02, W * 1.02, H * 0.74, 0.45); }
    const vg = g.createRadialGradient(W / 2, H / 2, H * 0.3, W / 2, H / 2, Math.hypot(W, H) * 0.62); vg.addColorStop(0, 'rgba(10,10,40,0)'); vg.addColorStop(1, 'rgba(10,10,40,0.28)'); g.fillStyle = vg; g.fillRect(0, 0, W, H);
    return c;
  }

  // ---------- optional photo or video background (stays on the laptop; not saved in settings files) ----------
  let media = null;     // { kind: 'photo' | 'video', img | video, thumb, id, url }
  async function setMedia(file) {
    clearMedia();
    if (/^video\//.test(file.type) || /\.(mp4|mov|webm|m4v)$/i.test(file.name)) {
      const v = document.createElement('video');
      v.muted = true; v.loop = true; v.playsInline = true; v.preload = 'auto';
      const url = URL.createObjectURL(file); v.src = url;
      await new Promise((ok, fail) => { v.onloadeddata = ok; v.onerror = () => fail(new Error('video')); });
      const th = mkCanvas(160, Math.round(160 * v.videoHeight / v.videoWidth) || 90);
      th.getContext('2d').drawImage(v, 0, 0, th.width, th.height);
      media = { kind: 'video', video: v, url, thumb: th.toDataURL('image/jpeg', 0.6), id: Date.now() };
    } else {
      const bmp = await createImageBitmap(file);
      const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height)), c = mkCanvas(Math.round(bmp.width * k), Math.round(bmp.height * k));
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      media = { kind: 'photo', img: c, thumb: c.toDataURL('image/jpeg', 0.6), id: Date.now() };
    }
  }
  function clearMedia() {
    if (media && media.video) { media.video.pause(); URL.revokeObjectURL(media.url); }
    media = null;
  }
  // The picture, cropped to fill the frame, softened, tinted toward the palette and dimmed so the dots read on top.
  // Soft focus works by drawing small and scaling up (cheap enough to do for every video frame).
  let scratch = null;
  function drawMedia(g, src, sw, sh, W, H, pal, c) {
    const f = 1 - 0.8 * c.photoBlur, w = Math.max(16, Math.round(W * f)), h = Math.max(9, Math.round(H * f));
    if (!scratch) scratch = mkCanvas(w, h);
    if (scratch.width !== w || scratch.height !== h) { scratch.width = w; scratch.height = h; }
    const x = scratch.getContext('2d'), k = Math.max(w / sw, h / sh);
    x.globalCompositeOperation = 'source-over'; x.globalAlpha = 1;
    x.drawImage(src, (w - sw * k) / 2, (h - sh * k) / 2, sw * k, sh * k);
    x.globalCompositeOperation = 'color'; x.globalAlpha = c.photoTint * 0.85; x.fillStyle = pal.base[1]; x.fillRect(0, 0, w, h);
    x.globalCompositeOperation = 'multiply'; x.globalAlpha = 1 - c.photoBright; x.fillStyle = pal.tide; x.fillRect(0, 0, w, h);
    g.save(); g.imageSmoothingQuality = 'high'; g.drawImage(scratch, 0, 0, W, H);
    const vg = g.createRadialGradient(W / 2, H / 2, H * 0.3, W / 2, H / 2, Math.hypot(W, H) * 0.62); vg.addColorStop(0, 'rgba(10,10,40,0)'); vg.addColorStop(1, 'rgba(10,10,40,0.35)'); g.fillStyle = vg; g.fillRect(0, 0, W, H);
    g.restore();
  }
  function photoBackground(W, H, pal, c) { const out = mkCanvas(W, H); drawMedia(out.getContext('2d'), media.img, media.img.width, media.img.height, W, H, pal, c); return out; }
  // Film grain on the photo / video: coarse, moving every frame, as strong as you like.
  function filmGrain(g, W, H, amt, d) {
    if (amt <= 0) return;
    g.save();
    const pat = g.createPattern(grain(), 'repeat'), sc = 1.1 * d, ox = Math.random() * 256, oy = Math.random() * 256;
    g.fillStyle = pat; g.setTransform(sc, 0, 0, sc, -ox * sc, -oy * sc);
    g.globalCompositeOperation = 'overlay'; g.globalAlpha = Math.min(1, amt * 0.9);
    g.fillRect(ox, oy, W / sc + 1, H / sc + 1);
    if (amt > 0.5) { g.globalCompositeOperation = 'soft-light'; g.globalAlpha = (amt - 0.5) * 1.4; g.fillRect(ox, oy, W / sc + 1, H / sc + 1); }
    g.restore();
  }
  // keep a background video in step with the song: plays with it, pauses with it, follows seeks
  function syncVideo(v, t) {
    if (!v.duration || v.seeking) return;
    const want = t % v.duration, off = Math.abs(v.currentTime - want);
    if (MV.audio.playing) { if (v.paused) v.play().catch(() => {}); if (off > 0.3 && off < v.duration - 0.3) v.currentTime = want; }
    else { if (!v.paused) v.pause(); if (off > 0.04) v.currentTime = want; }
  }

  // ---------- the drawing: dots placed along circles, lines and little four-dot stars ----------
  function build(density) {
    const r = rng(57), out = [], cons = [], sp = 0.0142 / density; let sysId = 0;
    const sz = { s: () => 0.0017 + r() * 0.0012, m: () => 0.0031 + r() * 0.001, l: () => 0.0052 + r() * 0.0018 };
    const push = (x, y, s, o) => out.push(Object.assign({ x, y, s, kind: 'free', core: false, spr: Math.floor(r() * 1000), ph: r() * TAU, tw: 0.6 + r() * 2.2 }, o));
    const ring = (cx, cy, rad, a0, a1, o = {}) => { const id = sysId++, n = Math.max(4, Math.round((rad * Math.abs(a1 - a0)) / (sp * (o.gap || 1)))), full = Math.abs(a1 - a0) >= TAU - 0.01;
      cons.push({ cx, cy, r: rad, core: !!o.core, sys: o.sys != null ? o.sys : id });
      for (let i = 0; i < n + (full ? 0 : 1); i++) { const th = a0 + ((i + (r() - 0.5) * 0.28) / n) * (a1 - a0), acc = (o.every && i % o.every === 0) || r() < 0.06;
        push(cx + Math.cos(th) * rad, cy + Math.sin(th) * rad, acc ? sz.m() : sz.s(), { kind: 'ring', cx, cy, r: rad * (1 + (r() - 0.5) * 0.02), th, sys: o.sys != null ? o.sys : id, dir: o.dir || 1, core: !!o.core }); } };
    const line = (x0, y0, x1, y1, o = {}) => { const L = Math.hypot(x1 - x0, y1 - y0), n = Math.max(2, Math.round(L / (sp * (o.gap || 1.15))));
      for (let i = 0; i <= n; i++) { const t = i / n, j = (r() - 0.5) * 0.0025; push(lerp(x0, x1, t) + j, lerp(y0, y1, t) + j, o.taper ? lerp(sz.m(), sz.s() * 0.7, t) : sz.s(), { core: !!o.core }); } };
    const star = (x, y, size = 1, o = {}) => { push(x, y, sz.l() * size, { kind: 'node', core: !!o.core }); const d = 0.011 * size;
      [[d, 0], [-d, 0], [0, d], [0, -d]].forEach(([a, b]) => push(x + a, y + b, sz.s() * 0.9, { core: !!o.core }));
      if (o.diag) [[1, 1], [-1, 1], [1, -1], [-1, -1]].forEach(([a, b]) => push(x + a * d * 0.55, y + b * d * 0.55, sz.s() * 0.7, { core: !!o.core })); };
    const both = f => { f(1); f(-1); }, deg = a => (a * Math.PI) / 180;
    ring(0, 0, 0.034, 0, TAU, { core: true, sys: 'M', dir: 1 }); ring(0, 0, 0.068, 0, TAU, { core: true, sys: 'M2', dir: -1, every: 4 });
    ring(0, 0, 0.112, deg(-155), deg(-25), { core: true, sys: 'M3', dir: 1 }); ring(0, 0, 0.112, deg(25), deg(155), { core: true, sys: 'M3', dir: 1 });
    ring(0, 0, 0.15, deg(-125), deg(-55), { core: true, sys: 'M4', dir: -1, gap: 1.5 }); star(0, 0, 1.0, { core: true, diag: true });
    line(0, -0.4, 0, -0.17, { core: true }); line(0, 0.17, 0, 0.4, { core: true });
    ring(0, -0.215, 0.028, 0, TAU, { core: true, sys: 'U', dir: -1 }); ring(0, -0.215, 0.05, 0, Math.PI, { core: true, sys: 'U2', dir: 1, every: 3 }); star(0, -0.215, 0.8, { core: true });
    ring(0, 0.215, 0.03, 0, TAU, { core: true, sys: 'L', dir: 1 }); ring(0, 0.215, 0.058, 0, TAU, { core: true, sys: 'L2', dir: -1, every: 5 }); ring(0, 0.215, 0.088, deg(25), deg(155), { core: true, sys: 'L3', dir: 1 }); star(0, 0.215, 0.9, { core: true });
    both(s => {
      ring(s * 0.2, 0.05, 0.024, 0, TAU, { sys: 'S' + s, dir: s }); ring(s * 0.2, 0.05, 0.046, 0, TAU, { sys: 'S2' + s, dir: -s, every: 4 });
      ring(s * 0.2, 0.05, 0.07, s > 0 ? deg(-75) : deg(105), s > 0 ? deg(75) : deg(255), { sys: 'S3' + s, dir: s }); star(s * 0.2, 0.05, 0.75);
      ring(s * 0.17, 0, 0.25, s > 0 ? deg(134) : deg(-46), s > 0 ? deg(226) : deg(46), { sys: 'P' + s, dir: s, gap: 1.25 });
      ring(s * 0.055, -0.215, 0.1, s > 0 ? deg(125) : deg(-55), s > 0 ? deg(235) : deg(55), { sys: 'Q' + s, dir: -s, gap: 1.15 });
      [deg(-58), deg(32)].forEach((a, k) => { const ang = s > 0 ? a : Math.PI - a, r1 = k ? 0.29 : 0.33; line(Math.cos(ang) * 0.17, Math.sin(ang) * 0.17, Math.cos(ang) * r1, Math.sin(ang) * r1, { taper: true, gap: 1.35 }); star(Math.cos(ang) * (r1 + 0.016), Math.sin(ang) * (r1 + 0.016), 0.7); });
      line(s * 0.18, 0, s * 0.29, 0, { gap: 1.6 }); star(s * 0.305, 0, 0.6);
      line(s * 0.075, -0.3, 0, -0.355, { gap: 1.1 }); line(s * 0.11, -0.275, 0, -0.32, { gap: 1.1 }); line(s * 0.06, 0.325, 0, 0.365, { gap: 1.1 });
    });
    ring(0, 0, 0.255, deg(40), deg(140), { sys: 'O', dir: -1, gap: 1.6 }); ring(0, 0, 0.255, deg(-115), deg(-65), { sys: 'O', dir: -1, gap: 1.6 });
    star(0, -0.418, 0.85, { diag: true }); star(0, 0.418, 0.7);
    for (let i = 0; i < 46; i++) { const a = r() * TAU, rr = 0.16 + Math.pow(r(), 0.7) * 0.32, x = Math.cos(a) * rr * 0.9, y = Math.sin(a) * rr; push(x, y, sz.s() * (0.6 + r() * 0.8), {});
      if (r() < 0.25) { const d = 0.007; push(x + d, y - d * 0.4, sz.s() * 0.6, {}); push(x - d * 0.3, y + d, sz.s() * 0.5, {}); } }
    out.forEach(p => {
      p.key = Math.hypot(p.x, p.y) / 0.45 + r() * 0.08;
      // which build part brings this dot: the first ring, the other rings, or stars and lines
      p.part = p.kind === 'ring' ? (p.sys === 'M2' ? 'ring' : 'rings') : 'stars';
    });
    cons.forEach(cc => { cc.part = cc.sys === 'M2' ? 'ring' : 'rings'; cc.key = cc.sys === 'M2' ? 0.15 : Math.hypot(cc.cx, cc.cy) / 0.45; });
    return { dots: out, cons };
  }

  // ---------- rendering ----------
  let canvas = null, g = null, W = 0, H = 0;
  const live = { rot: {}, tracers: [], lastRun: 0, bg: null, bgKey: '', layout: null, layoutDensity: -1, t: 0, partStart: {}, clock: 0 };
  function init(c) { canvas = c; g = c.getContext('2d'); }
  function resize(w, h) { if (!canvas) return; if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; } W = w; H = h; }
  function reset() { live.rot = {}; live.tracers = []; live.lastRun = 0; }

  // Build parts: when a part is first built it draws / eases itself in over a second or so.
  // Timed by frames (live.clock), so it works while the song is paused.
  const isBuilt = (s, id) => MV.scene.isBuilt(s, 'constellation', id);
  function partAge(s, id) {
    if (!isBuilt(s, id)) { delete live.partStart[id]; return -1; }
    if (live.partStart[id] == null) live.partStart[id] = live.clock;
    return live.clock - live.partStart[id];
  }
  const easeIn = (s, id) => clamp(partAge(s, id) / 1.5);
  // show every built part fully drawn, without the draw-in (test shortcut, loading saved settings)
  function skipReveal() { MV.scene.PARTS.constellation.forEach(id => { live.partStart[id] = live.clock - 100; }); }

  // values the equation shows, worked out the same way the drawing does
  function amounts(F, c, s) {
    const m = F.mods || {}, rings = m.rings || {}, dotsM = m.dots || {};
    return { A: clamp(c.wobble + (rings.wobble || 0), 0, 1.5) * easeIn(s, 'wave'), spin: (c.spin * 0.1 + (rings.spin || 0)) * easeIn(s, 'turn'), breathe: rings.breathe || 0, twinkle: clamp(dotsM.twinkle || 0, 0, 1.5), dsize: dotsM.size || 0, dbright: dotsM.bright || 0, glow: (m.glow || {}).bright || 0, run: rings.run || 0 };
  }

  function render(F, s, opts) {
    if (!g || !W) return;
    const c = s.con, pal = palettes()[c.palette] || OWN[0], u = F.unfold ? F.unfold.u : 0, d = H / 720;
    live.clock += Math.min(F.dt || 0.016, 0.05);
    const ages = {}; MV.scene.PARTS.constellation.forEach(id => { ages[id] = partAge(s, id); });
    const key = W + 'x' + H + pal.name + (media && media.kind === 'photo' ? ':' + media.id + ':' + c.photoBright + ':' + c.photoTint + ':' + c.photoBlur : '');
    if (live.bgKey !== key) { live.bg = media && media.kind === 'photo' ? photoBackground(W, H, pal, c) : paper(W, H, pal); live.bgKey = key; }
    if (!live.layout || live.layoutDensity !== c.density) { live.layout = build(c.density); live.layoutDensity = c.density; }
    const a = amounts(F, c, s), dt = F.dt || 0.016;
    // a light runs round every ring whenever the "run" connection jumps up (a kick, by default)
    if (a.run > live.lastRun + 0.3) live.tracers.push({ t0: F.t, a0: -Math.PI / 2 + (live.tracers.length % 2) * Math.PI, k: clamp(a.run) });
    live.lastRun = a.run; live.tracers = live.tracers.filter(tr => F.t - tr.t0 < 2 && F.t >= tr.t0);
    g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
    if (ages.bg >= 0) {
      if (media && media.kind === 'video') { syncVideo(media.video, F.t); drawMedia(g, media.video, media.video.videoWidth, media.video.videoHeight, W, H, pal, c); }
      else g.drawImage(live.bg, 0, 0);
      if (media) filmGrain(g, W, H, c.photoGrain, H / 720);
      if (ages.bg < 1) { g.fillStyle = 'rgba(9,9,13,' + (1 - ages.bg).toFixed(3) + ')'; g.fillRect(0, 0, W, H); }   // fades up
    } else { g.fillStyle = '#09090d'; g.fillRect(0, 0, W, H); }          // empty stage
    const cx = W / 2, cy = H / 2, sc = H * 1.05 * (F.zoom || 1), breathe = 1 + a.breathe, wob = a.A * 0.028;
    const spr = sprites(pal.dot), sft = soft(), bucket = Math.floor(F.t * 10), glow = c.glow * easeIn(s, 'glow');
    // a dot shows once its part is built (drawing in from the centre); non-core dots also wait for the Unfold
    const grow = p => { const age = ages[p.part]; return age < 0 ? 0 : clamp((age * 1.6 - p.key * 0.9) / 0.12); };
    const vis = p => grow(p) * (p.core ? 1 : clamp((u * 1.3 - p.key) / 0.08));
    // faint construction circles
    g.save(); g.strokeStyle = pal.line; g.lineWidth = 0.7 * d;
    for (const cc of live.layout.cons) { const al = grow(cc) * (cc.core ? 1 : clamp(u * 1.4 - Math.hypot(cc.cx, cc.cy) * 1.6)); if (al <= 0) continue;
      g.globalAlpha = pal.lineA * al; g.beginPath(); g.arc(cx + cc.cx * sc, cy + cc.cy * sc, cc.r * sc * breathe, 0, TAU); g.stroke(); }
    g.restore();
    g.save();
    for (const p of live.layout.dots) {
      const v = vis(p); if (v <= 0) continue;
      let x, y, boost = 0;
      if (p.kind === 'ring') {
        const th = p.th + (live.rot[p.sys] || 0), rr = p.r * (breathe + wob * Math.sin(c.lobes * th - 0.9 * F.t));
        x = p.cx + Math.cos(th) * rr; y = p.cy + Math.sin(th) * rr;
        for (const tr of live.tracers) { const age = F.t - tr.t0, head = tr.a0 + age * 3.4 * p.dir, da = Math.atan2(Math.sin(th - head), Math.cos(th - head)); boost += tr.k * Math.exp(-da * da / 0.09) * Math.exp(-age / 0.75); }
      } else { x = p.x * breathe; y = p.y * breathe; if (p.kind === 'node') boost += a.glow * 0.6; }
      let al = (p.s < 0.0025 ? 0.62 : 0.85) + 0.22 * Math.sin(F.t * p.tw + p.ph) + a.dbright;
      if (p.s < 0.0032 && hash(p.spr * 0.37 + bucket) > 1 - 0.35 * a.twinkle) al = 1.35;
      const rad = p.s * sc * (pal.sizeX || 1) * (1 + a.dsize) * (1 + 0.45 * boost) * (0.5 + v * 0.5), size = (rad / 12) * 64, X = cx + x * sc, Y = cy + y * sc;
      g.globalCompositeOperation = 'source-over'; g.globalAlpha = clamp(al * v * (0.85 + 0.3 * boost));
      g.drawImage(spr[p.spr % spr.length], X - size / 2, Y - size / 2, size, size);
      const halo = glow * (p.kind === 'node' ? 0.8 : p.s > 0.003 ? 0.22 : 0.06) + boost * 0.7 + a.glow * 0.3;
      if (halo > 0.04) { g.globalCompositeOperation = 'lighter'; const hs = rad * (4 + 4 * glow); g.globalAlpha = clamp(halo * v * 0.45 * (pal.haloX || 1)); g.drawImage(sft, X - hs, Y - hs, hs * 2, hs * 2); }
    }
    g.restore();
    for (const p of live.layout.dots) if (p.kind === 'ring' && live.rot[p.sys] == null) live.rot[p.sys] = 0;
    for (const k in live.rot) live.rot[k] += dt * a.spin * (/2|Q|O/.test(k) ? -1 : 1);
    g.save(); g.globalCompositeOperation = 'overlay'; g.globalAlpha = 0.04 + 0.16 * c.grain; g.fillStyle = g.createPattern(grain(), 'repeat'); g.fillRect(0, 0, W, H); g.restore();
    if (opts && opts.fade > 0) { const fc = opts.fadeCol || [0, 0, 0]; g.fillStyle = `rgba(${fc[0] * 255},${fc[1] * 255},${fc[2] * 255},${clamp(opts.fade)})`; g.fillRect(0, 0, W, H); }
  }

  // the live equation, for the panel
  function equation(F, s) {
    if (!F) return { sym: '', live: [] };
    const c = s.con, a = amounts(F, c, s), n = live.layout ? live.layout.dots.filter(p => p.sys === 'M2').length : 36;
    return {
      sym: 'dotᵢ = c + (R + A·sin(kθᵢ − ωt))·(cos θᵢ, sin θᵢ)\nθᵢ = i·2π / n + turn',
      // each value in its own slot, so the line keeps its width while the numbers change
      live: [['A', (a.A * 0.028 * 0.068).toFixed(4)], ['k', String(c.lobes)], ['n', String(n)],
        ['turn', (a.spin < 0 ? '−' : '') + Math.abs(a.spin).toFixed(3) + '/s'], ['lights', String(live.tracers.length)]],
    };
  }

  return { OBJECTS, DEFAULT_MODS, defaults, palettes, skipReveal, init, resize, render, reset, equation, setMedia, clearMedia, get media() { return media; } };
})();
