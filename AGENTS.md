# AGENTS.md

Working guide for humans and coding agents in this repository. Read it before
changing code; `DESIGN.md` explains the architecture and the reasons behind it.

## What this project is

**Video Screenshot** is a Tauri v2 desktop app (Windows + Linux) for extracting
single frames from video at the source resolution, optionally with
burned-in ASS/SSA/PGS subtitles. Playback, subtitle rendering and capture all
run inside an embedded `libmpv`; React only drives transport and settings. The
left folder sidebar lists the videos in a chosen folder with cached thumbnails
so a whole directory can be browsed without leaving the player.

## Non-negotiable product rules

1. **What you see is what you save.** A capture uses the exact paused frame
   decoded at source resolution, not the viewport. Never downscale with
   `vf`/`scale` filters; the preview is rendered at the viewport size (D3D11
   `vo=gpu`+`wid` on Windows, WGL/GTK render context on the OpenGL paths).
   `screenshot-to-file` always sees the native frame. Do not reintroduce
   preview scaling/FBOs: that setting was intentionally removed.
2. **Atomic writes.** Capture to a temporary file in the destination directory,
   verify it is complete, then rename. Never leave a partial image behind.
3. **The IPC contract is shared.** `src/lib/types.ts`, `src-tauri/src/ipc.rs`,
   `src/lib/bridge.ts` and `src-tauri/src/commands.rs` must agree on names
   (`camelCase` on the wire) and shapes. Add a `PlayerEvent` variant in one
   place and you are not done until all four are updated.
4. **`s` and `S` are different shortcuts.** `s` captures without subtitles,
   `S`/`Shift+s` captures with subtitles. Never fold case when matching, and
   never fire global hotkeys while focus is in an input, textarea, select or
   contenteditable element.
5. **The demo transport stays honest.** `src/lib/demo-engine.ts` must emit the
   same events, in the same order, as the native engine. It is how the UI is
   reviewed and tested without a GPU or `libmpv-2.dll`.
6. **Settings are saved automatically.** No "Apply" buttons. Persist through
   `useSettingsPersistence` + `settings-storage.ts`; the store is the source of
   truth at runtime.
7. **Overlays above the native video must be registered.** The top bar, folder
   sidebar, transport dock and docked settings drawer are laid out around
   `VideoSurfaceArea` in normal flow. On Windows the native video is a
   child window above WebView2 and reports its rectangle through
   `set_video_bounds`; `set_video_visible` hides it for loading/empty stages
   and the platform forwards mouse gestures as `video-*` events (`listen` in
   `VideoSurfaceArea`). Transient HTML overlays that need to paint above the
   frame (transport menus, tooltips, timeline hover label, capture toasts) register their
   visible element with `useVideoOverlay` from `src/lib/video-overlays.ts`.
   That module sends stage-relative unclipped rects and each element's border
   radius to `set_video_overlays`; Windows cuts matching rounded holes out of
   both native video windows with `SetWindowRgn`. Do not position HTML over the
   video without registering it, and do not clamp menus into the dock as a
   workaround; the Linux command is a no-op because the WebView already paints
   above the GL area. Capture toasts float above the transport dock's top edge
   over the bottom-right of the stage without changing its bounds; keep them
   out of the flex flow and register every visible toast item. Capture feedback
   belongs on the chrome/toast overlay.
8. **The folder browser is part of the layout.** `FolderSidebar` sits in normal
   flow to the left of the video, not on top of it. Selecting a folder opens
   the first video by filename (A–Z) when at least one video exists; the chosen
   sort only changes the sidebar order. Sort, layout and thumbnails never
   change the playback engine or the captured frame. The sidebar can collapse
   to a 40 px reopen rail; that preference is persisted with sort and layout.
9. **Performance is automatic by default, accuracy at rest is not negotiable.**
   Dragging the timeline plays fast two-tier previews: keyframe-only
   `absolute+keyframes` seeks while the pointer moves, followed by an
   `absolute+exact` landing on release or when the burst settles. The exact
   landing is always owed; never replace it with a keyframe or skip it based on
   `time-pos`. Capture, stepping, playback and every non-drag seek wait for the
   exact frame. `engine/performance.rs` owns the auto policies
   and mirrors them in `src/lib/performance.ts`: Windows Auto prefers D3D11
   with WGL as fallback; cache profile follows installed RAM (≤8 GiB Low,
   ≤16 GiB Balanced, otherwise Generous; 64/128/256 MiB budgets); thumbnail
   probes use one worker on low-end machines and two otherwise; preview seek
   debounce follows the last measured latency automatically. Render path and cache profile
   are read from the persisted settings file in Rust before the surface is
   created, so changing them applies on the next launch. Keep both copies of
   the policy and their tests in sync.
   Frame stepping uses one automatic policy: forward steps use mpv
   `frame-step`; backward steps use an exact relative seek by
   `1/fps` on constant-frame-rate video and the exact `frame-back-step` on VFR.
   Never make stepping keyframe-only or approximate. Short and long seek
   shortcuts use fixed 5 s and 30 s intervals; there are no input/seeking
   tuning controls in Settings.

