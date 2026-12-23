// Kiju PhotoBooth: capture session, strip and GIF output, phone and webcam sources.
const hiddenVideo = document.getElementById('hiddenVideo');
const previewCanvas = document.getElementById('previewCanvas');
const pCtx = previewCanvas.getContext('2d', { willReadFrequently: true });

const splashScreen = document.getElementById('splashScreen');
const splashInfo = document.getElementById('splashInfo');
const themeBtn = document.getElementById('themeBtn');

const emptyState = document.getElementById('emptyState');
const emptyTitle = document.getElementById('emptyTitle');
const emptyHint = document.getElementById('emptyHint');
const emptySourceBtn = document.getElementById('emptySourceBtn');
const camPill = document.getElementById('camPill');
const camStatus = document.getElementById('camStatus');
const sourceBtn = document.getElementById('sourceBtn');
const mirrorBtn = document.getElementById('mirrorBtn');
const startBtn = document.getElementById('startBtn');
const startLabel = document.getElementById('startLabel');
const templatePreview = document.getElementById('templatePreview');

const lamps = document.getElementById('lamps');
const shotLabel = document.getElementById('shotLabel');
const flashOverlay = document.getElementById('flashOverlay');
const decisionImg = document.getElementById('decisionImg');
const keepShotLabel = document.getElementById('keepShotLabel');
const filterLabel = document.getElementById('filterLabel');
const stuckLayer = document.getElementById('stuckLayer');
const trayButtons = document.getElementById('trayButtons');
const peelBtn = document.getElementById('peelBtn');

const stripPreview = document.getElementById('stripPreview');
const gifPreview = document.getElementById('gifPreview');
const gifStatus = document.getElementById('gifStatus');
const saveStatus = document.getElementById('saveStatus');
const processErrorMsg = document.getElementById('processErrorMsg');
const processRetryBtn = document.getElementById('processRetryBtn');

// ---- Timing / connection configuration ----
const SHUTTER_INTERVAL_MS = 5000;      // gap before every shutter click (first shot, next shot, retake)
const POSE_INTERVAL_MS = 3000;         // Three Panels: gap before its second and third pose
const COUNTDOWN_TICK_MS = 1000;        // one visible countdown number per second
const PROCESSING_TIMEOUT_MS = 30000;   // hard cap for making the strip and GIF
const GIF_TIMEOUT_MS = 20000;          // GIF encoder cap (strip is still shown if the GIF fails)
const SAVE_TIMEOUT_MS = 15000;
const SPLASH_MS = 800;
const PREVIEW_REFRESH_MS = 400;        // how often the little strip repeats the live picture
const CAMERA_RECOVERY_TIMEOUT_MS = 15000; // wait this long for a dropped camera mid-session
const WS_RECONNECT_BASE_MS = 1000;
const WS_RECONNECT_MAX_MS = 8000;
const RTC_CONNECT_TIMEOUT_MS = 6000;   // no WebRTC video by then -> fall back to USB frame stream
const FRAME_STREAM_FPS = 12;
const FRAME_STALL_MS = 4000;           // no fallback frame for this long -> treat phone as offline

let fsmState = 'IDLE'; // IDLE | SPLASH | COUNTDOWN | SHOT_DECISION | PROCESSING | REVIEW | ERROR
let sourceMode = 'phone';
let mirror = true;
let shotCount = 4;
let filterIndex = 0;
let templateIndex = 0;
let capturedCanvases = [];
let stuck = [];                // stickers on the photo being decided, bottom one first
let stripStuck = [];           // stickers beside or on the finished strip
let cameraReady = false;
let pendingDecisionResolver = null;
let currentSessionId = '';     // output file name for this session (re-saves overwrite it)
let restyleSaveTimer = null;
let sessionToken = 0;          // bumps on every new session/reset so stale async work is ignored

let ws = null;
let pc = null;
let localStream = null;
let wsAttempts = 0;
let wsReconnectTimer = null;
let rtcTimer = null;
let pendingIce = [];
let frameBitmap = null;        // latest JPEG frame from the phone (USB fallback stream)
let frameDecoding = false;
let lastFrameAt = 0;
let usingFrameStream = false;

// Live filters: the drawn ones from effects.js, then 17 colour looks
const FILTERS = [
  { name: 'Normal', css: 'none' },
  ...Effects.LIST,
  { name: 'Noir B&W', css: 'grayscale(100%) contrast(1.25)' },
  { name: 'Kodak Gold', css: 'sepia(0.26) saturate(1.42) contrast(1.08) brightness(1.04)' },
  { name: 'Warm 90s', css: 'sepia(0.32) contrast(1.06) saturate(1.25) brightness(1.02)' },
  { name: 'Soft Pastel', css: 'contrast(0.9) brightness(1.1) saturate(1.18)' },
  { name: 'Cyber Violet', css: 'hue-rotate(25deg) saturate(1.55) contrast(1.14)' },
  { name: 'Neon Cyan', css: 'hue-rotate(-32deg) saturate(1.45) contrast(1.12)' },
  { name: 'Disposable 35mm', css: 'contrast(1.18) saturate(1.15) sepia(0.18) brightness(0.98)' },
  { name: 'Golden Hour', css: 'sepia(0.38) saturate(1.55) brightness(1.05)' },
  { name: 'Cool Film', css: 'hue-rotate(-14deg) contrast(1.08) saturate(0.9)' },
  { name: 'High-Key Mono', css: 'grayscale(100%) brightness(1.18) contrast(1.12)' },
  { name: 'Retro Sepia', css: 'sepia(0.85) contrast(1.06)' },
  { name: 'Dreamy Glow', css: 'brightness(1.12) contrast(0.92) saturate(1.25)' },
  { name: 'Crimson Pop', css: 'hue-rotate(-18deg) saturate(1.65) contrast(1.15)' },
  { name: 'Vintage Fade', css: 'contrast(0.86) brightness(1.08) sepia(0.24) saturate(0.85)' },
  { name: 'Emerald Tint', css: 'hue-rotate(48deg) saturate(1.2) contrast(1.08)' },
  { name: 'Midnight Blue', css: 'hue-rotate(-45deg) brightness(0.92) contrast(1.22) saturate(1.15)' },
  { name: 'Pop Contrast', css: 'contrast(1.35) saturate(1.35)' }
];

// 8 Built-In Strip Templates (+ custom PNGs from /api/overlays)
const TEMPLATES = [
  { id: 'classic-white', name: 'Classic White', bg: '#FFFFFF', ink: '#00003D', accent: '#0033FF', layout: 'vertical' },
  { id: 'obsidian-violet', name: 'Navy & Violet', bg: '#00003D', ink: '#F2E6EE', accent: '#977DFF', layout: 'vertical' },
  { id: 'film-roll', name: '35mm Film', bg: '#111114', ink: '#F5F3FF', accent: '#F59E0B', layout: 'film' },
  { id: 'polaroid-cream', name: 'Polaroid Cream', bg: '#F7F2E8', ink: '#231F20', accent: '#7040D8', layout: 'vertical' },
  { id: 'lavender-editorial', name: 'Lavender Editorial', bg: '#977DFF', ink: '#00003D', accent: '#00003D', layout: 'vertical' },
  { id: 'electric-plum', name: 'Electric Blue', bg: '#0033FF', ink: '#FFFFFF', accent: '#FFCCF2', layout: 'vertical' },
  { id: 'rose-blush', name: 'Soft Blush', bg: '#FFCCF2', ink: '#00003D', accent: '#0600AB', layout: 'vertical' },
  { id: 'grid-cut', name: '2×2 Grid', bg: '#F2E6EE', ink: '#00003D', accent: '#0033FF', layout: 'grid', paper: 'sheet' }
];

const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
function playBeep(freq = 660, dur = 0.09) {
  try {
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.12, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + dur);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + dur);
  } catch {}
}

