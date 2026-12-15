# Kiju PhotoBooth

An offline photo booth for Windows laptops that uses an **Android phone as the camera**, connected by a USB cable.
It shoots a timed photo session, then makes a **photo strip** and an **animated GIF**, saved on the laptop.

- 5-second countdown before every shot, with keep / retake after each one
- 18 live filters and 8 strip templates (including a 2×2 grid), changeable before and after the session
- 16 decorated picture templates. To add your own, drop a strip design (JPG/PNG/WebP with plain black or white photo boxes) into `public/templates/`. The booth finds the photo boxes itself and sets the photo count to match. `public/templates/templates.json` can give it a name, or crop it, or mark the boxes by hand when they blend into the background
- Phone connects over USB. The booth sets up the link, keeps it alive and opens the camera page on the phone
- Works without internet after the first start. The laptop webcam can be used as a backup

## Download

👉 **[Download the latest version (zip)](https://github.com/sugamghimire-1/KijuPhotoBooth/releases/latest)**, unzip it, and follow `README.txt` inside.

## Quick start

**You need:** a Windows 10/11 laptop with [Node.js](https://nodejs.org) (LTS), an Android phone and a USB **data** cable.
The first start needs internet to download Google's USB phone tool (about 8 MB, once per laptop).

1. **Laptop:** unzip the folder and double-click `run_booth.bat`. Keep the black window open.
2. **Phone, once:** Settings → About phone → tap *Build number* 7 times, then Developer options → turn on *USB debugging*.
3. **Connect:** plug in the phone, tap **Allow** on the USB debugging prompt, then **Allow** for the camera.
   The booth shows **Phone USB Live** when it's ready.

No phone? Press **C** to use the laptop webcam.

## Controls

| Key | Action |
|---|---|
| Space | Start a session / keep the shot |
| R | Retake / reset |
| ← → | Filter |
| ↑ ↓ | Strip template (also on the result screen) |
| 3 / 4 / 5 | Number of photos |
| C | Phone camera ↔ laptop webcam |
| M | Mirror |

Strips and GIFs are saved in the `output` folder.

## Troubleshooting

The booth screen says what's wrong in plain words. The most common fixes:

- Use a data cable (some cables only charge) and set the phone's USB mode to *File transfer*.
- Samsung phones may need the Samsung USB Driver for Windows.
- Unplug and replug: the booth reconnects by itself.

## How it works

- `server.js` serves the booth and relays the phone's camera over a local WebSocket.
- `adb-manager.js` keeps `adb reverse tcp:3000 tcp:3000` alive, so the phone reaches the booth at `http://localhost:3000`, where the browser allows camera access.
- `setup-adb.js` downloads Google's official Android Platform-Tools into `./platform-tools` on first run, checked against Google's published checksum. No admin rights are needed.
- Video uses WebRTC, and switches automatically to a JPEG stream over the USB tunnel when WebRTC can't connect.
