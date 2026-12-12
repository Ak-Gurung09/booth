// Kiju PhotoBooth — GIF89a encoder (Web Worker)
// Protocol: in  { frames: ArrayBuffer[] (RGBA), width, height, delayCs }
//           out { ok: true, buffer: ArrayBuffer } | { ok: false, error: string }
'use strict';

self.onmessage = (e) => {
  try {
    const { frames, width, height, delayCs } = e.data || {};
    if (!Array.isArray(frames) || frames.length === 0) throw new Error('No frames to encode');
    if (!(width > 0) || !(height > 0)) throw new Error('Invalid GIF dimensions');
    const expected = width * height * 4;
    const pixels = frames.map((buf, i) => {
      const px = new Uint8Array(buf);
      if (px.length !== expected) throw new Error(`Frame ${i + 1} has wrong size`);
      return px;
    });

    const palette = buildPalette(pixels, 256);
    const out = encodeGif(pixels, width, height, palette, delayCs || 50);
    self.postMessage({ ok: true, buffer: out.buffer }, [out.buffer]);
  } catch (err) {
    self.postMessage({ ok: false, error: (err && err.message) || String(err) });
  }
};

// ---- Median-cut palette shared by all frames ----
function buildPalette(frames, maxColors) {
  const samples = [];
  const step = 4 * 3; // sample every 3rd pixel
  for (const px of frames) {
    for (let i = 0; i < px.length; i += step) samples.push((px[i] << 16) | (px[i + 1] << 8) | px[i + 2]);
  }
  let boxes = [samples];
  while (boxes.length < maxColors) {
    // split the box with the widest channel range
    let best = -1, bestRange = -1, bestCh = 0;
    boxes.forEach((box, idx) => {
      if (box.length < 2) return;
      const r = channelRanges(box);
      const ch = r[0] >= r[1] && r[0] >= r[2] ? 0 : (r[1] >= r[2] ? 1 : 2);
      if (r[ch] > bestRange) { bestRange = r[ch]; best = idx; bestCh = ch; }
    });
    if (best < 0 || bestRange <= 0) break;
    const box = boxes[best];
    const shift = 16 - bestCh * 8;
    box.sort((a, b) => ((a >> shift) & 255) - ((b >> shift) & 255));
    const mid = box.length >> 1;
    boxes.splice(best, 1, box.slice(0, mid), box.slice(mid));
  }
  const palette = new Uint8Array(maxColors * 3);
  boxes.forEach((box, i) => {
    let r = 0, g = 0, b = 0;
    for (const c of box) { r += (c >> 16) & 255; g += (c >> 8) & 255; b += c & 255; }
    const n = box.length || 1;
    palette[i * 3] = Math.round(r / n);
    palette[i * 3 + 1] = Math.round(g / n);
    palette[i * 3 + 2] = Math.round(b / n);
  });
  return { colors: palette, count: Math.max(boxes.length, 2) };
}

function channelRanges(box) {
  let rMin = 255, rMax = 0, gMin = 255, gMax = 0, bMin = 255, bMax = 0;
  for (const c of box) {
    const r = (c >> 16) & 255, g = (c >> 8) & 255, b = c & 255;
    if (r < rMin) rMin = r; if (r > rMax) rMax = r;
    if (g < gMin) gMin = g; if (g > gMax) gMax = g;
    if (b < bMin) bMin = b; if (b > bMax) bMax = b;
  }
  return [rMax - rMin, gMax - gMin, bMax - bMin];
}

function mapPixels(px, palette) {
  const cache = new Map();
  const idx = new Uint8Array(px.length / 4);
  const pal = palette.colors, n = palette.count;
  for (let i = 0, p = 0; i < px.length; i += 4, p++) {
    // quantize key to 5 bits/channel to keep the cache small
    const key = ((px[i] >> 3) << 10) | ((px[i + 1] >> 3) << 5) | (px[i + 2] >> 3);
    let best = cache.get(key);
    if (best === undefined) {
      let bestD = Infinity;
      const r = px[i], g = px[i + 1], b = px[i + 2];
      for (let c = 0; c < n; c++) {
        const dr = r - pal[c * 3], dg = g - pal[c * 3 + 1], db = b - pal[c * 3 + 2];
        const d = dr * dr * 2 + dg * dg * 4 + db * db * 3;
        if (d < bestD) { bestD = d; best = c; }
      }
      cache.set(key, best);
    }
    idx[p] = best;
  }
  return idx;
}

// ---- GIF container + LZW ----
function encodeGif(frames, w, h, palette, delayCs) {
  const out = new ByteWriter();
  out.str('GIF89a');
  out.u16(w); out.u16(h);
  out.byte(0xF7);            // global color table, 8 bits, 256 entries
  out.byte(0); out.byte(0);  // bg color, aspect
  out.bytes(palette.colors);
  // NETSCAPE2.0 loop forever
  out.byte(0x21); out.byte(0xFF); out.byte(11); out.str('NETSCAPE2.0');
  out.byte(3); out.byte(1); out.u16(0); out.byte(0);

  for (const px of frames) {
    out.byte(0x21); out.byte(0xF9); out.byte(4); out.byte(0x04);
    out.u16(delayCs); out.byte(0); out.byte(0);
    out.byte(0x2C); out.u16(0); out.u16(0); out.u16(w); out.u16(h); out.byte(0);
    lzwEncode(mapPixels(px, palette), 8, out);
  }
  out.byte(0x3B);
  return out.result();
}

function lzwEncode(indices, minCodeSize, out) {
  out.byte(minCodeSize);
  const clear = 1 << minCodeSize, eoi = clear + 1;
  let codeSize = minCodeSize + 1, next = eoi + 1;
  let dict = new Map();
  const block = [];
  let bitBuf = 0, bitCnt = 0;
  const emit = (code) => {
    bitBuf |= code << bitCnt; bitCnt += codeSize;
    while (bitCnt >= 8) {
      block.push(bitBuf & 255); bitBuf >>>= 8; bitCnt -= 8;
      if (block.length === 255) { out.byte(255); out.bytes(block); block.length = 0; }
    }
  };
  emit(clear);
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i];
    const key = (prefix << 8) | k;
    const code = dict.get(key);
    if (code !== undefined) { prefix = code; continue; }
    emit(prefix);
    if (next < 4096) {
      dict.set(key, next++);
      if (next > (1 << codeSize) && codeSize < 12) codeSize++;
    } else {
      emit(clear);
      dict = new Map(); codeSize = minCodeSize + 1; next = eoi + 1;
    }
    prefix = k;
  }
  emit(prefix);
  emit(eoi);
  if (bitCnt > 0) block.push(bitBuf & 255);
  if (block.length) { out.byte(block.length); out.bytes(block); }
  out.byte(0);
}

class ByteWriter {
  constructor() { this.buf = new Uint8Array(1 << 20); this.len = 0; }
  ensure(n) {
    if (this.len + n <= this.buf.length) return;
    const nb = new Uint8Array(Math.max(this.buf.length * 2, this.len + n));
    nb.set(this.buf.subarray(0, this.len)); this.buf = nb;
  }
  byte(b) { this.ensure(1); this.buf[this.len++] = b & 255; }
  u16(v) { this.byte(v & 255); this.byte((v >> 8) & 255); }
  str(s) { for (let i = 0; i < s.length; i++) this.byte(s.charCodeAt(i)); }
  bytes(arr) { this.ensure(arr.length); this.buf.set(arr, this.len); this.len += arr.length; }
  result() { return this.buf.slice(0, this.len); }
}
