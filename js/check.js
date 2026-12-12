// "Check your laptop": graphics, speed and video export, in plain words.
(function () {
  const U = MV.util;
  const out = document.getElementById('results');

  function row(icon, title, text) {
    const r = U.el('div', { class: 'row' }, [
      U.el('div', { class: 'icon', text: icon }),
      U.el('div', null, [U.el('span', { class: 'title', text: title }), U.el('span', { html: text })]),
    ]);
    out.appendChild(r);
    return r;
  }

  function exportRow() {
    const type = MV.exporter.bestType();
    if (type === null) row('No', 'Video export', 'This browser can\'t record video. Use Chrome, Edge or Safari.');
    else if (type.includes('mp4')) row('OK', 'Video export', 'Saves MP4 videos.');
    else row('Note', 'Video export', 'This browser saves WebM videos. For MP4, use Chrome, Edge or Safari.');
  }

  function gpuName(gl) {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : '';
  }

  // Draw the default scene at 1280×720 for ~3 seconds and count frames.
  function speedTest(canvas, done) {
    const s = MV.scene.defaults();
    MV.renderer.resize(1280, 720, 1);
    MV.scene.resetLive();
    const t0 = performance.now();
    let frames = 0, last = t0;
    function step(now) {
      const t = (now - t0) / 1000;
      const F = MV.scene.compute(s, t, U.clamp((now - last) / 1000, 0, 0.05), 16 / 9);
      last = now;
      MV.particles.update(F, 16 / 9, 1 / 60);
      MV.renderer.render(F, s, {});
      if (t > 0.5) frames++;   // skip warm-up (shader compile, first uploads)
      if (t < 3.5) requestAnimationFrame(step);
      else done(frames / (t - 0.5));
    }
    requestAnimationFrame(step);
  }

  const canvas = document.getElementById('view');
  try {
    MV.renderer.init(canvas);
  } catch (e) {
    console.error(e);
    canvas.remove();
    row('No', 'Graphics (WebGL2)', 'Your browser\'s graphics are switched off. In Chrome or Edge: Settings → System → turn on ' +
      '<b>Use graphics acceleration when available</b>, then restart. Or try another browser.');
    exportRow();
    return;
  }
  const name = gpuName(canvas.getContext('webgl2'));
  row('OK', 'Graphics (WebGL2)', 'Working.' + (name ? ' <span style="color:var(--dim)">' + name + '</span>' : ''));
  const speed = row('⏳', 'Speed', 'Testing…');
  exportRow();
  speedTest(canvas, fps => {
    const f = Math.round(fps);
    const [icon, text] = fps >= 40 ? ['OK', f + ' frames a second. Great!']
      : fps >= 24 ? ['Note', f + ' frames a second. OK. Turn on <b>Low power</b> (top bar) if it feels choppy.']
      : ['Note', f + ' frames a second. Slow. Turn on <b>Low power</b> and export at <b>720p</b>. Plug in your charger too.'];
    speed.querySelector('.icon').textContent = icon;
    speed.querySelector('.title + span').innerHTML = text;
  });
})();
