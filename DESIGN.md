# DESIGN

Architecture, interaction and visual design for **Video Screenshot**, a
frame-accurate screenshot tool built on Tauri v2, `libmpv` and React.

## 1. Problem and product shape

Screenshotting a video frame is easy until the source is real-world: 10-bit HDR
MKVs, VFR screen recordings, ASS subtitles with karaoke and embedded fonts, PGS
bitmaps from Blu-ray, long-GOP HEVC/AV1. Naive approaches fail in familiar ways:
`<video>` cannot render ASS; `ffmpeg -ss` rounds to keyframes; screenshotting
the viewport gives a downscaled, toolbar-shadowed image.

The product is therefore a small, focused editing bay:

- open a file (picker, drag & drop, CLI argument),
- scrub fast, land exactly, step frame by frame,
- press `s` (raw) or `S` (with subtitles),
- get a native-resolution PNG, JPEG or WebP (when supported) in a template-defined path, with a toast and
  "Show in folder".

Everything else — settings, keybinds, HDR tone mapping, track selection — serves
that loop.

## 2. Engine choice

Embedded **libmpv** via the `libmpv2` crate, in-process.

| Alternative | Why not |
| --- | --- |
| HTML5 `<video>` | No ASS/PGS styling, no HDR tone mapping, limited codecs, imprecise seeking. |
| Custom FFmpeg + libass renderer | Months of work: clock sync, hwdec interop, font extraction, PGS palettes, seek state machine. |
| `mpv` subprocess over JSON IPC | Orphan-process lifecycle, slower IPC, `--wid` breaks on Wayland, no in-memory event ordering. |
| Embedded libmpv | Full codec/container support, libass/PGS and baked-in fonts, `hr-seek`, frame stepping, HDR handling, one process. |

The engine is created once and leaked for the process lifetime
(`&'static Mpv`). This keeps the Linux render context borrow-legal without
self-referential structs and costs one handle.

## 3. Rendering: native GPU surface above the WebView, inside the app window

The window is opaque. The React UI occupies the whole window; on Windows the
video surface is a native child window of the Tauri window placed *above*
WebView2 and clipped to the video viewport. Nothing in the DOM can overlap
that child, so chrome and feedback live in the surrounding layout.

```
┌──────────────────────────────────────────────┐
│ Tauri window (opaque)                        │
│  WebView2 (React, below the video child)     │
│   top bar · folder sidebar · transport       │
│   docked settings column · floating toasts   │
│  ┌────────────────────────────────────────┐  │
│  │ native libmpv child HWND (above WebView)│ │
│  └────────────────────────────────────────┘  │
└──────────────────────────────────────────────┘
```

Consequences that the UI must respect:

- the video is *not* a DOM element; `VideoSurfaceArea` occupies the viewport
  between the top bar, sidebar/settings columns and transport dock, reports its
  rectangle through `set_video_bounds`, and shows/hides the child with
  `set_video_visible`,
- clicks, double-clicks and pointer movement over the child arrive from the
  platform layer as `video-click`, `video-double-click` and
  `video-pointer-move` Tauri events rather than as DOM events; the cursor idle
  state is mirrored back with `set_video_cursor_hidden`,
- persistent chrome is ordinary DOM in normal flow (docked settings drawer,
  capture flash on the window frame); capture toasts are absolutely positioned
  above the transport dock so they never change the video stage's bounds.
  HTML overlays that need to paint above the frame (menus, tooltips, the
  timeline hover label, each visible capture toast) register with
  `useVideoOverlay`; the frontend sends
  their stage-relative rectangles and border radii to `set_video_overlays`, and
  Windows cuts matching rounded holes out of both native video windows with
  `SetWindowRgn` so the WebView pixels and pointer hit-testing show through.
  Unregistered HTML over the viewport stays hidden behind the video child,
- resizes of the window itself are handled synchronously from Rust
  `Resized`/`ScaleFactorChanged` events using stored physical margins; the
  `ResizeObserver` + `set_video_bounds` round-trip is only needed when the
  layout changes (drawer, sidebar).

### Windows

1. **Auto/default path (D3D11):** create a child `STATIC` window
   (`WS_CHILD | WS_CLIPSIBLINGS | WS_CLIPCHILDREN | SS_BLACKRECT`) of the
   Tauri main window, set `vo=gpu`, `gpu-api=d3d11`, `screenshot-sw=yes`, and
   attach it through `wid`. mpv renders directly into that child through
   Direct3D 11, so hardware decoding (`d3d11va`) and output stay on the GPU.
   This is the zero-copy path and the Windows default. mpv creates its own
   `mpv` child inside the host; `windows.rs` subclasses that child after
   attach to receive mouse gestures and forward them to React.
2. **Compatibility path (OpenGL):** create a child window with its own WGL
   context, set `vo=libmpv`, and bind a libmpv `RenderContext`
   (`AdvancedControl`). libmpv renders directly into the child at the
   viewport's physical size; there is no offscreen preview FBO or preview
   percentage. `screenshot-sw=no` uses the render API's GPU readback for
   captures, which still writes native-resolution frames.
3. **Selection and fallback:** `EngineConfig.renderPath` is `auto` by default.
   On Windows, `auto` and `d3d11` try D3D11 first and fall back to WGL if the
   surface cannot be attached; explicit `opengl` tries WGL first and falls back
   to D3D11. The fallback is logged and keeps the app usable instead of leaving
   a blank video area. The persisted `renderPath` is read from `settings.json`
   in Rust before the surface is created, so the choice applies at next launch.