async function loadCustomOverlays() {
  try {
    const res = await fetch('/api/overlays');
    const list = await res.json();
    list.forEach(ov => {
      const img = new Image();
      img.src = ov.url;
      TEMPLATES.push({
        id: ov.id,
        name: ov.name,
        bg: '#00003D',
        ink: '#F2E6EE',
        accent: '#977DFF',
        layout: 'vertical',
        overlayImg: img
      });
    });
    updateSelectorsUI();
  } catch {}
}

// Picture templates (public/templates/) have a fixed number of photo slots.
async function loadPictureTemplates() {
  if (typeof StripTemplates === 'undefined') return;
  const list = await StripTemplates.loadAll();
  list.forEach(t => TEMPLATES.push(t));
  if (list.length) updateSelectorsUI();
}

// A keychain is one plain photo, printed eight times on the paper to cut out. It takes no strip design.
const KEYCHAIN = { id: 'keychain', name: 'Keychain', layout: 'keychain', paper: 'keychain' };
let keychain = false;
const chosenTemplate = () => (keychain ? KEYCHAIN : TEMPLATES[templateIndex]);
const photoCount = () => (keychain ? 1 : shotCount);
const MAX_SHOTS = 10;

function updateSelectorsUI() {
  document.getElementById('filterName').textContent = FILTERS[filterIndex].name;
  document.getElementById('filterIdx').textContent = filterNote();
  document.getElementById('templateName').textContent = TEMPLATES[templateIndex].name;
  document.getElementById('templateIdx').textContent = templateNote();
  document.getElementById('reviewTemplateName').textContent = TEMPLATES[templateIndex].name;
  document.getElementById('reviewTemplateIdx').textContent = templateNote();
  drawTemplatePreview();

  const n = photoCount();
  document.getElementById('countValue').textContent = n;
  document.getElementById('countNote').textContent = keychain ? 'photo, 8 copies' : n === 1 ? 'photo' : 'photos';
  document.getElementById('fewerBtn').disabled = n === 1;
  document.getElementById('moreBtn').disabled = keychain || n === MAX_SHOTS;
  document.getElementById('stripBtn').setAttribute('aria-pressed', String(!keychain));
  document.getElementById('keychainBtn').setAttribute('aria-pressed', String(keychain));
  document.body.dataset.product = keychain ? 'keychain' : 'strip';
}

const paperOf = (tpl) => StripTemplates.PAPER[tpl.paper || 'strip'];
const templateNote = () => `${templateIndex + 1} of ${TEMPLATES.length}, ${paperOf(TEMPLATES[templateIndex]).name}`;

function filterNote() {
  if (FILTERS[filterIndex].face && Effects.state === 'loading') return 'Loading…';
  if (FILTERS[filterIndex].face && Effects.state === 'failed') return 'Not available';
  return `${filterIndex + 1} of ${FILTERS.length}`;
}

// The filter, the design and the mirror can also be changed between two photos. A photo that is
// already taken keeps its filter: the change is for the next one, or for a retake.
const canAdjust = () => ['IDLE', 'COUNTDOWN', 'SHOT_DECISION'].includes(fsmState);
let restartCountdown = null; // set while a countdown runs
let peekTimer = null;

// During a session: count down from the start again, so there is time to look at the change, and show
// the little strip for a moment (Curtain call hides it while guests pose).
function adjusted() {
  if (fsmState === 'IDLE' || !canAdjust()) return;
  poses = [];
  if (restartCountdown) restartCountdown();
  document.body.dataset.peek = 'true';
  clearTimeout(peekTimer);
  peekTimer = setTimeout(() => { delete document.body.dataset.peek; }, 2500);
}

function cycleFilter(dir) {
  if (!canAdjust()) return;
  filterIndex = (filterIndex + dir + FILTERS.length) % FILTERS.length;
  drawnFrame = null;
  if (FILTERS[filterIndex].face) Effects.load().then(updateSelectorsUI);
  updateSelectorsUI();
  adjusted();
}

// Template can be picked before a session (IDLE), and changed between photos and on the review screen.
function cycleTemplate(dir) {
  if (keychain || (!canAdjust() && fsmState !== 'REVIEW')) return;
  templateIndex = (templateIndex + dir + TEMPLATES.length) % TEMPLATES.length;
  updateSelectorsUI();
  if (fsmState === 'REVIEW') restyleStrip();
  adjusted();
}

// Re-compose the finished strip with the newly chosen template and re-save it (same file name).
function restyleStrip() {
  if (fsmState !== 'REVIEW' || capturedCanvases.length === 0) return;
  try {
    const strip = composeStrip(capturedCanvases, chosenTemplate());
    stripPreview.src = encodeStrip(strip);
    stripStuck.forEach(s => { s.width = Stickers.stripWidth(strip.width / strip.height); Stickers.place(s); });
  } catch (err) {
    console.error('Restyle failed:', err);
    clearTimeout(restyleSaveTimer);
    restyleSaveTimer = null;
    saveStatus.textContent = 'This design could not be used. Pick another one.';
    return;
  }
  scheduleStripSave('Saving the new design…');
}

// Quick taps and drags in a row only save the final result.
function scheduleStripSave(message) {
  saveStatus.textContent = message;
  clearTimeout(restyleSaveTimer);
  restyleSaveTimer = setTimeout(saveStripNow, 600);
}

function saveStripNow() {
  clearTimeout(restyleSaveTimer);
  restyleSaveTimer = null;
  const strip = composeStrip(capturedCanvases, chosenTemplate());
  Stickers.drawOnto(strip, stripStuck.filter(s => s.el.classList.contains('moved')));
  saveOutputs({ printDataUrl: encodePrint(strip), gifDataUrl: '' }, sessionToken);
}

// The little strip beside the viewfinder: the chosen design with the photos taken so far.
// During setup the empty places repeat the live picture, in a session only the next place does.
const PREVIEW_SCALE = 4; // drawn larger than shown, CSS sets the size on screen
let previewDrawnAt = 0;
let pendingShot = null;  // the photo being judged

function drawTemplatePreview() {
  previewDrawnAt = performance.now();
  const tpl = chosenTemplate();
  const taken = pendingShot ? [...capturedCanvases, pendingShot] : capturedCanvases;
  const live = (i) => cameraReady && (fsmState === 'IDLE' || (canAdjust() && i === taken.length));
  const photo = (i) => taken[i] || (live(i) ? previewCanvas : null);
  if (tpl.layout === 'picture') { drawPicturePreview(templatePreview, tpl, photo); return; }
  const ctx = previewContext(templatePreview, paperOf(tpl));
  if (keychain) paintKeychain(ctx, photo(0));
  else paintDrawn(ctx, tpl, shotCount, photo);
}

// Sizes the little strip for a design and lets it be drawn in the design's own pixels.
function previewContext(cv, { w, h }) {
  const k = Math.min(104 / w, 170 / h) * PREVIEW_SCALE;
  cv.width = Math.round(w * k);
  cv.height = Math.round(h * k);
  const ctx = cv.getContext('2d');
  ctx.scale(k, k);
  return ctx;
}

// Picture template: the photos behind the cut-outs of the design.
function drawPicturePreview(cv, tpl, photo) {
  const ctx = previewContext(cv, { w: tpl.width, h: tpl.height });
  ctx.fillStyle = tpl.margin;
  ctx.fillRect(0, 0, tpl.width, tpl.height);
  StripTemplates.layout(tpl, shotCount).forEach(c => {
    ctx.fillStyle = 'rgba(151,125,255,0.45)';
    ctx.fillRect(c.x, c.y, c.w, c.h);
    if (photo(c.photo)) drawPhotoInCell(ctx, photo(c.photo), c.x, c.y, c.w, c.h);
  });
  ctx.drawImage(tpl.frame, tpl.art.x, tpl.art.y, tpl.art.w, tpl.art.h);
}

// The strip design stays when the number of photos changes.
function setShotCount(n) {
  if (fsmState !== 'IDLE' || keychain) return;
  shotCount = Math.min(MAX_SHOTS, Math.max(1, n));
  updateSelectorsUI();
}

function setKeychain(on) {
  if (fsmState !== 'IDLE') return;
  keychain = on;
  updateSelectorsUI();
}

