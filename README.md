# Lumen

A clean, fast launcher for your Steam, Epic and other games. Auto-updates from this repo's Releases.

## Install

Download **Lumen-Setup-x.y.z.exe** from the [latest release](https://github.com/buksharchie5-collab/lumen/releases/latest) and run it. Windows will warn because it isn't code-signed: click **More info → Run anyway**.

After that, Lumen updates itself.

## Shipping an update

1. Make your changes.
2. Bump `"version"` in `package.json` (e.g. `2.1.0` → `2.1.1`).
3. Push to `main` (or edit the files on github.com and commit).

The **Release** action builds the installer on GitHub's Windows machine and publishes `v2.1.1`. Within a few hours (or on next launch) every installed Lumen downloads it in the background and shows **Update ready · Restart** in the top bar.

Watch the build under the **Actions** tab. It takes about 5 minutes. If the version didn't change, the action skips itself.

## Features

- Reads your real Steam library (all drives), Epic games, and any .exe you add
- Launches through steam.exe, with a live Starting… → Running state
- Missing artwork fetched from Steam's store; set your own cover/background/logo by right-clicking
- Home with feature banner, Jump back in, Favourites and full library; per-game pages
- Steam-style download bar with speed and time left
- Playtime tracking, activity charts, screenshots
- Smooth animations, plus a low-end mode that turns them all off
- Keyboard and controller navigation, tray icon, global hotkey, start with Windows

## Build locally (optional)

Node.js LTS, then double-click `Build Lumen.bat` (run as administrator if it mentions symbolic links).
