# Lumen

A clean, fast launcher for your Steam, Epic and other games. Auto-updates from this repo's Releases.

## Install

Grab the right file from the [latest release](https://github.com/buksharchie5-collab/lumen/releases/latest):

| System | File | Auto-updates |
| --- | --- | --- |
| Windows | `Lumen-Setup-x.y.z.exe` | Yes |
| Fedora | `Lumen-x.y.z.x86_64.rpm` → `sudo dnf install ./Lumen-*.rpm` | Yes (asks for your password) |
| Any Linux | `Lumen-x.y.z-x86_64.AppImage` → `chmod +x` and run | Yes |
| Flatpak | `Lumen-x.y.z.flatpak` → `flatpak install --user ./Lumen-*.flatpak` | No, install the new file to update |

Windows isn't code-signed, so click **More info → Run anyway**. If Smart App Control blocks it, it has to be turned off in Windows Security.

The Flatpak needs Flathub set up (`flatpak remote-add --if-not-exists flathub https://dl.flathub.org/repo/flathub.flatpakrepo`) so it can pull the Electron runtime.

## Fedora quick start

1. Download `Lumen-x.y.z.x86_64.rpm` from the latest release.
2. Open a terminal in your Downloads folder and run `sudo dnf install ./Lumen-*.rpm`
3. Open **Lumen** from your app menu. It finds Steam whether it's installed normally or as a Flatpak.

Updates install themselves (Lumen asks for your password when one is ready).

## Shipping an update

1. Make your changes.
2. Bump `"version"` in `package.json` (e.g. `2.1.0` → `2.1.1`).
3. Push to `main` (or edit the files on github.com and commit).

The **Release** action builds the installer on GitHub's Windows machine and publishes `v2.1.1`. Within a few hours (or on next launch) every installed Lumen downloads it in the background and shows **Update ready · Restart** in the top bar.

Watch the build under the **Actions** tab. It takes about 5 minutes. If the version didn't change, the action skips itself.

## Features

- Reads your real Steam library (all drives), Epic games, and any .exe you add
- Launches through steam.exe, with a live Starting… → Running state
- Missing artwork fetched from Steam's store. Games you add (and Epic games) are searched by name so most get a cover automatically; optional SteamGridDB key for games not on Steam
- Home with feature banner, Jump back in, Favourites and full library; per-game pages
- Steam-style download bar with speed and time left
- Playtime tracking, activity charts, screenshots
- Smooth animations, plus a low-end mode that turns them all off
- Keyboard and controller navigation, tray icon, global hotkey, start with Windows

## Build locally (optional)

Node.js LTS, then double-click `Build Lumen.bat` (run as administrator if it mentions symbolic links).
