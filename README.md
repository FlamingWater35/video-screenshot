# Video Screenshot

Frame-accurate screenshots from any video, at native resolution, with optional
burned-in ASS/SSA/PGS subtitles. Built with Tauri v2, embedded libmpv and
React.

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

Prerequisites: Rust 1.85+, Node.js 20+. On Windows, put `libmpv-2.dll` next to
the executable (see `src-tauri/resources/README.md`). On Linux install
`libmpv-dev`, `libwebkit2gtk-4.1-dev` and `libgtk-3-dev`.

```bash
npm install
npm run tauri:dev
```

Prefer the UI without native dependencies? `npm run dev` opens the browser
demo transport with the same components.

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
```

Architecture and design decisions: [DESIGN.md](DESIGN.md). Contributor and
agent rules: [AGENTS.md](AGENTS.md).

## Status

Windows is the primary, exercised target. The Linux GTK/Wayland surface layer is
implemented but awaits validation on real X11 and Wayland sessions; see
`DESIGN.md` §11 for the checklist and known gaps.

## Licence

MIT for this codebase. Note that prebuilt libmpv binaries are GPL or LGPL
depending on the build; review bundling terms before distributing.
