// Filters that draw something: the ink bars, and masks that follow each face.
// Faces are found by MediaPipe, which runs in the browser. No picture leaves the laptop.
const Effects = (() => {
  // ---------------- Face tracker ----------------
  let tracker = null;
  let loading = null;
  let state = 'idle'; // idle | loading | ready | failed
  let lastStamp = 0;

  // The one-file version of the booth replaces this, because it carries the files inside itself.
  const files = { url: async (name) => `/mediapipe/${name}` };

  // The graphics card is about twice as fast, but far slower when the browser only imitates one.
  function pickDelegate() {
    const gl = document.createElement('canvas').getContext('webgl2');
    const info = gl && gl.getExtension('WEBGL_debug_renderer_info');
    const name = info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : '';
    return !name || /swiftshader|llvmpipe|softpipe|basic render/i.test(name) ? 'CPU' : 'GPU';
  }

  // Loads the tracker the first time a face filter is picked. Never rejects: see `state`.
  function load() {
    if (loading) return loading;
    state = 'loading';
    loading = (async () => {
      const [bundle, wasmLoaderPath, wasmBinaryPath, modelAssetPath] = await Promise.all(
        ['vision_bundle.mjs', 'vision_wasm_internal.js', 'vision_wasm_internal.wasm', 'face_landmarker.task'].map(files.url));
      const { FaceLandmarker } = await import(bundle);
      tracker = await FaceLandmarker.createFromOptions({ wasmLoaderPath, wasmBinaryPath }, {
        baseOptions: { modelAssetPath, delegate: pickDelegate() },
        runningMode: 'VIDEO',
        numFaces: 4
      });
      state = 'ready';
    })().catch((err) => {
      console.error('Face tracker failed to load:', err);
      state = 'failed';
      loading = null; // picking a face filter again tries once more
    });
    return loading;
  }

  // Works on the picture as it is shown, already cropped and mirrored, so the points need no conversion.
  function findFaces(canvas) {
    if (!tracker) return [];
    lastStamp = Math.max(lastStamp + 1, performance.now());
    return tracker.detectForVideo(canvas, lastStamp).faceLandmarks
      .map(points => readHead(points, canvas.width, canvas.height))
      .sort((a, b) => a.size - b.size); // the nearest face is drawn last
  }

  // ---------------- Head position ----------------
  const add = (a, b, k = 1) => ({ x: a.x + b.x * k, y: a.y + b.y * k, z: a.z + b.z * k });
  const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
  const unit = (a) => { const l = Math.sqrt(dot(a, a)) || 1; return { x: a.x / l, y: a.y / l, z: a.z / l }; };
  const mix = (a, b, k) => add(a, add(b, a, -1), k);

  // Gives the head its own axes: x to the right of the picture, y down the face, z to the back of the head.
  // One unit is the width of the face. 0,0,0 is the middle of the head between the ears.
  function readHead(points, w, h) {
    const p = (i) => ({ x: points[i].x * w, y: points[i].y * h, z: points[i].z * w });
    const left = p(234), right = p(454);
    const across = add(right, left, -1);
    const size = Math.sqrt(dot(across, across));
    const X = unit(across);
    const down = add(p(152), p(10), -1);
    const Y = unit(add(down, X, -dot(down, X)));
    const Z = { x: X.y * Y.z - X.z * Y.y, y: X.z * Y.x - X.x * Y.z, z: X.x * Y.y - X.y * Y.x };
    const O = mix(left, right, 0.5);
    const head = {
      p, size, X, Y, Z,
      // A place on or around the head, in the picture.
      at: (x, y, z = 0) => add(add(add(O, X, x * size), Y, y * size), Z, z * size),
      // The reverse: where a point of the face is, measured in face widths.
      local: (point) => { const d = add(point, O, -1); return { x: dot(d, X) / size, y: dot(d, Y) / size, z: dot(d, Z) / size }; },
      gap: (a, b) => { const d = add(p(a), p(b), -1); return Math.sqrt(dot(d, d)) / size; }
    };
    head.eyes = [mix(p(33), p(133), 0.5), mix(p(263), p(362), 0.5)];
    head.mouthOpen = head.gap(13, 14);
    return head;
  }

  // Draws in face widths at `point`, turned and tilted like the head.
  function on(ctx, head, point, draw, turn = 0) {
    const { X, Y, size } = head;
    ctx.save();
    ctx.setTransform(X.x * size, X.y * size, Y.x * size, Y.y * size, point.x, point.y);
    ctx.rotate(turn);
    draw(ctx);
    ctx.restore();
  }

  // ---------------- Drawing helpers ----------------
  function fade(ctx, x0, y0, x1, y1, ...colors) {
    const g = ctx.createLinearGradient(x0, y0, x1, y1);
    colors.forEach((c, i) => g.addColorStop(i / (colors.length - 1), c));
    return g;
  }

  function glow(ctx, x, y, r, ...colors) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    colors.forEach((c, i) => g.addColorStop(i / (colors.length - 1), c));
    return g;
  }

  function oval(ctx, x, y, rx, ry, fill, turn = 0) {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, turn, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
  }

  function shape(ctx, path, fill) {
    const p = new Path2D(path);
    ctx.fillStyle = fill;
    ctx.fill(p);
    return p;
  }

  function line(ctx, path, color, width) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.stroke(new Path2D(path));
  }

  // Soft shadow under whatever is drawn next, sized to the face.
  function shadow(ctx, head, strength = 0.35) {
    ctx.shadowColor = `rgba(0, 0, 0, ${strength})`;
    ctx.shadowBlur = head.size * 0.06;
    ctx.shadowOffsetY = head.size * 0.02;
  }

  // Runs `draw` for the left side, then mirrored for the right side.
  function bothSides(draw) {
    [-1, 1].forEach(side => draw(side));
  }

  const HEART = 'M0 .46C-.62 .06-.5-.4-.22-.4-.1-.4-.03-.32 0-.22 .03-.32 .1-.4 .22-.4 .5-.4 .62 .06 0 .46Z';
  const seconds = () => performance.now() / 1000;

  function blush(ctx, head, color) {
    [50, 280].forEach(i => on(ctx, head, head.p(i), c => oval(c, 0, 0.03, 0.15, 0.11, glow(c, 0, 0.03, 0.15, color, 'rgba(255, 90, 130, 0)'))));
  }

  // ---------------- Ink bars ----------------
  let bars = null;
  const BARS = [0.308, 0.669]; // centre of each bar
  const BAR_WIDTH = 0.052;

  // The panels stand side by side. In an upright picture they lie on top of each other, because
  // three panels beside each other would be too narrow for a face.
  const stacked = (w, h) => w / h < 0.8;

  // Where the three panels go. Each one reaches under its bar, and the outer two also past the edge
  // of the picture, so that whoever stands in the middle of the camera is in the middle of each panel.
  function panels(w, h) {
    const [a, b] = BARS, half = BAR_WIDTH / 2;
    return [[-half, a], [a, b], [b, 1 + half]].map(([from, to]) => (stacked(w, h)
      ? { x: 0, y: from * h, w, h: (to - from) * h }
      : { x: from * w, y: 0, w: (to - from) * w, h }));
  }

  // Two rough brush strokes that cut the picture into three panels. Drawn once per picture size.
  function inkBars(w, h) {
    if (bars && bars.width === w && bars.height === h) return bars;
    bars = document.createElement('canvas');
    bars.width = w;
    bars.height = h;
    const ctx = bars.getContext('2d');
    if (stacked(w, h)) {
      ctx.transform(0, 1, 1, 0, 0, 0); // drawn upright, turned to lie down
      [w, h] = [h, w];
    }
    let seed = 7;
    const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    // A long upright sliver with pointed ends and a slight wobble.
    const sliver = (x, y0, y1, thick) => {
      const wobble = () => (random() - 0.5) * w * 0.004;
      const my = (y0 + y1) / 2;
      ctx.beginPath();
      ctx.moveTo(x + wobble(), y0);
      ctx.quadraticCurveTo(x + thick + wobble(), my, x + wobble(), y1);
      ctx.quadraticCurveTo(x - thick + wobble(), my, x + wobble(), y0);
      ctx.fill();
    };
    const wide = w * BAR_WIDTH;
    BARS.forEach(centre => {
      const x = w * centre;
      ctx.fillStyle = '#050505';
      ctx.beginPath();
      const steps = 26;
      for (let i = 0; i <= steps; i++) ctx.lineTo(x - wide / 2 + (random() - 0.5) * w * 0.005, h * (i / steps * 1.04 - 0.02));
      for (let i = steps; i >= 0; i--) ctx.lineTo(x + wide / 2 + (random() - 0.5) * w * 0.005, h * (i / steps * 1.04 - 0.02));
      ctx.fill();
      // Loose strokes along the edges.
      for (let i = 0; i < 22; i++) {
        const side = i % 2 ? 1 : -1, y = random() * h, long = h * (0.12 + random() * 0.4);
        sliver(x + side * (wide / 2 + random() * w * 0.004), y - long / 2, y + long / 2, w * (0.0015 + random() * 0.002));
      }
      // Dry-brush gaps where the picture shows through.
      ctx.globalCompositeOperation = 'destination-out';
      for (let i = 0; i < 15; i++) {
        const y = random() * h, long = h * (0.05 + random() * 0.2);
        sliver(x + (random() - 0.5) * wide * 0.8, y - long / 2, y + long / 2, w * (0.0006 + random() * 0.0013));
      }
      ctx.globalCompositeOperation = 'source-over';
    });
    return bars;
  }

  // ---------------- Comet Mask ----------------
  // A hero of our own: a teal half mask with coral fins, a gold stone and open eyes and mouth.
  const HAIRLINE = [234, 127, 162, 21, 54, 103, 67, 109, 10, 338, 297, 332, 284, 251, 389, 356, 454];
  const CHEEKLINE = [361, 280, 429, 4, 209, 50, 132]; // right ear, under the nose, left ear

  // A closed, rounded path through the points.
  function roundPath(points) {
    const path = new Path2D(), n = points.length;
    points.forEach((a, k) => {
      const m = mix(a, points[(k + 1) % n], 0.5);
      if (!k) { const l = mix(points[n - 1], a, 0.5); path.moveTo(l.x, l.y); }
      path.quadraticCurveTo(a.x, a.y, m.x, m.y);
    });
    path.closePath();
    return path;
  }

  function comet(ctx, head) {
    const s = head.size;
    ctx.save();
    shadow(ctx, head, 0.45);
    // Fins sweep back from the temples.
    bothSides(side => on(ctx, head, head.at(side * 0.46, -0.2, 0), c => {
      c.scale(side, 1);
      ['M-.08-.2C.1-.34 .26-.5 .34-.66 .38-.42 .26-.14 .02 .02Z', 'M-.08-.04C.1-.14 .3-.26 .42-.38 .42-.18 .26 .04 .02 .14Z', 'M-.08 .1C.08 .06 .26-.02 .38-.1 .36 .08 .2 .22 .02 .26Z']
        .forEach((fin, i) => shape(c, fin, fade(c, 0, 0, 0.4, -0.4, ['#D9482F', '#E8663A', '#F28A45'][i], '#FFD27A')));
    }));

    // The tracker stops at the hairline, so the top is stretched over the hair.
    const top = HAIRLINE.map(i => {
      const l = head.local(head.p(i)), up = Math.max(0, -l.y);
      return head.at(l.x * (1.05 + up * 0.14), l.y < 0 ? l.y * 1.48 : l.y, l.z * (1 - Math.min(1, up * 1.6)));
    });
    const hood = roundPath([...top, ...CHEEKLINE.map(head.p)]);
    const holes = new Path2D();
    [[0, -1], [1, 1]].forEach(([i, side]) => {
      const { X, Y } = head, e = head.eyes[i];
      const hole = new Path2D('M-.15 .04C-.11-.09 .06-.13 .19-.08 .18 .05 .08 .1-.02 .095-.09 .09-.13 .08-.15 .04Z');
      holes.addPath(hole, new DOMMatrix([X.x * s * side, X.y * s * side, Y.x * s, Y.y * s, e.x, e.y]));
    });
    const cloth = new Path2D(hood);
    cloth.addPath(holes);
    const a = head.at(0, -0.95), b = head.at(0, 0.3);
    ctx.fillStyle = fade(ctx, a.x, a.y, b.x, b.y, '#2CC4B4', '#118C93', '#0A4C68');
    ctx.fill(cloth, 'evenodd');
    ctx.shadowColor = 'transparent';

    ctx.save();
    ctx.clip(cloth, 'evenodd');
    // Coral stripe from the crown to the nose bridge.
    const band = [head.at(-0.13, -1.05), head.at(0.13, -1.05), head.p(337), head.p(6), head.p(108)];
    ctx.beginPath();
    band.forEach(q => ctx.lineTo(q.x, q.y));
    ctx.fillStyle = '#E8663A';
    ctx.fill();
    // Shade at the sides, light on the forehead and along the nose.
    bothSides(side => on(ctx, head, head.at(side * 0.55, -0.2), c => oval(c, 0, 0, 0.3, 0.8, glow(c, 0, 0, 0.55, 'rgba(0, 25, 45, 0.55)', 'rgba(0, 25, 45, 0)'))));
    on(ctx, head, head.p(197), c => oval(c, 0, 0.02, 0.05, 0.16, glow(c, 0, 0.02, 0.15, 'rgba(190, 255, 245, 0.6)', 'rgba(190, 255, 245, 0)')));
    ctx.restore();

    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#FFF1D6';
    ctx.lineWidth = s * 0.028;
    ctx.stroke(holes);
    ctx.stroke(hood);
    shadow(ctx, head, 0.4);
    on(ctx, head, head.p(9), c => {
      shape(c, 'M0-.3L.09-.16 0 .02-.09-.16Z', fade(c, 0, -0.3, 0, 0.02, '#FFE79B', '#E9A21F'));
      c.shadowColor = 'transparent';
      shape(c, 'M0-.3L0 .02-.09-.16Z', 'rgba(255, 255, 255, 0.35)');
    });
    ctx.restore();
  }

  // ---------------- Animals ----------------
  function dog(ctx, head) {
    ctx.save();
    shadow(ctx, head);
    bothSides(side => on(ctx, head, head.at(side * 0.36, -0.72, 0), c => {
      c.scale(side, 1);
      shape(c, 'M-.16 .02C-.1-.2 .16-.3 .32-.17 .5-.02 .54 .32 .44 .5 .37 .6 .24 .55 .19 .4 .14 .24 .06 .12-.16 .02Z', fade(c, 0, -0.25, 0.3, 0.55, '#A9703F', '#7A4A26', '#4E2C14'));
      c.shadowColor = 'transparent';
      shape(c, 'M.06-.04C.16-.14 .28-.12 .34 .02 .42 .18 .42 .34 .37 .42 .32 .46 .28 .4 .26 .3 .22 .14 .16 .04 .06-.04Z', 'rgba(255, 190, 160, 0.4)');
    }));
    ctx.restore();
    on(ctx, head, head.p(4), c => {
      oval(c, 0, 0.1, 0.24, 0.13, glow(c, 0, 0.08, 0.24, 'rgba(255, 244, 230, 0.9)', 'rgba(255, 240, 220, 0.75)', 'rgba(255, 240, 220, 0)'));
      shape(c, 'M-.13-.05C-.12-.12 .12-.12 .13-.05 .14 .03 .05 .08 0 .09-.05 .08-.14 .03-.13-.05Z', fade(c, 0, -0.1, 0, 0.1, '#4A3B38', '#120C0B'));
      oval(c, -0.045, -0.06, 0.035, 0.016, 'rgba(255, 255, 255, 0.75)', -0.2);
      line(c, 'M0 .09V.15', '#2A1B18', 0.014);
      [[-0.13, 0.08], [-0.17, 0.12], [-0.11, 0.13], [0.13, 0.08], [0.17, 0.12], [0.11, 0.13]].forEach(([x, y]) => oval(c, x, y, 0.009, 0.009, '#5A3A2A'));
    });
    if (head.mouthOpen > 0.05) {
      const long = Math.min(0.5, 0.18 + head.mouthOpen * 1.1);
      on(ctx, head, head.p(14), c => {
        shape(c, `M-.1-.03C-.12 ${long * 0.6}-.1 ${long} 0 ${long} .1 ${long} .12 ${long * 0.6} .1-.03Z`, fade(c, 0, 0, 0, long, '#D9486A', '#FF7F98'));
        line(c, `M0 0V${long * 0.72}`, 'rgba(160, 30, 60, 0.6)', 0.012);
      });
    }
  }

  function whiskers(ctx, head, color) {
    on(ctx, head, head.p(4), c => bothSides(side => {
      c.save();
      c.scale(side, 1);
      line(c, 'M.17 .03C.3-.02 .42-.04 .56-.03M.18 .07C.32 .06 .44 .07 .57 .1M.17 .11C.3 .14 .42 .18 .53 .24', color, 0.011);
      c.restore();
    }));
  }

  function cat(ctx, head) {
    ctx.save();
    shadow(ctx, head);
    bothSides(side => on(ctx, head, head.at(side * 0.33, -0.7, 0), c => {
      c.scale(side, 1);
      shape(c, 'M-.2 .08C-.17-.12-.02-.34 .13-.42 .18-.44 .21-.42 .22-.37 .27-.2 .28 0 .24 .2Z', fade(c, 0, -0.4, 0, 0.2, '#4A4550', '#25222B'));
      c.shadowColor = 'transparent';
      shape(c, 'M-.09 .03C-.05-.1 .04-.24 .13-.31 .18-.18 .19-.02 .17 .12Z', fade(c, 0, -0.3, 0, 0.12, '#FFB3C6', '#E9809E'));
    }));
    ctx.restore();
    blush(ctx, head, 'rgba(255, 110, 150, 0.45)');
    whiskers(ctx, head, 'rgba(30, 26, 34, 0.9)');
    on(ctx, head, head.p(4), c => {
      shape(c, 'M-.075-.035C-.06-.06 .06-.06 .075-.035 .07 .01 .02 .045 0 .045-.02 .045-.07 .01-.075-.035Z', fade(c, 0, -0.05, 0, 0.05, '#FF9DB6', '#E0567D'));
      oval(c, -0.025, -0.03, 0.02, 0.008, 'rgba(255, 255, 255, 0.8)');
    });
  }

  function bunny(ctx, head) {
    ctx.save();
    shadow(ctx, head);
    const outer = 'M-.12 .12C-.2-.2-.16-.66 0-.72 .16-.66 .2-.2 .12 .12Z';
    const inner = 'M-.06 .06C-.11-.2-.08-.52 0-.58 .08-.52 .11-.2 .06 .06Z';
    bothSides(side => on(ctx, head, head.at(side * 0.2, -0.76, 0), c => {
      shape(c, outer, fade(c, -0.15, 0, 0.15, 0, '#FFFFFF', '#F1ECF0', '#FFFFFF'));
      c.shadowColor = 'transparent';
      shape(c, inner, fade(c, 0, -0.6, 0, 0.1, '#FFC2D2', '#FF93B0'));
    }, side * 0.2 + Math.sin(seconds() * 2) * 0.03));
    ctx.restore();
    blush(ctx, head, 'rgba(255, 120, 160, 0.5)');
    whiskers(ctx, head, 'rgba(255, 255, 255, 0.95)');
    on(ctx, head, head.p(4), c => shape(c, 'M-.07-.03C-.05-.06 .05-.06 .07-.03 .06 .02 .02 .05 0 .05-.02 .05-.06 .02-.07-.03Z', '#FF7FA3'));
    on(ctx, head, head.p(13), c => {
      c.lineWidth = 0.006;
      c.strokeStyle = 'rgba(120, 110, 120, 0.7)';
      c.fillStyle = '#FFFFFF';
      [-0.062, 0.002].forEach(x => { c.beginPath(); c.roundRect(x, 0, 0.06, 0.1, [0, 0, 0.022, 0.022]); c.fill(); c.stroke(); });
    });
  }

  // ---------------- Crowns ----------------
  // Goes round the forehead from ear to ear. The sides are drawn first, so the front lies on top.
  function crown(head, count, draw) {
    const spread = 1.45;
    Array.from({ length: count }, (_, i) => ({ i, a: (i / (count - 1) * 2 - 1) * spread }))
      .sort((p, q) => Math.abs(q.a) - Math.abs(p.a))
      .forEach(({ i, a }) => draw(head.at(0.55 * Math.sin(a), -0.38 - 0.2 * Math.cos(a), -0.4 * Math.cos(a)), i, a));
  }

  function flowers(ctx, head) {
    ctx.save();
    shadow(ctx, head, 0.3);
    crown(head, 14, (point, i, a) => on(ctx, head, point, c => {
      [-0.7, 2.5].forEach(turn => { c.save(); c.rotate(turn); shape(c, 'M0 0C.06-.07 .15-.07 .2 0 .15 .06 .06 .06 0 0Z', '#4F9A53'); c.restore(); });
    }, a * 0.6 + i));
    const colors = [['#FF7FA8', '#FFC1D4'], ['#FFFFFF', '#FFEFF5'], ['#FFC94D', '#FFE79B'], ['#B78BFF', '#DCC7FF'], ['#FF9A76', '#FFCDB8']];
    crown(head, 11, (point, i, a) => on(ctx, head, point, c => {
      const [dark, light] = colors[i % colors.length], r = i % 2 ? 0.095 : 0.125;
      for (let k = 0; k < 6; k++) {
        const t = k * Math.PI / 3;
        oval(c, Math.cos(t) * r * 0.72, Math.sin(t) * r * 0.72, r * 0.62, r * 0.46, fade(c, 0, 0, Math.cos(t) * r * 1.3, Math.sin(t) * r * 1.3, dark, light), t);
      }
      c.shadowColor = 'transparent';
      oval(c, 0, 0, r * 0.36, r * 0.36, glow(c, 0, 0, r * 0.36, '#FFE27A', '#E39A2C'));
    }, a * 0.6 + i * 0.5));
    ctx.restore();
  }

  function butterflies(ctx, head) {
    ctx.save();
    shadow(ctx, head, 0.35);
    const colors = [['#FF9B2E', '#D4491A'], ['#5CB8FF', '#2A5BD0'], ['#FF8FC2', '#C23A8A']];
    crown(head, 9, (point, i, a) => on(ctx, head, point, c => {
      const [light, dark] = colors[i % 3], r = i % 2 ? 0.8 : 1.1;
      const flap = 0.62 + 0.38 * Math.abs(Math.sin(seconds() * 3 + i * 1.7));
      c.scale(r, r);
      bothSides(side => {
        c.save();
        c.scale(side * flap, 1);
        const wing = 'M.01 0C.04-.13 .15-.17 .19-.11 .21-.05 .13 .01 .06 .015 .13 .03 .15 .1 .1 .13 .05 .15 .01 .07 .01 0Z';
        shape(c, wing, fade(c, 0, 0, 0.18, -0.08, light, dark));
        line(c, wing, '#1C1014', 0.012);
        [[0.155, -0.105], [0.17, -0.07], [0.105, 0.1]].forEach(([x, y]) => oval(c, x, y, 0.009, 0.009, '#FFFFFF'));
        c.restore();
      });
      line(c, 'M0-.05V.07', '#1C1014', 0.02);
      line(c, 'M0-.05C-.01-.09-.03-.11-.05-.12M0-.05C.01-.09 .03-.11 .05-.12', '#1C1014', 0.007);
    }, a * 0.5 + Math.sin(i * 2.3) * 0.3));
    ctx.restore();
  }

  function sparkle(ctx, x, y, r, color) {
    shape(ctx, `M${x} ${y - r}Q${x} ${y} ${x + r} ${y}Q${x} ${y} ${x} ${y + r}Q${x} ${y} ${x - r} ${y}Q${x} ${y} ${x} ${y - r}Z`, color);
  }

  function angel(ctx, head) {
    const ring = new Path2D();
    const float = Math.sin(seconds() * 2) * 0.015;
    for (let i = 0; i <= 48; i++) {
      const t = i / 48 * Math.PI * 2;
      const q = head.at(0.38 * Math.cos(t), -1.12 + float + 0.085 * Math.sin(t), -0.3 * Math.sin(t));
      ring.lineTo(q.x, q.y);
    }
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.shadowColor = '#FFD34D';
    ctx.shadowBlur = head.size * 0.18;
    ctx.strokeStyle = '#F5B92E';
    ctx.lineWidth = head.size * 0.075;
    ctx.stroke(ring);
    ctx.shadowBlur = head.size * 0.05;
    ctx.strokeStyle = '#FFF3B8';
    ctx.lineWidth = head.size * 0.032;
    ctx.stroke(ring);
    ctx.restore();
    blush(ctx, head, 'rgba(255, 130, 150, 0.4)');
    on(ctx, head, head.at(0, -0.75, 0), c => [[-0.62, 0.05, 0.08], [0.6, -0.1, 0.1], [-0.5, -0.4, 0.06], [0.52, 0.32, 0.055], [-0.68, 0.45, 0.05]].forEach(([x, y, r], i) => {
      c.globalAlpha = 0.55 + 0.45 * Math.sin(seconds() * 3 + i * 2);
      sparkle(c, x, y, r, '#FFF6CF');
    }));
  }

  function devil(ctx, head) {
    ctx.save();
    shadow(ctx, head, 0.45);
    bothSides(side => on(ctx, head, head.at(side * 0.3, -0.7, -0.05), c => {
      c.scale(side, 1);
      shape(c, 'M-.11 .1C-.14-.1-.02-.2 .06-.28 .11-.33 .12-.4 .1-.47 .25-.38 .3-.2 .23-.05 .2 .02 .16 .07 .11 .12 .03 .15-.05 .14-.11 .1Z', fade(c, -0.1, 0.1, 0.2, -0.4, '#6E0710', '#D91C27', '#FF6A55'));
      c.shadowColor = 'transparent';
      line(c, 'M-.09 .02C-.02 .06 .1 .05 .19-.02M-.05-.09C.02-.05 .13-.07 .21-.13M.04-.19C.09-.17 .16-.19 .21-.23', 'rgba(70, 0, 8, 0.5)', 0.014);
    }));
    ctx.restore();
  }

  // ---------------- Glasses and hearts ----------------
  function heartGlasses(ctx, head) {
    ctx.save();
    shadow(ctx, head, 0.4);
    const middle = mix(head.eyes[0], head.eyes[1], 0.5);
    const y = head.local(middle).y;
    [[0, -1], [1, 1]].forEach(([i, side]) => {
      const eye = head.local(head.eyes[i]);
      const from = head.at(eye.x + side * 0.2, eye.y - 0.06, eye.z), to = head.at(side * 0.52, y - 0.04, 0.02);
      ctx.strokeStyle = '#E0245E';
      ctx.lineWidth = head.size * 0.035;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.lineTo(to.x, to.y);
      ctx.stroke();
    });
    on(ctx, head, head.p(168), c => line(c, 'M-.09 .03Q0-.04 .09 .03', '#E0245E', 0.035));
    head.eyes.forEach((eye, i) => on(ctx, head, eye, c => {
      c.scale(0.5, 0.5);
      line(c, HEART, '#E0245E', 0.09);
      c.shadowColor = 'transparent';
      const lens = shape(c, HEART, fade(c, 0, -0.4, 0, 0.45, 'rgba(255, 70, 130, 0.88)', 'rgba(255, 150, 185, 0.72)'));
      c.clip(lens);
      shape(c, 'M-.5-.1L-.1-.5H.02L-.5 .06Z', 'rgba(255, 255, 255, 0.5)');
    }, (i ? 1 : -1) * 0.08));
    ctx.restore();
  }

  const PIXELS = [
    '##########################',
    '##########################',
    '..#a#a######....#a#a######',
    '..##a#a#####....##a#a#####',
    '...##a#a###......##a#a###.',
    '....#######.......#######.'
  ];

  function pixelGlasses(ctx, head) {
    ctx.save();
    shadow(ctx, head, 0.3);
    const cell = 1.06 / PIXELS[0].length;
    const middle = mix(head.eyes[0], head.eyes[1], 0.5);
    on(ctx, head, middle, c => {
      c.translate(-0.53, -cell * 2.6);
      // One path per colour: neighbouring squares drawn one by one show hairlines between them.
      [['#', '#0A0A0C'], ['a', '#FFFFFF']].forEach(([mark, color]) => {
        const p = new Path2D();
        PIXELS.forEach((row, y) => [...row].forEach((v, x) => { if (v === mark || (mark === '#' && v === 'a')) p.rect(x * cell, y * cell, cell * 1.03, cell * 1.03); }));
        c.fillStyle = color;
        c.fill(p);
        c.shadowColor = 'transparent';
      });
    });
    ctx.restore();
  }

  function floatingHearts(ctx, head) {
    blush(ctx, head, 'rgba(255, 60, 110, 0.55)');
    const colors = ['#FF2F6D', '#FF6F9C', '#FF9FBD', '#E3124F'];
    ctx.save();
    shadow(ctx, head, 0.2);
    for (let i = 0; i < 14; i++) {
      const life = (seconds() * 0.22 + i * 0.618) % 1;
      const side = i % 2 ? 1 : -1;
      const x = side * (0.42 + ((i * 0.37) % 0.4)) + Math.sin(life * 7 + i) * 0.06;
      const size = (0.13 + (i % 4) * 0.045) * Math.min(1, life * 5, (1 - life) * 4);
      on(ctx, head, head.at(x * (1 - life * 0.35), 0.35 - life * 1.55, -0.1), c => {
        c.scale(size, size);
        const p = shape(c, HEART, colors[i % 4]);
        c.shadowColor = 'transparent';
        c.clip(p);
        oval(c, -0.22, -0.2, 0.1, 0.07, 'rgba(255, 255, 255, 0.65)', -0.6);
      }, Math.sin(life * 6 + i) * 0.3);
    }
    ctx.restore();
  }

  // ---------------- Funny faces ----------------
  function gentleman(ctx, head) {
    ctx.save();
    shadow(ctx, head, 0.45);
    on(ctx, head, head.at(0, -0.6, -0.2), c => {
      shape(c, 'M-.4-.02L-.44-.72C-.3-.8 .3-.8 .44-.72L.4-.02C.2 .06-.2 .06-.4-.02Z', fade(c, -0.44, 0, 0.44, 0, '#17151C', '#45404F', '#1D1A23', '#0D0B10'));
      c.shadowColor = 'transparent';
      oval(c, 0, -0.73, 0.44, 0.06, '#38343F');
      shape(c, 'M-.41-.17C-.2-.09 .2-.09 .41-.17L.4-.02C.2 .06-.2 .06-.4-.02Z', fade(c, -0.4, 0, 0.4, 0, '#7E0F1C', '#D3283B', '#7E0F1C'));
      shape(c, 'M-.68-.05C-.6-.13-.46-.08-.4-.03-.2 .05 .2 .05 .4-.03 .46-.08 .6-.13 .68-.05 .6 .1 .3 .15 0 .15-.3 .15-.6 .1-.68-.05Z', fade(c, 0, -0.1, 0, 0.15, '#3A3542', '#0E0C12'));
    });
    on(ctx, head, head.p(164), c => {
      shape(c, 'M0-.045C.06-.09 .15-.07 .2 0 .24 .05 .3 .04 .32-.01 .33-.05 .29-.07 .27-.05 .28-.1 .37-.09 .37-.01 .37 .08 .27 .13 .17 .1 .09 .08 .04 .03 0 .03-.04 .03-.09 .08-.17 .1-.27 .13-.37 .08-.37-.01-.37-.09-.28-.1-.27-.05-.29-.07-.33-.05-.32-.01-.3 .04-.24 .05-.2 0-.15-.07-.06-.09 0-.045Z', fade(c, 0, -0.08, 0, 0.12, '#4B2F1E', '#1E100A'));
    });
    ctx.restore();
  }

  function clown(ctx, head) {
    const colors = ['#FF3B4E', '#FF9130', '#FFD93B', '#3FC66B', '#35A7FF', '#9A5BFF'];
    ctx.save();
    shadow(ctx, head, 0.25);
    [[0.66, 0.2, 17], [0.55, 0.15, 15]].forEach(([far, r, n], row) => {
      for (let i = 0; i < n; i++) {
        const a = (i / (n - 1) * 2 - 1) * (row ? 1.75 : 2);
        const color = colors[Math.min(5, Math.floor(i / n * 6))];
        on(ctx, head, head.at(far * Math.sin(a) * 1.02, -0.22 - far * Math.cos(a) * 0.95, 0.05), c => {
          oval(c, 0, 0, r, r, glow(c, -r * 0.3, -r * 0.3, r * 1.4, `color-mix(in srgb, ${color} 55%, white)`, color, color));
          c.shadowColor = 'transparent';
          line(c, `M${-r * 0.5} ${r * 0.1}A${r * 0.45} ${r * 0.45} 0 1 1 ${r * 0.3} ${r * 0.35}`, 'rgba(0, 0, 0, 0.13)', 0.018);
        }, i);
      }
    });
    ctx.restore();
    head.eyes.forEach(eye => on(ctx, head, eye, c => {
      shape(c, 'M0-.3L.045-.13Q0-.1-.045-.13Z', '#2F7DFF');
      shape(c, 'M0 .27L.04 .1Q0 .08-.04 .1Z', '#2F7DFF');
    }));
    [50, 280].forEach(i => on(ctx, head, head.p(i), c => oval(c, 0, 0.06, 0.09, 0.09, 'rgba(255, 70, 90, 0.75)')));
    ctx.save();
    shadow(ctx, head, 0.4);
    on(ctx, head, head.p(4), c => {
      oval(c, 0, 0, 0.13, 0.13, glow(c, -0.04, -0.05, 0.17, '#FF7A6E', '#F01F2E', '#A80714'));
      c.shadowColor = 'transparent';
      oval(c, -0.045, -0.055, 0.032, 0.022, 'rgba(255, 255, 255, 0.85)', -0.6);
    });
    ctx.restore();
  }

  function rainbow(ctx, head) {
    if (head.mouthOpen < 0.06) return;
    const colors = ['#FF3B4E', '#FF9130', '#FFE03B', '#3FC66B', '#35A7FF', '#9A5BFF'];
    const l = head.p(78), r = head.p(308), top = mix(l, r, 0.5);
    const s = head.size, bottom = ctx.canvas.height + s * 0.1, t = seconds();
    const wide = Math.max(Math.abs(r.x - l.x), s * 0.16);
    // It falls straight down whatever way the head leans, and gets wider on the way.
    const x = (k, y) => {
      const d = Math.min(1, (y - top.y) / (s * 1.2));
      return top.x + (k - 0.5) * wide * (0.85 + d * 0.9) + Math.sin(y / s * 5 - t * 5) * s * 0.025 * d;
    };
    ctx.save();
    ctx.beginPath();
    // Starts inside the mouth, behind the upper lip.
    [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308].forEach(i => { const q = head.p(i); ctx.lineTo(q.x, q.y); });
    ctx.lineTo(ctx.canvas.width, r.y);
    ctx.lineTo(ctx.canvas.width, bottom);
    ctx.lineTo(0, bottom);
    ctx.lineTo(0, l.y);
    ctx.clip();
    colors.forEach((color, i) => {
      ctx.beginPath();
      const y0 = head.p(13).y - s * 0.03, step = s * 0.06;
      for (let y = y0; y < bottom + step; y += step) ctx.lineTo(x(i / 6, y), y);
      for (let y = bottom + step; y > y0 - step; y -= step) ctx.lineTo(x((i + 1) / 6, Math.max(y, y0)) + 1, Math.max(y, y0));
      ctx.fillStyle = color;
      ctx.fill();
    });
    for (let i = 0; i < 9; i++) {
      const life = (t * 0.35 + i * 0.618) % 1, y = top.y + life * s * 1.8;
      ctx.globalAlpha = Math.sin(life * Math.PI);
      sparkle(ctx, x((i * 0.29) % 1, y), y, s * (0.04 + (i % 3) * 0.02), '#FFFFFF');
    }
    ctx.restore();
  }

  // ---------------- List ----------------
  const LIST = [
    { name: 'Three Panels', panels: true, draw: (ctx) => ctx.drawImage(inkBars(ctx.canvas.width, ctx.canvas.height), 0, 0) },
    { name: 'Comet Mask', face: comet },
    { name: 'Puppy', face: dog },
    { name: 'Kitty', face: cat },
    { name: 'Bunny', face: bunny },
    { name: 'Flower Crown', face: flowers },
    { name: 'Butterfly Crown', face: butterflies },
    { name: 'Angel', face: angel },
    { name: 'Devil', face: devil },
    { name: 'Heart Glasses', face: heartGlasses },
    { name: 'Pixel Shades', face: pixelGlasses },
    { name: 'Floating Hearts', face: floatingHearts },
    { name: 'Gentleman', face: gentleman },
    { name: 'Clown', face: clown },
    { name: 'Rainbow Mouth', face: rainbow, hint: (heads) => heads.length && heads.every(h => h.mouthOpen < 0.06) && 'Open your mouth' }
  ];

  function showHint(ctx, text) {
    const { width: w, height: h } = ctx.canvas;
    ctx.save();
    ctx.font = `700 ${h * 0.045}px Rubik, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const wide = ctx.measureText(text).width + h * 0.07;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
    ctx.beginPath();
    ctx.roundRect((w - wide) / 2, h * 0.87, wide, h * 0.085, h * 0.0425);
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(text, w / 2, h * 0.915);
    ctx.restore();
  }

  // Masks are drawn on a sheet of their own, without the graphics card: with it, Chrome leaves
  // faint straight lines around soft shadows.
  const sheet = document.createElement('canvas').getContext('2d', { willReadFrequently: true });

  // Draws the filter's art on a picture. `live` also shows hints, which must not end up in a photo.
  function apply(ctx, filter, live) {
    if (filter.draw) filter.draw(ctx);
    if (!filter.face) return;
    const heads = findFaces(ctx.canvas);
    if (heads.length) {
      sheet.canvas.width = ctx.canvas.width; // also wipes the sheet
      sheet.canvas.height = ctx.canvas.height;
      heads.forEach(head => filter.face(sheet, head));
      ctx.drawImage(sheet.canvas, 0, 0);
    }
    const hint = live && filter.hint && filter.hint(heads);
    if (hint) showHint(ctx, hint);
  }

  return { LIST, files, load, apply, panels, get state() { return state; } };
})();
