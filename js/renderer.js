// Draws a frame: sky -> 5 paper layers with particles between them -> glow, rays, lens.
MV.renderer = (function () {
  const U = MV.util, S = MV.shaders;
  let gl, canvas;
  let P = {};                 // programs
  let T = {};                 // render targets
  let noiseTex, glyphTex, whiteTex;
  let photos = [];            // { tex, aspect }
  let pVao, pVbo;
  let glyphSet = null;
  const LENS = { clean: 0, watercolor: 1, riso: 2, dreamy: 3, ascii: 4 };
  const PHOTO_MODE = { print: 0, backlit: 1, wash: 2 };
  const GLYPHS = {
    classic: ' .,:;-~=+*xo#%&@',
    cute: ' ·.°~∘◦○✧☆✦✿❀♡★●',
    blocks: ' .·:░░░▒▒▒▓▓▓███',
    snow: ' .·∙*+✳✶❄❅❆✻✼❋✺●',
  };
  let renderScale = 1;
  let lowPower = false;       // fewer glow blur passes on slow laptops

  function init(c) {
    canvas = c;
    gl = MV.gl.init(canvas);
    const vs = S.fullscreenVS;
    P.noise = MV.gl.program(vs, S.noiseFS, 'noise');
    P.sky = MV.gl.program(vs, S.skyFS, 'sky');
    P.layer = MV.gl.program(vs, S.layerFS, 'layer');
    P.particle = MV.gl.program(S.particleVS, S.particleFS, 'particle');
    P.bright = MV.gl.program(vs, S.brightFS, 'bright');
    P.blur = MV.gl.program(vs, S.blurFS, 'blur');
    P.rays = MV.gl.program(vs, S.raysFS, 'rays');
    P.final = MV.gl.program(vs, S.finalFS, 'final');

    // paper / noise texture, generated once on the GPU
    const nt = MV.gl.target(1024, 1024);
    MV.gl.bind(nt); P.noise.use(); MV.gl.drawFullscreen();
    MV.gl.makeRepeat(nt.tex);
    noiseTex = nt.tex;

    const sm = { smooth: true };
    T.scene = MV.gl.target(4, 4, sm);
    T.b1 = MV.gl.target(4, 4, sm); T.b2 = MV.gl.target(4, 4, sm);
    T.w1 = MV.gl.target(4, 4, sm); T.w2 = MV.gl.target(4, 4, sm);
    T.rays = MV.gl.target(4, 4, sm);

    const white = document.createElement('canvas'); white.width = white.height = 2;
    const wc = white.getContext('2d'); wc.fillStyle = '#fff'; wc.fillRect(0, 0, 2, 2);
    whiteTex = MV.gl.texture(white);

    pVao = gl.createVertexArray();
    pVbo = gl.createBuffer();
    gl.bindVertexArray(pVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, pVbo);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 36, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 36, 16);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 36, 32);
    gl.bindVertexArray(null);
    setGlyphs('cute');
  }

  function setGlyphs(name) {
    if (glyphSet === name) return;
    glyphSet = name;
    const chars = Array.from(GLYPHS[name] || GLYPHS.classic);
    const cs = 64, c = document.createElement('canvas');
    c.width = cs * 16; c.height = cs;
    const x = c.getContext('2d');
    x.fillStyle = '#000'; x.fillRect(0, 0, c.width, c.height);
    x.fillStyle = '#fff'; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.font = 'bold 46px "Menlo", "DejaVu Sans Mono", "Segoe UI Symbol", monospace';
    chars.forEach((ch, i) => x.fillText(ch, i * cs + cs / 2, cs / 2 + 2));
    if (glyphTex) gl.deleteTexture(glyphTex);
    glyphTex = MV.gl.texture(c);
  }

  async function setPhoto(i, file) {
    const bmp = await createImageBitmap(file);
    // downscale big phone photos so laptops stay fast
    const maxS = 1600, k = Math.min(1, maxS / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    if (photos[i]) gl.deleteTexture(photos[i].tex);
    photos[i] = { tex: MV.gl.texture(c), aspect: c.width / c.height, thumb: c.toDataURL('image/jpeg', 0.6) };
    return photos[i];
  }
  function removePhoto(i) { if (photos[i]) { gl.deleteTexture(photos[i].tex); photos[i] = null; } }

  function resize(w, h, scale) {
    renderScale = scale || 1;
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const sw = w * renderScale, sh = h * renderScale;
    MV.gl.resizeTarget(T.scene, sw, sh);
    // glow buffers follow the picture's own size, so a scene drawn extra-large for a render (scale 2) keeps the same glow
    const gw = w * Math.min(1, renderScale), gh = h * Math.min(1, renderScale);
    MV.gl.resizeTarget(T.b1, gw / 4, gh / 4); MV.gl.resizeTarget(T.b2, gw / 4, gh / 4);
    MV.gl.resizeTarget(T.w1, gw / 8, gh / 8); MV.gl.resizeTarget(T.w2, gw / 8, gh / 8);
    MV.gl.resizeTarget(T.rays, gw / 4, gh / 4);
  }

  function blur(src, tmp, passes) {
    for (let i = 0; i < passes; i++) {
      MV.gl.bind(tmp); P.blur.use().set('uTex', src.tex).set('uDir', [1.5 / src.w, 0]); MV.gl.drawFullscreen();
      MV.gl.bind(src); P.blur.use().set('uTex', tmp.tex).set('uDir', [0, 1.5 / src.h]); MV.gl.drawFullscreen();
    }
  }

  function drawParticles(slot) {
    if (!slot.length) return;
    P.particle.use();
    gl.bindVertexArray(pVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, pVbo);
    gl.bufferData(gl.ARRAY_BUFFER, slot, gl.DYNAMIC_DRAW);
    gl.drawArrays(gl.POINTS, 0, slot.length / 9);
    gl.bindVertexArray(null);
  }

  function render(F, s, opts) {
    opts = opts || {};
    const W = T.scene.w, H = T.scene.h, aspect = W / H;
    const res = [W, H];

    // ---- scene ----
    MV.gl.bind(T.scene);
    gl.disable(gl.BLEND);
    const back = F.project(-0.6);
    if (F.sky) {
      P.sky.use().setAll({
        uRes: res, uSkyTop: F.skyTop, uSkyHorizon: F.skyHorizon, uFog: F.fog,
        uBackCol: F.backCol.map(v => v * F.backBright), uBackPos: [back[1], back[2] + s.backlight.y * back[0]],
        uTime: F.t, uStars: F.stars, uNoise: noiseTex,
      });
      MV.gl.drawFullscreen();
    } else { gl.clearColor(0.035, 0.035, 0.05, 1); gl.clear(gl.COLOR_BUFFER_BIT); }     // empty stage

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const L = F.layers, n = 5;
    const arr = k => L.map(l => l[k]);
    const uni = {
      uRes: res,
      uStyle: arr('style'), uStyleB: arr('styleB'), uMorph: arr('morph'), uInv: arr('inv'),
      uOpen: arr('open'), uSee: arr('trans'), uRipple: new Float32Array(L.flatMap(l => l.ripple || [0, 0])), uAmps: arr('amps'), uWob: arr('wobble'), uScale: arr('scale'),
      uRot: arr('rot'), uDeckle: arr('deckle'), uPhase: arr('phase'), uSeed: arr('seed'), uUnfurl: arr('unfurl'),
      uOff: new Float32Array(L.flatMap(l => [l.x, l.y])),
      // each layer's edge equation (petal k is rounded so the flower closes up)
      uTA: new Float32Array(L.flatMap(l => l.terms.map(t => t.a))),
      uTK: new Float32Array(L.flatMap((l, i) => l.terms.map(t => MV.scene.termK(s.layers[i].style, t)))),
      uTP: new Float32Array(L.flatMap(l => l.terms.map(t => t.p))),
      uTFn: new Float32Array(L.flatMap(l => l.terms.map(t => MV.scene.FNS.indexOf(t.fn)))),
      uProj: new Float32Array(L.flatMap(l => l.proj)),
      uDraw: new Float32Array(L.flatMap(l => l.draw || MV.scene.defaultDraw(0))),
      uFog: F.fog, uHaze: F.haze, uPaperGrain: 0, uFibre: s.paper.fibre, uTrans: s.paper.translucency, uWater: s.paper.watercolor,
      uTime: F.t, uNoise: noiseTex,
      uLightPos: new Float32Array(F.lights.flatMap(l => l.pos)),
      uLightCol: new Float32Array(F.lights.flatMap(l => l.col.map(v => v * l.bright))),
      uLightSize: F.lights.map(l => l.size),
      uBackCol: F.backCol.map(v => v * F.backBright),
    };
    const slots = MV.particles.build(F, aspect, H / 1080);
    for (let i = 0; i < n; i++) {
      if (i >= F.layerCount) { drawParticles(slots[i]); continue; }     // not built yet
      const LS = s.layers[i];
      const ph = LS.photo >= 0 ? photos[LS.photo] : null;
      P.layer.use().setAll(uni).setAll({
        uLayer: i, uCount: F.layerCount, uPaper: L[i].paper, uGlow: L[i].glow,
        uPhoto: ph ? ph.tex : whiteTex, uHasPhoto: ph ? 1 : 0, uPhotoVis: L[i].photoVis,
        uPhotoMode: PHOTO_MODE[LS.photoMode] || 0, uPhotoZoom: LS.photoZoom, uPhotoTint: LS.photoTint,
        uPhotoAspect: ph ? ph.aspect : 1, uPhotoOff: [LS.photoX, LS.photoY],
      });
      MV.gl.drawFullscreen();
      drawParticles(slots[i]);
    }
    gl.disable(gl.BLEND);

    // ---- glow + rays ----
    MV.gl.bind(T.b1); P.bright.use().set('uTex', T.scene.tex).set('uThreshold', 0.78).set('uSpread', renderScale > 1 ? [0.25 / T.b1.w, 0.25 / T.b1.h] : [0, 0]); MV.gl.drawFullscreen();
    blur(T.b1, T.b2, lowPower ? 1 : 2);
    MV.gl.bind(T.w1); P.blur.use().set('uTex', T.b1.tex).set('uDir', [1 / T.b1.w, 1 / T.b1.h]); MV.gl.drawFullscreen();
    blur(T.w1, T.w2, lowPower ? 1 : 2);
    const bc = [(back[1] / aspect) * 0.5 + 0.5, (back[2] + s.backlight.y * back[0]) * 0.5 + 0.5];
    MV.gl.bind(T.rays); P.rays.use().set('uTex', T.b1.tex).set('uCenter', bc).set('uLength', 0.45); MV.gl.drawFullscreen();

    // ---- final composite + lens ----
    MV.gl.bind(null);
    if (s.lens === 'ascii') setGlyphs('blocks');     // the ASCII lens always uses the block characters █ ▓ ▒ ░
    const pal = F.pal;
    P.final.use().setAll({
      uRes: [canvas.width, canvas.height],
      uScene: T.scene.tex, uBloom: T.b1.tex, uBloomWide: T.w1.tex, uRays: T.rays.tex, uNoise: noiseTex,
      uGlyphs: glyphTex,
      uTime: F.t, uBloomAmt: F.bloom, uRaysAmt: F.rays, uGrain: F.grain == null ? 0 : F.grain, uVignette: s.atmos.vignette,
      uPaperOverlay: s.paper.fibre, uExposure: 1.0,
      uFade: opts.fade || 0, uFadeCol: opts.fadeCol || [0, 0, 0],
      uLens: LENS[s.lens] || 0,                     // chosen in the World step, so it applies from the start
      uInkA: F.layers[4].paper, uInkB: U.hexToRgb(pal.lights[1]), uPaperWhite: U.hexToRgb('#fbf5ec'),
      uShadowTint: F.skyTop, uAsciiCell: 13, uAsciiMono: 0,
    });
    MV.gl.drawFullscreen();
  }

  return {
    init, resize, render, setPhoto, removePhoto,
    setLowPower(on) { lowPower = !!on; },
    get photos() { return photos; }, get canvas() { return canvas; },
  };
})();