## Requirements

- Rust 1.85+ (MSVC toolchain on Windows), Node.js 20+.
- Windows: `libmpv-2.dll` next to the executable (see
  `src-tauri/resources/README.md`). Without it the app starts in demo mode.
- Linux: `libmpv-dev`, `libwebkit2gtk-4.1-dev`, `libgtk-3-dev`, plus the usual
  Tauri Linux packages.

## Commands

| Goal | Command |
| --- | --- |
| Dev server (browser demo) | `npm run dev` |
| Desktop dev app | `npm run tauri:dev` |
| Typecheck | `npm run typecheck` |
| Unit tests (Vitest) | `npm test` |
| Production frontend build | `npm run build` |
| Format | `npm run format` |
| Rust typecheck | `npm run rust:check` |
| Rust unit tests (no libmpv needed) | `npm run rust:test` |
| Regenerate icons | `python scripts/generate-icons.py` |
| Restore workspace skills | `npm run skills:install` |
| Stage libmpv (Windows) | `npm run libmpv:setup` |
| NSIS installer with libmpv | `npm run build:windows` |
| Portable zip | `npm run portable -- -Version 1.0.0` |
| Linux .deb + AppImage | `npm run build:linux` |
| Linux portable tarball | `npm run portable:linux` |
| Diagnose startup problems | `npm run doctor` |

`npm run rust:test` runs the pure `capture-naming` crate. Building or testing
the main crate on Windows links against `mpv.lib`, which is not vendored; use
`cargo check` unless you have run `npm run libmpv:setup`.

## Repository layout

```text
src/                      React 19 + TypeScript frontend
  components/             Shell, transport, settings, chrome
  hooks/                  Bridge channel, hotkeys, drag & drop
  lib/                    IPC types, bridge, demo engine, folder sorting, helpers
  stores/                 Zustand: player (60 Hz), settings, folder browser, toasts
src-tauri/
  src/engine/             libmpv engine, event pump, capture pipeline
  src/folder.rs           Folder listing + cached headless thumbnail probes
  src/platform/           Windows child surface above WebView2, Linux GTK overlay
  src/commands.rs         Tauri commands (names match bridge.ts)
  src/ipc.rs              Serde mirrors of types.ts
  crates/capture-naming/  Pure filename/timestamp rules + tests
  resources/              libmpv DLL/import lib (gitignored; see setup script)
  nsis/                   NSIS installer hooks (DLL beside the exe)
scripts/                  Icon generator
docs/screenshots/         README screenshots
.agents/skills/           Workspace skills (gitignored; restored by skills-lock.json)
```

## Working agreements

### Frontend

- Function components, hooks, strict TypeScript. No `any` without a comment.
- Style with the Tailwind v4 theme tokens in `src/styles.css`
  (`bg-panel`, `text-muted`, `border-line`, `text-amber`, …). No raw hex in
  components and no new fonts without a design review.
- Reuse `components/ui/primitives.tsx` for buttons, switches, sliders, fields.
- Keep 60 Hz playback values out of broad subscriptions: leaf components that
  need `timePos` subscribe to it individually.
- Frame steps are serialized. OS key-repeat is ignored while a step is in
  flight (so holding an arrow advances at decoder pace without a backlog), and
  any seek, jump, capture or file switch cancels queued steps. Consecutive
  backward taps coalesce into one exact `count / fps` relative seek on CFR
  video; forward and VFR steps stay one at a time. Do not cancel discrete taps
  on key-up. `stepDirection` keeps the active step button highlighted across
  the gaps in a held key press (plus a short linger) instead of flashing a
  pending count. While a step gesture is active, ignore mpv's transient
  `paused: false` report so the play/pause button does not flicker.
