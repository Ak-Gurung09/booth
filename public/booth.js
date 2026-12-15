// Kiju PhotoBooth — Core Engine v2.1 (Cinematic Manual Per-Shot Retake/Continue + 18 Filters + 8 Strip Templates)
const hiddenVideo = document.getElementById('hiddenVideo');
const previewCanvas = document.getElementById('previewCanvas');
const pCtx = previewCanvas.getContext('2d', { willReadFrequently: true });

const appShell = document.getElementById('appShell');
const splashScreen = document.getElementById('splashScreen');
const stageEl = document.getElementById('stageEl');
const filterBox = document.getElementById('filterBox');
const templateBox = document.getElementById('templateBox');

const emptyState = document.getElementById('emptyState');
const camPill = document.getElementById('camPill');
const camStatus = document.getElementById('camStatus');
const sourceBtn = document.getElementById('sourceBtn');

const shotDecisionOverlay = document.getElementById('shotDecisionOverlay');
const decisionImg = document.getElementById('decisionImg');
const decisionTag = document.getElementById('decisionTag');
const keepShotLabel = document.getElementById('keepShotLabel');

const countdownOverlay = document.getElementById('countdownOverlay');
const countdownNum = document.getElementById('countdownNum');
const countdownSub = document.getElementById('countdownSub');
const flashOverlay = document.getElementById('flashOverlay');
const reviewOverlay = document.getElementById('reviewOverlay');
const stripPreview = document.getElementById('stripPreview');
const gifPreview = document.getElementById('gifPreview');
const saveStatus = document.getElementById('saveStatus');
const shotThumbs = document.getElementById('shotThumbs');
const progressLabel = document.getElementById('progressLabel');
const startBtn = document.getElementById('startBtn');
const gifStatus = document.getElementById('gifStatus');
const emptyHint = document.getElementById('emptyHint');
const processErrorOverlay = document.getElementById('processErrorOverlay');
const processErrorMsg = document.getElementById('processErrorMsg');
const processRetryBtn = document.getElementById('processRetryBtn');

// ---- Timing / connection configuration ----
const SHUTTER_INTERVAL_MS = 5000;      // gap before every shutter click (first shot, next shot, retake)
const COUNTDOWN_TICK_MS = 1000;        // one visible countdown number per second
const PROCESSING_TIMEOUT_MS = 30000;   // hard cap for "DEVELOPING STRIP & GIF"
const GIF_TIMEOUT_MS = 20000;          // GIF encoder cap (strip is still shown if the GIF fails)
const SAVE_TIMEOUT_MS = 15000;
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