4. Keep the surface as a child of the Tauri window above WebView2
   (`SetWindowPos(surface, HWND_TOP, left, top, ...)` with child-relative
   coordinates) and store the viewport as physical `left/top/right/bottom`
   margins from the parent's client rectangle. `set_bounds` converts the CSS
   rectangle using the current scale factor; `set_visible` controls whether the
   frontend currently has a ready frame.
5. Re-sync on `WindowEvent::Resized` / `ScaleFactorChanged`, hide it while
   minimized or loading/empty, and destroy it on close. Do not re-insert on
   focus changes or position it from JS polling.

The surface must not be placed *below* WebView2: Tauri's transparent-window
path uses DWM blur-behind, which drops GDI/DXGI child content below a
transparent WebView, leaving the video area desktop/blank. Above WebView2 it
renders normally, stays clipped to the same top-level window when other apps
cover the app, and follows native resizes on the same event loop. The window
is configured with `transparent: false` and an explicit opaque
`backgroundColor` (`#07080a`), and the app shell, `html` and `body` all paint
the opaque `void` background. WebView2's default window background is set to
the same color so live resizes never expose a white surface. Settings is a
flush, solid `ink` column with a single border, matching the folder sidebar;
all panel surfaces are opaque (no `backdrop-filter`), which removes the
expensive backdrop blur from the resize path. Verified on Windows 11 with an
HEVC + ASS file.

Overlay cut-outs are applied to the native `STATIC` host and to mpv's `mpv`
output child, because child windows are not clipped by their parent's region.
The frontend measures only visible overlay elements, checks them against
`[data-video-stage]`, and sends the unclipped rectangles plus their computed
border radii in CSS pixels scaled by the window factor. Windows creates each
hole with `CreateRoundRectRgn` and intersects it with the surface using
`CombineRgn`; panel corners stay rounded over the video while an edge clipped
by the stage remains square. While at least one overlay is active, a
`requestAnimationFrame` loop keeps the region in sync, and an empty list
restores the full surface. This lets menus extend upward over the video with
their natural full height and keeps the menu items clickable through the hole.

### Linux

Tauri v2 runs GTK3 + `webkit2gtk-4.1`. `platform/linux.rs` reparents the
`WebKitWebView` into a `GtkOverlay` as the overlay child, with a `GtkGLArea`
as the base child:

1. make the WebView background transparent,
2. create a libmpv render context (`MPV_RENDER_API_TYPE_OPENGL`) on the GL
   area's context, with an `eglGetProcAddress`-backed loader,
3. render directly into the GL area at `area.allocated_width/height ×
   scale_factor` (no offscreen FBO or preview scaling),
4. re-queue draws from the update callback through `glib::MainContext`.

GTK gives the same code path on X11 (GLX/EGL) and Wayland (EGL), so no XID
hacks are needed. **Status:** it compiles and the GTK/WebKitGTK UI runs in
WSLg/Xvfb, but reparenting the WebView stopped painting under software GL
(the window stayed black), so `attach()` now returns early unless
`VIDEO_SCREENSHOT_LINUX_OVERLAY=1` is set. The surface still needs a physical
Wayland/X11 session with a real GPU before it can be enabled by default; see
§11.

## 4. Data flow and threading

```
React (Zustand) ⇄ invoke() ⇄ Tauri commands ⇄ Arc<MpvEngine> ⇄ libmpv
       ⇅ Channel<PlayerEvent>                     ▲
       └──────── mpv event thread ────────────────┘
```

- Commands are thin wrappers that validate arguments and write mpv
  properties/commands.
- One dedicated thread runs `mpv_wait_event(0.05)` and pushes
  `PlayerEvent`s onto the Tauri channel. It never performs UI work.
- Observed properties: `time-pos`, `duration`, `pause`, `speed`, `seeking`,
  `track-list`, `video-params`, `path`, `media-title`. On change, the engine
  re-reads scalars and emits a typed event (`tracks` is assembled from
  `track-list/count` + per-index scalar properties).
- Seek commands use `mpv_command_async` with an incrementing id. The event
  thread correlates `MPV_EVENT_COMMAND_REPLY` (the seek was accepted) with
  `MPV_EVENT_PLAYBACK_RESTART` (the frame settled) and emits `seekSettled(id)`
  once per seek; `seeking` is still forwarded for the UI but is not treated as
  proof that a specific seek completed.
- High-frequency values (`timePos`) are consumed by leaf components only; the
  settings drawer and top bar never re-render at 60 Hz.

## 5. Transport semantics

- **Two-tier seeking, following Subtitle Edit's mpv backend:** dragging the
  timeline plays fast keyframe-only previews (`seek_scrub` → muted
  `absolute+keyframes`), so the picture keeps up with the pointer. Every
  resting seek—pointer release, click, jump, playback start, frame step and
  capture—is an exact `absolute+exact` landing at the final target with
  `hr-seek=yes`. The exact landing is always owed: it is sent on release (or
  when the preview burst settles) and never skipped based on `time-pos`, since
  a keyframe preview can sit seconds away from its requested time. Preview
  seeks may overlap a slower previous preview instead of making a newer target
  wait behind it. A pointer-down without movement sends no scrub seek at all.
