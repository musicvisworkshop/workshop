// Song analysis, done once after loading: band levels, hits, tempo, the drop.
// Precomputing the whole song (instead of only listening live) lets us suggest
// the Unfold moment and keep the visuals identical on every play.
MV.analysis = (function () {
  const FPS = 60;          // feature frames per second
  const N = 2048;          // FFT size
  const BANDS = { bass: [30, 250], mids: [250, 4000], highs: [4000, 14000] };

  let result = null;

  // ---- radix-2 FFT ----
  const rev = new Uint32Array(N), cosT = new Float32Array(N / 2), sinT = new Float32Array(N / 2);
  (function init() {
    const bits = Math.log2(N);
    for (let i = 0; i < N; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
      rev[i] = r;
    }
    for (let i = 0; i < N / 2; i++) { cosT[i] = Math.cos(-2 * Math.PI * i / N); sinT[i] = Math.sin(-2 * Math.PI * i / N); }
  })();
  function fft(re, im) {
    for (let i = 0; i < N; i++) {
      const j = rev[i];
      if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    for (let size = 2; size <= N; size <<= 1) {
      const half = size >> 1, step = N / size;
      for (let i = 0; i < N; i += size) {
        for (let j = 0, k = 0; j < half; j++, k += step) {
          const a = i + j, b = a + half;
          const tr = re[b] * cosT[k] - im[b] * sinT[k];
          const ti = re[b] * sinT[k] + im[b] * cosT[k];
          re[b] = re[a] - tr; im[b] = im[a] - ti;
          re[a] += tr; im[a] += ti;
        }
      }
    }
  }

  function percentile(arr, p) {
    const s = Array.from(arr).sort((a, b) => a - b);
    return s[Math.min(s.length - 1, Math.floor(p * s.length))] || 0;
  }

  function normalize(arr) {
    const lo = percentile(arr, 0.05), hi = percentile(arr, 0.98);
    const out = new Float32Array(arr.length), d = Math.max(1e-6, hi - lo);
    for (let i = 0; i < arr.length; i++) out[i] = MV.util.clamp((arr[i] - lo) / d, 0, 1);
    return out;
  }

  // Peak picking with an adaptive threshold: a "hit" is a jump well above the local average.
  function pickOnsets(flux, k, minGapSec) {
    const n = flux.length, w = 15, times = [];
    let last = -1e9;
    for (let i = 1; i < n - 1; i++) {
      let sum = 0, sq = 0, c = 0;
      for (let j = Math.max(0, i - w); j <= Math.min(n - 1, i + w); j++) { sum += flux[j]; sq += flux[j] * flux[j]; c++; }
      const mean = sum / c, std = Math.sqrt(Math.max(0, sq / c - mean * mean));
      const v = flux[i];
      if (v > mean + k * std && v > 0.02 && v >= flux[i - 1] && v >= flux[i + 1] && (i - last) / FPS >= minGapSec) {
        times.push(i / FPS); last = i;
      }
    }
    return times;
  }

  function sampleAt(arr, f) {
    const i = Math.floor(f), t = f - i;
    if (i < 0) return arr[0];
    if (i >= arr.length - 1) return arr[arr.length - 1];
    return arr[i] * (1 - t) + arr[i + 1] * t;
  }

  function estimateTempo(env) {
    let best = 120, bestScore = -1;
    for (let bpm = 70; bpm <= 180; bpm += 0.25) {
      const lag = 60 * FPS / bpm;
      let s = 0;
      for (let i = 0; i + 2 * lag < env.length; i += 1) {
        s += env[i] * (sampleAt(env, i + lag) + 0.5 * sampleAt(env, i + 2 * lag));
      }
      // gentle preference for common tempos around 110 BPM to avoid half/double errors
      const pref = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 110) / 0.6, 2));
      s *= 0.6 + 0.4 * pref;
      if (s > bestScore) { bestScore = s; best = bpm; }
    }
    const period = 60 * FPS / best;
    let bestPhase = 0, bestP = -1;
    for (let ph = 0; ph < period; ph += 0.5) {
      let s = 0;
      for (let f = ph; f < env.length; f += period) s += sampleAt(env, f);
      if (s > bestP) { bestP = s; bestPhase = ph; }
    }
    return { bpm: best, firstBeat: bestPhase / FPS };
  }

  // Fine-tune the tempo and find where beat 1 sits: kicks and snares land on beats,
  // so pick the BPM / offset where their timing lines up most tightly.
  function refineTempo(coarse, onsets) {
    if (onsets.length < 8) return coarse;
    let best = { R: -1, bpm: coarse.bpm, ph: 0 };
    for (let b = coarse.bpm - 1.5; b <= coarse.bpm + 1.5; b += 0.02) {
      const bl = 60 / b;
      let c = 0, sn = 0;
      for (const t of onsets) { const a = 2 * Math.PI * (t % bl) / bl; c += Math.cos(a); sn += Math.sin(a); }
      const R = Math.hypot(c, sn) / onsets.length;
      if (R > best.R) best = { R, bpm: b, ph: Math.atan2(sn, c) };
    }
    const bl = 60 / best.bpm;
    const first = ((best.ph / (2 * Math.PI)) * bl + bl) % bl;
    return { bpm: Math.round(best.bpm * 100) / 100, firstBeat: (first + 0.02) % bl };
  }

  async function analyse(buffer, onProgress) {
    const sr = buffer.sampleRate;
    const len = buffer.length;
    const mono = new Float32Array(len);
    for (let c = 0; c < buffer.numberOfChannels; c++) {
      const d = buffer.getChannelData(c);
      for (let i = 0; i < len; i++) mono[i] += d[i] / buffer.numberOfChannels;
    }
    const hop = sr / FPS;
    const frames = Math.max(1, Math.floor(len / hop));
    const raw = { bass: new Float32Array(frames), mids: new Float32Array(frames), highs: new Float32Array(frames) };
    const flux = { bass: new Float32Array(frames), mids: new Float32Array(frames), highs: new Float32Array(frames) };
    const level = new Float32Array(frames), bright = new Float32Array(frames);
    // the same, in decibels relative to full scale (dBFS: 0 dB = as loud as a file can be), for the numbers people see
    const db = { bass: new Float32Array(frames), mids: new Float32Array(frames), highs: new Float32Array(frames), level: new Float32Array(frames) };
    const pw = new Float32Array(N / 2);

    const win = new Float32Array(N);
    for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1));
    const binHz = sr / N;
    const bandBins = {};
    for (const b in BANDS) bandBins[b] = [Math.max(1, Math.floor(BANDS[b][0] / binHz)), Math.min(N / 2 - 1, Math.ceil(BANDS[b][1] / binHz))];

    const re = new Float32Array(N), im = new Float32Array(N);
    let prevMag = new Float32Array(N / 2), mag = new Float32Array(N / 2);

    for (let f = 0; f < frames; f++) {
      const start = Math.floor(f * hop - N / 2);
      let rms = 0;
      for (let i = 0; i < N; i++) {
        const idx = start + i;
        const s = idx >= 0 && idx < len ? mono[idx] : 0;
        re[i] = s * win[i]; im[i] = 0; rms += s * s;
      }
      fft(re, im);
      let wsum = 0, msum = 0;
      for (let k = 1; k < N / 2; k++) {
        const m = Math.sqrt(re[k] * re[k] + im[k] * im[k]);
        mag[k] = Math.log(1 + 10 * m);
        pw[k] = m * m;
        wsum += m * k * binHz; msum += m;
      }
      for (const b in bandBins) {
        const [a, z] = bandBins[b];
        let p = 0, fl = 0, e = 0;
        for (let k = a; k <= z; k++) {
          p += mag[k]; e += pw[k];
          const d = mag[k] - prevMag[k];
          if (d > 0) fl += d;
        }
        raw[b][f] = p / (z - a + 1);
        flux[b][f] = fl / (z - a + 1);
        // Parseval: the band's share of the signal's power (Hann window mean square = 0.375)
        db[b][f] = 10 * Math.log10(Math.max(1e-10, 2 * e / (N * N * 0.375)));
      }
      level[f] = Math.sqrt(rms / N);
      db.level[f] = 20 * Math.log10(Math.max(1e-5, level[f]));
      const centroid = msum > 0 ? wsum / msum : 0;
      bright[f] = MV.util.clamp((Math.log2(Math.max(centroid, 200)) - Math.log2(200)) / (Math.log2(8000) - Math.log2(200)), 0, 1);
      const t = prevMag; prevMag = mag; mag = t;

      if (f % 1500 === 0) {
        if (onProgress) onProgress(f / frames * 0.8);
        await new Promise(r => setTimeout(r, 0));
      }
    }

    const bands = { bass: normalize(raw.bass), mids: normalize(raw.mids), highs: normalize(raw.highs) };
    const lev = normalize(level);
    const fl = { bass: normalize(flux.bass), mids: normalize(flux.mids), highs: normalize(flux.highs) };
    if (onProgress) onProgress(0.85);
    await new Promise(r => setTimeout(r, 0));

    const hits = {
      kick: pickOnsets(fl.bass, 1.4, 0.18),
      snare: pickOnsets(fl.mids, 1.6, 0.15),
      hat: pickOnsets(fl.highs, 1.3, 0.08),
    };

    const env = new Float32Array(frames);
    for (let i = 0; i < frames; i++) env[i] = fl.bass[i] * 1.2 + fl.mids[i] + fl.highs[i] * 0.6;
    const tempo = refineTempo(estimateTempo(env), hits.kick.concat(hits.snare));
    if (onProgress) onProgress(0.95);

    // Which of the 4 beats is the bar's "1"? The one with the most bass hits.
    const beatLen = 60 / tempo.bpm;
    const score = [0, 0, 0, 0];
    for (let i = 0, t = tempo.firstBeat; t < buffer.duration; i++, t += beatLen) score[i % 4] += sampleAt(fl.bass, t * FPS);
    const barBeat = score.indexOf(Math.max(...score));

    // Energy over time, smoothed, for the drop suggestion.
    const energy = new Float32Array(frames);
    const wE = FPS;
    let acc = 0;
    const combo = i => 0.5 * bands.bass[i] + 0.3 * lev[i] + 0.2 * bands.highs[i];
    for (let i = 0; i < frames; i++) {
      acc += combo(i);
      if (i >= wE) acc -= combo(i - wE);
      energy[i] = acc / Math.min(i + 1, wE);
    }

    result = {
      duration: buffer.duration, frames, FPS,
      bands, level: lev, brightness: bright, energy, hits, db,
      bpm: tempo.bpm, firstBeat: tempo.firstBeat, barBeat,
    };
    // Which beat is "1"? Kicks often land on beats 1 and 3, so also use the song's
    // structure: big changes start on beat 1, so line the bars up with the drop.
    const rawDrop = suggestDrop(Object.assign({}, result, { barBeat: 0 }), true);
    let bestB = result.barBeat, bestErr = 1e9;
    for (let k = 0; k < 4; k++) {
      const first = result.firstBeat + k * beatLen, barL = beatLen * 4;
      const err = Math.abs(((rawDrop - first) % barL + barL * 1.5) % barL - barL * 0.5);
      const err2 = err - score[k] / Math.max(...score) * 0.05;   // tie-break toward strong bass beats
      if (err2 < bestErr) { bestErr = err2; bestB = k; }
    }
    result.barBeat = bestB;
    result.dropSuggestion = suggestDrop(result);
    if (onProgress) onProgress(1);
    return result;
  }

  function suggestDrop(r, raw) {
    const w = 4 * FPS;
    let best = r.duration * 0.5, bestD = -1;
    for (let i = Math.floor(r.frames * 0.1); i < r.frames * 0.9; i++) {
      let before = 0, after = 0;
      for (let j = 1; j <= w; j += 4) {
        before += r.energy[Math.max(0, i - j)];
        after += r.energy[Math.min(r.frames - 1, i + j)];
      }
      // the main drop is usually a big jump into the loudest part, after the intro
      const pos = i / r.frames;
      const d = (after - before) * after * (0.55 + 0.45 * MV.util.smoothstep(0.1, 0.4, pos));
      if (d > bestD) { bestD = d; best = i / FPS; }
    }
    return raw ? best : snapToBar(best, r);
  }

  // ---- Beat grid. bpm / firstBeat can be overridden by tap tempo or the nudge slider. ----
  const grid = { bpm: 120, firstBeat: 0, barBeat: 0 };
  function setGrid(bpm, firstBeat, barBeat) {
    grid.bpm = bpm; grid.firstBeat = firstBeat;
    if (barBeat !== undefined) grid.barBeat = barBeat;
  }
  function beatLen() { return 60 / grid.bpm; }
  function beatIndex(t) { return (t - grid.firstBeat) / beatLen(); }
  function snapToBar(t, r) {
    const g = r ? { bpm: r.bpm, firstBeat: r.firstBeat, barBeat: r.barBeat } : grid;
    const bl = 60 / g.bpm, barLen = bl * 4;
    const first = g.firstBeat + g.barBeat * bl;
    const n = Math.round((t - first) / barLen);
    return Math.max(0, first + n * barLen);
  }

  function snapToBeat(t) {
    const bl = beatLen();
    return Math.max(0, grid.firstBeat + Math.round((t - grid.firstBeat) / bl) * bl);
  }

  // Values at song time t, every one in 0..1.
  function at(t) {
    if (!result) return { bass: 0, mids: 0, highs: 0, level: 0, brightness: 0, progress: 0 };
    const f = t * FPS;
    return {
      bass: sampleAt(result.bands.bass, f),
      mids: sampleAt(result.bands.mids, f),
      highs: sampleAt(result.bands.highs, f),
      level: sampleAt(result.level, f),
      brightness: sampleAt(result.brightness, f),
      progress: result.duration ? t / result.duration : 0,
      db: { bass: sampleAt(result.db.bass, f), mids: sampleAt(result.db.mids, f), highs: sampleAt(result.db.highs, f), level: sampleAt(result.db.level, f) },
    };
  }

  // Which trigger events happened between t0 (exclusive) and t1 (inclusive)?
  function eventsBetween(t0, t1) {
    const ev = { kick: 0, snare: 0, hat: 0, beat: 0, bar: 0, phrase: 0 };
    if (!result || t1 <= t0 || t1 - t0 > 0.5) return ev;
    for (const k of ['kick', 'snare', 'hat']) {
      for (const h of result.hits[k]) { if (h > t0 && h <= t1) { ev[k] = 1; break; } if (h > t1) break; }
    }
    const b0 = Math.floor(beatIndex(t0)), b1 = Math.floor(beatIndex(t1));
    if (b1 > b0 && t1 >= grid.firstBeat) {
      ev.beat = 1;
      const rel = b1 - grid.barBeat;
      if (((rel % 4) + 4) % 4 === 0) ev.bar = 1;
      if (((rel % 32) + 32) % 32 === 0) ev.phrase = 1;
    }
    return ev;
  }

  // A smooth wave locked to the tempo: 0..1, one cycle per bar (or per beat).
  function tempoWave(t, perBeat) {
    const b = beatIndex(t) - grid.barBeat;
    const cycle = perBeat ? b : b / 4;
    return 0.5 - 0.5 * Math.cos(cycle * 2 * Math.PI);
  }

  return {
    analyse, at, eventsBetween, tempoWave, setGrid, snapToBar, snapToBeat, beatLen, beatIndex,
    get result() { return result; },
    get grid() { return grid; },
  };
})();
