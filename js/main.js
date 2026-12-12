// App glue: state, song loading, tempo tools, export, presets, and the frame loop.
MV.app = (function () {
  const U = MV.util;
  const app = {
    state: MV.scene.defaults(),
    defaultMods: MV.scene.DEFAULT_MODS,      // a ready-made set of connections (test shortcut)
    defaultModsFor(w) { return w === 'constellation' ? MV.constellation.DEFAULT_MODS : this.defaultMods; },
    analysis: null,
    songStatus: '',
    stepReached: 0,
    free: false,
    solo: 'none',
    beatNudge: 0,
    exportRange: { start: 0, len: 45 },
    exportOpts: { shape: 'landscape', quality: '1080', fps: 30, fadeIn: 'black', fadeOut: 'black', fadeLen: 1 },
    songName: '',
    exportProgress: 0,
    lastExport: '',
    frame: null,
    frameEvents: {},
  };
  let canvas, canvas2, stage, renderScale = 1, slowFrames = 0, fastFrames = 0;
  let exportFrames = 0, exportSlow = 0;
  let lastNow = performance.now();
  const held = {};               // keeps hit lamps lit for a moment so you can see them
  let taps = [];
  let exportStartWall = 0;
  let timeNow, timeLen, playBtn, startStatus, emptyHint, lastPlayT = -1;

  // ---------- song ----------
  async function analyse(name) {
    MV.ui.show('song');
    app.songStatus = 'Listening to ' + name + '… 0%';
    MV.ui.refresh();
    const r = await MV.analysis.analyse(MV.audio.buffer, p => {
      app.songStatus = 'Listening to ' + name + '… ' + Math.round(p * 100) + '%';
      const info = document.querySelector('.songinfo'); if (info) info.textContent = app.songStatus;
    });
    app.analysis = r;
    app.beatNudge = 0;
    MV.analysis.setGrid(r.bpm, r.firstBeat, r.barBeat);
    const s = app.state;
    s.unfold.time = r.dropSuggestion;
    app.songName = name.replace(/\.[a-z0-9]+$/i, '');
    app.exportRange.start = 0; app.exportRange.len = r.duration; app.clampRange();   // the bracket starts as the whole song
    MV.timeline.setData(r);
    MV.scene.resetLive();
    app.songStatus = '' + name + ' · ' + U.formatTime(r.duration) + ' · about ' + Math.round(r.bpm) + ' BPM';
    const first = document.body.classList.contains('no-song');
    document.body.classList.remove('no-song');      // the song is in: reveal the panel and song bar
    if (first) MV.ui.show('song'); else MV.ui.refresh();      // first: listen to the song, then pick a visual
  }

  app.loadSong = async function (file) {
    try {
      app.songStatus = 'Opening ' + file.name + '…'; MV.ui.refresh();
      await MV.audio.loadFile(file);
      await analyse(file.name);
    } catch (e) {
      console.error(e);
      app.songStatus = 'Couldn\'t open that file. Try an MP3, WAV or M4A (Spotify / Apple Music downloads are locked).';
      MV.ui.refresh();
    }
  };

  // The demo song is a real track (js/demo-song.js, fetched only when asked for). If it can't load,
  // the little song made in code (js/audio.js) is used instead.
  function loadDemoData() {
    if (MV.demoSongData) return Promise.resolve(MV.demoSongData);
    return new Promise((ok, fail) => {
      const tag = document.createElement('script');
      tag.src = 'js/demo-song.js';
      tag.onload = () => (MV.demoSongData ? ok(MV.demoSongData) : fail(new Error('empty')));
      tag.onerror = fail;
      document.head.appendChild(tag);
    });
  }
  app.loadDemo = async function () {
    app.songStatus = 'Loading the demo song…'; MV.ui.refresh();
    try {
      const b64 = await loadDemoData(), bin = atob(b64), bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      await MV.audio.loadFile(new Blob([bytes], { type: 'audio/mpeg' }));
    } catch (e) {
      console.warn('demo song file did not load, using the made-up one', e);
      await MV.audio.makeDemoSong();
    }
    await analyse('Demo song');
  };

  app.togglePlay = function () {
    if (!MV.audio.buffer || app.rendering) return;
    if (MV.audio.playing) { MV.audio.pause(); return; }
    // play starts inside the yellow bracket (from where it was, if that is inside it)
    const r = app.exportRange, t = MV.audio.time();
    MV.audio.play(app.analysis && (t < r.start || t >= r.start + r.len - 0.05) ? r.start : undefined);
  };
  app.setSolo = function (b) { app.solo = b; MV.audio.setSolo(b); };

  // ---------- tempo ----------
  function applyGrid(bpm, first, barBeat) {
    MV.analysis.setGrid(bpm, first + app.beatNudge, barBeat);
  }
  app.setNudge = function (v) {
    const g = MV.analysis.grid;
    MV.analysis.setGrid(g.bpm, g.firstBeat - app.beatNudge + v, g.barBeat);
    app.beatNudge = v;
  };
  app.setBpm = function (bpm) {
    const g = MV.analysis.grid;
    MV.analysis.setGrid(U.clamp(bpm, 50, 220), g.firstBeat, g.barBeat);
  };
  app.resetGrid = function () {
    const r = app.analysis; if (!r) return;
    app.beatNudge = 0;
    applyGrid(r.bpm, r.firstBeat, r.barBeat);
  };
  app.tap = function () {
    const now = performance.now() / 1000;
    taps = taps.filter(x => now - x < 3);
    taps.push(now);
    if (taps.length < 4) return;
    const gaps = taps.slice(1).map((x, i) => x - taps[i]);
    const avg = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    const bpm = 60 / avg;
    // the latest tap is a beat; make it the "1" of a bar
    const songT = MV.audio.time();
    const bl = 60 / bpm;
    let first = songT % bl;
    const beatsFromFirst = Math.round((songT - first) / bl);
    app.beatNudge = 0;
    MV.analysis.setGrid(bpm, first, ((beatsFromFirst % 4) + 4) % 4);
  };

  app.previewUnfold = function () {
    const T = app.state.unfold.time;
    if (T === null || !MV.audio.buffer) return;
    MV.audio.play(Math.max(0, T - MV.analysis.beatLen() * 8));
  };

  // ---------- look ----------
  const PHOTO_KEYS = ['photo', 'photoVis', 'photoMode', 'photoZoom', 'photoX', 'photoY', 'photoTint'];
  app.applyArrangement = function (k) {
    const s = app.state;
    s.arrangement = k;
    s.layers = U.deepCopy(MV.scene.ARRANGEMENTS[k].layers).map((L, i) => {
      PHOTO_KEYS.concat('color').forEach(key => { if (s.layers[i]) L[key] = s.layers[i][key]; });   // keep their photos and colors
      return L;
    });
  };
  app.onPaletteChange = function () {
    MV.particles.clear();
  };

  // ---------- export ----------
  app.clampRange = function () {
    const r = app.exportRange, d = app.analysis ? app.analysis.duration : 0;
    r.len = U.clamp(r.len, 5, Math.max(5, d));
    r.start = U.clamp(r.start, 0, Math.max(0, d - r.len));
  };
  function centreRangeOnUnfold() {
    const d = app.analysis ? app.analysis.duration : 0, T = app.state.unfold.time || 0;
    app.exportRange.len = Math.min(45, d);
    app.exportRange.start = T - 15;
    app.clampRange();
  }
  app.centreRangeOnUnfold = centreRangeOnUnfold;

  function exportSize() {
    const q = app.exportOpts.quality === '720' ? 720 : 1080;
    const long = Math.round(q * 16 / 9);
    return app.exportOpts.shape === 'portrait' ? [q, long] : [long, q];
  }

  // the clip's fade at e seconds into it: in from black over fadeLen, out to black just before the end
  function exportFade(e) {
    const o = app.exportOpts, L = app.exportRange.len, fl = o.fadeLen;
    const fin = o.fadeIn === 'none' ? 0 : 1 - U.smoothstep(0, fl, e);
    const fout = o.fadeOut === 'none' ? 0 : U.smoothstep(L - fl - 0.15, L - 0.15, e);   // fully faded a moment before the end
    return { fade: Math.max(fin, fout), fadeCol: (fin >= fout ? o.fadeIn : o.fadeOut) === 'white' ? [1, 1, 1] : [0, 0, 0] };
  }

  // Render the clip frame by frame (not live): perfectly smooth on any laptop, drawn at twice the size and
  // shrunk down for clean edges, at 30 or 60 fps. Falls back to live recording where the browser can't.
  app.startExport = async function () {
    if (!app.analysis || app.exporting) return;
    const con = app.state.world === 'constellation', media = con && MV.constellation.media;
    const [w, h] = exportSize(), fps = app.exportOpts.fps === 30 ? 30 : 60;
    app.exporting = app.rendering = true; app.renderT = app.exportRange.start; MV.ui.refresh();
    const cfg = media && media.kind === 'video' ? null : await MV.exporter.offlineConfig(w, h, fps);   // a moving background video can only be recorded live
    app.exporting = app.rendering = false;
    if (cfg) return renderOffline(cfg, w, h, fps, con);
    startLive();
  };

  async function renderOffline(cfg, w, h, fps, con) {
    const s = app.state, r = app.exportRange, start = r.start, len = r.len, dt = 1 / fps;
    const frames = Math.max(1, Math.round(len * fps)), aspect = w / h;
    const name = app.songName ? U.slug(app.songName) : 'my-song-place';
    MV.audio.pause();
    app.exporting = app.rendering = true; app.cancelRender = false; app.exportProgress = 0; app.exportStruggled = false;
    app.renderT = start; app.renderStarted = performance.now();
    MV.ui.refresh();
    MV.renderer.resize(w, h, con ? 1 : (app.exportOpts.ss || 1.5));   // drawn 1.5x larger, then shrunk: clean edges
    if (con) { MV.constellation.resize(w, h); MV.constellation.reset(); }
    MV.scene.resetLive(); MV.particles.clear();
    // a short run-up that isn't drawn, so particles and smoothed motion are already settled on the first frame
    for (let t = Math.max(0, start - 3); t < start - 1e-6; t += dt) MV.particles.update(MV.scene.compute(s, t, dt, aspect), aspect, dt);
    try {
      const blob = await MV.exporter.offline({
        cfg, canvas: con ? canvas2 : canvas, width: w, height: h, fps, frames,
        audio: { buffer: MV.audio.buffer, start, len, fadeAt: e => exportFade(e).fade },
        draw: i => {
          const t = start + i * dt;
          const F = MV.scene.compute(s, t, dt, aspect);
          MV.particles.update(F, aspect, dt);
          const fo = exportFade(t - start);
          if (con) MV.constellation.render(F, s, fo); else MV.renderer.render(F, s, fo);
          app.frame = F; app.renderT = t;
        },
        onProgress: p => { app.exportProgress = p; },
        cancelled: () => app.cancelRender,
      });
      if (blob) { app.lastExport = name + '.mp4'; MV.exporter.download(blob, app.lastExport); }
    } catch (e) { alert('Sorry, the render stopped: ' + (e && e.message || e)); }
    app.exporting = app.rendering = false; app.exportProgress = 0;
    MV.audio.setFade(1);
    MV.audio.seek(start);
    MV.ui.refresh();
  }
  app.stopRender = () => { app.cancelRender = true; };

  function startLive() {
    const s = app.state, [w, h] = exportSize();
    MV.renderer.resize(w, h, 1);
    MV.constellation.resize(w, h); MV.constellation.reset();
    MV.scene.resetLive();
    MV.particles.clear();
    const name = app.songName ? U.slug(app.songName) : 'my-song-place';
    app.exportProgress = 0;
    app.exporting = true;
    app.exportStruggled = false;
    exportFrames = exportSlow = 0;
    MV.audio.setFade(app.exportOpts.fadeIn === 'none' ? 1 : 0);
    exportStartWall = performance.now();
    try {
      MV.exporter.start(app.state.world === 'constellation' ? canvas2 : canvas, {
        start: app.exportRange.start, len: app.exportRange.len,
        onProgress: p => { app.exportProgress = p; },
        onDone: (blob, ext) => {
          app.exporting = false;
          MV.audio.setFade(1);
          app.exportStruggled = exportFrames > 30 && exportSlow / exportFrames > 0.1;
          app.lastExport = name + '.' + ext;
          MV.exporter.download(blob, app.lastExport);
          MV.ui.refresh();
        },
      });
    } catch (e) { app.exporting = false; MV.audio.setFade(1); alert(e.message); }
    MV.ui.refresh();
  }

  // ---------- Worlds ----------
  // Each World keeps its own music connections, so switching back and forth never loses work.
  app.setWorld = function (w) {
    const s = app.state; if (s.world === w) return;
    s.modsByWorld = s.modsByWorld || {};
    s.modsByWorld[s.world] = s.mods;
    MV.mod.reset(s.mods);
    s.world = w;
    s.mods = s.modsByWorld[w] || [];      // a new World starts with no connections: people patch them in
    MV.constellation.reset();
  };

  // ---------- presets ----------
  app.savePreset = function () {
    const s = app.state;
    const blob = new Blob([JSON.stringify(s, null, 1)], { type: 'application/json' });
    MV.exporter.download(blob, (app.songName ? U.slug(app.songName) : 'my') + '_look.json');
  };
  app.loadPreset = function () {
    const f = U.el('input', { type: 'file', accept: '.json,application/json' });
    f.addEventListener('change', async () => {
      try {
        const data = JSON.parse(await f.files[0].text());
        const d = MV.scene.defaults();
        const merged = Object.assign(d, data);
        ['paper', 'backlight', 'atmos', 'particles', 'camera', 'unfold'].forEach(k => merged[k] = Object.assign(MV.scene.defaults()[k], data[k] || {}));
        merged.world = data.world === 'constellation' ? 'constellation' : 'paper';
        merged.con = Object.assign(MV.constellation.defaults(), data.con || {});
        // files saved before the build-up have everything built
        merged.built = data.built ? Object.assign(MV.scene.emptyBuild(), data.built) : MV.scene.fullBuild();
        merged.modsByWorld = data.modsByWorld || {};
        merged.layers = (data.layers || d.layers).map(L => MV.scene.upgradeLayer(Object.assign({}, MV.scene.ARRANGEMENTS.ocean.layers[0], L, { photo: -1 })));
        if (merged.palette !== -1 && !MV.palettes[merged.palette]) merged.palette = 0;
        if (merged.particles.type === 'ginkgo') merged.particles.type = 'petals';   // leaves were removed          // older files had six palettes
        if (!MV.scene.ARRANGEMENTS[merged.arrangement]) merged.arrangement = 'ocean';
        if (app.analysis && (merged.unfold.time === null || merged.unfold.time > app.analysis.duration)) merged.unfold.time = app.analysis.dropSuggestion;
        app.state = merged;
        MV.constellation.skipReveal();
        app.onPaletteChange();
        MV.ui.refresh();
      } catch (e) { alert('That file doesn\'t look like a saved settings file.'); }
    });
    f.click();
  };

  // ---------- layout + loop ----------
  function layout() {
    if (app.exporting) return;
    const box = stage.getBoundingClientRect();
    const ar = app.exportOpts.shape === 'portrait' ? 9 / 16 : 16 / 9;
    let w = box.width, h = w / ar;
    if (h > box.height) { h = box.height; w = h * ar; }
    canvas.style.width = Math.floor(w) + 'px'; canvas.style.height = Math.floor(h) + 'px';
    canvas2.style.width = canvas.style.width; canvas2.style.height = canvas.style.height;
    const con = app.state.world === 'constellation';
    canvas.hidden = con; canvas2.hidden = !con;
    const dpr = Math.min(1.5, window.devicePixelRatio || 1);
    if (con) MV.constellation.resize(Math.round(w * dpr), Math.round(h * dpr));
    MV.renderer.resize(Math.round(w * dpr), Math.round(h * dpr), renderScale);
  }

  function frame(now) {
    const wallDt = U.clamp((now - lastNow) / 1000, 0, 0.05);
    lastNow = now;
    // blank start: nothing is drawn until a song is loaded; the start card shows its progress
    if (document.body.classList.contains('no-song')) {
      if (app.songStatus && startStatus.textContent !== app.songStatus) startStatus.textContent = app.songStatus;
      requestAnimationFrame(frame);
      return;
    }
    // rendering a video frame by frame: the render draws the picture itself, this loop only shows progress
    if (app.rendering) {
      const a = app.analysis;
      MV.timeline.draw(app.renderT, app.state.unfoldOn ? app.state.unfold.time : null, a ? app.exportRange : null, a);
      MV.ui.tick();
      timeNow.textContent = U.formatTime(app.renderT);
      requestAnimationFrame(frame);
      return;
    }
    layout();
    // playback loops the yellow bracket: reaching its end jumps back to its start (not while recording)
    if (MV.audio.playing && !app.exporting && app.analysis) {
      const r = app.exportRange, tt = MV.audio.time();
      if (lastPlayT < r.start + r.len && tt >= r.start + r.len) MV.audio.play(r.start);
      lastPlayT = MV.audio.time();
    }
    const t = MV.audio.time();
    const aspect = canvas.width / canvas.height;
    const F = MV.scene.compute(app.state, t, wallDt, aspect);
    MV.particles.update(F, aspect, wallDt);
    // export fades: picture and music fade together at the start / end of the clip
    let fade = 0, fadeCol;
    if (app.exporting) {
      ({ fade, fadeCol } = exportFade(t - app.exportRange.start));
      MV.audio.setFade(1 - fade);
    }
    if (app.state.world === 'constellation') MV.constellation.render(F, app.state, { fade, fadeCol });
    else MV.renderer.render(F, app.state, { fade, fadeCol });
    app.frame = F;
    for (const k in F.ev) if (F.ev[k]) held[k] = now;
    for (const k of ['kick', 'snare', 'hat', 'beat', 'bar', 'phrase', 'unfold']) app.frameEvents[k] = held[k] && now - held[k] < 120;
    const a = app.analysis;
    MV.timeline.draw(t, app.state.unfoldOn ? app.state.unfold.time : null, a ? app.exportRange : null, a);
    MV.ui.tick();
    if (app.exporting) {
      exportFrames++; if (wallDt > 1 / 24) exportSlow++;
      MV.exporter.tick(t);
    }
    timeNow.textContent = U.formatTime(t);
    timeLen.textContent = U.formatTime(MV.audio.duration);
    playBtn.classList.toggle('playing', MV.audio.playing);
    // nothing built yet in this World: say so on the stage (outside Build), so a dark stage never looks broken
    const nothing = !app.state.built[app.state.world].length;
    emptyHint.hidden = !(nothing && MV.ui.current !== 'build' && !app.exporting);
    document.querySelectorAll('#viewswitch button').forEach(b => { b.disabled = !!app.exporting; });

    // keep things smooth on slower laptops: lower the preview resolution if frames are slow,
    // and slowly raise it again once things are fast
    if (!app.exporting) {
      if (wallDt > 0.03) slowFrames++; else slowFrames = Math.max(0, slowFrames - 1);
      if (slowFrames > 40 && renderScale > 0.5) { renderScale -= 0.15; slowFrames = 0; fastFrames = 0; }
      fastFrames = wallDt < 0.02 ? fastFrames + 1 : 0;
      if (fastFrames > 240 && renderScale < 1) { renderScale = Math.min(1, renderScale + 0.15); fastFrames = 0; }
    }
    requestAnimationFrame(frame);
  }

  // Shown instead of the app when the browser has no WebGL2.
  function noGraphics() {
    const ua = navigator.userAgent;
    const chromium = /Chrome|Edg\//.test(ua), firefox = /Firefox/.test(ua), safari = !chromium && /Safari/.test(ua);
    const steps = chromium ? [
      'Open <b>Settings → System</b> and turn on <b>Use graphics acceleration when available</b>.',
      'Restart the browser and open this page again.',
      'Still stuck? Type <code>chrome://gpu</code> in the address bar and show a helper.',
    ] : safari ? [
      'Update macOS (System Settings → General → Software Update). Safari updates with it.',
      'Open this page again.',
    ] : firefox ? [
      'Update Firefox (Menu → Help → About Firefox).',
      'Restart Firefox and open this page again.',
    ] : ['Update your browser to the latest version.'];
    steps.push('Or try another browser: Chrome, Edge, Safari or Firefox.');
    stage.innerHTML = '<div class="fatal"><h2>Your browser\'s graphics are switched off</h2>' +
      '<p>This tool draws with your laptop\'s graphics chip (WebGL2), and the browser isn\'t letting it.</p>' +
      '<ol>' + steps.map(s => '<li>' + s + '</li>').join('') + '</ol>' +
      '<p><a href="check.html">Check your laptop →</a></p></div>';
    document.getElementById('songbar').style.display = 'none';
  }

  function start() {
    // Show unexpected errors in the panel, so a helper can see what went wrong.
    const showErr = msg => { app.songStatus = 'Something went wrong: ' + msg; try { MV.ui.refresh(); } catch (e) {} };
    window.addEventListener('error', e => showErr(e.message));
    window.addEventListener('unhandledrejection', e => showErr(e.reason && e.reason.message || String(e.reason)));
    canvas = document.getElementById('view');
    canvas2 = document.getElementById('view2');
    MV.constellation.init(canvas2);
    stage = document.getElementById('stage');
    timeNow = document.getElementById('tnow');
    timeLen = document.getElementById('tlen');
    playBtn = document.getElementById('playbtn');
    try { MV.renderer.init(canvas); }
    catch (e) {
      console.error(e);
      if (!canvas.getContext('webgl2')) noGraphics();
      else stage.innerHTML = '<div class="fatal">' + e.message + '</div>';
      return;
    }
    MV.ui.init(app);
    MV.timeline.init(document.getElementById('timeline'), {
      onSeek: t => { if (!app.exporting) MV.audio.seek(t); },
      onUnfold: t => { if (app.exporting) return; app.state.unfold.time = MV.analysis.snapToBeat(t); if (MV.ui.current === 'moment') MV.ui.refresh(); },   // drag snaps to the nearest beat
      onRange: (a, b) => {
        if (app.exporting) return;     // the clip can't change while it's being made
        const r = app.exportRange;
        if (a !== null) { const end = r.start + r.len; r.start = Math.min(a, end - 5); r.len = end - r.start; }
        if (b !== null) r.len = Math.max(5, b - r.start);
        app.clampRange();
      },
    });
    // the song loops: at the end it starts again from the top (not while recording a video)
    MV.audio.onEnded = () => {
      if (!app.exporting) { MV.audio.play(app.analysis ? app.exportRange.start : 0); return; }   // loop the bracket
      if (MV.ui.current === 'song') MV.ui.refresh();
    };
    playBtn.addEventListener('click', app.togglePlay);

    // the start card: load a song (button or drag and drop) or the demo
    startStatus = document.getElementById('startstatus');
    emptyHint = document.getElementById('emptyhint');
    document.getElementById('emptyhintbtn').addEventListener('click', () => MV.ui.show('build'));
    const card = document.getElementById('startcard'), startFile = document.getElementById('startfile');
    document.getElementById('startload').addEventListener('click', () => startFile.click());
    document.getElementById('startdemo').addEventListener('click', () => app.loadDemo());

    // Wide / Phone switch in the header: the preview and the export use whichever is showing
    const shapeBtns = document.querySelectorAll('#viewswitch button');
    app.setShape = function (shape) {
      if (app.exporting) return;
      app.exportOpts.shape = shape;
      shapeBtns.forEach(b => b.classList.toggle('on', b.dataset.shape === shape));
      MV.particles.clear();
      if (MV.ui.current === 'export') MV.ui.refresh();
    };
    shapeBtns.forEach(b => b.addEventListener('click', () => app.setShape(b.dataset.shape)));
    startFile.addEventListener('change', () => startFile.files[0] && app.loadSong(startFile.files[0]));
    stage.addEventListener('dragover', e => { e.preventDefault(); card.classList.add('drag'); });
    stage.addEventListener('dragleave', () => card.classList.remove('drag'));
    stage.addEventListener('drop', e => {
      e.preventDefault(); card.classList.remove('drag');
      const f = e.dataTransfer.files[0];
      if (f && document.body.classList.contains('no-song')) app.loadSong(f);
    });
    window.addEventListener('keydown', e => {
      const tag = (e.target.tagName || '').toLowerCase();
      if (tag === 'input' && e.target.type === 'text') return;
      if (e.code === 'Space') { e.preventDefault(); app.togglePlay(); if (MV.ui.current === 'song') MV.ui.refresh(); }
      if (e.code === 'KeyT') app.tap();
      // on the unfold step, arrow keys nudge the unfold: 0.1 s, or a whole beat with shift
      if ((e.code === 'ArrowLeft' || e.code === 'ArrowRight') && MV.ui.current === 'moment' && tag !== 'input' && app.state.unfold) {
        e.preventDefault();
        const dir = e.code === 'ArrowLeft' ? -1 : 1;
        const u = app.state.unfold, dur = MV.audio.duration || Infinity;
        const step = e.shiftKey ? MV.analysis.beatLen() : 0.1;
        u.time = Math.round(U.clamp((u.time || 0) + dir * step, 0, dur) * 100) / 100;
        MV.ui.refresh();
      }
    });
    requestAnimationFrame(frame);

    // Developer shortcut for testing: index.html#demo&t=30&play&tab=look
    const h = location.hash;
    if (h.includes('demo')) {
      if (h.includes('phone')) app.setShape('portrait');
      app.loadDemo().then(() => {
        const m = h.match(/t=([\d.]+)/); if (m) MV.audio.seek(parseFloat(m[1]));
        if (h.includes('play')) MV.audio.play();
        // test shortcuts: world=con (Dot constellation), built=all, mods=default
        if (h.includes('world=con')) app.setWorld('constellation');
        if (h.includes('built=all')) { app.state.built = MV.scene.fullBuild(); MV.constellation.skipReveal(); }
        if (h.includes('mods=default')) app.state.mods = U.deepCopy(app.defaultModsFor(app.state.world));
        const tab = h.match(/tab=(\w+)/); if (tab) MV.ui.show(tab[1]);
      });
    }
  }

  window.addEventListener('DOMContentLoaded', start);
  return app;
})();