- **Debounce and asynchronous settlements:** there is no debounce setting;
  the preview burst delay starts at 24 ms and follows the last measured seek
  latency (`seekSettled` command reply plus `MPV_EVENT_PLAYBACK_RESTART`):
  below 90 ms → 12 ms, below 200 ms → 32 ms, otherwise 64 ms. Discrete
  navigation and the first real drag move dispatch immediately; later preview
  targets are coalesced. Each seek is sent with `mpv_command_async` and carries
  an id; `seekSettled(id)` reports the settled seek, and `seeking: false` alone
  is not a completion signal. The frontend tracks outstanding ids and
  `settleExactSeek()` awaits the deferred exact landing before capture,
  stepping, playback or other position-dependent work. While a preview burst
  is pending the timeline stays on the requested target instead of jumping to
  a keyframe preview's position.
- **Frame step queue:** `frame-step` / `frame-back-step` commands return
  quickly and coalesce if issued back-to-back, so the frontend serializes them
  and waits for the observed `timePos` change (or seek cycle) before issuing the
  next one. Consecutive backward taps on CFR video are merged into one exact
  relative seek by `count / fps`: five queued backward steps become one decoder
  pass, while forward and VFR steps stay one at a time. Forward steps always
  use mpv `frame-step`; backward steps on CFR use an exact relative seek by
  `1/fps`, and VFR keeps exact `frame-back-step`. OS key-repeat is ignored
  while a step is in flight, and any seek/jump/capture cancels queued steps.
  The active direction button stays highlighted (`stepDirection`, with a short
  linger after the last step) instead of displaying a flashing pending-count
  badge. While a step gesture is active the bridge ignores mpv's transient
  `paused: false` report, because `frame-step` briefly unpauses and re-pauses;
  this keeps the play/pause control stable. Backward stepping across a long
  GOP is slow because mpv decodes from the previous keyframe, hence the
  relative seek. Local 4K HEVC measurements: five backward `frame-back-step`
  calls took ~370–530 ms each; direct exact relative seeks by one frame
  duration took ~60–160 ms and landed on 99.96, 99.92 and 99.88 at 25 fps. A
  coalesced five-frame backward burst measured ~205–437 ms end to end and
  landed on the same frame (2,496 at 25 fps) as five separate steps, which took
  ~1.2 s in the harness. The back-buffer is sized by the cache profile
  (64/128/256 MiB depending on RAM and settings) rather than a fixed 256 MiB.
- **Speed**: the dock's speed popover (placed at the right end of the left
  cluster, directly left of the transport controls) is a snap-point slider
  spanning 0.25×–8× (validated to 0.1–8 in Rust). Its 20 detents are 0.25, 0.5,
  0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6, 6.5, 7, 7.5 and
  8; the shared list lives in `src/lib/playback-speed.ts`. The store updates
  optimistically while dragging so the thumb follows the pointer. A compact
  **Reset** button beside the readout returns directly to 1× (disabled when
  already at 1×).
- **Dock alignment:** the lower transport row is a
  `1fr auto 1fr` grid, so `PlaybackControls` (and the play button at its centre)
  is always centred in the dock regardless of how wide the timecode or the
  right-hand controls become. The speed trigger sits in the left cluster and
  reserves a fixed width for its readout (`1×`, `1.75×`, …) so changing speed
  never shifts neighbouring controls. The right cluster never shrinks its
  buttons; secondary labels
  (`Subs`/`Audio`, `With subs`, `Capture`) drop out at narrow widths and the
  capture shortcut keycaps live in the tooltips instead of taking dock space.
- **Subtitles**: internal track selection via `sid`, external files via
  `sub-add`, visibility via `sub-visibility`.
- VFR sources: never compute seeks from `index / fps`; use the PTS reported by
  mpv (`time-pos`). `{frame}` is therefore documented as the *estimated* frame.

## 6. Capture pipeline

1. Pause if playing; capture the current `time-pos`.
2. Resolve the destination:
   `{video_name}`, `{timestamp}` (`HH-MM-SS.mmm`), `{frame}`,
   `{subs_flag}` (`raw`/`subs`), `{ext}` → sanitize illegal Windows characters →
   ensure extension → append `_1`, `_2`… on collision unless overwrite is on.
3. Set `screenshot-format` for the requested format and synchronize
   `screenshot-png-compression` / `screenshot-jpeg-quality` /
   `screenshot-webp-quality`, `screenshot-tag-colorspace`,
   `screenshot-high-bit-depth`.
4. `screenshot-to-file <temp> video|subtitles`. The temporary file is named
   `.tmp_<uuid>.<ext>` so mpv can infer the encoder from its extension (a name
   without the dot silently fell back to the base `screenshot-format`, which is
   how JPEG captures used to produce PNG bytes).
   - `video` = decoded frame, native resolution, no OSD, no subtitles,
   - `subtitles` = same frame with libass/PGS rendered at native resolution.
5. Wait until the temp file exists and its size is stable, verify the magic
   bytes match the requested format (PNG, JPEG or RIFF/WEBP), then rename to
   the final path (same directory, so the rename is atomic). A mismatched
   encoder output fails the capture rather than producing a mislabeled file.

### Capture formats and WebP detection

JPEG is the default output (quality 95), small enough for 4K frames where PNG
is several megabytes. PNG remains the lossless option; its compression level
only trades deflate CPU time for a modest size reduction. WebP is offered when
the linked libmpv/FFmpeg actually has the `libwebp` encoder. mpv lists `webp`
in `screenshot-format` regardless of encoder availability, so capability is
detected by encoding a 2×2 PPM still through a one-shot headless mpv instance
and checking for RIFF/WEBP magic; the result is cached in a `OnceLock`, prewarmed
in the background during app setup, and exposed as `RuntimeInfo.webpSupported`.
Hydration ignores a persisted WebP format when the runtime cannot encode it and
falls back to JPEG.