// 18 Live Webcam Toy-Style Filters
const FILTERS = [
  { name: 'Normal', css: 'none' },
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
  { id: 'classic-white', name: 'Classic White Strip', bg: '#F5F3FF', ink: '#140E28', accent: '#6C3CE9', layout: 'vertical' },
  { id: 'obsidian-violet', name: 'Obsidian Violet', bg: '#0D0A1A', ink: '#F5F3FF', accent: '#9B6BFF', layout: 'vertical' },
  { id: 'film-roll', name: '35mm Film Roll', bg: '#111114', ink: '#F5F3FF', accent: '#F59E0B', layout: 'film' },
  { id: 'polaroid-cream', name: 'Polaroid Cream', bg: '#F7F2E8', ink: '#231F20', accent: '#9B6BFF', layout: 'vertical' },
  { id: 'lavender-editorial', name: 'Lavender Editorial', bg: '#EDE9FE', ink: '#1E1B4B', accent: '#6C3CE9', layout: 'vertical' },
  { id: 'electric-plum', name: 'Electric Plum', bg: '#1A0E36', ink: '#FFFFFF', accent: '#C4B5FD', layout: 'vertical' },
  { id: 'rose-blush', name: 'Soft Blush Frame', bg: '#FDF2F8', ink: '#3B0764', accent: '#DB2777', layout: 'vertical' },
  { id: 'grid-cut', name: '2x2 Grid Cut', bg: '#F5F3FF', ink: '#140E28', accent: '#6C3CE9', layout: 'grid' }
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

function flashKeyboardGlow(el) {
  if (!el) return;
  el.style.setProperty('--mx', '50%');
  el.style.setProperty('--my', '50%');
  el.classList.add('keyboard-glow');
  clearTimeout(el._glowTimer);
  el._glowTimer = setTimeout(() => el.classList.remove('keyboard-glow'), 420);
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
        bg: '#0D0A1A',
        ink: '#F5F3FF',
        accent: '#9B6BFF',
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

// A template fits a session when it is a drawn layout (any count) or has exactly that many slots.
function templateFits(tpl, n) {
  return tpl.layout !== 'picture' || tpl.slotCount === n;
}

function updateSelectorsUI() {
  document.getElementById('filterName').textContent = FILTERS[filterIndex].name;
  document.getElementById('filterIdx').textContent = `${filterIndex + 1} / ${FILTERS.length}`;
  document.getElementById('templateName').textContent = TEMPLATES[templateIndex].name;
  document.getElementById('templateIdx').textContent = `${templateIndex + 1} / ${TEMPLATES.length}`;
  const reviewName = document.getElementById('reviewTemplateName');
  if (reviewName) reviewName.textContent = `${TEMPLATES[templateIndex].name}  ·  ${templateIndex + 1} / ${TEMPLATES.length}`;
  drawTemplatePreview();

  document.querySelectorAll('.seg-btn').forEach(btn => {
    btn.classList.toggle('active', Number(btn.dataset.shots) === shotCount);
  });
  renderThumbSlots();
}

function cycleFilter(dir) {
  if (fsmState !== 'IDLE') return;
  filterIndex = (filterIndex + dir + FILTERS.length) % FILTERS.length;
  updateSelectorsUI();
  flashKeyboardGlow(filterBox);
}

// Template can be picked before a session (IDLE) and changed afterwards on the review screen.
function cycleTemplate(dir) {
  if (fsmState !== 'IDLE' && fsmState !== 'REVIEW') return;
  const len = TEMPLATES.length;
  let next = templateIndex;
  for (let step = 0; step < len; step++) {
    next = (next + dir + len) % len;
    // After the shoot the photo count is fixed, so skip picture templates with a different slot count.
    if (fsmState !== 'REVIEW' || templateFits(TEMPLATES[next], capturedCanvases.length)) break;
  }
  templateIndex = next;
  const tpl = TEMPLATES[templateIndex];
  if (fsmState === 'IDLE' && tpl.layout === 'picture') shotCount = tpl.slotCount;
  updateSelectorsUI();
  flashKeyboardGlow(templateBox);
  if (fsmState === 'REVIEW') restyleStrip();
}

// Re-compose the finished strip with the newly chosen template and re-save it (same file name).
function restyleStrip() {
  if (fsmState !== 'REVIEW' || capturedCanvases.length === 0) return;
  let stripDataUrl;
  try {
    stripDataUrl = buildStrip(capturedCanvases, TEMPLATES[templateIndex]);
  } catch (err) {
    console.error('Restyle failed:', err);
    saveStatus.textContent = 'Could not apply this template';
    return;
  }
  stripPreview.src = stripDataUrl;
  saveStatus.textContent = 'Template changed — saving...';
  clearTimeout(restyleSaveTimer); // quick taps through templates only save the final pick
  const token = sessionToken;
  restyleSaveTimer = setTimeout(() => saveOutputs({ stripDataUrl, gifDataUrl: '' }, token), 600);
}

// Small sidebar mock-up of the chosen layout so the template choice is visible at a glance.
function drawTemplatePreview() {
  const cv = document.getElementById('templatePreview');
  if (!cv) return;
  const tpl = TEMPLATES[templateIndex];
  if (tpl.layout === 'picture') { drawPicturePreview(cv, tpl); return; }
  const n = shotCount;
  const grid = tpl.layout === 'grid';
  const rows = grid ? Math.ceil(n / 2) : n;
  const cellW = grid ? 30 : 44, cellH = cellW * 0.75, pad = 6, gap = 4, footer = 12;
  const w = grid ? pad * 2 + cellW * 2 + gap : pad * 2 + cellW;
  const h = pad * 2 + rows * cellH + (rows - 1) * gap + footer;
  const dpr = window.devicePixelRatio || 1;
  cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
  cv.style.width = w + 'px'; cv.style.height = h + 'px';
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = tpl.bg;
  ctx.fillRect(0, 0, w, h);
  if (tpl.layout === 'film') {
    ctx.fillStyle = 'rgba(245,243,255,0.3)';
    for (let y = 4; y < h - 4; y += 7) { ctx.fillRect(1.5, y, 3, 3); ctx.fillRect(w - 4.5, y, 3, 3); }
  }
  ctx.fillStyle = tpl.accent;
  for (let i = 0; i < n; i++) {
    const col = grid ? i % 2 : 0, row = grid ? Math.floor(i / 2) : i;
    const lonely = grid && n % 2 === 1 && i === n - 1;
    const x = lonely ? (w - cellW) / 2 : pad + col * (cellW + gap);
    ctx.globalAlpha = 0.55;
    ctx.fillRect(x, pad + row * (cellH + gap), cellW, cellH);
  }
  ctx.globalAlpha = 1;
  ctx.fillStyle = tpl.ink;
  ctx.fillRect(w / 2 - 8, h - footer / 2 - 1.5, 16, 3);
}

// Mini picture template: the design itself, with numbered tinted slots behind the cut-outs.
function drawPicturePreview(cv, tpl) {
  const maxW = 104, maxH = 150;
  const k = Math.min(maxW / tpl.width, maxH / tpl.height);
  const w = Math.round(tpl.width * k), h = Math.round(tpl.height * k);
  const dpr = window.devicePixelRatio || 1;
  cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
  cv.style.width = w + 'px'; cv.style.height = h + 'px';
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr * k, 0, 0, dpr * k, 0, 0);
  ctx.clearRect(0, 0, tpl.width, tpl.height);
  ctx.fillStyle = 'rgba(155,107,255,0.45)';
  tpl.slots.forEach(r => ctx.fillRect(r.x, r.y, r.w, r.h));
  ctx.drawImage(tpl.frame, 0, 0);
}

function renderThumbSlots() {
  progressLabel.textContent = `${capturedCanvases.length} / ${shotCount} Photos`;
  shotThumbs.innerHTML = '';
  for (let i = 0; i < shotCount; i++) {
    const div = document.createElement('div');
    div.className = 'thumb-slot' + (capturedCanvases[i] ? ' filled' : '');
    div.style.aspectRatio = String(shotAspect(i)); // same shape as the photo it will hold
    if (capturedCanvases[i]) {
      const img = document.createElement('img');
      img.src = capturedCanvases[i].toDataURL('image/jpeg', 0.72);
      div.appendChild(img);
    } else {
      div.textContent = i + 1;
    }
    shotThumbs.appendChild(div);
  }
}

function setShotCount(n) {
  if (fsmState !== 'IDLE') return;
  shotCount = n;
  // A picture template with a different number of slots can't hold this many photos.
  if (!templateFits(TEMPLATES[templateIndex], n)) templateIndex = 0;
  updateSelectorsUI();
}

function setCameraUI(live, text, hint) {
  cameraReady = live;
  camPill.classList.toggle('live', live);
  camStatus.textContent = text;
  emptyState.classList.toggle('hidden', live);
  if (emptyHint) emptyHint.textContent = live ? '' : (hint || '');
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

function renderLoop() {
  // Fallback stream watchdog: phone stopped sending frames (screen locked, cable pulled, tab hidden)
  if (sourceMode === 'phone' && usingFrameStream && cameraReady && performance.now() - lastFrameAt > FRAME_STALL_MS) {
    setCameraUI(false, 'Phone Paused', 'Keep the camera page open and the phone screen on.');
  }
  // The viewfinder has the exact shape of the next photo, so what guests see is what gets saved.
  const a = shotAspect(nextShotIndex());
  const vw = Math.round(LIVE_HEIGHT * a);
  if (previewCanvas.width !== vw || previewCanvas.height !== LIVE_HEIGHT) {
    previewCanvas.width = vw;
    previewCanvas.height = LIVE_HEIGHT;
  }
  if (cameraReady && isSourceReady()) {
    drawCroppedVideo(pCtx, activeSource(), previewCanvas.width, previewCanvas.height, mirror, FILTERS[filterIndex].css);
  }
  requestAnimationFrame(renderLoop);
}

// ---------------- Photo shape ----------------
const LIVE_HEIGHT = 720;
const SHOT_PIXELS = 1280 * 960; // every shot has about this many pixels, whatever its shape
const BUILTIN_ASPECT = 4 / 3;   // the drawn strips use 4:3 cells

// Width / height of photo `i` for the chosen template: the shape of its slot.
function shotAspect(i) {
  const tpl = TEMPLATES[templateIndex];
  if (tpl && tpl.layout === 'picture' && typeof StripTemplates !== 'undefined') {
    return StripTemplates.photoAspect(tpl, Math.min(i, tpl.slotCount - 1));
  }
  return BUILTIN_ASPECT;
}

// The photo the camera takes next (a retake replaces the same one).
function nextShotIndex() {
  return Math.min(capturedCanvases.length, Math.max(0, shotCount - 1));
}

// Draw a photo into a cell, filling it and cropping only what can't fit (never stretching).
function drawPhotoInCell(ctx, shot, x, y, w, h) {
  const scale = Math.max(w / shot.width, h / shot.height);
  const sw = w / scale, sh = h / scale;
  ctx.drawImage(shot, (shot.width - sw) / 2, (shot.height - sh) / 2, sw, sh, x, y, w, h);
}

// ---------------- Phone connection (WebSocket signaling + WebRTC, USB frame-stream fallback) ----------------
const CAMERA_URL = `http://localhost:${location.port || 80}/camera`;
const PHONE_HINT_WAITING = `Plug in the phone over USB and open ${CAMERA_URL} on it, or press C to use the laptop webcam.`;
// Plain-language guidance per USB link state (reported by the server's ADB manager).
const USB_HINTS = {
  'installing': ['Setting Up USB...', 'First run on this laptop: downloading the USB phone tool from Google (about 8 MB, one time only). Keep the internet on; this takes under a minute.'],
  'no-adb': ['USB Setup Needed', 'The USB phone tool could not be downloaded yet. Connect this laptop to the internet; it retries every minute. Press C to use the webcam meanwhile.'],
  'no-device': ['Waiting for Phone', 'No phone found on USB. Use a data cable (not charge-only), turn on USB debugging in Developer options, and set the phone\'s USB mode to "File transfer".'],
  'unauthorized': ['Allow on Phone', 'Unlock the phone and tap "Allow" on the USB debugging prompt (tick "Always allow").'],
  'offline': ['Reconnecting...', 'The phone\'s USB link is offline. Unplug and replug the cable.'],
  'error': ['Connection Failed', 'The USB link could not be set up. Replug the cable; it retries automatically.'],
  'ready': ['Waiting for Phone', `Phone found on USB. The camera page opens on the phone by itself; tap "Allow" for the camera. If it doesn't, open ${CAMERA_URL} on the phone.`]
};
let usbState = null;

// "Waiting" screen that reflects the real USB situation instead of a generic message.
function showPhoneWaiting() {
  const [label, hint] = USB_HINTS[usbState] || ['Waiting for Phone', PHONE_HINT_WAITING];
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
  setCameraUI(false, 'Phone Found — Connecting...', 'Connecting to the phone camera...');
  wsSend({ type: 'request-offer' });
  rtcTimer = setTimeout(() => {
    if (sourceMode === 'phone' && !cameraReady) startFrameFallback();
  }, RTC_CONNECT_TIMEOUT_MS);
}

function startFrameFallback() {
  teardownRtc();
  if (sourceMode !== 'phone') return;
  wsSend({ type: 'request-frames', fps: FRAME_STREAM_FPS });
  setCameraUI(false, 'Phone Found — Connecting...', 'Switching to the USB stream...');
  rtcTimer = setTimeout(() => {
    if (sourceMode === 'phone' && !cameraReady) {
      setCameraUI(false, 'Phone Camera Off', 'The phone is connected but sends no picture. Allow camera access on the phone and keep the camera page open.');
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
    setCameraUI(true, 'Phone USB Live');
  };
  peer.onicecandidate = (e) => {
    if (e.candidate) wsSend({ type: 'ice', candidate: e.candidate });
  };
  peer.onconnectionstatechange = () => {
    if (pc !== peer) return;
    if (peer.connectionState === 'failed') startFrameFallback();
    else if (peer.connectionState === 'disconnected') setCameraUI(false, 'Reconnecting...', 'The phone stream dropped. Reconnecting...');
    else if (peer.connectionState === 'connected' && isSourceReady()) setCameraUI(true, 'Phone USB Live');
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
    if (!cameraReady) setCameraUI(true, 'Phone USB Live');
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
  if (sourceMode === 'phone') setCameraUI(false, wsAttempts ? 'Reconnecting...' : 'Connecting...', PHONE_HINT_WAITING);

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
      setCameraUI(false, 'Opened Elsewhere', 'The booth is open in another tab or window. Close this one, or reload it to use it here.');
      return;
    }
    wsAttempts++;
    if (sourceMode === 'phone') {
      if (wsAttempts > 3) setCameraUI(false, 'Connection Failed', PHONE_HINT_SERVER + ' Retrying automatically...');
      else setCameraUI(false, 'Reconnecting...', 'Reconnecting to the booth server...');
    }
    const delay = Math.min(WS_RECONNECT_BASE_MS * 2 ** (wsAttempts - 1), WS_RECONNECT_MAX_MS);
    wsReconnectTimer = setTimeout(connectPhoneWS, delay);
  };
}

async function startLocalWebcam() {
  try {
    localStream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false
    });
    hiddenVideo.srcObject = localStream;
    await hiddenVideo.play();
    setCameraUI(true, 'PC Webcam Live');
  } catch {
    setCameraUI(false, 'Webcam Error', 'Allow camera access in the browser, or press C to go back to the phone.');
  }
}

async function toggleCameraSource() {
  if (fsmState !== 'IDLE') return;
  if (localStream) { localStream.getTracks().forEach(t => t.stop()); localStream = null; }
  teardownPhoneMedia();

  sourceMode = sourceMode === 'phone' ? 'webcam' : 'phone';
  sourceBtn.querySelector('span').textContent = sourceMode === 'phone' ? 'Source: Phone USB (C)' : 'Source: PC Webcam (C)';
  setCameraUI(false, 'Switching...');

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

function showCountdownTick(text, sub) {
  countdownSub.textContent = sub;
  countdownNum.textContent = text;
  countdownNum.style.animation = 'none';
  void countdownNum.offsetWidth;
  countdownNum.style.animation = 'countPop 0.85s cubic-bezier(0.22, 1, 0.36, 1)';
  countdownOverlay.classList.add('active');
}

function triggerStageFlythrough() {
  stageEl.classList.remove('shot-flythrough');
  void stageEl.offsetWidth;
  stageEl.classList.add('shot-flythrough');
  if (window.KijuFluid) window.KijuFluid.pulse(1.35, true);
}

// Cinematic Per-Shot Decision (Manual: waits indefinitely for 'keep' or 'retake')
function waitForShotDecision(dataUrl, shotNum, total) {
  return new Promise((resolve) => {
    fsmState = 'SHOT_DECISION';
    decisionImg.src = dataUrl;
    decisionTag.textContent = `SHOT ${shotNum} OF ${total}`;
    keepShotLabel.textContent = shotNum === total ? 'Keep & Finish Strip' : 'Keep & Continue';

    shotDecisionOverlay.classList.remove('exit-keep', 'exit-retake');
    void shotDecisionOverlay.offsetWidth;
    shotDecisionOverlay.classList.add('active');
    pendingDecisionResolver = resolve;
  });
}

async function resolveShotDecision(action) {
  if (fsmState !== 'SHOT_DECISION' || !pendingDecisionResolver) return;
  const resolve = pendingDecisionResolver;
  pendingDecisionResolver = null;

  if (action === 'keep') {
    playBeep(780, 0.08);
    shotDecisionOverlay.classList.add('exit-keep');
    if (window.KijuFluid) window.KijuFluid.pulse(1.3, true);
  } else if (action === 'retake') {
    playBeep(360, 0.1);
    shotDecisionOverlay.classList.add('exit-retake');
    if (window.KijuFluid) window.KijuFluid.pulse(0.9, false);
  }

  await sleep(360);
  shotDecisionOverlay.classList.remove('active', 'exit-keep', 'exit-retake');
  resolve(action);
}

function assertSession(token) {
  if (token !== sessionToken) throw new SessionAborted();
}

// Drift-free countdown: the shutter fires exactly durationMs after the countdown starts,
// with one visible number per COUNTDOWN_TICK_MS (5, 4, 3, 2, 1 for 5000 ms).
async function runCountdown(durationMs, label, token) {
  fsmState = 'COUNTDOWN';
  const start = performance.now();
  const ticks = Math.ceil(durationMs / COUNTDOWN_TICK_MS);
  for (let n = ticks; n >= 1; n--) {
    assertSession(token);
    showCountdownTick(n, label);
    playBeep(520, 0.08);
    const target = Math.min(start + (ticks - n + 1) * COUNTDOWN_TICK_MS, start + durationMs);
    await sleep(Math.max(0, target - performance.now()));
  }
  assertSession(token);
  countdownOverlay.classList.remove('active');
}

// If the camera drops mid-session, wait briefly for it to come back instead of shooting a blank frame.
async function waitForCamera(token) {
  if (cameraReady && isSourceReady()) return;
  showCountdownTick('…', 'CAMERA RECONNECTING');
  const deadline = performance.now() + CAMERA_RECOVERY_TIMEOUT_MS;
  while (!(cameraReady && isSourceReady())) {
    assertSession(token);
    if (performance.now() > deadline) {
      throw new Error('The camera disconnected during the session. Reconnect the phone (or press C for the webcam) and start again.');
    }
    await sleep(250);
  }
  countdownOverlay.classList.remove('active');
}

function captureShot(index) {
  if (!isSourceReady()) throw new Error('The camera has no picture right now.');
  const a = shotAspect(index);
  const shot = document.createElement('canvas');
  shot.width = Math.round(Math.sqrt(SHOT_PIXELS * a));
  shot.height = Math.round(shot.width / a);
  const sCtx = shot.getContext('2d');
  if (!sCtx) throw new Error('Could not prepare the photo canvas.');
  drawCroppedVideo(sCtx, activeSource(), shot.width, shot.height, mirror, FILTERS[filterIndex].css);
  const previewUrl = shot.toDataURL('image/jpeg', 0.88);
  if (!previewUrl.startsWith('data:image/')) throw new Error('Could not read the camera frame.');
  return { shot, previewUrl };
}

// Capture Flow:
// Space -> Aesthetic Splash -> 3D Flythrough -> 5s Live Preview ->
// Shutter Click -> Cinematic Decision Screen (Waits for Keep or Retake) ->
// If Retake: 5s Countdown & Reshoot same slot | If Keep: 5s Countdown for Next Shot -> Develop -> 3D Review
async function startSession() {
  if (fsmState === 'REVIEW') { resetSession(); return; }
  if (fsmState !== 'IDLE' || !cameraReady) return;

  fsmState = 'SPLASH'; // set synchronously: repeated Space/clicks are ignored from here on
  const token = ++sessionToken;
  currentSessionId = '';
  startBtn.disabled = true;
  capturedCanvases = [];
  renderThumbSlots();

  try {
    await runCaptureSequence(token);
    if (fsmState === 'IDLE') return; // cancelled from the decision screen
    await developOutputs(token);
  } catch (err) {
    if (err instanceof SessionAborted) return;
    console.error('Session failed:', err);
    showProcessError(err.message || 'Something went wrong.', false);
  } finally {
    if (fsmState === 'IDLE' || fsmState === 'REVIEW') startBtn.disabled = false;
  }
}

async function runCaptureSequence(token) {

  // 1. Aesthetic Splash Screen
  if (window.KijuFluid) window.KijuFluid.pulse(1.6, true);
  appShell.classList.add('fly-out');
  await sleep(220);
  splashScreen.classList.add('visible');
  playBeep(440, 0.12);
  await sleep(1500);

  // 2. 3D Page Flythrough into Live Viewfinder
  splashScreen.classList.add('fly-through');
  if (window.KijuFluid) window.KijuFluid.pulse(1.8, true);

  appShell.classList.remove('fly-out');
  appShell.classList.add('fly-in-start');
  void appShell.offsetWidth;
  appShell.classList.remove('fly-in-start');

  await sleep(620);
  splashScreen.classList.remove('visible', 'fly-through');
  assertSession(token);

  // 3. Initial Live Preview Countdown (SHUTTER_INTERVAL_MS before the first shutter)
  await runCountdown(SHUTTER_INTERVAL_MS, 'LIVE PREVIEW — STRIKE A POSE', token);

  // 4. Per-Shot Capture Loop with Manual Cinematic Retake / Keep Decision
  let i = 0;
  while (i < shotCount) {
    // Camera dropped during the countdown? Wait for it, then give the full interval again.
    if (!(cameraReady && isSourceReady())) {
      await waitForCamera(token);
      await runCountdown(SHUTTER_INTERVAL_MS, `GET READY — SHOT ${i + 1} OF ${shotCount}`, token);
    }

    // Shutter Flash + Capture
    const { shot, previewUrl } = captureShot(i);
    playBeep(1020, 0.11);
    flashOverlay.classList.add('flash');
    setTimeout(() => flashOverlay.classList.remove('flash'), 75);
    if (window.KijuFluid) window.KijuFluid.pulse(1.35, true);

    // Pause on Cinematic Decision Screen until user explicitly clicks/presses Keep or Retake
    const decision = await waitForShotDecision(previewUrl, i + 1, shotCount);
    assertSession(token);

    if (decision === 'cancel') {
      fsmState = 'IDLE';
      capturedCanvases = [];
      startBtn.disabled = false;
      renderThumbSlots();
      return;
    }

    if (decision === 'retake') {
      triggerStageFlythrough();
      await runCountdown(SHUTTER_INTERVAL_MS, `RETAKE — SHOT ${i + 1} OF ${shotCount}`, token);
      continue; // Reshoot exact same slot
    }

    // Decision === 'keep'
    capturedCanvases.push(shot);
    renderThumbSlots();
    i++;

    if (i < shotCount) {
      triggerStageFlythrough();
      await runCountdown(SHUTTER_INTERVAL_MS, `GET READY — SHOT ${i + 1} OF ${shotCount}`, token);
    }
  }
}

// 5. Processing & Review — always leaves the DEVELOPING screen (review or error/retry).
async function developOutputs(token) {
  fsmState = 'PROCESSING';
  startBtn.disabled = true;
  if (!currentSessionId) currentSessionId = `kiju_${Date.now()}`;
  hideProcessError();
  showCountdownTick('...', 'DEVELOPING STRIP & GIF');

  try {
    const shots = capturedCanvases.slice();
    if (shots.length !== shotCount || shots.some(s => !s || !s.width || !s.height)) {
      throw new Error('Some photos are missing. Please start a new session.');
    }

    // Everything from here on is covered by the timeout safeguard.
    const result = await withTimeout(
      nextPaint().then(() => generateOutputs(shots, TEMPLATES[templateIndex], token)),
      PROCESSING_TIMEOUT_MS,
      'Developing took too long. Your photos are still here, so you can try again.'
    );
    assertSession(token);
    showReview(result);
    saveOutputs(result, token); // runs in the background; reports into saveStatus
  } catch (err) {
    if (err instanceof SessionAborted || token !== sessionToken) return;
    console.error('Developing failed:', err);
    showProcessError(err.message || 'Developing failed.', capturedCanvases.length === shotCount);
  }
}

async function generateOutputs(shots, tpl, token) {
  let stripDataUrl;
  try {
    stripDataUrl = buildStrip(shots, tpl);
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
  return { stripDataUrl, gifDataUrl };
}

function showReview({ stripDataUrl, gifDataUrl }) {
  countdownOverlay.classList.remove('active');
  hideProcessError();
  stripPreview.src = stripDataUrl;
  if (gifDataUrl) {
    gifPreview.src = gifDataUrl;
    gifPreview.style.display = '';
    gifStatus.textContent = 'Animated GIF';
  } else {
    gifPreview.removeAttribute('src');
    gifPreview.style.display = 'none';
    gifStatus.textContent = 'GIF unavailable — strip saved';
  }
  if (window.KijuFluid) window.KijuFluid.pulse(1.5, true);
  reviewOverlay.classList.add('active');
  fsmState = 'REVIEW';
  startBtn.disabled = false;
  startBtn.querySelector('span').textContent = 'New Session (Space)';
}

async function saveOutputs({ stripDataUrl, gifDataUrl }, token) {
  saveStatus.textContent = 'Saving to PC...';
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), SAVE_TIMEOUT_MS);
  try {
    const res = await fetch('/api/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: ctrl.signal,
      body: JSON.stringify({
        sessionId: currentSessionId || `kiju_${Date.now()}`,
        stripDataUrl,
        gifBase64: gifDataUrl || ''
      })
    });
    const data = await res.json().catch(() => ({}));
    if (token !== sessionToken) return;
    saveStatus.textContent = res.ok && data.ok && data.saved && data.saved.strip ? `Saved: ${data.saved.strip}` : 'Save failed';
  } catch (err) {
    if (token !== sessionToken) return;
    saveStatus.textContent = err.name === 'AbortError' ? 'Save timed out' : 'Offline save error';
  } finally {
    clearTimeout(timer);
  }
}

