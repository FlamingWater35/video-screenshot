/**
 * The single boundary between React and the native engine.
 *
 * In a Tauri window it forwards to Rust commands. In a plain browser (vite
 * only, or `VITE_DEMO_ENGINE=1`) it drives `demoEngine`, so every component can
 * be exercised without libmpv.
 */

import { Channel, invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";

import {
  DEMO_FOLDER_PATH,
  DEMO_MEDIA_PATH,
  demoEngine,
  demoFolderVideos,
  demoThumbnail,
} from "./demo-engine";
import { thumbnailConcurrencyFor } from "./performance";
import type {
  AppPlatform,
  CaptureOptions,
  CaptureResult,
  EngineConfig,
  PlayerEvent,
  RuntimeInfo,
  UpdateCheck,
  UpdateDownload,
  UpdateProgress,
  VideoEntry,
  VideoThumbnail,
  VideoOverlayRect,
} from "./types";
import { SUBTITLE_EXTENSIONS, VIDEO_EXTENSIONS } from "./types";

export const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/**
 * True when commands should be served by the in-browser demo transport.
 *
 * Starts true outside Tauri. A native build that could not initialise libmpv
 * calls `enableDemoFallback()` during bootstrap so the whole UI (and the
 * simulator still) stays usable instead of failing every invoke.
 */
export let isDemo = !isTauri || import.meta.env.VITE_DEMO_ENGINE === "1";

export function enableDemoFallback(): void {
  isDemo = true;
}

let channel: Channel<PlayerEvent> | null = null;

function guardTauri(): void {
  if (!isTauri) throw new Error("Native command invoked outside a Tauri window");
}

export async function getRuntimeInfo(): Promise<RuntimeInfo> {
  if (isDemo) {
    const platform: AppPlatform = navigator.userAgent.includes("Linux")
      ? "linux"
      : navigator.userAgent.includes("Mac")
        ? "macos"
        : "windows";
    const logicalCpus = navigator.hardwareConcurrency || 4;
    const deviceMemory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
    const totalMemoryMb = typeof deviceMemory === "number" ? deviceMemory * 1024 : null;
    return {
      platform,
      version: "demo",
      mpvVersion: "demo build 0.41.0",
      vo: "demo",
      demo: true,
      defaultOutputDir:
        platform === "windows"
          ? "C:/Users/You/Pictures/VideoScreenshot"
          : "~/Pictures/VideoScreenshot",
      safeGraphicsRecommended: false,
      totalMemoryMb,
      logicalCpus,
      thumbnailConcurrency: thumbnailConcurrencyFor(logicalCpus, totalMemoryMb),
      webpSupported: true,
    };
  }

  guardTauri();
  return invoke<RuntimeInfo>("get_runtime_info");
}

export async function attachPlayerChannel(handler: (event: PlayerEvent) => void): Promise<void> {
  if (isDemo) {
    demoEngine.attach(handler);
    return;
  }
  guardTauri();
  if (channel) return;
  channel = new Channel<PlayerEvent>();
  channel.onmessage = handler;
  try {
    await invoke("player_set_channel", { channel });
  } catch (error) {
    channel = null;
    throw error;
  }
}

/** Releases the demo transport. The native channel is app-scoped; HMR re-attaches it. */
export function detachPlayerChannel(): void {
  if (isDemo) demoEngine.detach();
  else channel = null;
}

export async function pickVideoFile(): Promise<string | null> {
  if (isDemo) return DEMO_MEDIA_PATH;
  const selected = await open({
    multiple: false,
    directory: false,
    title: "Open video",
    filters: [{ name: "Video", extensions: [...VIDEO_EXTENSIONS] }],
  });
  return typeof selected === "string" ? selected : null;
}

export async function pickVideoFolder(current?: string): Promise<string | null> {
  if (isDemo) return DEMO_FOLDER_PATH;
  const selected = await open({
    directory: true,
    multiple: false,
    defaultPath: current,
    title: "Open folder",
  });
  return typeof selected === "string" ? selected : null;
}

export async function listFolderVideos(folder: string): Promise<VideoEntry[]> {
  if (isDemo) return demoFolderVideos();
  guardTauri();
  return invoke<VideoEntry[]>("list_folder_videos", { folder });
}

export async function getVideoThumbnail(path: string): Promise<VideoThumbnail> {
  if (isDemo) return demoThumbnail(path);
  guardTauri();
  return invoke<VideoThumbnail>("get_video_thumbnail", { path });
}

export async function pickSubtitleFile(): Promise<string | null> {
  if (isDemo) return "D:/Media/subtitles/custom.ass";
  const selected = await open({
    multiple: false,
    directory: false,
    title: "Load external subtitle",
    filters: [{ name: "Subtitles", extensions: [...SUBTITLE_EXTENSIONS] }],
  });
  return typeof selected === "string" ? selected : null;
}

export async function pickDirectory(current?: string): Promise<string | null> {
  if (isDemo) return current ?? "C:/Users/You/Pictures/VideoScreenshot";
  const selected = await open({
    directory: true,
    multiple: false,
    defaultPath: current,
    title: "Choose output folder",
  });
  return typeof selected === "string" ? selected : null;
}

export async function openMedia(path: string): Promise<void> {
  if (isDemo) {
    demoEngine.load(path);
    return;
  }
  guardTauri();
  await invoke("player_open_file", { path });
}

export async function togglePause(): Promise<void> {
  if (isDemo) {
    demoEngine.togglePause();
    return;
  }
  guardTauri();
  await invoke("player_toggle_pause");
}

export async function setPaused(paused: boolean): Promise<void> {
  if (isDemo) {
    demoEngine.setPaused(paused);
    return;
  }
  guardTauri();
  await invoke("player_set_pause", { paused });
}

export async function seekScrub(seconds: number): Promise<number> {
  if (isDemo) {
    return demoEngine.seek(seconds);
  }
  guardTauri();
  return await invoke<number>("player_seek_scrub", { seconds });
}

export async function seekExact(seconds: number): Promise<number> {
  if (isDemo) {
    return demoEngine.seek(seconds);
  }
  guardTauri();
  return await invoke<number>("player_seek_exact", { seconds });
}

export async function seekRelative(delta: number): Promise<number> {
  if (isDemo) {
    return demoEngine.seekRelative(delta);
  }
  guardTauri();
  return await invoke<number>("player_seek_relative", { delta });
}

/**
 * Tells the native backend where the video viewport is, in CSS pixels relative
 * to the window. Windows renders video into a window behind the webview, so it
 * has to follow this rectangle rather than the whole window.
 */
export async function setVideoBounds(
  x: number,
  y: number,
  width: number,
  height: number,
): Promise<void> {
  if (isDemo) return;
  guardTauri();
  await invoke("set_video_bounds", { x, y, width, height });
}

/**
 * Shows or hides the native video surface. Loading and empty stages live in
 * the webview, so the native child must not cover them.
 */
export async function setVideoVisible(visible: boolean): Promise<void> {
  if (isDemo) return;
  guardTauri();
  await invoke("set_video_visible", { visible });
}

/** Hides the native video cursor after playback is idle. */
export async function setVideoCursorHidden(hidden: boolean): Promise<void> {
  if (isDemo) return;
  guardTauri();
  await invoke("set_video_cursor_hidden", { hidden });
}

/**
 * Cuts transient HTML overlays (menus, tooltips) out of the native video
 * window so they can paint over the frame. Empty clears the cut-outs.
 */
export async function setVideoOverlays(rects: VideoOverlayRect[]): Promise<void> {
  if (isDemo) return;
  guardTauri();
  await invoke("set_video_overlays", { rects });
}

export async function stepFrame(direction: 1 | -1): Promise<void> {
  if (isDemo) {
    demoEngine.step(direction);
    return;
  }
  guardTauri();
  await invoke("player_step_frame", { direction });
}

export async function setSpeed(speed: number): Promise<void> {
  if (isDemo) {
    demoEngine.setSpeed(speed);
    return;
  }
  guardTauri();
  await invoke("player_set_speed", { speed });
}

export async function setSubtitleTrack(id: number | null): Promise<void> {
  if (isDemo) {
    if (id !== null) demoEngine.setTrack("sub", id);
    return;
  }
  guardTauri();
  await invoke("player_set_subtitle_track", { id });
}

export async function setAudioTrack(id: number | null): Promise<void> {
  if (isDemo) {
    if (id !== null) demoEngine.setTrack("audio", id);
    return;
  }
  guardTauri();
  await invoke("player_set_audio_track", { id });
}

export async function setSubtitleVisibility(visible: boolean): Promise<void> {
  if (isDemo) {
    demoEngine.setSubtitleVisibility(visible);
    return;
  }
  guardTauri();
  await invoke("player_set_subtitle_visibility", { visible });
}

export async function addSubtitle(path: string): Promise<void> {
  if (isDemo) return;
  guardTauri();
  await invoke("player_add_subtitle", { path });
}

export async function captureFrame(options: CaptureOptions): Promise<CaptureResult> {
  if (isDemo) return demoEngine.capture(options);
  guardTauri();
  return invoke<CaptureResult>("capture_frame", { options });
}

export async function applyEngineConfig(config: EngineConfig): Promise<void> {
  if (isDemo) return;
  guardTauri();
  await invoke("apply_engine_config", { config });
}

let startupFileRequest: Promise<string | null> | null = null;

export async function getStartupFile(): Promise<string | null> {
  if (isDemo) return null;
  guardTauri();
  startupFileRequest ??= invoke<string | null>("get_startup_file");
  return startupFileRequest;
}

export async function revealItem(path: string): Promise<void> {
  if (isDemo) return;
  await revealItemInDir(path);
}

const RELEASES_PAGE = "https://github.com/FlamingWater35/video-screenshot/releases/latest";

/**
 * Checks the latest GitHub release through the Rust backend. The in-browser
 * demo has no native updater; it reports a current demo build without
 * pretending an update exists.
 */
export async function checkForUpdate(): Promise<UpdateCheck> {
  if (!isTauri) {
    return {
      currentVersion: "demo",
      latestVersion: "demo",
      available: false,
      selfUpdate: false,
      releaseUrl: RELEASES_PAGE,
      releaseName: null,
      assetName: null,
      assetSize: null,
    };
  }
  guardTauri();
  return invoke<UpdateCheck>("updater_check");
}

export async function downloadUpdate(
  onProgress: (progress: UpdateProgress) => void,
): Promise<UpdateDownload> {
  guardTauri();
  const progressChannel = new Channel<UpdateProgress>();
  progressChannel.onmessage = onProgress;
  return invoke<UpdateDownload>("updater_download", { channel: progressChannel });
}

export async function applyUpdate(): Promise<void> {
  guardTauri();
  await invoke("updater_apply");
}

export async function openReleasePage(url: string): Promise<void> {
  if (!isTauri) {
    window.open(url, "_blank", "noopener,noreferrer");
    return;
  }
  await openUrl(url);
}