### Rendering, cache and seeking policy

Preview scaling and the offscreen preview FBO were removed. The preview is
rendered at viewport size (D3D11 into the surface window, WGL/GTK GL area at
physical size); capture stays at native resolution via `screenshot-to-file`.

The performance policy lives in two mirrored places so the frontend can
explain it and Rust can apply it before the surface exists:

- `src-tauri/src/engine/performance.rs`: `normalize_render_path`,
  `normalize_cache_profile`, RAM-based `auto_cache_profile`, `CacheBudget`,
  `apply_persisted_settings` (reads `video-screenshot.settings.v1.playback`
  from `settings.json`), `total_memory_bytes`, `logical_cpus` and
  `thumbnail_concurrency`.
- `src/lib/performance.ts`: matching option lists, normalizers,
  `CACHE_BUDGETS`, `effectiveCacheProfile`, `cacheBudgetFor`,
  `thumbnailConcurrencyFor`, `debounceDelayMs`, `frameStepDeltaSeconds` and the
  fixed `SEEK_SHORT_SECONDS` / `SEEK_LONG_SECONDS` intervals.

Cache profiles: **Low** = 64 MiB forward/back cache, 5 s readahead, 10 s cache;
**Balanced** = 128 MiB, 10 s, 20 s; **Generous** = 256 MiB, 20 s, 30 s. Auto
picks Low at ≤8 GiB RAM, Balanced at ≤16 GiB, Generous above that, and
Balanced when memory is unknown. Thumbnail probes run one at a time on ≤4
logical CPUs or ≤8 GiB RAM, otherwise two. `apply_engine_config` applies
`hwdec` and the cache budget live; `renderPath` takes effect on the next
launch because the surface and `vo` are chosen at startup.

## 7. Frontend architecture

```
App
├─ usePlayerBridge (channel → stores, toasts)
├─ useDragDrop (files → open / subtitle)
├─ useSettingsPersistence (debounced save)
├─ useHotkeys (keybind dispatcher, input guard)
└─ AppShell
   ├─ TopBar (file, folder, metadata, settings/fullscreen)
   ├─ FolderSidebar (when a folder is open; sort/layout controls, collapse button)
   │  └─ collapsed rail (40 px, expand button; persisted preference)
   │  └─ FolderThumbnail (lazy, cached JPEG data URL)
   ├─ VideoSurfaceArea (+ EmptyStage / LoadingStage)
   ├─ TransportBar
│  ├─ TimelineScrubber (pointer capture, keyframe previews + exact landing)
   │  ├─ PlaybackControls
   │  ├─ SpeedMenu (snap-point slider popover + Reset to 1×)
   │  ├─ TrackControls (subs/audio)
   │  └─ CaptureButtons (raw / with subs)
   ├─ CaptureFlash
   ├─ SettingsDrawer (Keybinds | Output | Performance)
   └─ CaptureToastStack
```

Stores are split by update frequency: `playerStore` (hot), `settingsStore`
(persisted), `uiStore` (toasts/flash), and `folderStore` (the current folder
listing, thumbnail states and probed durations). `lib/bridge.ts` is the only
module that touches Tauri APIs; in a browser it routes to `demoEngine`, which
mirrors the native event stream and supplies an in-memory demo folder with SVG
thumbnails.

### Folder browser

The sidebar is an ordinary flex sibling of `VideoSurfaceArea`, so it shrinks
the video area instead of covering it. On Windows that changes the element
rectangle, the existing `ResizeObserver` calls `set_video_bounds`, and the
native child surface moves with the viewport. The header collapse button hides
the 320 px sidebar into a 40 px rail with an **Expand folder sidebar** button;
collapsing or expanding calls the same `ResizeObserver` path, so the video
surface widens or narrows immediately. The collapsed state is saved under
`settingsStore.folderBrowser.sidebarCollapsed`.

- **Listing.** `list_folder_videos(folder)` in `src-tauri/src/folder.rs` accepts
  only directories, reads immediate child files (no recursion), filters by the
  shared `VIDEO_EXTENSIONS` list case-insensitively, and returns
  `{ path, filename, sizeBytes, modifiedMs }`. The backend returns name order;
  all visible ordering is done in `lib/folder-browser.ts` with a natural
  `Intl.Collator`.
- **Opening.** `openFolderPath` validates and lists via a monotonic request id
  so a slow scan cannot overwrite a newer folder. On success the sidebar shows
  the folder (including an empty state) and the first video by filename A–Z
  opens paused; the active sort only determines sidebar order. An empty folder
  leaves the current video playing while showing **No videos in this folder**.
  An invalid path fails without replacing the previous sidebar.
- **Sorting and layout.** `name` (A–Z/Z–A), `modified` (newest/oldest), `size`
  (largest/smallest) and `duration` (longest/shortest) are available. Entries
  with an unknown duration sort after known ones. Layout toggles between a
  single column of horizontal rows and a two-column thumbnail grid. Both
  preferences, plus the collapsed state, are saved under
  `settingsStore.folderBrowser` / `PersistedSettings.folder`.
- **Thumbnails.** A separate short-lived headless libmpv instance (never the
  playback engine) loads the file paused, seeks to min(10% of duration, 30 s),
  applies `vf=scale=320:-2`, and writes a JPEG (`screenshot-sw=yes`, quality
  75) using a temp file + rename. The cache key is SHA-256 of path, byte size
  and modification time; the JPEG plus a small JSON sidecar holding duration
  live in the app cache directory's `thumbnails` folder. Results cross IPC as a
  `data:image/jpeg;base64,…` URL; the webview never sees full-resolution
  frames.