function showProcessError(message, canRetry) {
  fsmState = 'ERROR';
  countdownOverlay.classList.remove('active');
  shotDecisionOverlay.classList.remove('active', 'exit-keep', 'exit-retake');
  splashScreen.classList.remove('visible', 'fly-through');
  appShell.classList.remove('fly-out');
  processErrorMsg.textContent = message;
  processRetryBtn.style.display = canRetry ? '' : 'none';
  processErrorOverlay.dataset.retry = canRetry ? '1' : '0';
  processErrorOverlay.classList.add('active');
  startBtn.disabled = true;
}

function hideProcessError() {
  processErrorOverlay.classList.remove('active');
}

function retryDevelop() {
  if (fsmState !== 'ERROR' || processErrorOverlay.dataset.retry !== '1') return;
  developOutputs(sessionToken);
}

// Strip Compositor
function buildStrip(shots, tpl) {
  if (tpl.layout === 'picture') {
    if (shots.length !== tpl.slotCount) throw new Error(`This template needs ${tpl.slotCount} photos`);
    const url = StripTemplates.compose(shots, tpl).toDataURL('image/png');
    if (!url.startsWith('data:image/png')) throw new Error('Strip image could not be encoded');
    return url;
  }
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');
  const pad = tpl.layout === 'film' ? 56 : 36;
  const gap = 24;
  const footerH = 128;

  if (tpl.layout === 'grid') {
    // 2-column grid for any photo count; an odd last photo is centred on its row.
    const cellW = 540, cellH = 405;
    const rows = Math.ceil(shots.length / 2);
    c.width = pad * 2 + cellW * 2 + gap;
    c.height = pad * 2 + cellH * rows + gap * (rows - 1) + footerH;
    ctx.fillStyle = tpl.bg;
    ctx.fillRect(0, 0, c.width, c.height);

    shots.forEach((s, i) => {
      const col = i % 2, row = Math.floor(i / 2);
      const lonely = shots.length % 2 === 1 && i === shots.length - 1;
      const x = lonely ? (c.width - cellW) / 2 : pad + col * (cellW + gap);
      drawPhotoInCell(ctx, s, x, pad + row * (cellH + gap), cellW, cellH);
    });
  } else {
    const cellW = 640, cellH = 480;
    c.width = cellW + pad * 2;
    c.height = pad * 2 + shots.length * cellH + (shots.length - 1) * gap + footerH;
    ctx.fillStyle = tpl.bg;
    ctx.fillRect(0, 0, c.width, c.height);

    if (tpl.layout === 'film') {
      ctx.fillStyle = '#F5F3FF';
      ctx.globalAlpha = 0.22;
      for (let y = 26; y < c.height - 26; y += 44) {
        ctx.fillRect(14, y, 22, 16);
        ctx.fillRect(c.width - 36, y, 22, 16);
      }
      ctx.globalAlpha = 1;
    }

    shots.forEach((s, i) => {
      drawPhotoInCell(ctx, s, pad, pad + i * (cellH + gap), cellW, cellH);
    });
  }

  // `complete` is also true for images that failed to load; drawing those throws.
  if (tpl.overlayImg && tpl.overlayImg.complete && tpl.overlayImg.naturalWidth > 0) {
    try { ctx.drawImage(tpl.overlayImg, 0, 0, c.width, c.height); }
    catch (err) { console.warn('Overlay skipped:', err); }
  }

  const footerCenterY = c.height - footerH / 2;
  ctx.textAlign = 'center';
  ctx.fillStyle = tpl.ink;
  ctx.font = '900 32px "Plus Jakarta Sans", "Segoe UI", sans-serif';
  ctx.fillText('K I J U', c.width / 2, footerCenterY - 8);

  ctx.fillStyle = tpl.accent || tpl.ink;
  ctx.font = '700 13px "JetBrains Mono", Consolas, monospace';
  ctx.fillText('P H O T O B O O T H', c.width / 2, footerCenterY + 18);

  ctx.fillStyle = tpl.ink;
  ctx.globalAlpha = 0.5;
  ctx.font = '500 11px "JetBrains Mono", Consolas, monospace';
  ctx.fillText(new Date().toLocaleDateString(), c.width / 2, footerCenterY + 40);
  ctx.globalAlpha = 1;

  const url = c.toDataURL('image/png');
  if (!url.startsWith('data:image/png')) throw new Error('Strip image could not be encoded');
  return url;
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
  sessionToken++; // invalidate any in-flight save/develop work from the previous session
  fsmState = 'IDLE';
  capturedCanvases = [];
  hideProcessError();
  countdownOverlay.classList.remove('active');
  reviewOverlay.classList.remove('active');
  startBtn.disabled = false;
  startBtn.querySelector('span').textContent = 'Start Photo Session (Space)';
  if (window.KijuFluid) window.KijuFluid.pulse(1.0, false);
  renderThumbSlots();
}

