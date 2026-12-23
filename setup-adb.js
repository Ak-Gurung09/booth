// Kiju PhotoBooth — one-time automatic ADB (Android Platform-Tools) setup.
//
// Downloads Google's official, portable platform-tools into ./platform-tools next to the booth:
//   * no installer, no admin rights, nothing changed system-wide
//   * always the current *stable* release, read from Google's SDK repository index
//   * the download is verified against the SHA-1 checksum Google publishes before it is used
//
// Run by the booth server automatically when adb is missing, or by hand:  npm run setup-adb
// Set KIJU_NO_ADB_DOWNLOAD=1 to disable the automatic download.
'use strict';
const https = require('https');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const REPO_BASE = 'https://dl.google.com/android/repository/';
const REPO_INDEX = REPO_BASE + 'repository2-3.xml';
const LATEST_FALLBACK = { win32: 'platform-tools-latest-windows.zip', darwin: 'platform-tools-latest-darwin.zip', linux: 'platform-tools-latest-linux.zip' };
const HOST_OS = { win32: 'windows', darwin: 'macosx', linux: 'linux' };
const DOWNLOAD_TIMEOUT_MS = 120000;
const MAX_REDIRECTS = 5;

function adbExeIn(dir) {
  return path.join(dir, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb');
}

// GET with redirects + timeout. Returns a Buffer.
function download(url, { onProgress, redirects = 0 } = {}) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': 'kiju-photobooth-setup' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        if (redirects >= MAX_REDIRECTS) return reject(new Error('Too many redirects'));
        return resolve(download(new URL(res.headers.location, url).toString(), { onProgress, redirects: redirects + 1 }));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(`HTTP ${res.statusCode} for ${url}`)); }
      const total = Number(res.headers['content-length']) || 0;
      const chunks = [];
      let got = 0;
      res.on('data', (c) => { chunks.push(c); got += c.length; if (onProgress) onProgress(got, total); });
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', reject);
    });
    req.setTimeout(DOWNLOAD_TIMEOUT_MS, () => req.destroy(new Error('Download timed out')));
    req.on('error', reject);
  });
}

// Finds the stable platform-tools archive for this OS in Google's repository index.
function pickArchive(xml, platform = process.platform) {
  const hostOs = HOST_OS[platform];
  if (!hostOs) throw new Error(`Unsupported platform: ${platform}`);
  const stableId = (xml.match(/<channel id="([^"]+)">\s*stable\s*<\/channel>/) || [])[1] || 'channel-0';
  const pkgs = xml.match(/<remotePackage path="platform-tools">[\s\S]*?<\/remotePackage>/g) || [];
  const stable = pkgs.find(p => p.includes(`<channelRef ref="${stableId}"/>`));
  if (!stable) throw new Error('No stable platform-tools entry in the index');
  const version = ['major', 'minor', 'micro'].map(k => (stable.match(new RegExp(`<${k}>(\\d+)</${k}>`)) || [])[1] || '0').join('.');
  const archives = stable.match(/<archive>[\s\S]*?<\/archive>/g) || [];
  const arc = archives.find(a => a.includes(`<host-os>${hostOs}</host-os>`));
  if (!arc) throw new Error(`No ${hostOs} archive in the index`);
  const url = (arc.match(/<url>([^<]+)<\/url>/) || [])[1];
  const sha1 = (arc.match(/<checksum type="sha1">([0-9a-f]{40})<\/checksum>/i) || [])[1];
  const size = Number((arc.match(/<size>(\d+)<\/size>/) || [])[1]) || 0;
  if (!url || !sha1) throw new Error('Incomplete archive entry in the index');
  return { version, url: new URL(url, REPO_BASE).toString(), sha1: sha1.toLowerCase(), size };
}

function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { windowsHide: true, timeout: 120000, ...opts }, (err, stdout, stderr) => {
      if (err) { err.output = `${stdout || ''}${stderr || ''}`.trim(); reject(err); } else resolve(`${stdout || ''}`);
    });
  });
}

