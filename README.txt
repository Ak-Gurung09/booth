KIJU PHOTOBOOTH - SETUP
=======================

WHAT YOU NEED
  - A Windows 10/11 laptop with Node.js installed (https://nodejs.org, the "LTS" version)
  - An Android phone and a USB DATA cable (some cables only charge)
  - Internet on the FIRST start only (downloads the USB phone tool, about 8 MB)

1. ON THE LAPTOP
  - Unzip this folder anywhere (for example Documents\KijuPhotoBooth).
  - Double-click run_booth.bat
  - Keep the black window open while you use the booth. The booth opens in your browser.

2. ON THE PHONE (one time per phone)
  - Settings > About phone > tap "Build number" 7 times (turns on Developer options)
  - Settings > Developer options > turn on "USB debugging"

3. CONNECT
  - Plug the phone into the laptop.
  - On the phone, tap "Allow" on the USB debugging prompt (tick "Always allow").
  - The camera page opens on the phone by itself. Tap "Allow" for the camera.
    If it doesn't open, type http://localhost:3000/camera into Chrome on the phone.
  - The booth shows "Phone connected" when it's ready.

USING THE BOOTH
  Space        Start a session / keep the photo
  R            Retake / start over
  Esc          Cancel the session (while choosing keep or retake)
  Left/Right   Filter (also between photos)
  Up/Down      Strip design (also between photos and after the session)
  1 to 9, + -  Number of photos (1 to 10)
  K            Keychain / photo strip
  C            Switch between phone camera and laptop webcam
  M            Mirror
  T            Switch the look (Curtain call / Sticker club)

  Strips and GIFs are saved in the "output" folder.
  Each strip file is one 4x6 inch paper at 300 dpi: one 4x6 design, or a 2x6 strip
  twice, to cut down the middle. Print it borderless at actual size (100%).
  A keychain photo is on the paper 8 times at 1.5x2 inches. Cut along the white lines.

IF THE PHONE DOESN'T CONNECT
  The booth screen says what is wrong. Most common fixes:
  - Use a different cable (data cable, not charge-only).
  - Set the phone's USB mode to "File transfer".
  - Samsung phones: install the Samsung USB Driver for Windows.
  - Unplug and replug the phone; the booth reconnects by itself.
  - No phone? Press C to use the laptop webcam.
