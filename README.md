<p align="center">
  <img src="docs/screenshots/app-icon.png" alt="Video Screenshot icon" width="128">
  <h1 align="center">Video Screenshot</h1>
  <p align="center">
    Pause on any frame of any video and save it at the source&rsquo;s native resolution &mdash; with ASS/SSA styling and PGS bitmaps composited only when you ask for them.
  </p>
</p>

<p align="center">
  <a href="https://github.com/FlamingWater35/video-screenshot/releases/latest">
    <img src="https://img.shields.io/badge/Download-Latest%20Release-2ea44f?style=for-the-badge&logo=github" alt="Download Latest Release">
  </a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Tauri-2-24C8DB" alt="Tauri 2">
  <img src="https://img.shields.io/badge/Rust-1.85%2B-orange" alt="Rust 1.85+">
  <img src="https://img.shields.io/badge/React-19-61DAFB" alt="React 19">
  <img src="https://img.shields.io/badge/Platform-Windows%20x64%20%7C%20Linux%20x64-lightgrey" alt="Platform">
  <img src="https://img.shields.io/badge/Engine-libmpv-8A2BE2" alt="libmpv engine">
  <img src="https://img.shields.io/badge/License-MIT-blue" alt="MIT License">
</p>

---

<p align="center">
  <img src="docs/screenshots/video.png" alt="Video Screenshot playing an HEVC file with ASS subtitles" width="900">
  <br />
  <em>test_video.mkv, 3840&times;1640 HEVC at 03:08, with an embedded subtitle track: the transport sits above and below the picture, never on top of it.</em>
</p>

---

## 📑 Table of Contents

