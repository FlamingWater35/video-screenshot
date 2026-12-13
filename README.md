# Video Screenshot

Frame-accurate screenshots from any video, at native resolution, with optional
burned-in ASS/SSA/PGS subtitles. Built with Tauri v2, embedded libmpv and
React.

**Current version: 1.0.0** — the Windows x64 installer and a portable zip are
published automatically on every push to `main`.

![Video Screenshot icon](src-tauri/icons/256x256.png)

## Screens

| First run | Demo transport |
| --- | --- |
| ![Empty state](docs/screenshots/empty-state.png) | ![Demo transport](docs/screenshots/demo.png) |

| Settings · output | Settings · keybinds |
| --- | --- |
| ![Output settings](docs/screenshots/settings-output.png) | ![Keybind settings](docs/screenshots/settings-keybinds.png) |

## Why

Most screenshot tools grab the viewport, round seeks to keyframes, or ignore
subtitle styling. Video Screenshot drives libmpv in-process, so:

- MKV/MP4/HEVC/AV1/VP9/H.264 all play and capture identically,
- ASS positioning, karaoke, embedded fonts and PGS bitmaps are rendered
  exactly like playback,
- scrubbing is fast and frame stepping is exact,
- HDR10/HLG sources are tone-mapped for SDR output,
- the saved image is the decoded frame at source resolution — never the preview.

## Quick start

Prerequisites: Rust 1.85+, Node.js 20+, and the MSVC C++ toolchain (Visual
Studio Build Tools) on Windows. Linux needs `libmpv-dev`,
`libwebkit2gtk-4.1-dev` and `libgtk-3-dev`.

```bash
npm install
npm run libmpv:setup   # Windows: fetch libmpv-2.dll + generate mpv.lib
npm run tauri:dev
```

Prefer the UI without native dependencies? `npm run dev` opens the browser
demo transport with the same components.

`libmpv:setup` downloads the official Windows libmpv build, generates the
MSVC import library, and copies the DLL next to debug/release binaries. Those
files are gitignored; rerun the script on a fresh checkout.

## Usage

| Action | Shortcut |
| --- | --- |
| Play / pause | `Space` |
| Step frame | `←` / `→` (`,` / `.`) |
| Seek short | `Shift + ←` / `Shift + →` |
| Seek long | `Ctrl + ←` / `Ctrl + →` |
| Capture frame | `s` |
| Capture with subtitles | `S` / `Shift + s` |
| Toggle subtitles | `v` |
| Settings | `c` |
| Fullscreen | `f` |
| Open file | `o` |

Output format, compression, folder and filename template (with
`{video_name}`, `{timestamp}`, `{frame}`, `{subs_flag}`, `{ext}`) live in the
Settings drawer.

## Development

```bash
npm run typecheck     # TypeScript
npm test              # Vitest
npm run build         # production frontend
npm run rust:check    # cargo check
npm run rust:test     # capture-naming unit tests (no libmpv needed)
npm run libmpv:setup  # stage libmpv for local builds
npm run build:windows # NSIS installer with the bundled libmpv DLL
npm run portable -- -Version 1.0.0  # one-directory portable zip
```

Architecture and design decisions: [DESIGN.md](DESIGN.md). Contributor and
agent rules: [AGENTS.md](AGENTS.md).

## Releases

`.github/workflows/release.yml` publishes on every push to `main`:

1. computes the next patch version from the latest `v*` tag (the first release
   is `1.0.0`),
2. stages libmpv, builds the NSIS installer and a portable zip, and adds
   SHA-256 checksums,
3. creates a GitHub release whose changelog lists the commits since the last
   tag,
4. commits the released version back to `main` so the repository version
   tracks the latest release.

**Installer** (`Video Screenshot_1.0.0_x64-setup.exe`) installs the app and
copies `libmpv-2.dll` beside the executable. **Portable**
(`VideoScreenshot_1.0.0_x64_portable.zip`) is a single directory: unzip, run
`VideoScreenshot.exe`, no admin rights or registry entries.

## Status

Windows is the primary target: the release build links and bundles libmpv, and
the engine falls back to the demo transport if the DLL is missing. The Linux
GTK/Wayland surface layer is implemented but awaits validation on real X11 and
Wayland sessions; see `DESIGN.md` §11 for the checklist and known gaps.

## Licence

MIT for this codebase. Note that prebuilt libmpv binaries are GPL or LGPL
depending on the build; review bundling terms before distributing.