- **Work scheduling.** `FolderThumbnail` requests on `IntersectionObserver`
  visibility; `FolderSidebar` requests all entries only when sorting by
  duration. `playerController.ts` keeps a deduplicated queue limited to two
  concurrent probes, and stale results are ignored if their path is no longer
  in the folder. Clicking any tile calls the same `openPath` as a file picker.
  The TopBar, EmptyStage and sidebar header all expose **Open folder** /
  **Open video** so another source can be chosen from the main view.

### Loading states

`openPath` switches the player store to `status: "loading"` (with the pending
`loadingPath`) before asking libmpv to open the file, and the Media event moves
it to `ready`. While loading, `VideoSurfaceArea` covers the stage with
`LoadingStage` — a spinner, pending filename, indeterminate sweep and film
perforations — instead of the `EmptyStage` greeting. The TopBar shows a pending
filename pill with skeleton metadata; `TransportBar` shows skeleton timecodes,
a shimmering timeline, busy play/step controls and skeleton track/capture
labels with `aria-busy` on the dock. The animation durations stay short so
switching videos feels like one continuous surface. A `set_video_visible`
effect hides the native Windows child whenever `hasMedia` is false (and on
unmount), and `player_open_file` hides it before asking mpv to load the next
file, so the loading/empty HTML is never covered by a stale frame.

For a video launched from a file association, `bootstrap()` resolves the
startup file before the first React paint and sets `loading` immediately, so
the greeting never appears ahead of the loading state. The bridge caches the
`get_startup_file` request; `usePlayerBridge` consumes the same result and
opens the video after attaching the event channel.

## 8. Visual design

The look is a dark editing bay lit by a single amber safelight, not a generic
admin dashboard.

- **Palette:** void `#07080a`, ink `#0b0d10`, panel `#101318`, raised
  `#161a20`, line `#272c34`, text `#ece9e3`, muted `#969ba4`, faint `#626871`,
  amber `#f3a33a`, amber-hi `#ffc46b`, danger `#ef7361`, ok `#7ec99b`.
- **Type:** Space Grotesk Variable for UI, JetBrains Mono Variable for
  timecodes, frame numbers, templates and filenames.
- **Surfaces:** hairline borders and solid panel/ink surfaces (no
  translucency or backdrop blur); amber reserved for the primary action
  (capture) and focus.
- **Motion:** a 120 ms capture frame pulse on the window chrome, toast/drawer
  entry animations, a subtle
  skeleton shimmer and amber loading sweep, and a pulsing amber dot for
  "capturing"; all disabled under `prefers-reduced-motion`.
- **Empty state:** a centered editorial slate with a film-strip sprocket rule
  and instructions instead of a blank window.
- **Chrome:** a docked right-hand settings column that shrinks the video area
  and a fixed transport dock with a custom scrubber, frame-accurate release,
  hover timestamp, and keyboard hints rendered as keycaps. Capture toasts are
  absolutely positioned above the transport dock's top edge, floating over the
  bottom-right of the video without changing layout. The timeline hover label
  floats above the rail and transport menus open above their triggers, using
  registered overlay cut-outs whenever an overlay extends over the video area.
  Transport tooltips are hover-only: pointer enter shows them, pointer leave
  hides them, and keyboard focus alone never pins a tooltip over the timeline.

The app icon (generated by `scripts/generate-icons.py`) is the same language:
dark tile, amber viewfinder corners around a frame with a lens.

## 9. Settings and shortcuts

- Persisted via `tauri-plugin-store` (`settings.json`) with a localStorage
  fallback in the browser; a single versioned key
  (`video-screenshot.settings.v1`).
- Output: JPEG (default, quality 95), PNG (lossless, compression 0–9), and WebP
  (quality 90, shown only when `RuntimeInfo.webpSupported`), with quality /
  compression sliders, folder picker, template with token chips and live
  preview, high-bit-depth and colorspace tagging.
- Performance: Windows render path (Auto / Direct3D 11 / OpenGL), hardware
  decoding, cache profile (Auto / Low / Balanced / Generous) with the resolved
  profile, RAM and budget shown, Linux-only safe graphics note, and runtime info
  (mpv version, video output, RAM, CPU threads, thumbnail concurrency). Render
  path changes apply at next launch; the other engine settings apply live.
  Seek debounce, frame stepping and the 5 s / 30 s seek intervals are fixed
  automatic policies, not settings; the Input &amp; seeking section was removed.
- Folder browser: the sidebar's sort key (name, modified, size, duration and
  direction) and layout (single column / two columns) persist in the same
  settings key under `folder`, normalized on load and restored to defaults by
  Reset all.
- Keybinds: canonical combos built from `event.key` (layout-aware), letters
  keep their case (`s` ≠ `S`), named keys get `Shift+`, modifiers ordered
  `Ctrl+Alt+Meta`. Duplicate detection, per-action reset and global reset.
- Hotkeys are suspended while capturing a new binding, while focus is in an
  editable element, and while the scrubber handles arrows itself.

## 10. Edge cases

- **HDR10/HLG:** tone mapping is delegated to libmpv (`tone-mapping=spline`,
  `hdr-compute-peak=yes`, `target-colorspace-hint=no`); screenshots are tagged
  with their colorspace so SDR viewers see the intended grade.
- **VFR:** see §5; gaps between container FPS and estimated VF FPS mark the
  stream as VFR in the metadata chip.