- [✨ About & Key Features](#-about--key-features)
- [⚙️ Settings Reference](#️-settings-reference)
- [🔄 Updates](#-updates)
- [🚀 Quick Setup](#-quick-setup)
  - [📦 Pre-built Releases](#-pre-built-releases-recommended)
  - [💻 Development Setup (From Source)](#-development-setup-from-source)
  - [🔨 Building a Release](#-building-a-release)
- [🎯 Usage](#-usage)
- [⚡ Performance & Tuning](#-performance--tuning)
- [🛠️ Troubleshooting](#️-troubleshooting)
- [🙏 Credits](#-credits)
- [🪪 License](#-license)

---

## ✨ About & Key Features

Video Screenshot is a desktop frame grabber for people who care about the
frame that gets saved. It drives **libmpv in-process** &mdash; the same engine that
plays the file &mdash; rather than screenshotting a viewport or re-encoding with a
second `ffmpeg -ss`.

> **The saved image is the decoded frame.** The preview is drawn at the viewport
> size, never downscaled with a `vf`/`scale` filter, so `screenshot-to-file`
> always receives the untouched frame at native resolution.

- **Frame-accurate capture**: `screenshot-to-file` with the `video` or
  `subtitles` mode reads the exact paused frame. No keyframe rounding, no
  resampling, no second decode.
- **Subtitles as they look in the player**: full ASS/SSA layout, karaoke,
  embedded MKV fonts, collision resolution and PGS bitmaps are composited by
  libmpv&rsquo;s own renderer, at native resolution, only when you use
  `S`/`Shift+S`.
- **Codec breadth**: MKV, MP4, MOV, WebM, TS/M2TS, AVI and more, with H.264,
  HEVC, AV1, VP9 and ProRes handled by FFmpeg through libmpv. Hardware decoding
  follows `hwdec=auto-safe`.
- **Chrome that stays out of the picture**: the top bar, folder sidebar,
  transport dock, docked settings column and toast strip are laid out around
  the video; on Windows the native video surface is a child window above the
  WebView, synced to the viewport, so nothing permanent covers the frame.
- **Responsive, two-tier seeking**: dragging the rail plays fast keyframe
  previews so the picture follows the pointer, while releasing always lands on
  the exact frame. Preview seeks may overlap and the first move and discrete
  jumps start immediately; capture, stepping and playback wait for the exact
  landing. Backward frame taps on CFR video coalesce into one exact relative
  seek; forward and VFR steps stay serial, so queued steps are never dropped
  or approximated.
- **Source timestamps**: positions come from mpv&rsquo;s `time-pos` (the frame
  PTS), not `frame_index / fps`, so VFR screen recordings and mixed-cadence
  anime stay correct. `{frame}` is documented as the *estimated* frame.
- **HDR-aware output**: HDR10/HLG sources are tone-mapped for SDR
  (`tone-mapping=spline`), and PNG/JPEG output tags the colorspace when enabled.
- **A usable workbench**: drag and drop, subtitle/audio track pickers, external
  subtitle loading, variable speed with a one-click reset, collapsible
  settings, remappable shortcuts and toast feedback with a one-click **Show in
  folder**.
- **Folder browser**: open a folder and the app starts on its first video by
  filename, with a left sidebar of every video in that folder. Thumbnails and
  durations are generated in the background and cached; sort by name, modified
  date, size or duration, switch between a single-column rail and a two-column
  grid, collapse the sidebar to a slim reopen rail, and click any tile to play
  it. Opening another video or folder stays one click away in the top bar and
  sidebar.
- **Saved settings**: output, playback and keybinds persist automatically
  through the Tauri store; there is no Apply button.
- **Keeps itself current**: installed Windows builds and Linux AppImages check
  for updates after launch, mark the Settings icon with an amber dot, download
  with a progress bar and restart into the new version after confirmation.
  Portable builds open the release page instead.
- **Demo transport**: without `libmpv-2.dll` the app still opens with a
  simulated player, so the UI can be reviewed in a browser (`npm run dev`).

| Settings &middot; output | Settings &middot; keybinds |
| --- | --- |
| ![Output settings](docs/screenshots/settings-output.png) | ![Keybinds](docs/screenshots/settings-keybinds.png) |

---

## ⚙️ Settings Reference

Open the drawer with **Settings** or `c`. Changes are saved as you make them.

<details>
<summary><strong>📋 Click to expand the full settings table</strong></summary>

<br>

| Setting | Default | Description |
| :--- | :--- | :--- |
| **Format** | PNG | PNG is lossless and pixel-exact; JPEG trades a little quality for a much smaller file. |
| **Compression / Quality** | 3 / 95 | PNG compression `0–9` (encode time vs. size); JPEG quality `1–100`. |
| **High bit depth** | Off | Keep 10/12-bit samples in the PNG instead of converting to 8-bit. Viewers without HDR support may show it darker. |
| **Tag colorspace** | On | Embed the sRGB/BT.709 profile so the file opens with the colours you saw. |
| **Folder** | `Pictures/VideoScreenshot` | Where captures are written. Created if missing. |
| **Filename template** | `{video_name}_{timestamp}_{subs_flag}.{ext}` | Tokens: `{video_name}`, `{timestamp}`, `{frame}`, `{subs_flag}` (`raw`/`subs`), `{ext}`. Collisions get `_1`, `_2`, … |
| **Overwrite on collision** | Off | Replace an existing file instead of appending a counter suffix. |
| **Hardware decoding** | On | `hwdec=auto-safe`. Applies to playback and capture; the decoded frame is identical either way. |
| **Render path** (Windows) | Auto | Auto prefers Direct3D 11 (`vo=gpu` + `wid`, zero-copy `d3d11va`) and falls back to OpenGL WGL if the surface cannot be attached. Direct3D 11 and OpenGL can be forced for compatibility; the choice applies at the next launch. |
| **Cache profile** | Auto | Demuxer cache budget. Auto picks Low on ≤8 GB RAM, Balanced on ≤16 GB, Generous above that; explicit profiles set 64/128/256 MiB forward+back cache and 5/10/20 s readahead. |
| **Seek debounce** | Auto | How long a burst of timeline moves waits before sending the latest keyframe preview; releasing always sends an exact landing. Instant = 0 ms, Balanced = 40 ms, Smooth = 80 ms; Auto follows the last measured seek latency (12/32/64 ms). |
| **Frame stepping** | Auto | Forward keeps mpv `frame-step` (fast and exact). Backward uses an exact one-frame relative seek on constant-frame-rate video (much faster than `frame-back-step` across long GOPs) and keeps exact `frame-back-step` on VFR. Fast applies the relative seek to VFR too (nearest frame); Accurate always uses mpv's step commands. |
| **Short seek** | 5 s | Step used by `Shift+←` / `Shift+→`. |
| **Long seek** | 30 s | Step used by `Ctrl+←` / `Ctrl+→`. |
| **Safe graphics** | Off | Linux/NVIDIA workaround that disables the WebKitGTK DMA-BUF renderer; takes effect after a restart. |
| **Updates** | Settings &rarr; Updates | Installed Windows builds and Linux AppImages download, verify and install the latest release in place. Portable builds, `.deb` and portable tarballs open the release page. |
| **Folder sidebar sort** | Name · A to Z | Sidebar control: name, modified date, size or duration, ascending or descending. Duration uses values probed for the thumbnails. |
| **Folder sidebar layout** | Single column | Sidebar control: one column of horizontal rows or a two-column thumbnail grid. Sort and layout persist across restarts. |
| **Folder sidebar collapsed** | Off | Sidebar header button hides the list into a 40 px rail; the rail button expands it again. The state persists across restarts. |
| **Keybinds** | See below | Any action can be remapped; conflicts are flagged before they are saved. `s` and `S` are distinct bindings and are never case-folded. |

</details>

### Keyboard shortcuts

| Key | Action |
| :--- | :--- |
| `Space` | Play / pause |
| `←` / `→` (or `,` / `.`) | Step one frame back / forward |
| `Shift+←` / `Shift+→` | Seek back / forward by the short interval |
| `Ctrl+←` / `Ctrl+→` | Seek back / forward by the long interval |
| `s` | Capture the paused frame, without subtitles |
| `S` / `Shift+s` | Capture the paused frame, with subtitles burned in |
| `v` | Toggle subtitle visibility |
| `c` | Open / close settings |
| `f` | Toggle fullscreen |
| `o` | Open a video |
| `Esc` | Close the drawer or cancel a shortcut capture |

Shortcuts suspend while focus is in a text field, so the filename template and
seek intervals can be typed normally.

---

## 🔄 Updates

Installed Windows builds (the NSIS installer) and Linux AppImages update
themselves. The app checks for a newer GitHub release about a second after
launch and every six hours while it stays open. When an update is found, the
Settings icon gets a small amber dot; open **Settings &rarr; Updates** to see
the new version. **Update to vX.Y.Z** downloads the platform asset with a
progress bar, verifies its SHA-256 against the release's `SHA256SUMS.txt`, and
then asks whether to restart. **Restart and update** installs the new version
and reopens the app; **Later** keeps the downloaded update ready for when you
are.

- Windows spawns the silent NSIS installer and waits for it to relaunch the app.
- Linux replaces the running AppImage beside it (its folder must be writable)
  and relaunches it.
- Portable builds, `.deb` packages and portable tarballs cannot replace
  themselves. They still check and show **New release available** with an
  **Open latest release** button instead of an update button.
- Updates are not code-signed; integrity rests on HTTPS and the SHA-256
  checksums published with the release. If an update fails, use the error
  panel's retry button or download the release manually.

---

## 🚀 Quick Setup

### 📦 Pre-built Releases (Recommended)

CI builds a release when a `v*` tag is pushed; maintainers can also run the
Release workflow manually to cut the next patch. Grab the latest from the
repository&rsquo;s Releases page:

| File | What it is |
| :--- | :--- |
| `VideoScreenshot_<version>_x64_setup.exe` | Windows: per-user NSIS installer. `libmpv-2.dll` is installed beside the executable. No admin rights needed. |
| `VideoScreenshot_<version>_x64_portable.zip` | Windows: a single folder, unzip and run `VideoScreenshot.exe`. No registry entries. |
| `VideoScreenshot_<version>_amd64.deb` | Linux: Debian/Ubuntu installer. Declares `libmpv2` and `libwebkit2gtk-4.1-0` as dependencies. |
| `VideoScreenshot_<version>_x64_linux_portable.tar.gz` | Linux: portable directory with the binary, desktop entry and README. Untar and run `./video-screenshot`. |
| `VideoScreenshot_<version>_x64_linux.AppImage` | Linux: single-file AppImage. Make it executable and run it directly. |

Each release also ships `SHA256SUMS.txt`. The installer is not code-signed, so
SmartScreen may ask for **More info &rarr; Run anyway** on first launch.
The Windows installer and the Linux AppImage can update themselves from
**Settings &rarr; Updates**; the portable archives and `.deb` open the release
page instead.

**Windows:** Windows 10 1809+ / Windows 11, x64, with the WebView2 runtime
(preinstalled on current Windows 10/11). The libmpv DLL is included in both
downloads &mdash; nothing else to install.

**Linux:** every release ships a `.deb` installer, a portable tarball and an
AppImage. The `.deb` and portable tarball use the system `libmpv2` and
`libwebkit2gtk-4.1-0` (the `.deb` installs them for you). The AppImage bundles
libmpv, WebKitGTK and GTK, so it does not need those packages; it still relies
on the host's graphics/X11/Wayland libraries. The app and its UI run, but the
native video surface is experimental and off by default; see
[Status](#status).

### 💻 Development Setup (From Source)

*Requires Rust 1.85+, Node.js 20+, and the MSVC C++ toolchain on Windows.*

From a checkout of this repository:

```powershell
npm install
npm run libmpv:setup   # Windows: fetch libmpv-2.dll and generate mpv.lib
npm run tauri:dev
```

`libmpv:setup` downloads an official Windows libmpv build, generates the MSVC
import library from the DLL&rsquo;s exports and stages both next to the debug and
release executables. Those binaries are gitignored; rerun the script on a fresh
checkout. On Linux install `libmpv-dev`, `libwebkit2gtk-4.1-dev`,
`libgtk-3-dev` and the usual Tauri packages instead.

Prefer to review the UI without native dependencies? `npm run dev` serves the
same components in a browser with the demo transport.

### 🔨 Building a Release

```powershell
npm run build:windows                          # NSIS installer (libmpv bundled)
npm run portable -- -Version 1.0.0             # one-directory portable zip
```

On Linux the equivalent commands are:

```bash
npm run build:linux                            # .deb and AppImage bundles
npm run portable:linux                         # one-directory portable tarball
```

Output lands in `src-tauri/target/release/bundle/` and `dist/`. The GitHub
Actions workflow (`.github/workflows/release.yml`) builds both platforms: the
`Windows artifacts` job stages libmpv and produces the installer and portable
zip, the `Linux artifacts` job produces the `.deb`, the portable tarball and the
AppImage, and `Publish release` writes checksums and the changelog. A `v*` tag
releases exactly that tag; a manual run bumps the patch version, pushes the bump
and releases it. Ordinary pushes to `main` only run CI.

---

## 🎯 Usage

1. **Open a file** with `o`, the **Open** button, or by dropping it on the
   window. The first frame is shown paused. To browse a directory instead,
   use **Folder** (top bar) or **Open a folder** (empty stage).
2. **Browse the folder**: the first video by filename opens automatically, and
   the left sidebar lists every video with a cached thumbnail and duration.
   Sort by name, modified date, size or duration; toggle single-column and
   two-column layouts; click a tile to switch videos. If the folder is empty,
   the sidebar says so and the current video stays loaded.
3. **Find the frame**: drag the rail (fast keyframe previews, exact on release),
   use `Shift`/`Ctrl` + arrows for jumps, or step frame by frame with arrows.
4. **Capture** with `s` for the clean frame or `S` for the subtitled version.
   A toast shows the filename, the mode badge and **Open folder**.
5. **Switch tracks** from the subtitle and audio menus; load an external
   subtitle with the file icon in the top bar.
6. **Tune output** in Settings: format, compression, folder and template. The
   preview under the template shows the exact name the next capture will get.

![First run](docs/screenshots/empty-state.png)

**Filename tokens**

| Token | Example | Notes |
| :--- | :--- | :--- |
| `{video_name}` | `Blade_Runner_2049` | Sanitised file name without extension. |
| `{timestamp}` | `00-14-22.418` | `HH-MM-SS.mmm` from the paused PTS. |
| `{frame}` | `3721` | Estimated frame number; VFR files may drift. |
| `{subs_flag}` | `raw` / `subs` | Whether subtitles were composited. |
| `{ext}` | `png` / `jpg` | Matches the selected format. |

Captures are written atomically: a temporary file in the destination folder is
flushed, then renamed; a failed capture never leaves a partial image behind.
Collisions append `_1`, `_2`, … unless overwrite is enabled in the template.

---

## ⚡ Performance & Tuning

| Lever | Where | Effect |
| :--- | :--- | :--- |
| Hardware decoding | Settings &rarr; Performance | Uses D3D11VA/VAAPI through mpv. Off is slower but useful when a driver misbehaves. |
| Render path | Settings &rarr; Performance (Windows) | Auto prefers Direct3D 11 for zero-copy hardware frames and falls back to OpenGL WGL if needed. Forced paths are for troubleshooting; restart the app to apply. |
| Cache profile | Settings &rarr; Performance | Auto selects Low/Balanced/Generous from installed RAM (64/128/256 MiB cache, 5/10/20 s readahead). Larger budgets keep more of a long GOP in memory for backward steps and seeks. |
| Seek debounce | Settings &rarr; Performance | Coalesces drag preview targets; releasing the rail sends an exact landing that capture, stepping and playback wait for. Auto adapts from the last measured seek latency. |
| Frame stepping | Settings &rarr; Performance | Holding an arrow steps at the decoder's pace without building a backlog. Auto uses a faster exact relative seek for backward steps on CFR and falls back to exact `frame-back-step` on VFR; Fast accepts nearest-frame stepping on VFR, Accurate always uses mpv's frame commands. |
| Seek intervals | Settings &rarr; Performance | Short/long jump sizes. Larger jumps mean fewer exact decodes per key press. |
| HDR tone mapping | fixed | `tone-mapping=spline` plus colourspace tagging keeps SDR PNGs from looking washed out. |
| Folder thumbnails | Sidebar | A short-lived headless libmpv instance probes each video (10% in, 320 px wide JPEG) and caches it in the `thumbnails` folder of the app cache directory. Auto runs one probe at a time on low-end machines and two otherwise; playback and captures are untouched. |

- **Scrubbing** uses two tiers: keyframe previews follow the pointer because
  they are several times faster on long GOPs, and the resting frame is always
  an exact seek that finishes at the released target.
- **Backward frame stepping** across a long GOP has to decode from the previous
  keyframe; Auto's relative exact seek is several times faster than
  `frame-back-step` on CFR, while the chosen cache profile's back-buffer keeps
  recent data in memory.
- **`{frame}` is an estimate** on VFR sources. Use `{timestamp}` when the exact
  frame matters.

---

## 🛠️ Troubleshooting

- **The app starts in Demo mode** &mdash; `libmpv-2.dll` is not next to the
  executable. Run `npm run libmpv:setup` (or reinstall) and reopen. The top bar
  shows a **Demo** badge whenever this happens.
- **`npm run doctor`** checks the libmpv staging, finds a debug binary and
  launches it for a few seconds, then prints a clear verdict.
- **Capture fails or the toast says permission denied** &mdash; pick a writable
  folder in Settings &rarr; Output. The folder is created automatically if it
  does not exist.
- **Linux window is blank or crashes with NVIDIA** &mdash; enable **Safe
  graphics** and restart. It sets `WEBKIT_DISABLE_DMABUF_RENDERER=1`, which
  sidesteps a known WebKitGTK/DMA-BUF problem on proprietary drivers.
- **Linux says `libmpv.so.2` is missing** &mdash; install `libmpv2`
  (Debian/Ubuntu) or `mpv-libs` (Fedora). The AppImage bundles its own libmpv
  and does not need the system package.
- **Linux video area stays empty** &mdash; expected for now: the GTK video
  surface is opt-in (`VIDEO_SCREENSHOT_LINUX_OVERLAY=1`) and still needs
  validation on real X11/Wayland hardware. The rest of the player UI works.
- **Settings feel wrong after experimenting** &mdash; **Reset all** restores the
  defaults; keybind defaults are merged back through the same button.
- **No update indicator appears** &mdash; the check runs after launch and every
  six hours; use **Check for updates** in **Settings &rarr; Updates** to check
  immediately. A failed check shows the network error there.
- **An update cannot be installed** &mdash; only the Windows installer and the
  Linux AppImage self-update. The AppImage's folder must be writable; portable
  builds and `.deb` packages link to the release page instead.

### Status

Windows x64 is the primary target and the release build links and bundles
libmpv. The Linux build compiles and its GTK/WebKitGTK UI runs (verified in
WSLg and under Xvfb), but the experimental `GtkOverlay` + `GtkGLArea` video
surface reparents the WebView and stopped painting under software GL, so it is
gated behind `VIDEO_SCREENSHOT_LINUX_OVERLAY=1`. Without it Linux shows the
player UI with an empty video area; treat the surface as unvalidated on real
X11/Wayland hardware. Details and the remaining checklist are in
[DESIGN.md](DESIGN.md).

---

## 🙏 Credits

- **[mpv / libmpv](https://mpv.io/)** &mdash; playback, subtitle rendering, HDR
  tone mapping and the screenshot pipeline. Prebuilt Windows binaries come from
  [shinchiro/mpv-winbuild-cmake](https://github.com/shinchiro/mpv-winbuild-cmake).
- **[FFmpeg](https://ffmpeg.org/)** &mdash; decoding and demuxing inside libmpv.
- **[Tauri](https://tauri.app/)** &mdash; the desktop shell, IPC and bundling.
- **[React](https://react.dev/)**, **[TypeScript](https://www.typescriptlang.org/)**
  and **[Tailwind CSS](https://tailwindcss.com/)** &mdash; the interface.
- **[Zustand](https://zustand.docs.pmnd.rs/)** &mdash; UI state.
- **[Lucide](https://lucide.dev/)** &mdash; icons.
- **Space Grotesk** and **JetBrains Mono** (via Fontsource) &mdash; typography.

## 🪪 License

MIT for this codebase; see [LICENSE](LICENSE).

> Prebuilt libmpv binaries are GPL or LGPL depending on the build.
> `libmpv:setup` uses the build published by shinchiro; check its licence and
> FFmpeg configuration before redistributing binaries built with it.