window.addEventListener('keydown', (e) => {
  if (['Space', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Backspace'].includes(e.code)) {
    e.preventDefault();
  }

  // Manual Cinematic Shot Decision controls
  if (fsmState === 'SHOT_DECISION') {
    if (e.code === 'Space' || e.code === 'Enter') {
      resolveShotDecision('keep');
    } else if (e.code === 'Backspace' || e.key === 'r' || e.key === 'R') {
      resolveShotDecision('retake');
    } else if (e.code === 'Escape') {
      resolveShotDecision('cancel');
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

  // Review screen: change the strip template of the finished strip
  if (fsmState === 'REVIEW') {
    if (e.code === 'ArrowDown' || e.code === 'ArrowRight') cycleTemplate(1);
    else if (e.code === 'ArrowUp' || e.code === 'ArrowLeft') cycleTemplate(-1);
    return;
  }
  if (fsmState !== 'IDLE') return;

  if (e.key === '3') setShotCount(3);
  else if (e.key === '4') setShotCount(4);
  else if (e.key === '5') setShotCount(5);
  else if (e.code === 'ArrowRight') cycleFilter(1);
  else if (e.code === 'ArrowLeft') cycleFilter(-1);
  else if (e.code === 'ArrowDown') cycleTemplate(1);
  else if (e.code === 'ArrowUp') cycleTemplate(-1);
  else if (e.key === 'm' || e.key === 'M') { mirror = !mirror; }
  else if (e.key === 'c' || e.key === 'C') { toggleCameraSource(); }
});

updateSelectorsUI();
loadCustomOverlays().then(loadPictureTemplates);
connectPhoneWS();
requestAnimationFrame(renderLoop);