// What is on screen follows from the session state and the camera alone.
function syncActions() {
  const idle = fsmState === 'IDLE';
  document.body.dataset.state = fsmState;
  document.body.dataset.live = String(cameraReady);
  document.querySelectorAll('[data-show]').forEach(el => {
    el.hidden = !el.dataset.show.split(' ').includes(fsmState);
  });
  emptyState.hidden = cameraReady || !(idle || fsmState === 'COUNTDOWN');
  emptySourceBtn.hidden = !idle;
  sourceBtn.hidden = !cameraReady; // without a picture the viewfinder shows this button instead
  startBtn.disabled = idle && !cameraReady;
  startLabel.textContent = fsmState === 'REVIEW' ? 'New session' : 'Start';
  // While a photo is being judged, the picker is about the photo after it.
  filterLabel.textContent = fsmState !== 'SHOT_DECISION' ? 'Filter' : capturedCanvases.length + 1 < photoCount() ? 'Filter, next photo' : 'Filter, for a retake';
}

function setState(next) {
  fsmState = next;
  syncActions();
  drawTemplatePreview();
}

function toggleMirror() {
  if (!canAdjust()) return;
  mirror = !mirror;
  mirrorBtn.setAttribute('aria-pressed', String(mirror));
  mirrorBtn.textContent = mirror ? 'Mirror on' : 'Mirror off';
  drawnFrame = null;
  adjusted();
}

// ---------------- Themes ----------------
const THEME_NAMES = { curtain: 'Curtain call', stickers: 'Sticker club' };
const currentTheme = () => document.documentElement.dataset.theme;

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  const other = THEME_NAMES[theme === 'curtain' ? 'stickers' : 'curtain'];
  themeBtn.title = `Switch to ${other} (T)`;
  themeBtn.setAttribute('aria-label', `Theme: ${THEME_NAMES[theme]}. Switch to ${other}`);
  wsSend({ type: 'theme', theme }); // the phone page wears the same theme
}

// Locked during a session, because only Sticker club shows the sticker tray.
function toggleTheme() {
  if (fsmState !== 'IDLE' && fsmState !== 'REVIEW') return;
  const next = currentTheme() === 'curtain' ? 'stickers' : 'curtain';
  applyTheme(next);
  try { localStorage.setItem('kiju-theme', next); } catch {}
}

// ---------------- Stickers ----------------
const deciding = () => !!pendingDecisionResolver;
const photoBox = stuckLayer.parentElement;

function syncTray() {
  trayButtons.querySelectorAll('button').forEach(b => { b.disabled = stuck.length >= Stickers.MAX; });
  peelBtn.disabled = stuck.length === 0;
}

function clearStickers() {
  stuck = [];
  stuckLayer.replaceChildren();
  syncTray();
}

// `spot` is where it was dropped; a tapped sticker takes the next free place.
function addSticker(name, spot = Stickers.freePlace(stuck)) {
  if (!deciding() || stuck.length >= Stickers.MAX) return;
  const s = { name, ...spot, width: Stickers.photoWidth(previewCanvas.width / previewCanvas.height) };
  stuck.push(s);
  stuckLayer.append(Stickers.place(s));
  Stickers.makeDraggable(s, photoBox, {
    canDrag: deciding,
    onGrab: () => raise(s),
    onDrop: () => { if (s.x < 0 || s.x > 1 || s.y < 0 || s.y > 1) removeSticker(s); }
  });
  raise(s);
  syncTray();
}

// The list order is the order on screen and in the saved photo.
function raise(s) {
  stuck = [...stuck.filter(other => other !== s), s];
  stuck.forEach((other, i) => { other.el.style.zIndex = i; });
}

function removeSticker(s) {
  if (!s || !deciding()) return;
  stuck = stuck.filter(other => other !== s);
  s.el.remove();
  syncTray();
}

function peelSticker() {
  removeSticker(stuck[stuck.length - 1]);
}

function buildTray() {
  Stickers.LIST.forEach(({ name, img }) => {
    const btn = document.createElement('button');
    btn.className = 'btn sticker';
    btn.setAttribute('aria-label', `Add ${name} sticker`);
    const icon = img.cloneNode();
    icon.draggable = false;
    icon.alt = '';
    btn.append(icon);
    dragFromTray(btn, name, img);
    trayButtons.append(btn);
  });
}

// A tap puts the sticker on the next free place. A drag carries it to where the guest lets go.
function dragFromTray(btn, name, img) {
  let dragged = false;
  btn.addEventListener('click', () => { if (!dragged) addSticker(name); dragged = false; });
  btn.addEventListener('pointerdown', (e) => {
    dragged = false;
    if (e.button !== 0 || btn.disabled) return;
    btn.setPointerCapture(e.pointerId);
    const { deg } = Stickers.freePlace(stuck);
    let ghost = null;
    const move = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      if (!ghost && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) > 8 && deciding()) {
        dragged = true;
        ghost = img.cloneNode();
        ghost.className = 'sticker-ghost';
        ghost.style.width = `${Stickers.photoWidth(previewCanvas.width / previewCanvas.height) * photoBox.offsetWidth}px`;
        ghost.style.transform = `translate(-50%, -50%) rotate(${deg}deg)`;
        document.body.append(ghost);
      }
      if (ghost) { ghost.style.left = `${ev.clientX}px`; ghost.style.top = `${ev.clientY}px`; }
    };
    const end = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      btn.removeEventListener('pointermove', move);
      btn.removeEventListener('pointerup', end);
      btn.removeEventListener('pointercancel', end);
      if (!ghost) return;
      ghost.remove();
      const box = photoBox.getBoundingClientRect();
      const x = (ev.clientX - box.left) / box.width, y = (ev.clientY - box.top) / box.height;
      if (ev.type === 'pointerup' && x >= 0 && x <= 1 && y >= 0 && y <= 1) addSticker(name, { x, y, deg });
    };
    btn.addEventListener('pointermove', move);
    btn.addEventListener('pointerup', end);
    btn.addEventListener('pointercancel', end);
  });
}

// Three loose stickers around the finished strip. One that a guest moves is saved with the strip.
function layStripStickers(aspect) {
  stripStuck.forEach(s => s.el.remove());
  stripStuck = [
    { name: 'heart', x: -0.02, y: 0.03, deg: -14 },
    { name: 'cat', x: 1.1, y: 0.42, deg: 6 },
    { name: 'star', x: -0.1, y: 0.8, deg: -8 }
  ];
  const box = stripPreview.parentElement;
  stripStuck.forEach(s => {
    s.width = Stickers.stripWidth(aspect);
    box.append(Stickers.place(s));
    Stickers.makeDraggable(s, box, {
      canDrag: () => fsmState === 'REVIEW',
      onDrop: () => stripStickerMoved(s)
    });
  });
}

function stripStickerMoved(s) {
  s.el.classList.add('moved');
  stripStuck = [...stripStuck.filter(other => other !== s), s];
  stripStuck.forEach((other, i) => { other.el.style.zIndex = i; });
  scheduleStripSave('Saving the sticker…');
}

// Arrow keys nudge the sticker that has the focus, Delete takes it off. True when the key was used.
function stickerKey(e) {
  const s = [...stuck, ...stripStuck].find(other => other.el === document.activeElement);
  if (!s) return false;
  const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.code];
  const onPhoto = stuck.includes(s);
  if (step) {
    s.x = Math.min(1, Math.max(0, s.x + step[0] * 0.02));
    s.y = Math.min(1, Math.max(0, s.y + step[1] * 0.02));
    Stickers.place(s);
    if (!onPhoto) stripStickerMoved(s);
    return true;
  }
  if (onPhoto && (e.code === 'Delete' || e.code === 'Backspace')) { removeSticker(s); return true; }
  return false;
}

function setCameraUI(live, text, hint) {
  cameraReady = live;
  camPill.classList.toggle('live', live);
  camStatus.textContent = text;
  emptyTitle.textContent = text;
  emptyHint.textContent = live ? '' : (hint || '');
  syncActions();
}