- Drag previews are keyframe-only and may overlap; discrete navigation, clicks
  and the first real drag move dispatch immediately, while a release or another
  exact seek is dispatched at once. Every preview target is followed by an
  exact landing at the final target; `settleExactSeek()` awaits it before
  capture, stepping, playback or other position-dependent work. Seeks are
  asynchronous commands identified by an id; `seekSettled` reports the settled
  id and must not be inferred from `seeking: false` alone. A pointer-down
  without movement must not send a scrub seek.
- Menus and tooltips may extend over the video, but every visible overlay must
  be registered with `useVideoOverlay(ref, active)`. `Tip` registers only while
  hovered, `Menu` while open, and the timeline hover label while visible; a
  focused button must not keep a tooltip visible. The overlay module tests
  `[data-video-stage]` overlap, sends each
  unclipped rect plus the computed border radius, and updates the native window
  region while at least one is active. Windows intersects the rounded hole with
  the surface, so edges clipped by the stage stay square. If you add a new
  popover or transient overlay, mark the video stage hookup in the same way or
  it will be hidden behind the Windows video child.
- Opening or switching a video sets `status: "loading"` with `loadingPath`;
  `VideoSurfaceArea` shows `LoadingStage` (never `EmptyStage`), and the top
  bar, transport dock and its controls render skeleton/busy states. Give any
  new control a loading state rather than only a disabled state.
- Icons come from `lucide-react`; the icon set is intentionally small.
- Folder state lives in `stores/folderStore.ts`; the sidebar reads
  `settingsStore.folderBrowser` for the persisted sort, layout and collapsed
  state. Duration sorting probes thumbnails for every entry, while the default
  sorts request thumbnails lazily as tiles enter view.

### Rust

- `AppError` is the only error type crossing IPC; it serializes to
  `{ code, message }`. No `unwrap()`/`expect()` in command paths.
- Playback `mpv_*` interaction lives in `engine/`; commands stay thin.
  `folder.rs` may own a short-lived headless libmpv instance for thumbnails.
  The event thread only calls `mpv_wait_event` and pushes to the channel; never
  block it on UI work.
- Keep `cargo clippy` clean. Prefer explicit types when libmpv's generic API
  needs a turbofish (`render::<()>`).
- Capture invariants live in `engine/capture.rs`; keep filename rules in
  `capture-naming` so they stay unit-testable.
- Capture format is explicit: set `screenshot-format` plus the matching
  `screenshot-png-compression` / `screenshot-jpeg-quality` /
  `screenshot-webp-quality` before every screenshot. Keep the real extension on
  the temporary file (`.tmp_<uuid>.<ext>`) because mpv picks the encoder from
  it, and verify the produced file's magic bytes before the atomic rename.
  WebP capability is probed once with a tiny headless mpv still image and
  reported through `RuntimeInfo.webpSupported`; mpv exposes the WebP option even
  when its FFmpeg build lacks the `libwebp` encoder, so option presence alone is
  not proof.

### Folder browser

- `list_folder_videos` returns immediate child files whose extension is in
  `VIDEO_EXTENSIONS` (case-insensitive); keep that Rust list in sync with
  `src/lib/types.ts`.
- Thumbnails are generated by `folder.rs` in a separate headless mpv instance
  (`vo=null`, `audio=no`, `pause=yes`, `screenshot-sw=yes`,
  `vf=scale=320:-2`, JPEG quality 75) and cached as `<sha256>.jpg` + `.json`
  metadata in the app cache directory's `thumbnails` folder. Never use the main
  engine for
  thumbnails: it would interrupt playback and the paused capture frame.
- The frontend queue runs at most the runtime's `thumbnailConcurrency` probes
  at once (one on low-end machines, otherwise two). Keep thumbnail data URLs
  out of persisted settings; only `folderBrowser.sort`,
  `folderBrowser.layout` and `folderBrowser.sidebarCollapsed` are saved.
- `FolderSidebar` keeps its header collapse button while expanded and renders a
  slim 40 px rail with the expand button while collapsed. Both use the normal
  flex flow, so the video stage resizes through the existing bounds observer.
- `FolderThumbnail` requests on visibility via `IntersectionObserver`.
  `FolderSidebar` requests all entries only for duration sorts.

### Updater

- The updater is implemented in `src-tauri/src/updater.rs`; do not add
  `tauri-plugin-updater`. Releases are not code-signed, and portable / `.deb`
  builds must show a release link instead of self-updating.
- Network and disk work runs through `spawn_blocking`; progress reaches the UI
  over a Tauri `Channel<UpdateProgress>`.