- **Locale:** `LC_NUMERIC=C` is forced after GTK init, before `mpv_create()`.
- **HiDPI:** surface sizes use physical pixels (`inner_size`, GL area ×
  `scale_factor`).
- **NVIDIA + WebKitGTK:** DMA-BUF renderer disabled when PCI vendor `0x10de`.
- **Audio:** scrub mutes audio and restores the user's previous mute state.

## 11. Validation status and open work

Verified here: TypeScript strict typecheck, Vitest (demo engine + keybinds +
folder sorting + performance policy), production Vite build, `cargo check` on
Windows, Rust unit tests (including folder listing/base64 in `folder.rs` and
`engine::performance`), and the icon pipeline. On Windows 11 with real libmpv
and `test_video.mkv` (HEVC/ASS), the D3D11 Auto path (`vo=gpu`, zero-copy
`d3d11va`), the explicit OpenGL WGL path (`vo=libmpv`), all cache profiles via
`apply_engine_config`, and raw/subtitle captures at 3840×1640 were verified
live. Live seek measurements on this machine were several hundred ms per
exact 4K HEVC seek (release D3D11 median ~280 ms across target jumps), so
the automatic debounce picks a short delay; cache profiles are bounds, not a guarantee
that a long-GOP seek decodes instantly. An earlier coalescing probe showed
   `seeking:false` can arrive before the refreshed frame position (about 2–6 ms
   versus ~55 ms for the painted frame); the async seek id plus
   `MPV_EVENT_PLAYBACK_RESTART` settlement replaces that inference. Frame-step queueing was verified with
   rapid backward/forward steps. A later direct-libmpv pass measured 4K HEVC
   exact seeks at ~237 ms median (vs ~50 ms for keyframe seeks that landed up
   to 7.9 s early); five serial backward steps cost ~1.2 s versus ~205 ms for
   one coalesced exact seek, while five forward steps stayed serial because
   `frame-step 5` took ~206 ms vs ~152–194 ms serial. Live WebView2 checks
   confirmed immediate first drag dispatch, one seek for a timeline click,
   release pre-emption (new seek completed ~263 ms after the release target was
   sent), and a five-tap backward burst landing on frame 2,496 with the UI at
   01:39.840. The harness also showed no benefit from VSync off while paused,
   `hdr-compute-peak=no` on its AMD GPU, or `frame-step` coalescing with
   `mute`; those knobs were left unchanged.
Two-tier scrubbing was verified live in WebView2 against real libmpv with
`Perfect_World.mp4` (1920×818 H.264, 25 fps): a timeline click settled one
exact seek; a drag/rapid-drag emitted overlapping keyframe previews
(`seeking:true` events before a shared `seekSettled`) and a release exact
landing at the released target; pressing `s` immediately after release waited
for that exact landing and wrote `Perfect_World_00-00-56.960_raw.png` at frame
1,424. Play, pause, backward relative-seek stepping and forward frame-step all
continued to work.
Folder browsing was checked live on Windows with real libmpv: selecting a
folder opens the first video by filename, the sidebar shows cached thumbnails
and probed durations, sorting and the layout toggle work, clicking switches the
video, empty and invalid folders behave, and sort/layout survive a reload.
Collapsing the sidebar reduces it from 320 px to the 40 px rail and widens the
stage from 1,223 px to 1,503 px, with the native host following through
`set_video_bounds`; the collapsed state survives a WebView reload.
The loading state was checked live in WebView2 with a startup file: the first
paint is `LoadingStage` (no greeting), the trace records loading from 38 ms to
171 ms with nine skeletons, a loading timeline, `aria-busy` on the transport
dock and capture buttons, and the ready state follows; the static layout was
reviewed from a WebView2 screenshot. The stage backdrop is opaque from the
first frame; only the loading card fades in, so the native surface never shows
through during a switch.
Windows child-surface embedding was verified live with `test_video.mkv`:
the video renders in a `WS_CHILD` surface above WebView2 while the app window
is opaque; the docked Settings column shrinks the video viewport and the
native surface follows via `set_video_bounds`; clicking and double-clicking the
native child toggle playback and fullscreen (fullscreen resizes the child
through the window event path); the dark window/webview background prevents
transparent gaps and resize flashes (a 48-frame live-resize probe showed no
white frames). The Settings column is solid and flush with the sidebar, and
the native palette surfaces no longer use backdrop blur. The engine still
reports the optimized path on load (`vo=gpu`, `hwdec-current=d3d11va`,
`demuxer-max-bytes=268435456` on this machine). The Linux GTK overlay remains
unchanged and still needs a physical X11/Wayland session.
Transport overlays were checked live with the Windows region probe and a
composite screen capture. The speed menu (244–526 × 771–855 px) overlaps the
video stage (ending at y=801) by 30 px; both the `Static` host and the `mpv`
child report a complex `SetWindowRgn` region (kind 3), the hole point is
outside both regions while a video point is inside, and after closing the menu
both return to a simple full region. The subtitle menu opens at its natural
146 px height (706–855 px, no scrolling) and is visible and crisp above the
frame in the composite capture. The timeline hover label reports 783–809 px
against a stage ending at 801, and registers/clears through the same overlay
watcher. After rounded cut-outs were added, the speed panel (12 px radius) and
timeline tooltip (6 px radius) were re-probed: a point just inside each panel's
top-left corner remains in the video region on both windows (corner preserved),
the panel centre is cut out, and a point at the stage-clipped bottom edge stays
cut out. A native click through the speed menu's Reset button changed speed from
2× to 1×. The speed Reset button and 1× disabled state were verified in the
live UI. Unit tests, typecheck, production build, Prettier and Rust checks all
pass.

