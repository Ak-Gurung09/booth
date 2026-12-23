// Kiju PhotoBooth — picture strip templates.
// Any JPG/PNG/WebP strip design in public/templates/ becomes a template. Its empty photo slots
// (large plain black or plain white boxes) are found automatically and cut out, so the guests'
// photos show through underneath while the frame art, stickers and text stay on top.
// public/templates/templates.json can give a design a name and, when automatic detection can't
// separate a slot from the paper around it, a point inside each slot ("seeds", source pixels).
// A design whose holes are already see-through lists its photo places there instead ("slots").

const StripTemplates = (() => {
  const DARK_MAX = 60;         // every channel at or below this = slot black
  const LIGHT_MIN = 222;       // every channel at or above this = slot / paper white
  const MIN_SLOT_AREA = 0.025; // a slot covers at least 2.5% of the strip
  const MIN_FILL = 0.6;        // a slot fills most of its own bounding box (stickers may bite into it)
  const MAX_SLOT_WIDTH = 0.94; // the frame body itself spans the whole strip: not a slot
  const SEED_TOLERANCE = 28;   // per-channel colour distance for seeded slots

  function loadImage(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Could not load ' + url));
      img.src = url;
    });
  }

  // Flood fill from `start` over pixels for which same(i) is true; returns component stats.
  function fill(W, H, label, id, start, same, queue) {
    let head = 0, tail = 0, area = 0, touchesEdge = false;
    let x0 = W, y0 = H, x1 = -1, y1 = -1;
    label[start] = id; queue[tail++] = start;
    while (head < tail) {
      const i = queue[head++];
      const x = i % W, y = (i / W) | 0;
      area++;
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (x === 0 || y === 0 || x === W - 1 || y === H - 1) touchesEdge = true;
      if (x > 0 && label[i - 1] === -1 && same(i - 1)) { label[i - 1] = id; queue[tail++] = i - 1; }
      if (x < W - 1 && label[i + 1] === -1 && same(i + 1)) { label[i + 1] = id; queue[tail++] = i + 1; }
      if (y > 0 && label[i - W] === -1 && same(i - W)) { label[i - W] = id; queue[tail++] = i - W; }
      if (y < H - 1 && label[i + W] === -1 && same(i + W)) { label[i + W] = id; queue[tail++] = i + W; }
    }
    return { id, area, touchesEdge, x0, y0, x1, y1 };
  }

  // The slot's real rectangle: rows and columns where the component is solid. This ignores thin
  // bits that leak out of the slot (a watermark touching it, an antialiased corner).
  function trimRect(c, label, W) {
    const bw = c.x1 - c.x0 + 1, bh = c.y1 - c.y0 + 1;
    const rows = new Int32Array(bh), cols = new Int32Array(bw);
    for (let y = c.y0; y <= c.y1; y++) {
      for (let x = c.x0; x <= c.x1; x++) {
        if (label[y * W + x] === c.id) { rows[y - c.y0]++; cols[x - c.x0]++; }
      }
    }
    const span = (arr) => {
      let mx = 0; arr.forEach(v => { if (v > mx) mx = v; });
      let a = 0, b = arr.length - 1;
      while (a < b && arr[a] < mx * 0.5) a++;
      while (b > a && arr[b] < mx * 0.5) b--;
      return [a, b];
    };
    const [ry0, ry1] = span(rows), [rx0, rx1] = span(cols);
    return { x: c.x0 + rx0, y: c.y0 + ry0, w: rx1 - rx0 + 1, h: ry1 - ry0 + 1 };
  }

  // Returns { frame, width, height, slots: [{x,y,w,h,photo}], slotCount } or null.
  function analyse(img, cfg = {}) {
    const W = img.naturalWidth, H = img.naturalHeight;
    const src = document.createElement('canvas');
    src.width = W; src.height = H;
    const sctx = src.getContext('2d', { willReadFrequently: true });
    sctx.drawImage(img, 0, 0);
    const data = sctx.getImageData(0, 0, W, H).data;
    const N = W * H;

    // 0 = other, 1 = dark, 2 = light
    const cls = new Uint8Array(N);
    for (let i = 0, p = 0; i < N; i++, p += 4) {
      if (data[p + 3] < 128) { cls[i] = 2; continue; } // transparent PNG areas behave like white paper
      const r = data[p], g = data[p + 1], b = data[p + 2];
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      if (mx <= DARK_MAX) cls[i] = 1;
      else if (mn >= LIGHT_MIN) cls[i] = 2;
    }

    const label = new Int32Array(N).fill(-1);
    const queue = new Int32Array(N);
    const comps = [];
    for (let s = 0; s < N; s++) {
      if (cls[s] === 0 || label[s] !== -1) continue;
      const c = cls[s];
      const comp = fill(W, H, label, comps.length, s, i => cls[i] === c, queue);
      comp.cls = c;
      comps.push(comp);
    }

    // Paper and bars around the strip: big regions touching the picture's edge. Cropped away.
    const isBg = new Uint8Array(comps.length);
    comps.forEach(c => {
      if (!c.touchesEdge) return;
      const bw = c.x1 - c.x0 + 1, bh = c.y1 - c.y0 + 1;
      const solidBox = c.area / (bw * bh) >= MIN_FILL && bw < 0.8 * W && bh < 0.8 * H;
      if (c.cls === 2 && !solidBox) isBg[c.id] = 1; // white paper (not a slot that grazes the edge)
      if (c.cls === 1 && ((bh >= 0.85 * H && bw <= 0.35 * W) || (bw >= 0.85 * W && bh <= 0.35 * H))) {
        isBg[c.id] = 1; // black side or top bars of a phone screenshot
      }
    });
    let cx0 = W, cy0 = H, cx1 = -1, cy1 = -1;
    for (let i = 0; i < N; i++) {
      const l = label[i];
      if (l !== -1 && isBg[l]) continue;
      const x = i % W, y = (i / W) | 0;
      if (x < cx0) cx0 = x; if (x > cx1) cx1 = x;
      if (y < cy0) cy0 = y; if (y > cy1) cy1 = y;
    }
    if (cx1 < 0) return null;

    let slotComps;
    if (Array.isArray(cfg.seeds) && cfg.seeds.length) {
      // Seeded slots: flood fill from each given point over pixels close to that point's colour.
      const seedLabel = new Int32Array(N).fill(-1);
      const tol = cfg.tolerance || SEED_TOLERANCE;
      slotComps = cfg.seeds.map(([sx, sy], k) => {
        const s = Math.round(sy) * W + Math.round(sx), p0 = s * 4;
        const r0 = data[p0], g0 = data[p0 + 1], b0 = data[p0 + 2];
        const id = comps.length + k;
        return fill(W, H, seedLabel, id, s, i => {
          const p = i * 4;
          return Math.abs(data[p] - r0) <= tol && Math.abs(data[p + 1] - g0) <= tol && Math.abs(data[p + 2] - b0) <= tol;
        }, queue);
      });
      // Merge seeded labels into the main label map so masking below works the same way.
      for (let i = 0; i < N; i++) if (seedLabel[i] !== -1) label[i] = seedLabel[i];
      cx0 = Math.min(cx0, ...slotComps.map(c => c.x0)); cy0 = Math.min(cy0, ...slotComps.map(c => c.y0));
      cx1 = Math.max(cx1, ...slotComps.map(c => c.x1)); cy1 = Math.max(cy1, ...slotComps.map(c => c.y1));
    } else {
      const cw0 = cx1 - cx0 + 1, ch0 = cy1 - cy0 + 1;
      slotComps = comps.filter(c => {
        if (isBg[c.id]) return false;
        const bw = c.x1 - c.x0 + 1, bh = c.y1 - c.y0 + 1;
        return c.area >= MIN_SLOT_AREA * cw0 * ch0 &&
          c.area / (bw * bh) >= MIN_FILL &&
          bw <= MAX_SLOT_WIDTH * cw0;
      });
    }
    if (slotComps.length === 0) return null;
    if (Array.isArray(cfg.crop) && cfg.crop.length === 4) { // [x, y, w, h] in source pixels
      cx0 = Math.max(0, cfg.crop[0]); cy0 = Math.max(0, cfg.crop[1]);
      cx1 = Math.min(W - 1, cfg.crop[0] + cfg.crop[2] - 1); cy1 = Math.min(H - 1, cfg.crop[1] + cfg.crop[3] - 1);
    }
    const cw = cx1 - cx0 + 1, ch = cy1 - cy0 + 1;

    // Hole rectangles (source pixels), one per slot component. Seeded slots are exact already, and
    // their full box also covers the parts of the slot hidden under stickers.
    const seeded = Array.isArray(cfg.seeds) && cfg.seeds.length > 0;
    const holes = slotComps.map(c => ({
      id: c.id,
      ...(seeded ? { x: c.x0, y: c.y0, w: c.x1 - c.x0 + 1, h: c.y1 - c.y0 + 1 } : trimRect(c, label, W))
    }));

    // Group into columns of strips (slots whose x ranges overlap).
    const columns = [];
    holes.slice().sort((a, b) => a.x - b.x).forEach(h => {
      const col = columns.find(cl => h.x < cl.x1 && h.x + h.w > cl.x0);
      if (col) { col.items.push(h); col.x0 = Math.min(col.x0, h.x); col.x1 = Math.max(col.x1, h.x + h.w); }
      else columns.push({ x0: h.x, x1: h.x + h.w, items: [h] });
    });

    // Photo cells inside the holes. A hole about twice as tall as its neighbours is two photo
    // cells whose divider the artwork interrupts; `split` in templates.json forces a count.
    let cells = [];
    columns.forEach(col => {
      col.items.sort((a, b) => a.y - b.y);
      const hs = col.items.map(h => h.h).sort((a, b) => a - b);
      const median = hs[Math.floor(hs.length / 2)];
      col.cells = [];
      col.items.forEach(h => {
        let k = cfg.split || 1;
        if (!cfg.split && col.items.length > 1 && h.h > 1.6 * median) k = Math.round(h.h / median);
        const gap = k > 1 ? Math.round(h.h * (cfg.split ? 0.025 : 0.01)) : 0;
        const ph = (h.h - gap * (k - 1)) / k;
        for (let j = 0; j < k; j++) col.cells.push({ x: h.x, y: Math.round(h.y + j * (ph + gap)), w: h.w, h: Math.round(ph) });
      });
    });

    // Two or more identical strips side by side (a print sheet) all show the same photos.
    const sameStrips = columns.length > 1 && columns.every(cl => cl.cells.length === columns[0].cells.length) &&
      columns.every(cl => cl.cells.every((c, i) => Math.abs(c.y - columns[0].cells[i].y) < 0.03 * H)) &&
      columns.slice(1).every((cl, i) => cl.x0 - columns[i].x1 > 0.3 * columns[i].cells[0].w);
    if (sameStrips) {
      columns.forEach(cl => cl.cells.forEach((c, i) => cells.push({ ...c, photo: i })));
    } else {
      // Reading order: rows top to bottom, then left to right inside a row.
      const all = columns.flatMap(cl => cl.cells).sort((a, b) => a.y - b.y);
      const rows = [];
      all.forEach(c => {
        const row = rows.find(r => Math.abs(r[0].y - c.y) < r[0].h * 0.4);
        if (row) row.push(c); else rows.push([c]);
      });
      cells = rows.flatMap(r => r.sort((a, b) => a.x - b.x)).map((c, i) => ({ ...c, photo: i }));
    }
    const slotCount = Math.max(...cells.map(c => c.photo)) + 1;

    // Frame = cropped design with each hole made transparent: the slot's own pixels inside its
    // rectangle, plus the blurry JPEG edge just around it (pixels close to the slot's colour within
    // EDGE px of the rectangle's border). Stickers inside a slot and a watermark outside it stay.
    const EDGE = 4;
    const frame = document.createElement('canvas');
    frame.width = cw; frame.height = ch;
    const fctx = frame.getContext('2d');
    fctx.drawImage(src, cx0, cy0, cw, ch, 0, 0, cw, ch);
    const out = fctx.getImageData(0, 0, cw, ch);
    const od = out.data;
    holes.forEach(h => {
      // The slot's typical colour, sampled from its own pixels.
      let sr = 0, sg = 0, sb = 0, n = 0;
      for (let y = h.y; y < h.y + h.h; y += 3) {
        for (let x = h.x; x < h.x + h.w; x += 3) {
          const i = y * W + x;
          if (label[i] === h.id) { sr += data[i * 4]; sg += data[i * 4 + 1]; sb += data[i * 4 + 2]; n++; }
        }
      }
      if (n) { sr /= n; sg /= n; sb /= n; }
      const near = i => Math.abs(data[i * 4] - sr) < 90 && Math.abs(data[i * 4 + 1] - sg) < 90 && Math.abs(data[i * 4 + 2] - sb) < 90;
      for (let gy = Math.max(cy0, h.y - EDGE); gy <= Math.min(cy1, h.y + h.h - 1 + EDGE); gy++) {
        for (let gx = Math.max(cx0, h.x - EDGE); gx <= Math.min(cx1, h.x + h.w - 1 + EDGE); gx++) {
          const i = gy * W + gx;
          const inside = gx >= h.x && gx < h.x + h.w && gy >= h.y && gy < h.y + h.h;
          const border = Math.min(Math.abs(gx - h.x), Math.abs(gx - (h.x + h.w - 1)),
            Math.abs(gy - h.y), Math.abs(gy - (h.y + h.h - 1))) <= EDGE;
          if ((inside && label[i] === h.id) || (border && near(i))) {
            od[((gy - cy0) * cw + (gx - cx0)) * 4 + 3] = 0;
          }
        }
      }
    });
    fctx.putImageData(out, 0, 0);

    const shift = c => ({ x: c.x - cx0, y: c.y - cy0, w: c.w, h: c.h, photo: c.photo });
    return {
      frame, width: cw, height: ch, slotCount,
      slots: cells.map(shift),
      holes: holes.map(shift),
      fill: cfg.fill || '#000'
    };
  }

  // A design that is already cut out: cfg.slots = [[x, y, w, h, photo]], in reading order. `photo`
  // is only needed when two places show the same photo, as on a sheet with two equal strips.
  function ready(img, cfg) {
    const slots = cfg.slots.map(([x, y, w, h, photo], i) => ({ x, y, w, h, photo: photo ?? i }));
    return {
      frame: img, width: img.naturalWidth, height: img.naturalHeight,
      slotCount: Math.max(...slots.map(s => s.photo)) + 1,
      slots, holes: slots,
      fill: cfg.fill || '#000'
    };
  }

  // The print paper is 4 x 6 inches at 300 dots per inch. It holds one 4 x 6 design, two 2 x 6 strips
  // or eight 1.5 x 2 keychain photos.
  const PAPER = { strip: { w: 600, h: 1800, name: '2×6 in' }, sheet: { w: 1200, h: 1800, name: '4×6 in' }, keychain: { w: 450, h: 600, name: '1.5×2 in' } };
  const MAX_STRETCH = 1.07; // a design this close to the paper's shape is stretched, not given margins

  // Puts a design on the paper size nearest to its own shape. Only the artwork is stretched: the
  // photos are taken in the shape of the finished slots. Other shapes keep theirs, with margins.
  function fitPaper(info, cfg) {
    const paper = info.width / info.height < Math.SQRT2 / 3 ? 'strip' : 'sheet';
    const { w: W, h: H } = PAPER[paper];
    let sx = W / info.width, sy = H / info.height;
    if (Math.max(sx / sy, sy / sx) > MAX_STRETCH) sx = sy = Math.min(sx, sy);
    const art = { w: info.width * sx, h: info.height * sy };
    art.x = (W - art.w) / 2;
    art.y = (H - art.h) / 2;
    const place = s => ({ x: art.x + s.x * sx, y: art.y + s.y * sy, w: s.w * sx, h: s.h * sy, photo: s.photo });
    return {
      ...info, paper, art, width: W, height: H,
      slots: info.slots.map(place),
      // Photos bleed a few pixels under the frame edge (so no gap shows), unless several photos share
      // one window, where the gaps between them are part of the design.
      bleed: info.slots.length > info.holes.length ? 0 : 6 * Math.max(1, sx, sy),
      margin: cfg.paper || '#fff'
    };
  }

  // Draw `shot` to fill the cell completely (cover), centred, cropping what doesn't fit.
  function drawCover(ctx, shot, { x, y, w, h }) {
    const sw = shot.width, sh = shot.height;
    const scale = Math.max(w / sw, h / sh);
    const cw = w / scale, chh = h / scale;
    ctx.drawImage(shot, (sw - cw) / 2, (sh - chh) / 2, cw, chh, x, y, w, h);
  }

  // Divides an area among `n` photos in rows, so that the most stretched photo is as little stretched
  // as possible. When the rows do not come out even, the first rows hold one photo more.
  function fillArea({ x, y, w, h }, n, gap) {
    let best = null;
    for (let rows = 1; rows <= n; rows++) {
      const rowH = (h - gap * (rows - 1)) / rows;
      const cells = [];
      for (let r = 0; r < rows; r++) {
        const inRow = Math.floor(n / rows) + (r < n % rows ? 1 : 0);
        const cellW = (w - gap * (inRow - 1)) / inRow;
        for (let c = 0; c < inRow; c++) cells.push({ x: x + c * (cellW + gap), y: y + r * (rowH + gap), w: cellW, h: rowH });
      }
      const worst = Math.max(...cells.map(c => Math.abs(Math.log(c.w / c.h / 1.1))));
      if (!best || worst < best.worst) best = { worst, cells };
    }
    return best.cells;
  }

  // Where `n` photos go in a picture design. The design stays as it is: with fewer photos than holes
  // the photos repeat, with more photos some holes are divided. `split` marks the divided holes.
  const SPLIT_GAP = 12;
  function layout(tpl, n) {
    const b = tpl.bleed, holes = tpl.slotCount;
    return tpl.slots.flatMap(s => {
      const hole = { x: s.x - b, y: s.y - b, w: s.w + b * 2, h: s.h + b * 2 };
      if (n <= holes) return [{ ...hole, photo: s.photo % n }];
      const each = Math.floor(n / holes), single = holes - n % holes; // the last holes take the extra photos
      const first = s.photo * each + Math.max(0, s.photo - single);
      return fillArea(hole, each + (s.photo >= single ? 1 : 0), SPLIT_GAP).map((c, i) => ({ ...c, photo: first + i, split: hole }));
    });
  }

  // Composite photos into a picture template. Returns a canvas.
  function compose(shots, tpl) {
    const c = document.createElement('canvas');
    c.width = tpl.width;
    c.height = tpl.height;
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');
    ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = tpl.margin;
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.fillStyle = tpl.fill;
    ctx.fillRect(tpl.art.x + 2, tpl.art.y + 2, tpl.art.w - 4, tpl.art.h - 4); // not up to the soft outer edge
    layout(tpl, shots.length).forEach(c => {
      if (c.split) { // white between the photos that share a hole
        ctx.fillStyle = '#fff';
        ctx.fillRect(c.split.x, c.split.y, c.split.w, c.split.h);
      }
    });
    layout(tpl, shots.length).forEach(c => drawCover(ctx, shots[c.photo], c));
    ctx.drawImage(tpl.frame, tpl.art.x, tpl.art.y, tpl.art.w, tpl.art.h);
    return c;
  }

  function prettyName(file) {
    return file.replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' ').replace(/\b\w/g, m => m.toUpperCase());
  }

  // Fetch the list, analyse each design, and return template objects for booth.js.
  async function loadAll() {
    let list = [];
    try { list = await (await fetch('/api/templates')).json(); } catch { return []; }
    const result = [];
    for (const t of list) {
      try {
        const img = await loadImage(t.url);
        const info = t.config && t.config.slots ? ready(img, t.config) : analyse(img, t.config || {});
        if (!info) { console.warn('No photo slots found in template', t.file); continue; }
        result.push({
          id: 'picture-' + t.file,
          file: t.file,
          name: (t.config && t.config.name) || prettyName(t.file),
          bg: '#0D0A1A', ink: '#F5F3FF', accent: '#9B6BFF',
          layout: 'picture',
          ...fitPaper(info, t.config || {})
        });
      } catch (err) {
        console.warn('Template skipped:', t.file, err);
      }
      await new Promise(r => setTimeout(r, 0)); // keep the UI responsive between templates
    }
    return result;
  }

  return { PAPER, loadAll, analyse, compose, loadImage, layout, fillArea, drawCover };
})();
