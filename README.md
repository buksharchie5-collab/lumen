# Lumen

A clean, fast launcher for your Steam, Epic and other games. Auto-updates from this repo's Releases.

## Install

Grab the right file from the [latest release](https://github.com/buksharchie5-collab/lumen/releases/latest):

| System | File | Auto-updates |
| --- | --- | --- |
| Windows | `Lumen-Setup-x.y.z.exe` | Yes |
| Fedora | `Lumen-x.y.z.x86_64.rpm` → `sudo dnf install ./Lumen-*.rpm` | Yes (asks for your password) |
| Any Linux | `Lumen-x.y.z-x86_64.AppImage` → `chmod +x` and run | Yes |
| Mac (Intel + Apple Silicon) | `Lumen-x.y.z-mac.dmg`, drag Lumen to Applications | No, Lumen tells you and opens the download page |
| Flatpak | `Lumen-x.y.z.flatpak` → `flatpak install --user ./Lumen-*.flatpak` | No, install the new file to update |

Windows isn't code-signed, so click **More info → Run anyway**. If Smart App Control blocks it, it has to be turned off in Windows Security.

The Flatpak needs Flathub set up (`flatpak remote-add --if-not-exists flathub https://dl.flathub.org/repo/flathub.flatpakrepo`) so it can pull the Electron runtime.

## Mac: first launch

Lumen isn't signed with a paid Apple Developer account, so macOS blocks it the first time.

1. Open the `.dmg` and drag **Lumen** into **Applications**.
2. Open Lumen. When macOS says it can't be opened, click **Done**.
3. Go to **System Settings → Privacy & Security**, scroll down, and click **Open Anyway** next to Lumen. Confirm with your password.

If macOS says Lumen "is damaged", run this once in Terminal, then open it again:

```
xattr -cr /Applications/Lumen.app
```

## Fedora quick start

1. Download `Lumen-x.y.z.x86_64.rpm` from the latest release.
2. Open a terminal in your Downloads folder and run `sudo dnf install ./Lumen-*.rpm`
3. Open **Lumen** from your app menu. It finds Steam whether it's installed normally or as a Flatpak.

Updates install themselves (Lumen asks for your password when one is ready).

## Friends server (one-time setup)

The Friends tab talks to a tiny free Cloudflare Worker in `server/`.

1. Cloudflare dashboard → **My Profile → API Tokens → Create Token** → use the **Edit Cloudflare Workers** template, then **+ Add more**: Account → **D1** → **Edit**. Create it and copy the token.
2. Copy your **Account ID** (Workers & Pages overview, right side).
3. In this repo: **Settings → Secrets and variables → Actions → New repository secret**: add `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.
4. **Actions → Friends server → Run workflow**.

It creates the database, deploys the server and publishes its address in `friends.json`. Every installed Lumen picks that up within a few hours (or on restart) and the Friends tab switches on.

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
- Steam-style download bar and Downloads page with speed, amount left and time left
- Optional Steam control: pause, resume, queue and stop downloads, pause all, update without opening the game
- Background apps (Wallpaper Engine etc.) never count as playing
- Game Boost: High performance power plan, high game priority, Lumen and downloads out of the way while playing
- Subtle FPS counter overlay (PresentMon, no injection) with 1% lows and NVIDIA GPU stats
- Steam friends: add by friend code, friends list, live status with a Steam Web API key
- End game button, break reminders, disk space per drive, V-Sync / unlimited frame rate
- Playtime tracking, activity charts, screenshots
- Smooth animations, plus a low-end mode that turns them all off
- Keyboard and controller navigation, tray icon, global hotkey, start with Windows

## Build locally (optional)

Node.js LTS, then double-click `Build Lumen.bat` (run as administrator if it mentions symbolic links).
