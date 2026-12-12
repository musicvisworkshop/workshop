// A small MP4 writer for the offline renderer: one H.264 video track and one audio track (AAC or Opus),
// samples straight from the browser's VideoEncoder / AudioEncoder. moov goes first, so the file
// opens instantly everywhere (QuickTime, phones, editors).
MV.mp4 = (function () {
  const enc = new TextEncoder();

  function u8(n) { return [n & 255]; }
  function u16(n) { return [(n >> 8) & 255, n & 255]; }
  function u32(n) { return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]; }
  function s32(n) { return u32(n < 0 ? n + 4294967296 : n); }
  function str(s) { return Array.from(enc.encode(s)); }
  function bytes(a) { return Array.from(a instanceof Uint8Array ? a : new Uint8Array(a)); }

  // a box: 4-byte size, 4-char type, then its contents (arrays of bytes, or nested boxes)
  function box(type, ...parts) {
    const body = [].concat(...parts);
    return u32(8 + body.length).concat(str(type), body);
  }
  function full(type, version, flags, ...parts) { return box(type, u8(version), u8(flags >> 16), u16(flags & 0xffff), ...parts); }

  const MATRIX = [].concat(u32(0x10000), u32(0), u32(0), u32(0), u32(0x10000), u32(0), u32(0), u32(0), u32(0x40000000));

  // runs of equal sample durations, for stts
  function runs(list) {
    const out = [];
    for (const d of list) { const last = out[out.length - 1]; if (last && last[1] === d) last[0]++; else out.push([1, d]); }
    return out;
  }

  function stbl(entry, samples, chunkOffset, sync) {
    const durs = runs(samples.map(s => s.dur));
    const parts = [
      full('stsd', 0, 0, u32(1), entry),
      full('stts', 0, 0, u32(durs.length), ...durs.map(([n, d]) => u32(n).concat(u32(d)))),
    ];
    const cts = samples.map(s => s.cts || 0);
    if (cts.some(c => c !== 0)) parts.push(full('ctts', 1, 0, u32(cts.length), ...cts.map(c => u32(1).concat(s32(c)))));
    if (sync) {
      const keys = samples.map((s, i) => (s.key ? i + 1 : 0)).filter(Boolean);
      parts.push(full('stss', 0, 0, u32(keys.length), ...keys.map(u32)));
    }
    parts.push(
      full('stsc', 0, 0, u32(1), u32(1), u32(samples.length), u32(1)),     // every sample in one chunk
      full('stsz', 0, 0, u32(0), u32(samples.length), ...samples.map(s => u32(s.data.byteLength))),
      full('stco', 0, 0, u32(1), u32(chunkOffset)),
    );
    return box('stbl', ...parts);
  }

  function dinf() { return box('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1))); }

  function tkhd(id, durMs, isVideo, w, h) {
    return full('tkhd', 0, 3, u32(0), u32(0), u32(id), u32(0), u32(durMs), u32(0), u32(0),
      u16(0), u16(0), u16(isVideo ? 0 : 0x0100), u16(0), MATRIX, u32(isVideo ? w << 16 : 0), u32(isVideo ? h << 16 : 0));
  }
  function mdhd(timescale, dur) { return full('mdhd', 0, 0, u32(0), u32(0), u32(timescale), u32(dur), u16(0x55c4), u16(0)); }
  function hdlr(type, name) { return full('hdlr', 0, 0, u32(0), str(type), u32(0), u32(0), u32(0), str(name), [0]); }

  function videoTrak(v, offset, durMs) {
    const avc1 = box('avc1', [0, 0, 0, 0, 0, 0], u16(1), u16(0), u16(0), u32(0), u32(0), u32(0),
      u16(v.width), u16(v.height), u32(0x480000), u32(0x480000), u32(0), u16(1), new Array(32).fill(0), u16(0x18), u16(0xffff),
      box('avcC', bytes(v.description)),
      box('colr', str('nclx'), u16(1), u16(1), u16(1), [0]));           // standard HD color (BT.709), video range
    const dur = v.samples.reduce((a, s) => a + s.dur, 0);
    return box('trak', tkhd(1, durMs, true, v.width, v.height),
      box('mdia', mdhd(v.timescale, dur), hdlr('vide', 'VideoHandler'),
        box('minf', full('vmhd', 0, 1, u16(0), u16(0), u16(0), u16(0)), dinf(), stbl(avc1, v.samples, offset, true))));
  }

  // MPEG-4 descriptor: tag, length, contents
  function desc(tag, ...parts) { const body = [].concat(...parts); return [tag, body.length].concat(body); }

  function audioTrak(a, offset, durMs) {
    let entry;
    const head = [[0, 0, 0, 0, 0, 0], u16(1), u32(0), u32(0), u16(a.channels), u16(16), u16(0), u16(0), u32(a.sampleRate << 16)];
    if (a.codec === 'opus') {
      entry = box('Opus', ...head, box('dOps', u8(0), u8(a.channels), u16(a.preSkip || 312), u32(a.sampleRate), u16(0), u8(0)));
    } else {
      const esds = full('esds', 0, 0, desc(3, u16(2), u8(0),
        desc(4, u8(0x40), u8(0x15), [0, 0, 0], u32(a.bitrate || 0), u32(a.bitrate || 0), desc(5, bytes(a.description))),
        desc(6, u8(2))));
      entry = box('mp4a', ...head, esds);
    }
    const dur = a.samples.reduce((x, s) => x + s.dur, 0);
    return box('trak', tkhd(2, durMs, false),
      box('mdia', mdhd(a.sampleRate, dur), hdlr('soun', 'SoundHandler'),
        box('minf', full('smhd', 0, 0, u16(0), u16(0)), dinf(), stbl(entry, a.samples, offset, false))));
  }

  // video: { width, height, timescale, description, samples: [{ data, dur, key, cts }] }
  // audio: { codec: 'aac'|'opus', sampleRate, channels, description, bitrate, preSkip, samples: [{ data, dur }] } (optional)
  function mux(video, audio) {
    const ftyp = box('ftyp', str('isom'), u32(0x200), str('isom'), str('iso2'), str('avc1'), str('mp41'));
    const vBytes = video.samples.reduce((a, s) => a + s.data.byteLength, 0);
    const vDurMs = Math.round(video.samples.reduce((a, s) => a + s.dur, 0) / video.timescale * 1000);
    const aDurMs = audio ? Math.round(audio.samples.reduce((a, s) => a + s.dur, 0) / audio.sampleRate * 1000) : 0;
    const build = (vOff, aOff) => box('moov',
      full('mvhd', 0, 0, u32(0), u32(0), u32(1000), u32(Math.max(vDurMs, aDurMs)), u32(0x10000), u16(0x100), u16(0), u32(0), u32(0),
        MATRIX, new Array(24).fill(0), u32(audio ? 3 : 2)),
      videoTrak(video, vOff, vDurMs),
      audio ? audioTrak(audio, aOff, aDurMs) : []);
    // the moov's size doesn't depend on the offsets, so measure it once, then build it for real
    const moovLen = build(0, 0).length;
    const mdatStart = ftyp.length + moovLen + 8;
    const moov = build(mdatStart, mdatStart + vBytes);
    const aBytes = audio ? audio.samples.reduce((a, s) => a + s.data.byteLength, 0) : 0;
    const mdatHead = new Uint8Array(u32(8 + vBytes + aBytes).concat(str('mdat')));
    return new Blob([new Uint8Array(ftyp), new Uint8Array(moov), mdatHead,
      ...video.samples.map(s => s.data), ...(audio ? audio.samples.map(s => s.data) : [])], { type: 'video/mp4' });
  }

  return { mux };
})();