// The live source is either the <video> (WebRTC / webcam) or the latest phone JPEG frame.
function activeSource() {
  return usingFrameStream ? frameBitmap : hiddenVideo;
}

function isSourceReady() {
  if (usingFrameStream) return !!frameBitmap && frameBitmap.width > 0;
  return hiddenVideo.readyState >= 2 && hiddenVideo.videoWidth > 0;
}

function drawCroppedVideo(ctx, video, destW, destH, applyMirror, filterCss) {
  const vw = video.videoWidth || video.width || 1280;
  const vh = video.videoHeight || video.height || 720;
  const srcRatio = vw / vh;
  const dstRatio = destW / destH;

  let sx = 0, sy = 0, sw = vw, sh = vh;
  if (srcRatio > dstRatio) {
    sw = vh * dstRatio;
    sx = (vw - sw) / 2;
  } else {
    sh = vw / dstRatio;
    sy = (vh - sh) / 2;
  }

  ctx.save();
  ctx.filter = filterCss || 'none';
  if (applyMirror) {
    ctx.translate(destW, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(video, sx, sy, sw, sh, 0, 0, destW, destH);
  ctx.restore();
}

// Three Panels takes a picture for each panel, one after another. These are the ones taken so far.
let poses = [];
const POSES = 3;

// Draws the camera picture with the chosen filter, on the screen (live) or into a photo.
function drawPicture(ctx, live) {
  const filter = FILTERS[filterIndex];
  const { width, height } = ctx.canvas;
  if (filter.panels) {
    Effects.panels(width, height).forEach((p, i) => {
      if (poses[i]) { ctx.drawImage(poses[i], p.x, p.y, p.w, p.h); return; }
      ctx.save();
      ctx.translate(p.x, p.y);
      drawCroppedVideo(ctx, activeSource(), p.w, p.h, mirror, filter.css);
      if (live && fsmState === 'COUNTDOWN' && i > poses.length) { // its turn comes later
        ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
        ctx.fillRect(0, 0, p.w, p.h);
      }
      ctx.restore();
    });
  } else {
    drawCroppedVideo(ctx, activeSource(), width, height, mirror, filter.css);
  }
  Effects.apply(ctx, filter, live);
}

let drawnFrame = null; // the camera frame a face filter was last drawn on

function renderLoop() {
  // Fallback stream watchdog: phone stopped sending frames (screen locked, cable pulled, tab hidden)
  if (sourceMode === 'phone' && usingFrameStream && cameraReady && performance.now() - lastFrameAt > FRAME_STALL_MS) {
    setCameraUI(false, 'Phone paused', 'Keep the camera page open and the phone screen on.');
  }
  // The viewfinder has the exact shape of the next photo, so what guests see is what gets saved.
  // It waits while a photo is being judged: that one keeps its shape when the design changes.
  const a = shotAspect(nextShotIndex());
  const vw = Math.round(LIVE_HEIGHT * a);
  if (fsmState !== 'SHOT_DECISION' && (previewCanvas.width !== vw || previewCanvas.height !== LIVE_HEIGHT)) {
    previewCanvas.width = vw;
    drawnFrame = null;
    previewCanvas.height = LIVE_HEIGHT;
    document.documentElement.style.setProperty('--aspect', a);
  }
  // Finding faces takes time, so with a face filter each camera frame is drawn only once.
  const frame = usingFrameStream ? frameBitmap : hiddenVideo.currentTime;
  const seen = FILTERS[filterIndex].face && Effects.state === 'ready' && frame === drawnFrame;
  if (cameraReady && isSourceReady() && !seen) {
    drawnFrame = frame;
    if (fsmState !== 'REVIEW') drawPicture(pCtx, true); // there the strip covers the picture
    if (canAdjust() && performance.now() - previewDrawnAt > PREVIEW_REFRESH_MS) drawTemplatePreview();
  }
  requestAnimationFrame(renderLoop);
}

// ---------------- Photo shape ----------------
const LIVE_HEIGHT = 720;
const SHOT_PIXELS = 1280 * 960; // every shot has about this many pixels, whatever its shape

// Width / height of photo `i` for the chosen template: the shape of its slot.
function shotAspect(i) {
  const tpl = chosenTemplate();
  if (keychain) return paperOf(tpl).w / paperOf(tpl).h;
  const cells = tpl.layout === 'picture' ? StripTemplates.layout(tpl, shotCount) : drawnLayout(tpl, shotCount).cells;
  const cell = cells.find(c => c.photo === i) || cells[0];
  return cell.w / cell.h;
}

// The photo the camera takes next (a retake replaces the same one).
function nextShotIndex() {
  return Math.min(capturedCanvases.length, photoCount() - 1);
}

// Draw a photo into a cell, filling it and cropping only what can't fit (never stretching).
function drawPhotoInCell(ctx, shot, x, y, w, h) {
  const scale = Math.max(w / shot.width, h / shot.height);
  const sw = w / scale, sh = h / scale;
  ctx.drawImage(shot, (shot.width - sw) / 2, (shot.height - sh) / 2, sw, sh, x, y, w, h);
}

// ---------------- Phone connection (WebSocket signaling + WebRTC, USB frame-stream fallback) ----------------
const CAMERA_URL = `http://localhost:${location.port || 80}/camera`;
const PHONE_HINT_WAITING = `Plug in the phone over USB and open ${CAMERA_URL} on it.`;
// Plain-language guidance per USB link state (reported by the server's ADB manager).
const USB_HINTS = {
  'installing': ['Setting up USB…', 'First start on this laptop: downloading the USB phone tool from Google (about 8 MB, one time only). Keep the internet on. It takes under a minute.'],
  'no-adb': ['USB setup needed', 'The USB phone tool is missing. Connect this laptop to the internet and the booth downloads it.'],
  'no-device': ['Waiting for the phone', 'No phone found on USB. Use a data cable (not charge-only), turn on USB debugging in Developer options, and set the phone\'s USB mode to "File transfer".'],
  'unauthorized': ['Allow USB debugging', 'Unlock the phone and tap "Allow" on the USB debugging prompt (tick "Always allow").'],
  'offline': ['Reconnecting…', 'The phone\'s USB link is offline. Unplug the cable and plug it back in.'],
  'error': ['Connection failed', 'The USB link could not be set up. Unplug the cable and plug it back in. The booth keeps trying.'],
  'ready': ['Waiting for the phone', `Phone found on USB. The camera page opens on the phone by itself. Tap "Allow" for the camera. If it doesn't, open ${CAMERA_URL} on the phone.`]
};
let usbState = null;

// "Waiting" screen that reflects the real USB situation instead of a generic message.
function showPhoneWaiting() {
  const [label, hint] = USB_HINTS[usbState] || ['Waiting for the phone', PHONE_HINT_WAITING];
  setCameraUI(false, label, hint);
}
const PHONE_HINT_SERVER = 'Cannot reach the booth server. Make sure the Kiju PhotoBooth launcher window is still open.';

function wsSend(obj) {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj));
}

function teardownRtc() {
  clearTimeout(rtcTimer);
  rtcTimer = null;
  pendingIce = [];
  if (pc) {
    pc.ontrack = pc.onicecandidate = pc.onconnectionstatechange = null;
    try { pc.close(); } catch {}
    pc = null;
  }
}

function teardownFrameStream() {
  usingFrameStream = false;
  lastFrameAt = 0;
  if (frameBitmap && frameBitmap.close) frameBitmap.close();
  frameBitmap = null;
}

function teardownPhoneMedia() {
  teardownRtc();
  teardownFrameStream();
  if (!localStream && hiddenVideo.srcObject) hiddenVideo.srcObject = null;
}

// Ask the phone for a fresh stream: WebRTC first, USB frame stream if no video arrives in time.
function requestPhoneStream() {
  teardownPhoneMedia();
  setCameraUI(false, 'Phone found, connecting…', 'Waiting for the first picture from the phone.');
  wsSend({ type: 'request-offer' });
  rtcTimer = setTimeout(() => {
    if (sourceMode === 'phone' && !cameraReady) startFrameFallback();
  }, RTC_CONNECT_TIMEOUT_MS);
}

