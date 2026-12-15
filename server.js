const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const fs = require('fs');
const path = require('path');
const { AdbManager } = require('./adb-manager');
const { setupAdb } = require('./setup-adb');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server, path: '/ws' });

const PORT = Number(process.env.PORT) || 3000; // default 3000 (matches adb reverse in the launcher)
const PUBLIC_DIR = path.join(__dirname, 'public');
const OUTPUT_DIR = path.join(__dirname, 'output');
const OVERLAYS_DIR = path.join(PUBLIC_DIR, 'overlays');

fs.mkdirSync(OUTPUT_DIR, { recursive: true });
fs.mkdirSync(OVERLAYS_DIR, { recursive: true });

app.use(express.json({ limit: '50mb' }));
app.use(express.static(PUBLIC_DIR));

app.get('/', (req, res) => res.redirect('/booth'));
app.get('/booth', (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'booth.html')));
app.get('/camera', (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'camera.html')));

// Picture strip templates: full strip designs whose empty photo slots are detected in the browser.
const TEMPLATES_DIR = path.join(PUBLIC_DIR, 'templates');
app.get('/api/templates', (req, res) => {
  try {
    // Optional per-design settings (name, slot seed points, ...), keyed by file name.
    let config = {};
    try { config = JSON.parse(fs.readFileSync(path.join(TEMPLATES_DIR, 'templates.json'), 'utf8')); }
    catch (err) { if (err.code !== 'ENOENT') console.warn('templates.json ignored:', err.message); }
    const files = fs.readdirSync(TEMPLATES_DIR)
      .filter(f => /\.(jpe?g|png|webp)$/i.test(f))
      .filter(f => !(config[f] && config[f].hidden))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    res.json(files.map(f => ({ file: f, url: '/templates/' + encodeURIComponent(f), config: config[f] || {} })));
  } catch {
    res.json([]);
  }
});

app.get('/api/overlays', (req, res) => {
  try {
    const files = fs.readdirSync(OVERLAYS_DIR).filter(f => f.toLowerCase().endsWith('.png'));
    const list = files.map(f => ({
      id: 'overlay-' + f.replace(/\.png$/i, ''),
      name: f.replace(/\.png$/i, '').replace(/[-_]+/g, ' '),
      url: '/overlays/' + encodeURIComponent(f)
    }));
    res.json(list);
  } catch {
    res.json([]);
  }
});

app.get('/api/usb-status', (req, res) => res.json(adb.status));

