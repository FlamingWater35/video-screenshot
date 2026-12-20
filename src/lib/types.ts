/**
 * Shared IPC contract between the React frontend and the Rust/libmpv backend.
 *
 * Every type in this file mirrors a `serde` type in `src-tauri/src/ipc.rs`.
 * Keep both sides in sync: the channel is the hot path (up to 60 messages per
 * second), so payloads stay flat and allocation-light.
 */

export type TrackKind = "video" | "audio" | "sub";

export interface TrackInfo {
  id: number;
  kind: TrackKind;
  title: string | null;
  language: string | null;
  codec: string | null;
  selected: boolean;
  external: boolean;
  default: boolean;
  forced: boolean;
}

export interface VideoParams {
  width: number;
  height: number;
  fps: number | null;
  isVfr: boolean;
  pixelAspect: number;
}

export interface MediaInfo {
  path: string;
  filename: string;
  title: string;
  duration: number;
  width: number;
  height: number;
  fps: number | null;
  isVfr: boolean;
}

export interface VideoEntry {
  path: string;
  filename: string;
  sizeBytes: number;
  /** File modification time in Unix milliseconds. */
  modifiedMs: number;
}

export interface VideoThumbnail {
  dataUrl: string;
  durationSec: number | null;
}

export type FolderSort =
  | "name-asc"
  | "name-desc"
  | "modified-desc"
  | "modified-asc"
  | "size-desc"
  | "size-asc"
  | "duration-desc"
  | "duration-asc";

/** `single` is a one-column horizontal rail; `double` is a two-column grid. */
export type FolderLayout = "single" | "double";

export interface FolderBrowserSettings {
  sort: FolderSort;
  layout: FolderLayout;
  /** Whether the left folder sidebar is collapsed to its slim reopen rail. */
  sidebarCollapsed: boolean;
}

export type CaptureMode = "raw" | "subs";

export interface CaptureResult {
  path: string;
  filename: string;
  width: number;
  height: number;
  mode: CaptureMode;
  /** Frame timestamp in milliseconds, as reported by mpv. */
  timestampMs: number;
  /** Wall-clock time spent writing the file. */
  elapsedMs: number;
}

export interface PlayerError {
  code: string;
  message: string;
}

/** A transient HTML overlay clipped to the video stage, in stage CSS pixels. */
export interface VideoOverlayRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  /** Uniform border radius in CSS pixels, used to keep native cut-outs rounded. */
  radius: number;
}

/** Tagged union streamed from Rust over a `tauri::ipc::Channel`. */
export type PlayerEvent =
  | { event: "timePos"; data: number }
  | { event: "duration"; data: number }
  | { event: "paused"; data: boolean }
  | { event: "speed"; data: number }
  | { event: "tracks"; data: TrackInfo[] }
  | { event: "videoParams"; data: VideoParams }
  | { event: "media"; data: MediaInfo }
  | { event: "seeking"; data: boolean }
  | { event: "seekSettled"; data: number }
  | { event: "captureComplete"; data: CaptureResult }
  | { event: "error"; data: PlayerError };

export type OutputFormat = "png" | "jpg";
/** Native render surface: Auto prefers D3D11 on Windows and falls back to OpenGL. */
export type RenderPath = "auto" | "d3d11" | "opengl";
/** Demuxer cache size; Auto scales with installed memory. */
export type CacheProfile = "auto" | "minimal" | "balanced" | "generous";
/** How quickly rapid seeks are coalesced before each exact decode; Auto uses measured latency. */
export type DebounceMode = "auto" | "instant" | "balanced" | "smooth";
/** Backward frame stepping strategy: Auto is fast on CFR, exact frame-back-step on VFR. */
export type FrameStepMode = "auto" | "fast" | "accurate";

export interface OutputSettings {
  directory: string;
  template: string;
  format: OutputFormat;
  /** 0 (fastest) .. 9 (smallest). */
  pngCompression: number;
  /** 1 .. 100. */
  jpegQuality: number;
  highBitDepth: boolean;
  tagColorspace: boolean;
  overwrite: boolean;
}

export interface PlaybackSettings {
  hwdec: boolean;
  renderPath: RenderPath;
  cacheProfile: CacheProfile;
  debounceMode: DebounceMode;
  frameStepMode: FrameStepMode;
  seekShort: number;
  seekLong: number;
  safeGraphics: boolean;
}

export interface CaptureOptions {
  includeSubtitles: boolean;
  directory: string;
  template: string;
  format: OutputFormat;
  pngCompression: number;
  jpegQuality: number;
  highBitDepth: boolean;
  tagColorspace: boolean;
  overwrite: boolean;
}