function startFrameFallback() {
  teardownRtc();
  if (sourceMode !== 'phone') return;
  wsSend({ type: 'request-frames', fps: FRAME_STREAM_FPS });
  setCameraUI(false, 'Phone found, connecting…', 'Switching to the USB stream.');
  rtcTimer = setTimeout(() => {
    if (sourceMode === 'phone' && !cameraReady) {
      setCameraUI(false, 'Phone camera off', 'The phone is connected but sends no picture. Allow camera access on the phone and keep the camera page open.');
    }
  }, RTC_CONNECT_TIMEOUT_MS);
}

async function handleRtcOffer(sdp) {
  teardownRtc();
  const peer = new RTCPeerConnection({ iceServers: [] });
  pc = peer;
  peer.ontrack = (e) => {
    if (pc !== peer) return;
    clearTimeout(rtcTimer);
    teardownFrameStream();
    hiddenVideo.srcObject = e.streams[0];
    hiddenVideo.play().catch(() => {});
    setCameraUI(true, 'Phone connected');
  };
  peer.onicecandidate = (e) => {
    if (e.candidate) wsSend({ type: 'ice', candidate: e.candidate });
  };
  peer.onconnectionstatechange = () => {
    if (pc !== peer) return;
    if (peer.connectionState === 'failed') startFrameFallback();
    else if (peer.connectionState === 'disconnected') setCameraUI(false, 'Reconnecting…', 'The phone stream dropped.');
    else if (peer.connectionState === 'connected' && isSourceReady()) setCameraUI(true, 'Phone connected');
  };
  // RTC timer stays armed: if no track/connection arrives in time we fall back.
  rtcTimer = setTimeout(() => {
    if (pc === peer && !cameraReady) startFrameFallback();
  }, RTC_CONNECT_TIMEOUT_MS);

  try {
    await peer.setRemoteDescription(new RTCSessionDescription(sdp));
    for (const c of pendingIce) { try { await peer.addIceCandidate(new RTCIceCandidate(c)); } catch {} }
    pendingIce = [];
    const answer = await peer.createAnswer();
    await peer.setLocalDescription(answer);
    wsSend({ type: 'answer', sdp: peer.localDescription });
  } catch (err) {
    console.error('WebRTC negotiation failed:', err);
    if (pc === peer) startFrameFallback();
  }
}

async function handleFrame(blob) {
  if (sourceMode !== 'phone' || frameDecoding) return; // drop frames while busy
  frameDecoding = true;
  try {
    const bmp = await createImageBitmap(blob);
    if (sourceMode !== 'phone') { bmp.close(); return; }
    if (!usingFrameStream) teardownRtc();
    usingFrameStream = true;
    if (frameBitmap && frameBitmap.close) frameBitmap.close();
    frameBitmap = bmp;
    lastFrameAt = performance.now();
    if (!cameraReady) setCameraUI(true, 'Phone connected');
  } catch (err) {
    console.warn('Bad phone frame skipped:', err);
  } finally {
    frameDecoding = false;
  }
}

function connectPhoneWS() {
  clearTimeout(wsReconnectTimer);
  if (ws) {
    // Detach first so closing the old socket can't schedule a second reconnect loop.
    ws.onopen = ws.onclose = ws.onmessage = ws.onerror = null;
    try { ws.close(); } catch {}
  }
  if (sourceMode === 'phone') setCameraUI(false, wsAttempts ? 'Reconnecting…' : 'Connecting…', PHONE_HINT_WAITING);

  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const sock = new WebSocket(`${proto}//${location.host}/ws`);
  sock.binaryType = 'blob';
  ws = sock;

  sock.onopen = () => {
    wsAttempts = 0;
    sock.send(JSON.stringify({ type: 'register', role: 'booth' }));
    if (sourceMode === 'phone') showPhoneWaiting();
    else wsSend({ type: 'stop-frames' });
  };

  sock.onmessage = async (ev) => {
    if (typeof ev.data !== 'string') { handleFrame(ev.data); return; }
    let msg;
    try { msg = JSON.parse(ev.data); } catch { return; }

    if (msg.type === 'usb-status') {
      usbState = msg.state;
      // Only update the hint while we're still waiting (no camera page connected yet).
      if (sourceMode === 'phone' && !cameraReady && !pc && !usingFrameStream && !rtcTimer) showPhoneWaiting();
      return;
    }
    if (msg.type === 'camera-online') {
      wsSend({ type: 'theme', theme: currentTheme() });
      if (sourceMode === 'phone') requestPhoneStream();
      else wsSend({ type: 'stop-frames' });
      return;
    }
    if (sourceMode !== 'phone') return;

    if (msg.type === 'camera-offline') {
      teardownPhoneMedia();
      showPhoneWaiting();
    } else if (msg.type === 'offer' && msg.sdp) {
      handleRtcOffer(msg.sdp);
    } else if (msg.type === 'ice' && msg.candidate) {
      if (pc && pc.remoteDescription) {
        try { await pc.addIceCandidate(new RTCIceCandidate(msg.candidate)); } catch {}
      } else {
        pendingIce.push(msg.candidate); // arrived before the offer finished applying
      }
    }
  };

  sock.onerror = () => {}; // onclose handles recovery

  sock.onclose = (ev) => {
    if (ws !== sock) return;
    teardownPhoneMedia();
    if (ev.code === 4001) {
      // The booth was opened in another tab/window; that one now owns the phone.
      setCameraUI(false, 'Booth open elsewhere', 'The booth is open in another tab or window. Close this one, or reload it to use it here.');
      return;
    }
    wsAttempts++;
    if (sourceMode === 'phone') {
      if (wsAttempts > 3) setCameraUI(false, 'Connection failed', PHONE_HINT_SERVER + ' It keeps trying.');
      else setCameraUI(false, 'Reconnecting…', 'Reaching the booth server again.');
    }
    const delay = Math.min(WS_RECONNECT_BASE_MS * 2 ** (wsAttempts - 1), WS_RECONNECT_MAX_MS);
    wsReconnectTimer = setTimeout(connectPhoneWS, delay);
  };
}

let webcamRequest = 0; // counts attempts, so an answer that comes too late is dropped

async function startLocalWebcam() {
  const request = ++webcamRequest;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false
    });
    // Switched back to the phone while the browser was still asking for permission?
    if (request !== webcamRequest) { stream.getTracks().forEach(t => t.stop()); return; }
    localStream = stream;
    stream.getVideoTracks()[0].onended = () => {
      if (localStream !== stream) return;
      localStream = null;
      hiddenVideo.srcObject = null;
      setCameraUI(false, 'Webcam disconnected', 'Plug the webcam back in and the booth picks it up again.');
    };
    hiddenVideo.srcObject = stream;
    await hiddenVideo.play();
    if (request === webcamRequest) setCameraUI(true, 'Webcam connected');
  } catch (err) {
    if (request !== webcamRequest) return;
    console.warn('Webcam failed:', err);
    const [title, hint] = {
      NotFoundError: ['No webcam found', 'Plug in a webcam and the booth picks it up by itself.'],
      NotReadableError: ['Webcam in use', 'Another app is using the webcam. Close that app, then try the webcam again.']
    }[err.name] || ['Webcam blocked', 'Allow camera access for this page in the browser, then try the webcam again.'];
    setCameraUI(false, title, hint);
  }
}

async function toggleCameraSource() {
  if (fsmState !== 'IDLE') return;
  webcamRequest++;
  if (localStream) { localStream.getTracks().forEach(t => t.stop()); localStream = null; }
  teardownPhoneMedia();

  sourceMode = sourceMode === 'phone' ? 'webcam' : 'phone';
  document.querySelectorAll('.source-label').forEach(el => {
    el.textContent = sourceMode === 'phone' ? 'Use laptop webcam' : 'Use phone camera';
  });
  setCameraUI(false, 'Switching camera…');

  if (sourceMode === 'webcam') {
    wsSend({ type: 'stop-frames' });
    await startLocalWebcam();
  } else if (ws && ws.readyState === WebSocket.OPEN) {
    // Socket is already up: the server re-announces the phone if it is online.
    showPhoneWaiting();
    wsSend({ type: 'register', role: 'booth' });
  } else {
    connectPhoneWS();
  }
}

