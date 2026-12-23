// Kiju PhotoBooth — USB phone link manager (ADB reverse tunnel)
//
// The phone reaches the booth at http://localhost:PORT through `adb reverse tcp:PORT tcp:PORT`.
// That tunnel is lost whenever the phone is unplugged, re-plugged, re-authorized or the adb
// daemon restarts, so instead of creating it once at launch we keep watching and re-create it.
//
// Status states: installing | no-adb | no-device | unauthorized | offline | ready | error
const { execFile, execFileSync } = require('child_process');
const EventEmitter = require('events');
const fs = require('fs');
const path = require('path');

const ADB_POLL_MS = 3000;           // how often we look for phones
const ADB_VERIFY_EVERY = 5;         // re-verify existing tunnels every N polls
const ADB_FIND_EVERY = 10;          // look for a newly installed adb every N polls
const ADB_CMD_TIMEOUT_MS = 15000;   // first `adb devices` may start the adb daemon
const ADB_INSTALL_RETRY_MS = 60000; // offline laptop: try the automatic download again after this

function findAdb(projectDir) {
  const exe = process.platform === 'win32' ? 'adb.exe' : 'adb';
  const candidates = [];
  if (process.env.ADB_PATH) candidates.push(process.env.ADB_PATH);
  for (const v of ['ANDROID_HOME', 'ANDROID_SDK_ROOT']) {
    if (process.env[v]) candidates.push(path.join(process.env[v], 'platform-tools', exe));
  }
  candidates.push(path.join(projectDir, 'adb', exe));
  candidates.push(path.join(projectDir, 'platform-tools', exe));
  const local = process.env.LOCALAPPDATA;
  if (local) {
    candidates.push(path.join(local, 'Android', 'Sdk', 'platform-tools', exe));
    candidates.push(path.join(local, 'Microsoft', 'WinGet', 'Links', exe));
    const wingetPkgs = path.join(local, 'Microsoft', 'WinGet', 'Packages');
    try {
      for (const d of fs.readdirSync(wingetPkgs)) {
        if (d.toLowerCase().startsWith('google.platformtools')) {
          candidates.push(path.join(wingetPkgs, d, 'platform-tools', exe));
        }
      }
    } catch {}
  }
  for (const c of candidates) {
    try { if (c && fs.statSync(c).isFile()) return c; } catch {}
  }
  // Finally: whatever is on PATH
  try {
    const out = execFileSync(process.platform === 'win32' ? 'where' : 'which', ['adb'], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    const first = out.split(/\r?\n/).map(s => s.trim()).find(Boolean);
    if (first) return first;
  } catch {}
  return null;
}

function defaultRunner(adbPath) {
  return (args) => new Promise((resolve, reject) => {
    execFile(adbPath, args, { timeout: ADB_CMD_TIMEOUT_MS, windowsHide: true }, (err, stdout, stderr) => {
      if (err) {
        err.output = `${stdout || ''}${stderr || ''}`.trim();
        reject(err);
      } else {
        resolve(`${stdout || ''}`);
      }
    });
  });
}

// Parses `adb devices` output into [{ serial, state }]
function parseDevices(out) {
  return out.split(/\r?\n/)
    .map(l => l.trim())
    // Device lines are exactly "<serial>\t<state>" (e.g. "R58M12ABC\tdevice"); ignore anything else
    // (daemon start-up chatter, warnings).
    .map(l => /^(\S+)\t+([a-z][a-z -]*)$/i.exec(l))
    .filter(Boolean)
    .map(m => ({ serial: m[1], state: m[2].trim() }));
}

class AdbManager extends EventEmitter {
  constructor({ port, projectDir, runner, adbPath, pollMs = ADB_POLL_MS, cameraPath = '/camera', shouldOpenCamera, openDelayMs = 4000, installer, autoInstall }) {
    super();
    // installer() downloads adb and resolves to its path (see setup-adb.js); injectable for tests.
    this.installer = installer || null;
    this.autoInstall = autoInstall !== undefined ? autoInstall : process.env.KIJU_NO_ADB_DOWNLOAD !== '1';
    this.installing = false;
    this.nextInstallAt = 0;
    this.shouldOpenCamera = shouldOpenCamera || (() => true);
    this.openDelayMs = openDelayMs;
    this.port = port;
    this.projectDir = projectDir;
    this.pollMs = pollMs;
    this.cameraPath = cameraPath;
    this.injectedRunner = runner || null;
    this.adbPath = runner ? (adbPath || 'adb') : (adbPath || null);
    this.run = runner || (this.adbPath ? defaultRunner(this.adbPath) : null);
    this.tunneled = new Set();   // serials with a working reverse tunnel
    this.opened = new Set();     // serials we already opened the camera page on (this plug-in)
    this.pollCount = 0;
    this.busy = false;
    this.timer = null;
    this.status = { state: 'no-device', devices: [], message: '' };
  }

  start() {
    if (!this.run) this.locate();
    this.poll();
    this.timer = setInterval(() => this.poll(), this.pollMs);
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
  }

  locate() {
    if (this.injectedRunner) return;
    const found = findAdb(this.projectDir);
    if (found && found !== this.adbPath) {
      this.adbPath = found;
      this.run = defaultRunner(found);
      console.log(`  [USB] Using ADB: ${found}`);
    }
  }

  setStatus(state, devices, message) {
    const next = { state, devices, message: message || '' };
    if (JSON.stringify(next) === JSON.stringify(this.status)) return;
    this.status = next;
    this.emit('status', next);
  }

  async poll() {
    if (this.busy) return;
    this.busy = true;
    this.pollCount++;
    try {
      if (!this.run) {
        if (this.pollCount % ADB_FIND_EVERY === 1) this.locate();
        if (!this.run) {
          if (this.installing) return;
          if (this.autoInstall && this.installer && Date.now() >= this.nextInstallAt) { this.startInstall(); return; }
          this.setStatus('no-adb', [], this.installError || 'ADB (Android Platform-Tools) is not installed.');
          return;
        }
      }

      let devices;
      try {
        devices = parseDevices(await this.run(['devices']));
      } catch (err) {
        if (err.code === 'ENOENT') {          // adb was uninstalled / moved
          this.run = null; this.adbPath = null;
          this.setStatus('no-adb', [], 'ADB (Android Platform-Tools) is not installed.');
        } else {
          this.setStatus('error', [], (err.output || err.message || 'adb failed').slice(0, 200));
        }
        return;
      }

      // Forget phones that went away, so a re-plug gets a fresh tunnel and re-opens the page.
      const present = new Set(devices.map(d => d.serial));
      for (const s of [...this.tunneled]) if (!present.has(s)) this.tunneled.delete(s);
      for (const s of [...this.opened]) if (!present.has(s)) this.opened.delete(s);

      const verify = this.pollCount % ADB_VERIFY_EVERY === 0;
      const report = [];
      let lastError = '';
      for (const d of devices) {
        const entry = { serial: d.serial, state: d.state, tunnel: false };
        if (d.state === 'device') {
          if (verify && this.tunneled.has(d.serial)) {
            try {
              const list = await this.run(['-s', d.serial, 'reverse', '--list']);
              if (!list.includes(`tcp:${this.port}`)) this.tunneled.delete(d.serial);
            } catch { this.tunneled.delete(d.serial); }
          }
          if (!this.tunneled.has(d.serial)) {
            try {
              await this.run(['-s', d.serial, 'reverse', `tcp:${this.port}`, `tcp:${this.port}`]);
              this.tunneled.add(d.serial);
              console.log(`  [USB] Phone ${d.serial}: tunnel active on port ${this.port}`);
            } catch (err) {
              lastError = (err.output || err.message || '').slice(0, 200);
              console.warn(`  [USB] Phone ${d.serial}: tunnel failed: ${lastError}`);
            }
          }
          entry.tunnel = this.tunneled.has(d.serial);
          if (entry.tunnel && !this.opened.has(d.serial)) {
            this.opened.add(d.serial);
            this.openCameraPage(d.serial);
          }
        }
        report.push(entry);
      }

      if (report.some(d => d.tunnel)) this.setStatus('ready', report, 'Phone connected over USB.');
      else if (report.some(d => d.state === 'device')) this.setStatus('error', report, lastError || 'Could not create the USB tunnel.');
      else if (report.some(d => d.state === 'unauthorized')) this.setStatus('unauthorized', report, 'Allow USB debugging on the phone.');
      else if (report.length) this.setStatus('offline', report, 'Phone USB link is offline.');
      else this.setStatus('no-device', [], 'No phone detected over USB.');
    } finally {
      this.busy = false;
    }
  }

  // One-time automatic download of adb (no admin rights; lands in ./platform-tools).
  startInstall() {
    this.installing = true;
    this.setStatus('installing', [], 'Setting up the USB phone tool (one-time download).');
    Promise.resolve()
      .then(() => this.installer())
      .then((adbPath) => {
        this.installError = '';
        if (adbPath) { this.adbPath = adbPath; this.run = defaultRunner(adbPath); console.log(`  [USB] Using ADB: ${adbPath}`); }
        else this.locate();
      })
      .catch((err) => {
        this.installError = `Automatic setup failed: ${err.message}`;
        this.nextInstallAt = Date.now() + ADB_INSTALL_RETRY_MS;
        console.warn(`  [USB] ${this.installError} - retrying in ${ADB_INSTALL_RETRY_MS / 1000}s`);
        this.setStatus('no-adb', [], this.installError);
      })
      .finally(() => {
        this.installing = false;
        if (this.run) this.poll();
      });
  }

  // Opens the camera page in the phone's browser so nobody has to type the address.
  // Waits briefly first: a camera page that is already open on the phone reconnects by itself,
  // and then we don't open a second tab.
  async openCameraPage(serial) {
    await new Promise(r => setTimeout(r, this.openDelayMs));
    if (!this.tunneled.has(serial) || !this.shouldOpenCamera()) return;
    const url = `http://localhost:${this.port}${this.cameraPath}`;
    try {
      await this.run(['-s', serial, 'shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', url]);
      console.log(`  [USB] Opened ${url} on phone ${serial}`);
    } catch (err) {
      console.warn(`  [USB] Could not open the camera page on ${serial} (open it manually): ${(err.output || err.message || '').slice(0, 120)}`);
    }
  }
}

module.exports = { AdbManager, findAdb, parseDevices };