app.post('/api/save', (req, res) => {
  try {
    const { sessionId, stripDataUrl, gifBase64 } = req.body || {};
    const safeId = (sessionId || `kiju_${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, '');
    const saved = {};

    if (stripDataUrl && stripDataUrl.includes(',')) {
      const stripName = `${safeId}_strip.png`;
      fs.writeFileSync(path.join(OUTPUT_DIR, stripName), Buffer.from(stripDataUrl.split(',')[1], 'base64'));
      saved.strip = stripName;
    }
    if (gifBase64 && gifBase64.includes(',')) {
      const gifName = `${safeId}.gif`;
      fs.writeFileSync(path.join(OUTPUT_DIR, gifName), Buffer.from(gifBase64.split(',')[1], 'base64'));
      saved.gif = gifName;
    }

    res.json({ ok: true, saved });
  } catch (err) {
    console.error('Save error:', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

let boothClient = null;
let cameraClient = null;

function sendSafe(ws, obj) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(obj));
  }
}

// Close code 4001 = "replaced by a newer tab": the old page pauses instead of reconnecting,
// so two open camera (or booth) tabs never keep kicking each other off.
const CLOSE_REPLACED = 4001;
function replaceClient(ws) {
  try { ws.close(CLOSE_REPLACED, 'replaced'); } catch {}
  setTimeout(() => { try { ws.terminate(); } catch {} }, 2000);
}

function isOpen(ws) {
  return ws && ws.readyState === WebSocket.OPEN;
}

// Heartbeat: drop half-open sockets (e.g. phone screen locked / USB unplugged)
// so the other side gets a timely camera-offline / booth-online signal.
const HEARTBEAT_MS = 10000;
const heartbeat = setInterval(() => {
  wss.clients.forEach((ws) => {
    if (ws.isAlive === false) return ws.terminate();
    ws.isAlive = false;
    try { ws.ping(); } catch {}
  });
}, HEARTBEAT_MS);
wss.on('close', () => clearInterval(heartbeat));

wss.on('connection', (ws) => {
  ws.role = null;
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('error', (err) => console.warn('WebSocket error:', err.message));

  ws.on('message', (raw, isBinary) => {
    // Binary = JPEG video frame from the phone (USB fallback stream). Relay as-is.
    if (isBinary) {
      if (ws === cameraClient && isOpen(boothClient)) boothClient.send(raw, { binary: true });
      return;
    }

    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }

    if (msg.type === 'register') {
      ws.role = msg.role;
      if (msg.role === 'booth') {
        if (boothClient && boothClient !== ws) replaceClient(boothClient);
        boothClient = ws;
        sendSafe(boothClient, { type: 'usb-status', ...adb.status });
        if (isOpen(cameraClient)) {
          sendSafe(boothClient, { type: 'camera-online' });
          sendSafe(cameraClient, { type: 'booth-online' });
        }
      } else if (msg.role === 'camera') {
        // Only one phone at a time: the newest one wins (handles phone page refresh).
        if (cameraClient && cameraClient !== ws) replaceClient(cameraClient);
        cameraClient = ws;
        sendSafe(boothClient, { type: 'camera-online' });
        if (isOpen(boothClient)) sendSafe(cameraClient, { type: 'booth-online' });
      }
      return;
    }

    if (ws === boothClient) sendSafe(cameraClient, msg);
    else if (ws === cameraClient) sendSafe(boothClient, msg);
  });

  ws.on('close', () => {
    if (ws === cameraClient) {
      cameraClient = null;
      sendSafe(boothClient, { type: 'camera-offline' });
    } else if (ws === boothClient) {
      boothClient = null;
      sendSafe(cameraClient, { type: 'booth-offline' });
    }
  });
});

// USB phone link: keeps `adb reverse` alive and tells the booth what is going on.
const adb = new AdbManager({
  port: PORT,
  projectDir: __dirname,
  shouldOpenCamera: () => !isOpen(cameraClient),
  installer: () => setupAdb({ projectDir: __dirname })   // first run on a new laptop: fetch adb automatically
});
const USB_LOG = {
  'installing': 'Setting up the USB phone tool (one-time download, about 8 MB)...',
  'no-adb': 'ADB is not available yet. It is downloaded automatically when the laptop is online. Webcam still works (press C).',
  'no-device': 'Waiting for a phone on USB (data cable + USB debugging on).',
  'unauthorized': 'Phone found - tap "Allow USB debugging" on the phone.',
  'offline': 'Phone USB link offline - replug the cable.',
  'ready': 'Phone USB tunnel active.',
  'error': 'USB tunnel problem - retrying...'
};
adb.on('status', (st) => {
  console.log(`  [USB] ${USB_LOG[st.state] || st.state}${st.state === 'error' && st.message ? ' (' + st.message + ')' : ''}`);
  sendSafe(boothClient, { type: 'usb-status', ...st });
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`\n  Port ${PORT} is already in use. Close the other booth window and try again.\n`);
  } else {
    console.error('Server error:', err);
  }
  process.exit(1);
});

// Bound to loopback on purpose: the phone reaches it through `adb reverse tcp:3000 tcp:3000`,
// which makes http://localhost:3000 on the phone a secure context (camera access allowed).
server.listen(PORT, '127.0.0.1', () => {
  console.log('');
  console.log('  KIJU WEB BOOTH running offline at:');
  console.log(`  -> Booth Monitor : http://localhost:${PORT}/booth`);
  console.log(`  -> Phone Camera  : http://localhost:${PORT}/camera (via adb reverse)`);
  console.log('');
  adb.start();
});