if (navigator.mediaDevices) {
  navigator.mediaDevices.addEventListener('devicechange', () => {
    if (sourceMode === 'webcam' && !localStream) startLocalWebcam();
  });
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
// Yield so the developing screen can paint. rAF never fires in a hidden/minimized window,
// so a timer fallback guarantees this always resolves.
const nextPaint = () => new Promise(r => {
  const t = setTimeout(r, 50);
  requestAnimationFrame(() => { clearTimeout(t); setTimeout(r, 0); });
});

class SessionAborted extends Error {}

function withTimeout(promise, ms, message, onTimeout) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => {
        try { if (onTimeout) onTimeout(); } catch {}
        reject(new Error(message));
      }, ms);
    })
  ]).finally(() => clearTimeout(timer));
}

// `num` lights one lamp (Curtain call) or shows as the number (Sticker club). '' leaves them dark.
function showCountdownTick(num, label) {
  shotLabel.textContent = label;
  lamps.querySelectorAll('i').forEach(el => el.classList.toggle('on', el.textContent === String(num)));
}

function buildLamps() {
  for (let n = Math.ceil(SHUTTER_INTERVAL_MS / COUNTDOWN_TICK_MS); n >= 1; n--) {
    const el = document.createElement('i');
    el.textContent = n;
    lamps.append(el);
  }
}

// Waits as long as it takes for 'keep' or 'retake' ('cancel' ends the session).
function waitForShotDecision(dataUrl, shotNum, total) {
  return new Promise((resolve) => {
    setState('SHOT_DECISION');
    decisionImg.src = dataUrl;
    shotLabel.textContent = `Photo ${shotNum} of ${total}`;
    keepShotLabel.textContent = shotNum < total ? 'Keep it' : keychain ? 'Finish' : 'Make strip';
    pendingDecisionResolver = resolve;
    clearStickers();
  });
}

function resolveShotDecision(action) {
  if (fsmState !== 'SHOT_DECISION' || !pendingDecisionResolver) return;
  const resolve = pendingDecisionResolver;
  pendingDecisionResolver = null;

  if (action === 'keep') playBeep(780, 0.08);
  else if (action === 'retake') playBeep(360, 0.1);

  resolve(action);
}

function assertSession(token) {
  if (token !== sessionToken) throw new SessionAborted();
}

// Drift-free countdown for photo `i`: the shutter fires exactly durationMs after the countdown starts,
// with one visible number per COUNTDOWN_TICK_MS (5, 4, 3, 2, 1 for 5000 ms).
// It starts again when a guest changes something, and waits for the face tracker to load.
async function runCountdown(i, token) {
  setState('COUNTDOWN');
  const duration = () => (poses.length ? POSE_INTERVAL_MS : SHUTTER_INTERVAL_MS);
  const label = () => (FILTERS[filterIndex].panels ? `Photo ${i + 1}, pose ${poses.length + 1}` : `Photo ${i + 1} of ${photoCount()}`);
  let durationMs = duration();
  let ticks = Math.ceil(durationMs / COUNTDOWN_TICK_MS);
  let start = performance.now();
  let quiet = false;
  try {
    for (let n = ticks; n >= 1; n--) {
      assertSession(token);
      showCountdownTick(n, label());
      if (!quiet) playBeep(520, 0.08);
      quiet = false;
      const target = Math.min(start + (ticks - n + 1) * COUNTDOWN_TICK_MS, start + durationMs);
      const changed = await new Promise(resolve => {
        restartCountdown = () => resolve(true);
        setTimeout(() => resolve(false), Math.max(0, target - performance.now()));
      });
      if (changed || (FILTERS[filterIndex].face && Effects.state === 'loading')) {
        start = performance.now();
        durationMs = duration();
        ticks = Math.ceil(durationMs / COUNTDOWN_TICK_MS);
        n = ticks + 1;
        quiet = true;
      }
    }
  } finally {
    restartCountdown = null;
  }
  assertSession(token);
}

// If the camera drops mid-session, wait briefly for it to come back instead of shooting a blank frame.
async function waitForCamera(token) {
  if (cameraReady && isSourceReady()) return;
  showCountdownTick('', 'Waiting for the camera…');
  const deadline = performance.now() + CAMERA_RECOVERY_TIMEOUT_MS;
  while (!(cameraReady && isSourceReady())) {
    assertSession(token);
    if (performance.now() > deadline) {
      throw new Error('The camera disconnected during the session. Reconnect the phone (or press C for the webcam) and start again.');
    }
    await sleep(250);
  }
}

function shotSize(index) {
  const a = shotAspect(index);
  const width = Math.round(Math.sqrt(SHOT_PIXELS * a));
  return { width, height: Math.round(width / a) };
}

// Keeps the camera picture for the next panel of photo `index`.
function capturePose(index) {
  const { width, height } = shotSize(index);
  const panel = Effects.panels(width, height)[poses.length];
  const pose = document.createElement('canvas');
  pose.width = Math.round(panel.w);
  pose.height = Math.round(panel.h);
  drawCroppedVideo(pose.getContext('2d'), activeSource(), pose.width, pose.height, mirror, FILTERS[filterIndex].css);
  poses.push(pose);
}

function clickShutter() {
  playBeep(1020, 0.11);
  flashOverlay.classList.add('flash');
  setTimeout(() => flashOverlay.classList.remove('flash'), 75);
}

function captureShot(index) {
  if (!isSourceReady()) throw new Error('The camera has no picture right now.');
  const shot = Object.assign(document.createElement('canvas'), shotSize(index));
  const sCtx = shot.getContext('2d');
  if (!sCtx) throw new Error('Could not prepare the photo canvas.');
  drawPicture(sCtx, false);
  poses = [];
  const previewUrl = shot.toDataURL('image/jpeg', 0.88);
  if (!previewUrl.startsWith('data:image/')) throw new Error('Could not read the camera frame.');
  return { shot, previewUrl };
}

// Space shows the splash, then every photo gets a countdown, the shutter and a keep / retake choice.
// A retake shoots the same slot again. After the last photo the strip and GIF are made.
async function startSession() {
  if (fsmState === 'REVIEW') { resetSession(); return; }
  if (fsmState !== 'IDLE' || !cameraReady) return;

  setState('SPLASH'); // set synchronously: repeated Space/clicks are ignored from here on
  const token = ++sessionToken;
  currentSessionId = '';
  capturedCanvases = [];
  poses = [];

  try {
    await runCaptureSequence(token);
    if (fsmState === 'IDLE') return; // cancelled from the decision screen
    await developOutputs(token);
  } catch (err) {
    if (err instanceof SessionAborted) return;
    console.error('Session failed:', err);
    showProcessError(err.message || 'Something went wrong.', false);
  }
}

async function runCaptureSequence(token) {
  const total = photoCount();
  splashInfo.textContent = `${total} ${total === 1 ? 'photo' : 'photos'}, ${SHUTTER_INTERVAL_MS / 1000} seconds each`;
  splashScreen.classList.add('visible');
  playBeep(440, 0.12);
  await sleep(SPLASH_MS);
  splashScreen.classList.remove('visible');
  assertSession(token);

  await runCountdown(0, token);

  let i = 0;
  while (i < photoCount()) {
    // Camera dropped during the countdown? Wait for it, then give the full interval again.
    if (!(cameraReady && isSourceReady())) {
      await waitForCamera(token);
      await runCountdown(i, token);
    }

    if (FILTERS[filterIndex].panels) {
      capturePose(i);
      if (poses.length < POSES) {
        clickShutter();
        await runCountdown(i, token);
        continue;
      }
    }
    const { shot, previewUrl } = captureShot(i);
    clickShutter();

    pendingShot = shot;
    const decision = await waitForShotDecision(previewUrl, i + 1, photoCount());
    pendingShot = null;
    assertSession(token);

    if (decision === 'cancel') {
      capturedCanvases = [];
      setState('IDLE');
      return;
    }

    if (decision === 'retake') {
      await runCountdown(i, token);
      continue;
    }

    Stickers.drawOnto(shot, stuck);
    capturedCanvases.push(shot);
    i++;

    if (i < photoCount()) {
      await runCountdown(i, token);
    }
  }
}