Capture toasts were verified live with a 640×360 sample video at 2560×1369:
the stage stayed at `(0,56)-(2560,1248)` before, during and after a 320×93
toast at `(2228,1148)-(2548,1240)`, so showing or dismissing a toast no longer
resizes the video or calls `set_video_bounds`. The toast floats 8 px above the
transport dock and overlaps the lower-right corner of the frame; both the
`Static` host and the `mpv` child switch to a complex `SetWindowRgn` region
while it is up (the toast center at `(2388,1138)` leaves the region) and
return to their full simple regions when it expires. The toast's `Show in
folder` button uses the same overlay cut-out path as the transport menus.

The settings-cleanup and frame-step display pass was checked live as well:
the Performance tab contains only Rendering, Decoding, Memory & cache,
Compatibility and Runtime (no Input & seeking controls); hydration ignores
removed fields from older settings files. A focused Play button shows no
tooltip until hovered, and the tooltip hides again when the pointer leaves even
though focus stays on the button. Holding `ArrowRight` across a frame-step
burst keeps the play/pause icon stable, highlights the forward step button
without a pending-number badge, and clears the highlight shortly after the
burst ends; the bridge filters mpv's transient `paused:false` reports while
`stepDirection` is set. Typecheck, 48 Vitest tests, production build, Prettier,
cargo check/clippy/rustfmt and Rust tests pass.

The capture-format fix and WebP support were checked live on Windows with real
libmpv against a 1920×1080 60 fps H.264 clip. `get_runtime_info` reported
`webpSupported: true` after the one-shot still-image probe; the Output tab
offered PNG, JPEG and WebP with JPEG selected by default (quality 95). Selecting
WebP changed the preview to `.webp` and the slider to WebP quality 90; the
capture button then wrote `verify_00-00-00.000_raw.webp` (413 KB) with real
RIFF/WEBP magic. Direct captures of the same frame produced JPEG (magic
`ff d8 ff`) at 345 KB for q80 and 716 KB for q95, PNG at 6.24 MB for
compression 0 and 3.29 MB for compression 9, and WebP (magic `RIFF…WEBP`) at
260 KB for q80 and 612 KB for q95, all at 1920×1080 with the requested extension.
The temp files were renamed cleanly with no leftovers. The WebP-unavailable UI
fallback is covered by the settings-store test (persisted `webp` normalizes to
`jpg` when `webpSupported` is false). 52 Vitest tests, 18 Rust library tests,
typecheck, production build, clippy and Prettier all pass.

Not verifiable in this environment, tracked explicitly:

1. **Linux surface runtime** — the build and UI are now verified under WSLg and
   Xvfb; what remains is the video surface itself, which must be checked on a
   physical X11 and Wayland session with a GPU: video appears above the
   backdrop, no blank NV12 frame, resize is smooth, the docked drawer renders
   solid, NVIDIA fallback works. The folder sidebar is rendered as a solid
   panel over the GTK overlay; its geometry/thumbnail path still needs a
   physical Linux session check.
2. **Windows end-to-end with real libmpv** — verified locally with
   `test_video.mkv` (HEVC/ASS): playback, exact seeking, pause and capture.
   Still worth repeating on an HDR display for tone mapping and on a PGS rip
   for bitmap subtitles.
3. **Packaging** — Windows and Linux installers and portable packages build
   from the release workflow. The Windows silent install path and the GPL vs
   LGPL libmpv licensing review still need a manual pass.
4. Pixel-level visual review on a real webview; component tests cover
   behaviour, not rendering. Folder sidebar thumbnails were reviewed in the
   WebView2 UI, while the native video window is a separate surface that
   ordinary window capture tools do not composite.

## 12. In-app updater

Updates are implemented in-app (`src-tauri/src/updater.rs`) instead of
`tauri-plugin-updater`, because releases are not code-signed and the portable
and `.deb` builds must point users at the release page rather than pretend to
self-update.

**Check.** The frontend checks about a second after launch and every six hours
(`useUpdater.ts`), or on demand from **Settings → Updates**. `updater_check`
queries GitHub's latest-release API and compares semantic versions. The result
is stored in `UpdaterState` together with the matching platform asset and the
`SHA256SUMS.txt` asset; a release without them is still announced, but
`selfUpdate` is `false`. The settings icon and the Updates tab show an amber
dot whenever an update is known (available, downloading, ready, installing, or
an error with a known update).

**Which builds can self-update.** Windows only when `uninstall.exe` is next to
the running executable (the NSIS install; the portable folder has no
uninstaller). Linux only when `APPIMAGE` points at the running AppImage; the
`.deb` and portable tarball link to the release page.

**Download and apply.** `updater_download` streams the platform asset to a
`.part` file under the OS temp directory, emitting `UpdateProgress` over a
Tauri `Channel` (throttled to ~10 Hz), verifies the byte count, SHA-256 against
the release checksums, and the executable magic (`MZ` / ELF), then renames the
file into place. When it finishes, the UI shows a restart confirmation; **Later**
leaves the update downloaded. `updater_apply` re-hashes the file, then:

- Windows: spawns the NSIS installer with `/S /UPDATE /R` and no console
  window (`CREATE_NO_WINDOW`, null stdio). The installer reuses the previous
  install directory from the registry and relaunches the app when finished.
  The app exits immediately after spawning it.
- Linux: copies the new AppImage beside the current one, preserves executable
  permissions, renames the current AppImage to a backup, renames the new one
  into place, launches it with null stdio, then removes the backup. The old
  process then exits; a failure restores the backup.

No update signing key is used; integrity relies on HTTPS plus the checksums
published in the same GitHub release. Checks run in `spawn_blocking` so the UI
thread never waits on the network.

## 13. Packaging, releases and licensing

### Windows: libmpv is bundled

The distributed app carries its own libmpv, so users do not need mpv installed:

- **Build time:** `scripts/setup-libmpv.ps1` downloads the official `mpv-dev`
  build, stages `libmpv-2.dll`, derives `mpv.def` from the DLL's export table
  and generates the MSVC import library (`mpv.lib`). `src-tauri/build.rs` adds
  `resources/` to the linker search path. Binaries are gitignored.
- **Installer:** `src-tauri/tauri.bundle.conf.json` adds the DLL as a Tauri
  resource (installed under `$INSTDIR\resources`). The file is passed with
  `--config` rather than named `tauri.windows.conf.json`, which Tauri would
  merge into every Windows build and make `cargo check` require the
  gitignored DLL. Windows resolves a linked
  DLL from the executable's directory *before* app code runs, so the NSIS
  `POSTINSTALL` hook copies it to `$INSTDIR\libmpv-2.dll`; `PREUNINSTALL`
  removes it.
- **Portable:** `scripts/package-portable.ps1` builds a flat directory
  (`VideoScreenshot.exe`, `libmpv-2.dll`, `README.txt`, `LICENSE`) and zips it.
  No installer, registry entries or admin rights.

The dev build of libmpv is large (~118 MB DLL); release assets reflect that
until we switch to a slimmer build.

Local validation (Windows 11, 2026-12): the NSIS installer built to 35.3 MiB
with the resource and hook directives in the generated script, and the portable
zip (47.9 MB) contains exactly `VideoScreenshot.exe`, `libmpv-2.dll`, `LICENSE`
and `README.txt`. The installer's silent run could not be exercised in the
agent sandbox (it waits on an invisible elevation prompt); it needs one manual
install/uninstall pass on a real desktop before the first public release.

### Automatic releases

`.github/workflows/release.yml` runs on `v*` tag pushes and manual dispatch:

1. `prepare` resolves the version. A tag push must match the version files and
   releases exactly that tag; a manual dispatch bumps the patch version, commits
   the bump and pushes it to `main` (no tags → `1.0.0`). Outputs: version, tag,
   mode, version commit and the previous tag.
2. `windows` stages libmpv, builds the NSIS installer with
   `tauri.bundle.conf.json`, packages the portable zip and uploads
   `windows-dist`.
3. `linux` installs the Tauri/Linux dependencies, builds the `.deb` and
   AppImage, packages the portable tarball and uploads `linux-dist`.
4. `publish` downloads both artifact sets at the version commit, writes
   `SHA256SUMS.txt`, and assembles release notes from `git log
   <previous-tag>..HEAD` (filtering release bumps). The notes start with
   `## Downloads`, then `### Windows` and `### Linux` tables of build/file
   links to the release assets, a link to `SHA256SUMS.txt`, and finally
   `## Changes` with one `- subject (hash)` line per commit. A tag run uses
   `--verify-tag`; a manual run uses `gh release create --target <commit>`,
   which creates the tag without firing a tag-push workflow.

