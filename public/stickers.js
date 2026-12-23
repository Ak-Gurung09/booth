// Stickers guests can put on a photo in the Sticker club theme.
// A placement is stored as fractions of the photo, so the screen and the saved picture match at any size.
const Stickers = (() => {
  const ART = [
    ['heart', '<path d="M50 86C8 58 14 22 34 20c9 0 14 6 16 13 2-7 7-13 16-13 20 2 26 38-16 66Z" fill="#FF3D7F"/><path d="M27 34c2-5 6-7 10-6" stroke="#fff" stroke-width="5" stroke-linecap="round" fill="none"/>'],
    ['star', '<path d="M50 14l11 24 26 3-19 18 5 26-23-13-23 13 5-26-19-18 26-3Z" fill="#FFE23D"/><circle cx="42" cy="52" r="4" fill="#3B0A45"/><circle cx="58" cy="52" r="4" fill="#3B0A45"/><path d="M44 61q6 6 12 0" stroke="#3B0A45" stroke-width="4" fill="none" stroke-linecap="round"/>'],
    ['bow', '<path d="M46 50L16 28q-8 22 0 44Z M54 50l30-22q8 22 0 44Z" fill="#35BFF2"/><path d="M44 56l-10 28 12-6 4-20 4 20 12 6-10-28Z" fill="#1C98CC"/><circle cx="50" cy="50" r="11" fill="#7FDBFF"/>'],
    ['cherry', '<path d="M36 62C40 38 52 24 70 16M66 66C66 44 66 30 70 16" stroke="#2C8B4B" stroke-width="5" fill="none"/><path d="M70 16q16-6 20 10-16 4-20-10Z" fill="#43B868"/><circle cx="34" cy="70" r="16" fill="#F0304E"/><circle cx="66" cy="74" r="16" fill="#F0304E"/><path d="M27 64q3-5 8-5M59 68q3-5 8-5" stroke="#fff" stroke-width="4" fill="none" stroke-linecap="round"/>'],
    ['cat', '<path d="M20 78V24l18 14h24l18-14v54q-30 16-60 0Z" fill="#8C5BFF"/><circle cx="38" cy="58" r="5" fill="#fff"/><circle cx="62" cy="58" r="5" fill="#fff"/><path d="M42 68q4 6 8 0 4 6 8 0" stroke="#fff" stroke-width="4" fill="none" stroke-linecap="round"/>'],
    ['flash', '<path d="M58 10L22 56h22l-6 34 40-50H54Z" fill="#FF9B2E"/>']
  ];

  // The art drawn twice: once with a thick white line for the die-cut edge, once on top.
  const LIST = ART.map(([name, art]) => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400" viewBox="0 0 100 100"><g stroke="#fff" stroke-width="12" stroke-linejoin="round">${art}</g>${art}</svg>`;
    const img = new Image();
    img.src = `data:image/svg+xml,${encodeURIComponent(svg)}`;
    return { name, img };
  });

  const byName = (name) => LIST.find(s => s.name === name).img;

  // Where a tapped sticker lands: centre as fractions of width and height, and its tilt.
  // All near the edges, away from faces.
  const PLACES = [
    { x: 0.155, y: 0.205, deg: -14 },
    { x: 0.855, y: 0.185, deg: 12 },
    { x: 0.495, y: 0.845, deg: 6 },
    { x: 0.135, y: 0.805, deg: 10 },
    { x: 0.865, y: 0.785, deg: -10 },
    { x: 0.515, y: 0.135, deg: 8 }
  ];
  const MAX = 12;

  // The first place without a sticker near it. When all are taken, somewhere in the lower half.
  function freePlace(stuck) {
    const free = PLACES.find(p => !stuck.some(s => Math.hypot(s.x - p.x, s.y - p.y) < 0.12));
    return free || { x: 0.2 + 0.12 * (stuck.length % 6), y: 0.62, deg: PLACES[stuck.length % 6].deg };
  }

  // Sticker width as a fraction of the picture's width, for a picture of this shape (width / height).
  const photoWidth = (aspect) => Math.min(1 / aspect, 0.75) * 0.25;
  const stripWidth = (aspect) => Math.min(0.48, 0.28 / aspect);

  // One element per sticker, laid over the picture. `s` is { name, x, y, deg, width }.
  function place(s) {
    if (!s.el) {
      s.el = byName(s.name).cloneNode();
      s.el.className = 'stuck';
      s.el.draggable = false;
      s.el.tabIndex = 0;
      s.el.alt = `${s.name} sticker. Arrow keys move it, Delete removes it.`;
    }
    s.el.style.left = `${s.x * 100}%`;
    s.el.style.top = `${s.y * 100}%`;
    s.el.style.width = `${s.width * 100}%`;
    s.el.style.transform = `translate(-50%, -50%) rotate(${s.deg}deg)`;
    return s.el;
  }

  // Lets a finger or the mouse move the sticker over `box`, the element it is laid on.
  // Works from how far the pointer moved, turned back by the tilt of the box itself.
  function makeDraggable(s, box, { canDrag, onGrab, onDrop }) {
    s.el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !canDrag()) return;
      s.el.setPointerCapture(e.pointerId);
      s.el.classList.add('held');
      if (onGrab) onGrab();
      const m = new DOMMatrix(getComputedStyle(box).transform);
      const angle = -Math.atan2(m.b, m.a);
      const from = { px: e.clientX, py: e.clientY, x: s.x, y: s.y };
      const move = (ev) => {
        if (ev.pointerId !== e.pointerId || !canDrag()) return;
        const dx = ev.clientX - from.px, dy = ev.clientY - from.py;
        s.x = from.x + (dx * Math.cos(angle) - dy * Math.sin(angle)) / box.offsetWidth;
        s.y = from.y + (dx * Math.sin(angle) + dy * Math.cos(angle)) / box.offsetHeight;
        place(s);
      };
      const end = (ev) => {
        if (ev.pointerId !== e.pointerId) return;
        s.el.classList.remove('held');
        s.el.removeEventListener('pointermove', move);
        s.el.removeEventListener('pointerup', end);
        s.el.removeEventListener('pointercancel', end);
        if (canDrag()) onDrop();
      };
      s.el.addEventListener('pointermove', move);
      s.el.addEventListener('pointerup', end);
      s.el.addEventListener('pointercancel', end);
    });
  }

  // Draws the stickers into the picture that gets saved, in the order they lie on screen.
  function drawOnto(canvas, stuck) {
    const ctx = canvas.getContext('2d');
    stuck.forEach((s) => {
      const size = s.width * canvas.width;
      ctx.save();
      ctx.translate(s.x * canvas.width, s.y * canvas.height);
      ctx.rotate(s.deg * Math.PI / 180);
      ctx.drawImage(byName(s.name), -size / 2, -size / 2, size, size);
      ctx.restore();
    });
  }

  return { LIST, PLACES, MAX, freePlace, photoWidth, stripWidth, place, makeDraggable, drawOnto };
})();