// Always leaves the PROCESSING state, either to the review or to the error screen.
async function developOutputs(token) {
  setState('PROCESSING');
  if (!currentSessionId) currentSessionId = `kiju_${Date.now()}`;
  showCountdownTick('', 'Making your strip and GIF…');

  try {
    const shots = capturedCanvases.slice();
    if (shots.length !== photoCount() || shots.some(s => !s || !s.width || !s.height)) {
      throw new Error('Some photos are missing. Please start a new session.');
    }

    // Everything from here on is covered by the timeout safeguard.
    const result = await withTimeout(
      nextPaint().then(() => generateOutputs(shots, chosenTemplate(), token)),
      PROCESSING_TIMEOUT_MS,
      'Making the strip took too long. Your photos are still here, so you can try again.'
    );
    assertSession(token);
    showReview(result);
    saveOutputs(result, token); // runs in the background; reports into saveStatus
  } catch (err) {
    if (err instanceof SessionAborted || token !== sessionToken) return;
    console.error('Developing failed:', err);
    showProcessError(err.message || 'The strip could not be made.', capturedCanvases.length === photoCount());
  }
}

async function generateOutputs(shots, tpl, token) {
  let stripDataUrl, printDataUrl, stripAspect;
  await stripFonts;
  try {
    const strip = composeStrip(shots, tpl);
    stripAspect = strip.width / strip.height;
    stripDataUrl = encodeStrip(strip);
    printDataUrl = encodePrint(strip);
  } catch (err) {
    console.error('Strip composition failed:', err);
    throw new Error('Could not build the photo strip.');
  }
  assertSession(token);

  // A GIF failure must not block the strip: show the strip and mark the GIF unavailable.
  let gifDataUrl = null;
  try {
    const gifBlob = await buildGifInWorker(shots);
    gifDataUrl = await blobToDataUrl(gifBlob);
  } catch (err) {
    console.error('GIF generation failed:', err);
  }
  return { stripDataUrl, printDataUrl, stripAspect, gifDataUrl };
}

function showReview({ stripDataUrl, stripAspect, gifDataUrl }) {
  layStripStickers(stripAspect);
  stripPreview.src = stripDataUrl;
  if (gifDataUrl) {
    gifPreview.src = gifDataUrl;
    gifPreview.style.display = '';
    gifStatus.textContent = 'Animated GIF';
  } else {
    gifPreview.removeAttribute('src');
    gifPreview.style.display = 'none';
    gifStatus.textContent = 'The GIF could not be made. The strip is not affected.';
  }
  setState('REVIEW');
}

async function saveOutputs({ printDataUrl, gifDataUrl }, token) {
  saveStatus.textContent = 'Saving…';
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), SAVE_TIMEOUT_MS);
  try {
    const res = await fetch('/api/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: ctrl.signal,
      body: JSON.stringify({
        sessionId: currentSessionId || `kiju_${Date.now()}`,
        stripDataUrl: printDataUrl,
        gifBase64: gifDataUrl || ''
      })
    });
    const data = await res.json().catch(() => ({}));
    if (token !== sessionToken) return;
    saveStatus.textContent = res.ok && data.ok && data.saved && data.saved.strip ? 'Saved in the output folder' : 'The strip was not saved.';
    saveStatus.title = (data.saved && data.saved.strip) || '';
  } catch (err) {
    if (token !== sessionToken) return;
    saveStatus.textContent = err.name === 'AbortError' ? 'The strip was not saved. Saving took too long.' : 'The strip was not saved. Check that the launcher window is open.';
  } finally {
    clearTimeout(timer);
  }
}

function showProcessError(message, canRetry) {
  setState('ERROR');
  splashScreen.classList.remove('visible');
  processErrorMsg.textContent = message;
  processRetryBtn.hidden = !canRetry;
}

function retryDevelop() {
  if (fsmState !== 'ERROR' || processRetryBtn.hidden) return;
  developOutputs(sessionToken);
}

// Strip Compositor
// A canvas does not wait for web fonts, so the strip lettering is loaded ahead of time.
const stripFonts = Promise.all(['900 46px Rubik', '700 17px Rubik', '500 19px Rubik'].map(f => document.fonts.load(f))).catch(() => {});

const stripDate = () => new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

// Centred text with letter spacing. The space after the last letter is taken off again.
function drawSpaced(ctx, text, x, y, font, spacing) {
  ctx.font = font;
  ctx.letterSpacing = `${spacing}px`;
  ctx.fillText(text, x + spacing / 2, y);
  ctx.letterSpacing = '0px';
}

function encodeStrip(canvas) {
  const url = canvas.toDataURL('image/png');
  if (!url.startsWith('data:image/png')) throw new Error('Strip image could not be encoded');
  return url;
}

// The print: always one 4 x 6 inch paper at 300 dots per inch. A 2 x 6 strip is on it twice, side by side.
// Keychain photos lie on their side, because only then do eight of them fill the paper.
const PNG_300_DPI = 'AAAACXBIWXMAAC4jAAAuIwF4pT92'; // pHYs chunk: 11811 dots per metre, both ways
const PNG_START = 'data:image/png;base64,'.length + 44; // the 33 bytes of the signature and IHDR come first

function encodePrint(strip) {
  const { w, h } = StripTemplates.PAPER.sheet;
  const paper = document.createElement('canvas');
  paper.width = w;
  paper.height = h;
  const ctx = paper.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');
  if (keychain) {
    const down = strip.width, across = strip.height;
    ctx.fillStyle = '#fff';
    for (let x = 0; x < w; x += across) {
      for (let y = 0; y < h; y += down) {
        ctx.setTransform(0, 1, -1, 0, x + across, y);
        ctx.drawImage(strip, 0, 0);
      }
    }
    ctx.resetTransform(); // white lines to cut along
    for (let x = across; x < w; x += across) ctx.fillRect(x - 2, 0, 4, h);
    for (let y = down; y < h; y += down) ctx.fillRect(0, y - 2, w, 4);
  } else {
    for (let x = 0; x < w; x += strip.width) ctx.drawImage(strip, x, 0);
  }
  const url = encodeStrip(paper);
  return url.slice(0, PNG_START) + PNG_300_DPI + url.slice(PNG_START);
}

// Where the photos of a drawn design go, in print pixels. One or two photos repeat on a strip,
// because alone they would be far too tall for it.
function drawnLayout(tpl, n) {
  const { w, h } = paperOf(tpl);
  const grid = tpl.layout === 'grid';
  const side = grid ? 40 : tpl.layout === 'film' ? 52 : 30;
  const top = grid ? 40 : 30, gap = grid ? 28 : 18, footer = grid ? 180 : 146;
  const places = grid || n > 2 ? n : n === 1 ? 3 : 4;
  const cells = StripTemplates.fillArea({ x: side, y: top, w: w - side * 2, h: h - top - footer }, places, gap);
  return { w, h, footer, cells: cells.map((c, i) => ({ ...c, photo: i % n })) };
}

// The photo fills the keychain to its edges.
function paintKeychain(ctx, shot) {
  const { w, h } = paperOf(KEYCHAIN);
  ctx.fillStyle = 'rgba(151,125,255,0.45)';
  ctx.fillRect(0, 0, w, h);
  if (shot) drawPhotoInCell(ctx, shot, 0, 0, w, h);
}

