# Changelog

All notable changes to Video Screenshot are listed here. Versions follow
[Semantic Versioning](https://semver.org/); the first release is `1.0.0`.

## 1.2.0 — 2026-12-15

### Added

- In-app updates for installed Windows builds and Linux AppImages. The app
  checks GitHub releases about a second after launch and every six hours,
  shows an amber dot on the Settings icon when an update is available, and in
  **Settings → Updates** offers **Update to vX.Y.Z** with a download progress
  bar. After verifying the download against the release's `SHA256SUMS.txt`, it
  asks for confirmation before installing and restarting. Portable builds,
  `.deb` packages and portable tarballs show an **Open latest release** button
  instead.
- A new **Updates** tab in Settings with automatic and manual checks, version
  information, download progress, restart confirmation, retryable errors and a
  link to the release page.

### Changed

- Release notes now start with `Downloads` tables for Windows and Linux with
  direct links to every artifact and `SHA256SUMS.txt`, followed by the
  `Changes` commit list.
- The Linux release build installs `libssl-dev` for the updater's HTTPS
  client.

## 1.1.4 — 2026-12-15

### Added

- Preview scale modes are now **Auto**, **100%**, **80%** and **60%** of the
  video viewport. Auto starts at 100% and adapts to seek latency, showing the
  current percentage and the last measured seek.

### Changed

- Preview downscaling no longer shrinks the video region inside the viewport:
  libmpv renders into an offscreen FBO at the selected percentage and the image
  is scaled up to fill the area. Captures remain full-resolution native frames
  (including ASS/PGS subtitles when requested).
- Existing saved preview preferences (`native`, `1080`, `720`, `540`) migrate
  to Auto.

## 1.1.3 — 2026-12-15

### Fixed

- Linux media loading with libmpv 0.37 (Ubuntu 24.04, including the AppImage
  and `.deb`): `vo=libmpv` without a render context failed to initialize and
  the file never loaded, leaving the transport at `--:--:--`. The engine now
  uses `vo=null` unless `VIDEO_SCREENSHOT_LINUX_OVERLAY=1` enables the GTK
  render context. Capture still works through `screenshot-sw=yes`.
- The release smoke test now generates a short clip, opens it in the AppImage
  and fails unless the engine logs `media loaded:` (in addition to the
  demo-mode check).

## 1.1.2 — 2026-12-15

### Fixed

- The AppImage no longer starts in demo mode on Ubuntu 24.04 builds. Its
  bundled libmpv 0.37 does not support the optional `background-color` option;
  startup now skips unsupported options instead of failing engine
  initialization.
- The Linux release job smoke-tests the AppImage under Xvfb before uploading
  and fails if the engine reports demo mode.

### Changed

- Documentation now matches packaging: the AppImage bundles libmpv, WebKitGTK
  and GTK, while the `.deb` and portable tarball use the system libraries.

## 1.1.1 — 2026-12-14

### Fixed

- The Linux job picked the first `*.AppImage` under the bundle directory with
  `find`, which matched the 19.8 MB `linuxdeploy` helper in `tools/` instead of
  the application. It now selects the top-level bundle and extracts the
  AppImage to assert that `usr/bin/video-screenshot` exists before uploading.
- The Linux job has a 45-minute timeout so a slow `apt-get` cannot hang the
  release indefinitely.

## 1.1.0 — 2026-12-14

### Added

- Linux release artifacts: a `.deb` installer, a portable `.tar.gz` directory
  and a single-file AppImage, built next to the Windows installer and portable
  zip in every release.
- `npm run build:linux` and `npm run portable:linux` for local Linux packaging.

### Changed

- The release workflow now has `prepare`, `windows`, `linux` and `publish`
  jobs. Both platforms upload artifacts; `publish` merges them, writes one
  `SHA256SUMS.txt` and creates the release. Tag pushes release exactly that
  tag; manual runs bump the patch, push the bump and create the tag through
  `gh release create --target`.

## 1.0.2 — 2026-12-14

### Fixed

- Clean checkouts pass `cargo check`: the bundled-DLL bundle config no longer
  uses the auto-merged `tauri.windows.conf.json` name.
- The release job's libmpv staging works on shared runners (authenticated API,
  release-page fallback, pinned bsdtar, 7-Zip retry, baseline build preference)
  and reports failures as a check annotation.

### Changed

- Releases are built from `v*` tag pushes or manual dispatch only; ordinary
  pushes to `main` run CI without publishing.

### Build

- `build:windows` and the release workflow pass `tauri.bundle.conf.json`
  explicitly.

## 1.0.0 — 2026-12-14

Initial release.

### Added

- In-process libmpv player: MKV/MP4/MOV/WebM/TS and H.264/HEVC/AV1/VP9/ProRes
  playback with hardware decoding (`hwdec=auto-safe`).
- Frame-accurate capture with `screenshot-to-file` in `video` and `subtitles`
  modes; saved images always use the source resolution, never the preview.
- ASS/SSA (including embedded fonts, positioning and karaoke) and PGS bitmap
  subtitle compositing for subtitled captures.
- Transport bar with exact, throttled drag seeking, frame stepping, keyframe
  cache tuning and 0.25×–4× speed.
- Output settings: PNG/JPEG, PNG compression, JPEG quality, high-bit-depth,
  colorspace tagging, folder picker and filename templates with collision
  suffixes.
- Playback settings: hardware decoding, preview scale (render-time only, native
  capture unaffected), configurable short/long seek intervals and a Linux
  safe-graphics toggle.
- Remappable keyboard shortcuts with conflict detection; `s` (raw) and `S`
  (subtitled) are distinct bindings.
- Track switching, external subtitles and automatic settings persistence.
- Toast feedback with **Open folder**, capture flash and drag-and-drop input.
- Windows NSIS installer and portable zip with a bundled libmpv runtime.
- Linux build fixes (gtk-rs 0.18 APIs), with the GTK video surface gated
  behind `VIDEO_SCREENSHOT_LINUX_OVERLAY=1` while it awaits real X11/Wayland
  validation; the UI itself runs in WSLg/Xvfb.
- GitHub Actions release workflow: version from tags, installer + portable
  assets, SHA-256 checksums, changelog from commits and a version commit-back.

### Notes

- Windows x64 is the primary supported target; the Linux GTK/WebKitGTK surface
  layer is implemented but not yet validated on physical X11/Wayland sessions.
- Without `libmpv-2.dll` the app falls back to a demo transport.