- A download is only installable after its byte count, SHA-256 (from the
  release's `SHA256SUMS.txt`) and executable magic (`MZ` / ELF) are verified.
  `updater_apply` re-hashes before installing. Do not bypass these checks.
- Self-update is supported only for Windows NSIS installs (`uninstall.exe`
  beside the executable) and Linux AppImages (`APPIMAGE` points at the file).
  Portable builds, `.deb` and the portable tarball fall back to the release
  link.
- Release notes are generated by the workflow's "Assemble release notes" step:
  `## Downloads`, `### Windows` and `### Linux` build/file tables linked to the
  release assets, a `SHA256SUMS.txt` link, then `## Changes` with commit lines.
  Keep this structure when changing the release workflow.
- Bump versions with `node scripts/set-version.mjs <version>` so
  `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`,
  `src-tauri/Cargo.lock` and `src-tauri/tauri.conf.json` stay in sync. The
  release workflow's `prepare` job validates them.

### Dependencies

Do not add a dependency for something the platform or an existing crate
already provides. If you must, state the reason in the commit message.

### Bundling and releases

- `libmpv-2.dll`, `mpv.lib`, `mpv.def` and `resources/.cache/` are gitignored.
  Never commit them; `scripts/setup-libmpv.ps1` reproduces them.
- The installer gets libmpv through `tauri.bundle.conf.json`
  (`bundle.resources`) plus the NSIS hook that copies it beside the exe. It is
  passed explicitly with `--config`; do not rename it to
  `tauri.windows.conf.json`, because Tauri merges that file into every Windows
  build and then `cargo check` demands the gitignored DLL on clean checkouts.
- Windows portable builds are a flat directory (exe + DLL + README + LICENSE)
  zipped by `scripts/package-portable.ps1`. Linux builds a `.deb`, an AppImage
  and a portable tarball (binary + desktop entry + README) through
  `scripts/package-portable-linux.sh`. The `.deb` and tarball use the system
  libmpv2/WebKitGTK; the AppImage bundles libmpv, WebKitGTK and GTK.
- A missing optional mpv option must not fail startup: `MpvEngine::new`
  skips `OptionNotFound` base options because distro libmpv versions differ
  (the Ubuntu 24.04 AppImage bundles mpv 0.37, which lacks
  `background-color`). Do not re-add a strict `?` on `set_option`.
- On Linux, `vo` is `libmpv` only when `VIDEO_SCREENSHOT_LINUX_OVERLAY=1`
  (the GTK render context exists); otherwise it is `vo=null`. libmpv 0.37
  refuses `vo=libmpv` without a render context and never loads media.
- `.github/workflows/release.yml` runs on `v*` tag pushes and manual dispatch,
  never on ordinary pushes to `main`. Jobs: `prepare` resolves the version
  (tag runs must match the tag, manual runs bump the patch and push the commit
  back), `windows` and `linux` build their installers and portable packages,
  and `publish` collects both artifacts, writes checksums and the changelog
  since the previous tag. The release tag for a manual run is created by
  `gh release create --target` at the bump commit, not by a tag push.

## Definition of done

Run the narrowest set that covers your change, then the full set before a PR:

```powershell
npm run typecheck
npm test
npm run build
npm run rust:check
npm run rust:test
npx prettier --check .
npm run build:windows   # when touching packaging or native resources
```

Manual smoke test for playback/capture changes:

1. Open an MKV with ASS subtitles; confirm the video fills the area between
   the top bar and the transport dock, that clicking/double-clicking it
   toggles playback/fullscreen, that the docked Settings drawer shrinks the
   video viewport instead of covering it, and that capture toasts float over
   the frame without resizing or moving it.
2. Drag the seek bar (fast keyframe previews while moving, exact frame on
   release), then step forward/backward across a GOP. Holding an arrow should
   keep one step button highlighted without flashing numbers or flipping the
   play/pause icon; tooltips should disappear when the pointer leaves even if
   the button still has keyboard focus.
3. Capture with `s` and `S`; verify the preview frame and the saved file match,
   including ASS styling/PGS bitmaps, and that collision suffixes appear. Try
   JPEG, PNG and (when offered) WebP; confirm the saved bytes really are the
   selected format and that quality/compression changes the file size.
4. Switch **Render path** / **Cache profile**, restart the app, and confirm the
   runtime row, surface and capture still work; the saved image
   must remain native resolution.
5. Toggle subtitles/audio tracks, load an external subtitle, restart the app and
   confirm settings persist.
6. Open **Settings → Updates** and run **Check for updates**; a release with a
   newer version should mark the Settings icon with an amber dot. For
   self-update builds, confirm the download progress bar and restart
   confirmation appear; for portable builds, confirm the release link is shown.
7. Open a folder with several videos: the first by filename opens paused, the
   left sidebar shows thumbnails and durations, sorting and the one/two-column
   toggle reorder the list, and clicking a tile switches the video. Choose an
   empty folder and confirm the video stays open with an empty-folder message.
   Switch sort/layout, collapse and re-expand the sidebar, restart the app and
   confirm the preferences persist.

## Platform notes

- **Windows:** the libmpv surface is a `WS_CHILD` native video child of the
  Tauri window placed above WebView2 and clipped to the video viewport. Do not
  move it below the WebView: DWM blur-behind drops child content placed under
  a transparent WebView2. The viewport is stored as physical margins from the
  client edges and re-synced synchronously on `Resized` / `ScaleFactorChanged`;
  layout changes still arrive through `set_video_bounds`, and
  `set_video_visible` hides the surface while an HTML loading/empty stage
  owns the viewport; `player_open_file` also hides it before starting a new
  load. D3D11 mpv creates its own child output window, so
  `platform/windows.rs` subclasses it—and re-enables it, because mpv creates
  the D3D11 child disabled—to receive clicks/double-clicks/pointer moves and
  forward them as Tauri `video-*` events; the cursor idle state uses
  `set_video_cursor_hidden`. Never position it by JS polling.
  **Auto prefers D3D11:** a `vo=gpu` + `wid` STATIC-window path
  (`gpu-api=d3d11`, `screenshot-sw=yes`); if the surface handle cannot be
  attached it falls back to a WGL render context
  (`vo=libmpv`, `screenshot-sw=no`) which renders directly at the viewport
  size. There is no preview FBO or preview-scale percentage. Explicit
  `renderPath` values are honored (`d3d11` or `opengl`), and a failed explicit
  path also falls back so the window is never left blank.
  Set the window's `backgroundColor` (`#07080a`) alongside `transparent:
  false`, and keep the app shell, `html` and `body` opaque: resizing an
  unpainted WebView2 otherwise flashes white. Keep panels solid without
  `backdrop-filter`; the drawer is a flush `ink` column. Do not reintroduce
  translucent chrome, and keep the engine `vo=gpu` / `hwdec=auto-safe` path
  (the startup log reports `hwdec-current` and `demuxer-max-bytes`) intact.
  `set_video_overlays` stores active overlay rectangles and border radii
  (stage-relative CSS pixels), scales them by the window scale factor, and
  applies the same `SetWindowRgn` region to the native host and mpv's output
  child. Rounded holes use `CreateRoundRectRgn`; unclipped rects keep corners
  square where the stage clips them. Child windows are not clipped by their
  parent's region, so both must be updated; an empty list restores the full
  region. With the cut-outs, mouse events over a menu reach WebView2 and the
  menu items stay clickable. The overlay watcher only runs a
  `requestAnimationFrame` measurement loop while an overlay is active; keep it
  that way so idle playback stays untouched.
- **Linux:** the app builds and its GTK UI runs (verified in WSLg/Xvfb), but
  the `GtkOverlay` + `GtkGLArea` video surface is opt-in via
  `VIDEO_SCREENSHOT_LINUX_OVERLAY=1` and has not worked under software GL;
  it still needs a physical X11/Wayland session. The overlay renders directly
  at the GL area's physical size (no preview FBO). Keep changes conservative
  and note validation status in PRs.
- **Locale:** `LC_NUMERIC` must be `C` before `mpv_create()`. GTK resets the
  locale, so `force_c_locale()` runs after GTK initialisation.
- **NVIDIA + WebKitGTK:** the app sets `WEBKIT_DISABLE_DMABUF_RENDERER=1` when a
  PCI vendor `0x10de` is detected.

## Git

- Conventional Commits (`feat:`, `fix:`, `docs:`, `chore:`, `test:`, `ci:`).
- One logical change per commit; keep the tree buildable at every commit.
- Never commit `dist/`, `target/`, `.npm-cache/`, `libmpv-2.dll` or
  `.agents/skills/`.

## Workspace skills

Installed with `npx skills add … --copy` and pinned in `skills-lock.json`:
`tauri-v2`, `rust-best-practices`, `vercel-react-best-practices`,
`frontend-design`, `tailwind-4-docs`. Restore them with `npm run skills:install`.
