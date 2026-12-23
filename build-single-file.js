// Builds the booth without its server, webcam only.
// node build-single-file.js [output file]   one index.html that runs with a double-click
// node build-single-file.js --site [folder] a website: the face tracker and the designs are files of their own
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const site = process.argv[2] === '--site';

const read = (f, enc = 'utf8') => fs.readFileSync(path.join(__dirname, 'public', f), enc);

// Stops the build when a line it relies on was changed, instead of writing a broken page.
function swap(text, from, to) {
  if (text.split(from).length !== 2) throw new Error(`Expected exactly once: ${from}`);
  return text.replace(from, () => to);
}

const css = ['ui.css', 'booth.css', 'curtain.css', 'stickers.css'].map(f => read(f)).join('\n')
  .replace(/url\(\/(fonts\/[^)]+)\)/g, (_, f) => `url(data:font/woff2;base64,${read(f, 'base64')})`);

// Replaces what the server does. Runs just before the booth starts itself up.
const standalone = `
sourceMode = 'webcam';
connectPhoneWS = () => {};
loadCustomOverlays = async () => {};
toggleCameraSource = () => { if (!cameraReady) startLocalWebcam(); };

// A page without a server cannot write to a folder, so pictures are saved as downloads.
let pictureSaved = false;

function download(url, name) {
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
}

function saveStrip() {
  pictureSaved = true;
  const strip = composeStrip(capturedCanvases, chosenTemplate());
  Stickers.drawOnto(strip, stripStuck.filter(s => s.el.classList.contains('moved')));
  download(encodePrint(strip), currentSessionId + (keychain ? '_keychain.png' : '_strip.png'));
}

const saveGif = () => download(gifPreview.src, currentSessionId + '.gif');

saveOutputs = async ({ gifDataUrl }) => {
  pictureSaved = false;
  const button = (text, onClick) => {
    const b = document.createElement('button');
    b.className = 'btn';
    b.textContent = text;
    b.addEventListener('click', onClick);
    return b;
  };
  saveStatus.replaceChildren(button(keychain ? 'Save photo' : 'Save strip', saveStrip));
  if (gifDataUrl) saveStatus.append(button('Save GIF', saveGif));
};

// Each save draws the strip as it is on screen, so a new design has nothing to store.
scheduleStripSave = () => { pictureSaved = false; };

// Nobody saved it? Then it is saved on the way out, so no guest loses a strip.
const leaveSession = resetSession;
resetSession = () => {
  if (fsmState === 'REVIEW' && !pictureSaved) saveStrip();
  leaveSession();
};

${site ? `
Effects.files.url = async (name) => new URL('mediapipe/' + name, document.baseURI).href;
` : `
// The face tracker is packed inside this page, so it is unpacked instead of fetched.
Effects.files.url = async (name) => {
  const packed = Uint8Array.from(atob(document.getElementById(name).textContent), c => c.charCodeAt(0));
  const type = name.endsWith('.wasm') ? 'application/wasm' : /js$/.test(name) ? 'text/javascript' : 'application/octet-stream';
  const bytes = await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  return URL.createObjectURL(new Blob([bytes], { type }));
};
`}
startLocalWebcam();
`;

let booth = read('booth.js');
booth = swap(booth, `new Worker('/gif-worker.js')`, `new Worker(URL.createObjectURL(new Blob([${JSON.stringify(read('gif-worker.js'))}], { type: 'text/javascript' })))`);
booth = swap(booth, 'Reconnect the phone (or press C for the webcam) and start again.', 'Plug the webcam back in and start again.');
booth = swap(booth, '\nbuildLamps();\nbuildTray();', `${standalone}\nbuildLamps();\nbuildTray();`);

const script = (code) => `<script>\n${code.replace(/<\/script/gi, '<\\/script')}\n</script>`;
const extraCss = `
#sourceBtn { display: none; }
:root .save-status { display: flex; flex-wrap: wrap; justify-content: center; gap: calc(12 * var(--u)); padding: 0; background: none; box-shadow: none; }
[data-theme="stickers"] .save-status .btn { width: 100%; }
[data-theme="curtain"] .save-status .btn { --depth: calc(4 * var(--u)); min-height: 0; height: calc(40 * var(--u)); padding-block: 0; }
`;

let html = read('booth.html');
html = swap(html, 'href="/icon.svg"', `href="data:image/svg+xml,${encodeURIComponent(read('icon.svg').trim())}"`);
html = swap(html, '<link rel="stylesheet" href="/ui.css">', `<style>\n${css}\n${extraCss}</style>`);
for (const f of ['booth', 'curtain', 'stickers']) html = swap(html, `<link rel="stylesheet" href="/${f}.css">\n`, '');
html = swap(html, '<span class="source-label">Use laptop webcam</span> <kbd>', '<span class="source-label">Turn on webcam</span> <kbd>');
for (const f of ['strip-templates.js', 'stickers.js', 'effects.js']) html = swap(html, `<script src="/${f}"></script>`, script(read(f)));
// The picture designs, in the order the server lists them.
const designs = JSON.parse(read('templates/templates.json'));
const mime = { '.jpg': 'jpeg', '.jpeg': 'jpeg', '.png': 'png', '.webp': 'webp' };
const pictures = fs.readdirSync(path.join(__dirname, 'public/templates'))
  .filter(f => mime[path.extname(f).toLowerCase()] && !(designs[f] && designs[f].hidden))
  .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  .map(f => ({ file: f, url: site ? 'templates/' + encodeURIComponent(f) : `data:image/${mime[path.extname(f).toLowerCase()]};base64,${read('templates/' + f, 'base64')}`, config: designs[f] || {} }));
html = swap(html, `await (await fetch('/api/templates')).json()`, JSON.stringify(pictures));
const packed = site ? [] : ['vision_bundle.mjs', 'vision_wasm_internal.js', 'vision_wasm_internal.wasm', 'face_landmarker.task']
  .map(f => `<script type="text/plain" id="${f}">${zlib.gzipSync(fs.readFileSync(path.join(__dirname, 'public/mediapipe', f)), { level: 9 }).toString('base64')}</script>`);
html = swap(html, '<script src="/booth.js"></script>', [`<!--\n${read('mediapipe/NOTICE.txt').replace('see LICENSE.txt', 'http://www.apache.org/licenses/LICENSE-2.0')}-->`, ...packed, script(booth)].join('\n'));

const out = site ? path.resolve(process.argv[3] || 'dist', 'index.html') : path.resolve(process.argv[2] || 'index.html');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, html);
if (site) {
  const copy = (f) => fs.cpSync(path.join(__dirname, 'public', f), path.join(path.dirname(out), f), { recursive: true });
  copy('mediapipe');
  pictures.forEach(p => copy('templates/' + p.file));
}
console.log(`${out} (${Math.round(html.length / 1024)} KB)`);
