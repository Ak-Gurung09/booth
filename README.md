# Kiju PhotoBooth

An offline photo booth for Windows laptops that uses an **Android phone as the camera**, connected by a USB cable.
It shoots a timed photo session, then makes a **photo strip** and an **animated GIF**, saved on the laptop.

**[Open the booth in your browser](https://ak-gurung09.github.io/booth/)**: webcam only, nothing to install. Photos stay in your browser until you save them.

Based on [sugamghimire-1/KijuPhotoBooth](https://github.com/sugamghimire-1/KijuPhotoBooth).

- 5-second countdown before every shot, with keep / retake after each one
- 33 live filters and 26 strip designs: 8 drawn by the booth (including a 2×2 grid) and 18 picture templates. The design can still be changed after the session
- 1 to 10 photos in every design. The design stays the same: with fewer photos than places the photos repeat, with more photos some places are divided
- *Keychain*: one plain photo, printed eight times at 1.5×2 inches on the same 4×6 paper, with white lines to cut along
- Filter, design and mirror can also be changed between photos. During a countdown each change starts the 5 seconds again. A photo that is already taken keeps its filter
- Every print is one 4×6 inch paper at 300 dpi (1200 × 1800 pixels). It holds one 4×6 design, or a 2×6 strip twice, side by side, to cut down the middle. Print it borderless at actual size
- 14 of the filters follow each face, for up to 4 people: a hero mask, animals, crowns, glasses and more. *Three Panels* takes three poses for each photo, one per panel, 3 seconds apart. Faces are found on the laptop by [MediaPipe](https://www.npmjs.com/package/@mediapipe/tasks-vision) (Apache 2.0), without internet
- Two looks, switched with the button at the top right or the **T** key: *Curtain call* (a coin booth with a red curtain) and *Sticker club* (guests drag stickers onto each photo before keeping it, and onto the finished strip). The booth remembers the choice, and the phone page follows it
- Picture templates: full strip artwork with holes for the photos. The artwork of these designs belongs to its owners. To add your own, drop a strip design (JPG/PNG/WebP with plain black or white photo boxes) into `public/templates/`. The booth finds the photo boxes itself. `public/templates/templates.json` can give it a name, or crop it, or mark the boxes by hand when they blend into the background. A design that is already cut out lists its photo places there under `slots`. Draw it 2×6 or 4×6 inches: a design of another shape gets margins, and `paper` sets their colour
- Phone connects over USB. The booth sets up the link, keeps it alive and opens the camera page on the phone
- Works without internet after the first start. The laptop webcam can be used as a backup

## Download

👉 **[Download the latest version (zip)](https://github.com/Ak-Gurung09/booth/archive/refs/heads/main.zip)**, unzip it, and follow `README.txt` inside.

## Quick start

**You need:** a Windows 10/11 laptop with [Node.js](https://nodejs.org) (LTS), an Android phone and a USB **data** cable.
The first start needs internet to download Google's USB phone tool (about 8 MB, once per laptop).

1. **Laptop:** unzip the folder and double-click `run_booth.bat`. Keep the black window open.
2. **Phone, once:** Settings → About phone → tap *Build number* 7 times, then Developer options → turn on *USB debugging*.
3. **Connect:** plug in the phone, tap **Allow** on the USB debugging prompt, then **Allow** for the camera.
   The booth shows **Phone connected** when it's ready.

No phone? Press **C** to use the laptop webcam.

## Controls

| Key | Action |
|---|---|
| Space | Start a session / keep the photo |
| R | Retake / start over |
| Esc | Cancel the session (while choosing keep or retake) |
| ← → | Filter |
| ↑ ↓ | Strip design (also between photos and on the result screen) |
| 1 – 9, + − | Number of photos |
| K | Keychain ↔ photo strip |
| C | Phone camera ↔ laptop webcam |
| M | Mirror |
| T | Switch the look: Curtain call ↔ Sticker club |

Strips and GIFs are saved in the `output` folder.

## Troubleshooting

The booth screen says what's wrong in plain words. The most common fixes:

- Use a data cable (some cables only charge) and set the phone's USB mode to *File transfer*.
- Samsung phones may need the Samsung USB Driver for Windows.
- Unplug and replug: the booth reconnects by itself.

## How it works

- `build-single-file.js` builds the booth without its server: `node build-single-file.js` writes one `index.html` that runs with a double-click, and `--site` writes the website. GitHub builds and publishes the website on every push to `main` (`.github/workflows/pages.yml`).
- `server.js` serves the booth and relays the phone's camera over a local WebSocket.
- `public/booth.css` holds what both looks share. `public/curtain.css` and `public/stickers.css` hold one look each. The fonts are in `public/fonts`, so the booth needs no internet for them.
- `adb-manager.js` keeps `adb reverse tcp:3000 tcp:3000` alive, so the phone reaches the booth at `http://localhost:3000`, where the browser allows camera access.
- `setup-adb.js` downloads Google's official Android Platform-Tools into `./platform-tools` on first run, checked against Google's published checksum. No admin rights are needed.
- Video uses WebRTC, and switches automatically to a JPEG stream over the USB tunnel when WebRTC can't connect.