// Draws a drawn design with `n` photos. photo(i) may give nothing: then the place stays tinted.
function paintDrawn(ctx, tpl, n, photo) {
  const { w, h, cells, footer } = drawnLayout(tpl, n);
  ctx.fillStyle = tpl.bg;
  ctx.fillRect(0, 0, w, h);

  if (tpl.layout === 'film') {
    ctx.fillStyle = '#F5F3FF';
    ctx.globalAlpha = 0.22;
    for (let y = 26; y < h - 26; y += 44) {
      ctx.fillRect(14, y, 22, 16);
      ctx.fillRect(w - 36, y, 22, 16);
    }
    ctx.globalAlpha = 1;
  }

  cells.forEach(c => {
    const shot = photo(c.photo);
    if (shot) { drawPhotoInCell(ctx, shot, c.x, c.y, c.w, c.h); return; }
    ctx.globalAlpha = 0.45;
    ctx.fillStyle = tpl.accent;
    ctx.fillRect(c.x, c.y, c.w, c.h);
    ctx.globalAlpha = 1;
  });

  // `complete` is also true for images that failed to load; drawing those throws.
  if (tpl.overlayImg && tpl.overlayImg.complete && tpl.overlayImg.naturalWidth > 0) {
    try { ctx.drawImage(tpl.overlayImg, 0, 0, w, h); }
    catch (err) { console.warn('Overlay skipped:', err); }
  }

  ctx.save();
  ctx.translate(w / 2, h - footer / 2);
  if (tpl.layout === 'grid') ctx.scale(1.25, 1.25);
  ctx.textAlign = 'center';
  ctx.fillStyle = tpl.ink;
  drawSpaced(ctx, 'KIJU', 0, -12, '900 46px Rubik, sans-serif', 8);
  ctx.fillStyle = tpl.accent || tpl.ink;
  drawSpaced(ctx, 'PHOTOBOOTH', 0, 14, '700 17px Rubik, sans-serif', 5);
  ctx.fillStyle = tpl.ink;
  ctx.globalAlpha = 0.75;
  drawSpaced(ctx, stripDate(), 0, 42, '500 19px Rubik, sans-serif', 0.5);
  ctx.restore();
}

function composeStrip(shots, tpl) {
  if (tpl.layout === 'picture') return StripTemplates.compose(shots, tpl);
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');
  ({ w: c.width, h: c.height } = paperOf(tpl));
  if (tpl === KEYCHAIN) paintKeychain(ctx, shots[0]);
  else paintDrawn(ctx, tpl, shots.length, i => shots[i]);
  return c;
}

function buildGifInWorker(shots) {
  return new Promise((resolve, reject) => {
    // GIF frames take the photos' own shape (longest side 480px), so nothing is stretched.
    const ga = shots[0] ? shots[0].width / shots[0].height : 4 / 3;
    const gifW = ga >= 1 ? 480 : Math.round(480 * ga);
    const gifH = ga >= 1 ? Math.round(480 / ga) : 480;
    let worker = null;
    let settled = false;
    const finish = (fn, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (worker) worker.terminate();
      fn(val);
    };
    const timer = setTimeout(() => finish(reject, new Error('GIF encoding timed out')), GIF_TIMEOUT_MS);

    try {
      const tmp = document.createElement('canvas');
      tmp.width = gifW; tmp.height = gifH;
      const tCtx = tmp.getContext('2d', { willReadFrequently: true });
      if (!tCtx) throw new Error('Canvas unavailable for GIF');

      const frameBuffers = shots.map(s => {
        tCtx.clearRect(0, 0, gifW, gifH);
        drawPhotoInCell(tCtx, s, 0, 0, gifW, gifH);
        return tCtx.getImageData(0, 0, gifW, gifH).data.buffer;
      });

      worker = new Worker('/gif-worker.js');
      worker.onmessage = (e) => {
        const d = e.data || {};
        if (d.ok && d.buffer) finish(resolve, new Blob([d.buffer], { type: 'image/gif' }));
        else finish(reject, new Error(d.error || 'GIF encoder failed'));
      };
      // Fires if the worker script is missing (404) or crashes — previously this left the promise pending forever.
      worker.onerror = (e) => { if (e && e.preventDefault) e.preventDefault(); finish(reject, new Error((e && e.message) || 'GIF worker failed to load')); };
      worker.onmessageerror = () => finish(reject, new Error('GIF worker message could not be read'));
      worker.postMessage({ frames: frameBuffers, width: gifW, height: gifH, delayCs: 50 }, frameBuffers);
    } catch (err) {
      finish(reject, err);
    }
  });
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    if (!blob || !blob.size) { reject(new Error('Empty GIF')); return; }
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || new Error('Could not read GIF data'));
    reader.readAsDataURL(blob);
  });
}

function resetSession() {
  if (fsmState === 'SHOT_DECISION') {
    resolveShotDecision('cancel');
    return;
  }
  if (fsmState === 'SPLASH' || fsmState === 'COUNTDOWN' || fsmState === 'PROCESSING') return;
  if (restyleSaveTimer) saveStripNow(); // a change made just before this still gets saved
  sessionToken++; // invalidate any in-flight save/develop work from the previous session
  capturedCanvases = [];
  setState('IDLE');
  updateSelectorsUI();
}

// The keys that change a setting. They work before a session and between its photos.
function settingKey(e) {
  if (e.code === 'ArrowRight') cycleFilter(1);
  else if (e.code === 'ArrowLeft') cycleFilter(-1);
  else if (e.code === 'ArrowDown') cycleTemplate(1);
  else if (e.code === 'ArrowUp') cycleTemplate(-1);
  else if (e.key === 'm' || e.key === 'M') toggleMirror();
}

window.addEventListener('keydown', (e) => {
  // Leave browser shortcuts alone: Ctrl+R must reload, not retake.
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (stickerKey(e)) { e.preventDefault(); return; }

  if (['Space', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Backspace'].includes(e.code)) {
    e.preventDefault();
  }

  // A key held down counts once, so holding Space cannot keep one photo after another.
  if (e.repeat && !e.code.startsWith('Arrow')) return;

  // Enter presses the button that has the focus, for example a sticker.
  if (e.code === 'Enter' && document.activeElement.tagName === 'BUTTON') return;

  if (fsmState === 'SHOT_DECISION') {
    if (e.code === 'Space' || e.code === 'Enter') {
      resolveShotDecision('keep');
    } else if (e.code === 'Backspace' || e.key === 'r' || e.key === 'R') {
      resolveShotDecision('retake');
    } else if (e.code === 'Escape') {
      resolveShotDecision('cancel');
    } else {
      settingKey(e);
    }
    return;
  }

  // Developing failed: Space/Enter = try again (if possible), R/Esc = start over
  if (fsmState === 'ERROR') {
    if (e.code === 'Space' || e.code === 'Enter') retryDevelop();
    else if (e.key === 'r' || e.key === 'R' || e.code === 'Escape') resetSession();
    return;
  }

  if (e.code === 'Space') { startSession(); return; }
  if (e.key === 'r' || e.key === 'R' || e.code === 'Escape') { resetSession(); return; }

  if (e.key === 't' || e.key === 'T') { toggleTheme(); return; }

  // Review screen: change the strip template of the finished strip
  if (fsmState === 'REVIEW') {
    if (e.code === 'ArrowDown' || e.code === 'ArrowRight') cycleTemplate(1);
    else if (e.code === 'ArrowUp' || e.code === 'ArrowLeft') cycleTemplate(-1);
    return;
  }
  if (fsmState === 'COUNTDOWN') { settingKey(e); return; }
  if (fsmState !== 'IDLE') return;

  if (/^[1-9]$/.test(e.key)) setShotCount(Number(e.key));
  else if (e.key === '+' || e.key === '=') setShotCount(shotCount + 1);
  else if (e.key === '-') setShotCount(shotCount - 1);
  else if (e.key === 'k' || e.key === 'K') setKeychain(!keychain);
  else if (e.key === 'c' || e.key === 'C') { toggleCameraSource(); }
  else settingKey(e);
});

buildLamps();
buildTray();
applyTheme(currentTheme());
updateSelectorsUI();
syncActions();
stripFonts.then(drawTemplatePreview);
loadCustomOverlays().then(loadPictureTemplates);
connectPhoneWS();
requestAnimationFrame(renderLoop);