### Linux

- **`.deb`:** generated by Tauri's Debian bundler with
  `libmpv2`/`libwebkit2gtk-4.1-0`/`libgtk-3-0` dependencies (the webkit
  dependency is listed twice by the bundler today; harmless).
- **AppImage:** single file produced by `npx tauri build --bundles appimage`.
  linuxdeploy bundles libmpv, WebKitGTK, GTK and their codec libraries, plus
  the app and webview assets, but deliberately not `libGL`/`libEGL`/
  `libwayland-client`, which come from the host. The bundled libmpv on the
  Ubuntu 24.04 runner is 0.37, older than current desktop installs; startup
  therefore tolerates unavailable options (e.g. `background-color`) instead of
  failing to demo mode.
- **Linux video output:** without the opt-in GTK overlay there is no libmpv
  render context, so the engine uses `vo=null` (0.37 refuses `vo=libmpv` and
  then never loads the file). Decoding and `screenshot-to-file` still work via
  `screenshot-sw=yes`. With `VIDEO_SCREENSHOT_LINUX_OVERLAY=1` the engine uses
  `vo=libmpv` and the overlay's render context.
- **Portable tarball:** `scripts/package-portable-linux.sh` stages
  `video-screenshot`, a `.desktop` entry, `README.txt` and `LICENSE`, then
  archives them reproducibly (sorted, zeroed ownership/timestamps).
- **Validation:** the `.deb` (2.8 MB), AppImage (~143 MB) and portable tarball
  (2.6 MB) are built by CI; the Linux job runs the AppImage under Xvfb before
  uploading: it generates a short test clip with ffmpeg, opens it in the
  AppImage and fails if the engine reports demo mode or does not log
  `media loaded:`. The GTK/WebKitGTK UI loads and libmpv opens the file. The
  video surface remains opt-in (§11), and NVIDIA/Wayland combinations still
  need a physical session.

### Licensing

The app is MIT. Bundled prebuilt shinchiro libmpv builds are GPL or LGPL
depending on configuration — review those terms before redistributing binaries.
`LICENSE` records this dependency note.