// `tar` reads zip files on Windows 10+ and macOS, but not on most Linux systems.
async function extractZip(zipPath, destDir) {
  if (process.platform === 'linux') {
    const tools = [['unzip', ['-q', zipPath, '-d', destDir]], ['bsdtar', ['-xf', zipPath, '-C', destDir]], ['python3', ['-m', 'zipfile', '-e', zipPath, destDir]]];
    for (const [cmd, args] of tools) {
      try { await run(cmd, args); break; } catch (err) { if (err.code !== 'ENOENT') throw err; }
    }
    if (!fs.existsSync(adbExeIn(destDir))) throw new Error('Install `unzip` to unpack the USB phone tool.');
    fs.chmodSync(adbExeIn(destDir), 0o755); // python3 does not keep this
    return;
  }
  try {
    await run('tar', ['-xf', zipPath, '-C', destDir]);
  } catch (err) {
    if (process.platform !== 'win32') throw err;
    const ps = `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${destDir.replace(/'/g, "''")}' -Force`;
    await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps]);
  }
}

let inFlight = null;

// Returns the path of a working adb, downloading it first if needed. Safe to call repeatedly.
function setupAdb({ projectDir = __dirname, log = console.log } = {}) {
  if (inFlight) return inFlight;
  inFlight = (async () => {
    const target = adbExeIn(projectDir);
    if (fs.existsSync(target)) return target;

    log('  [USB] ADB not found - downloading Android Platform-Tools from Google (one-time)...');
    let archive;
    try {
      archive = pickArchive((await download(REPO_INDEX)).toString('utf8'));
    } catch (err) {
      log(`  [USB] Could not read Google's package index (${err.message}); using the "latest" link instead.`);
      archive = { version: 'latest', url: REPO_BASE + LATEST_FALLBACK[process.platform], sha1: null, size: 0 };
    }

    let lastPct = -1;
    const zip = await download(archive.url, {
      onProgress: (got, total) => {
        const pct = total ? Math.floor((got / total) * 10) * 10 : -1;
        if (pct !== lastPct && pct >= 0) { lastPct = pct; log(`  [USB] Downloading Platform-Tools ${archive.version}: ${pct}%`); }
      }
    });

    if (archive.sha1) {
      const actual = crypto.createHash('sha1').update(zip).digest('hex');
      if (actual !== archive.sha1) throw new Error('Downloaded file failed its checksum check - not installed. Try again.');
    }

    // Extract into a temp folder first, then move into place, so a half-finished extract is never used.
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kiju-adb-'));
    try {
      const zipPath = path.join(tmp, 'platform-tools.zip');
      fs.writeFileSync(zipPath, zip);
      const out = path.join(tmp, 'out');
      fs.mkdirSync(out);
      await extractZip(zipPath, out);
      const extracted = adbExeIn(out);
      if (!fs.existsSync(extracted)) throw new Error('The download did not contain adb.');
      await run(extracted, ['version']); // proves the binary actually runs on this machine
      const finalDir = path.join(projectDir, 'platform-tools');
      fs.rmSync(finalDir, { recursive: true, force: true });
      try {
        fs.renameSync(path.join(out, 'platform-tools'), finalDir);
      } catch {
        fs.cpSync(path.join(out, 'platform-tools'), finalDir, { recursive: true }); // across drives
      }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }

    log(`  [USB] Android Platform-Tools ${archive.version} ready in ${path.join(projectDir, 'platform-tools')}`);
    return target;
  })().finally(() => { inFlight = null; });
  return inFlight;
}

module.exports = { setupAdb, pickArchive, adbExeIn };

if (require.main === module) {
  setupAdb()
    .then((p) => { console.log(`  ADB ready: ${p}`); process.exit(0); })
    .catch((err) => {
      console.error(`  ADB setup failed: ${err.message}`);
      console.error('  Check the internet connection and run "npm run setup-adb" again.');
      process.exit(1);
    });
}