export interface EngineConfig {
  hwdec: boolean;
  renderPath: RenderPath;
  cacheProfile: CacheProfile;
}

export type AppPlatform = "windows" | "linux" | "macos" | "unknown";

export interface RuntimeInfo {
  platform: AppPlatform;
  version: string;
  mpvVersion: string | null;
  vo: string | null;
  demo: boolean;
  defaultOutputDir: string;
  /** Set when the native engine failed to initialize and the UI fell back to demo mode. */
  engineError?: string | null;
  /** True when NVIDIA + WebKitGTK demands the DMA-BUF workaround. */
  safeGraphicsRecommended: boolean;
  /** Installed physical memory in MiB, when known. */
  totalMemoryMb: number | null;
  logicalCpus: number;
  /** Automatic number of concurrent folder-thumbnail probes. */
  thumbnailConcurrency: number;
}

export interface UpdateCheck {
  currentVersion: string;
  latestVersion: string;
  available: boolean;
  /** False when this build cannot replace itself (portable builds, .deb, etc.). */
  selfUpdate: boolean;
  releaseUrl: string;
  releaseName: string | null;
  assetName: string | null;
  assetSize: number | null;
}

export interface UpdateProgress {
  downloaded: number;
  total: number | null;
  percent: number | null;
}

export interface UpdateDownload {
  version: string;
  assetName: string;
  size: number;
}

export interface KeybindAction {
  id: ActionId;
  label: string;
  group: "Playback" | "Seeking" | "Capture" | "Interface";
  hint: string;
}

export type ActionId =
  | "playPause"
  | "stepBack"
  | "stepForward"
  | "seekShortBack"
  | "seekShortForward"
  | "seekLongBack"
  | "seekLongForward"
  | "captureRaw"
  | "captureSubs"
  | "toggleSubtitles"
  | "toggleSettings"
  | "toggleFullscreen"
  | "openFile";

export const KEYBIND_ACTIONS: KeybindAction[] = [
  { id: "playPause", label: "Play / pause", group: "Playback", hint: "Transport" },
  { id: "stepBack", label: "Step back one frame", group: "Seeking", hint: "Frame" },
  { id: "stepForward", label: "Step forward one frame", group: "Seeking", hint: "Frame" },
  { id: "seekShortBack", label: "Seek back (short)", group: "Seeking", hint: "Interval" },
  { id: "seekShortForward", label: "Seek forward (short)", group: "Seeking", hint: "Interval" },
  { id: "seekLongBack", label: "Seek back (long)", group: "Seeking", hint: "Interval" },
  { id: "seekLongForward", label: "Seek forward (long)", group: "Seeking", hint: "Interval" },
  { id: "captureRaw", label: "Capture frame", group: "Capture", hint: "No subtitles" },
  { id: "captureSubs", label: "Capture with subtitles", group: "Capture", hint: "Burned-in" },
  { id: "toggleSubtitles", label: "Toggle subtitles", group: "Interface", hint: "Visibility" },
  { id: "toggleSettings", label: "Toggle settings", group: "Interface", hint: "Drawer" },
  { id: "toggleFullscreen", label: "Toggle fullscreen", group: "Interface", hint: "Window" },
  { id: "openFile", label: "Open video", group: "Interface", hint: "File picker" },
];

export type KeybindMap = Record<ActionId, string[]>;

export const DEFAULT_KEYBINDS: KeybindMap = {
  playPause: ["Space"],
  stepBack: ["ArrowLeft", "Comma"],
  stepForward: ["ArrowRight", "Period"],
  seekShortBack: ["Shift+ArrowLeft"],
  seekShortForward: ["Shift+ArrowRight"],
  seekLongBack: ["Ctrl+ArrowLeft"],
  seekLongForward: ["Ctrl+ArrowRight"],
  captureRaw: ["s"],
  captureSubs: ["S"],
  toggleSubtitles: ["v"],
  toggleSettings: ["c"],
  toggleFullscreen: ["f"],
  openFile: ["o"],
};

export const DEFAULT_TEMPLATE = "{video_name}_{timestamp}_{subs_flag}.{ext}";

export const VIDEO_EXTENSIONS = [
  "mkv",
  "mp4",
  "m4v",
  "mov",
  "avi",
  "webm",
  "ts",
  "m2ts",
  "mpg",
  "mpeg",
  "ogv",
  "flv",
  "wmv",
  "vob",
  "3gp",
] as const;

export const SUBTITLE_EXTENSIONS = ["ass", "ssa", "srt", "vtt", "sub", "sup", "idx"] as const;
