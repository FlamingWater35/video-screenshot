/**
 * In-browser demo transport.
 *
 * It exists so the whole UI can be developed, screenshot-tested and reviewed
 * without a GPU, libmpv or a Tauri window. It deliberately mimics the shape of
 * the real bridge (same events, same ordering) rather than reimplementing
 * playback.
 */

import type {
  CaptureOptions,
  CaptureResult,
  MediaInfo,
  PlayerEvent,
  TrackInfo,
  VideoEntry,
  VideoParams,
  VideoThumbnail,
} from "./types";

type Listener = (event: PlayerEvent) => void;

const FPS = 23.976;
const DURATION = 6_727.936;

export const DEMO_MEDIA_PATH = "D:/Media/Blade_Runner_2049_2017_2160p_HDR.mkv";
export const DEMO_FOLDER_PATH = "D:/Media";

const DEMO_VIDEOS: Array<VideoEntry & { durationSec: number }> = [
  {
    path: "D:/Media/Arrival_2016_1080p.mkv",
    filename: "Arrival_2016_1080p.mkv",
    sizeBytes: 8_589_934_592,
    modifiedMs: 1_758_000_000_000,
    durationSec: 7_548,
  },
  {
    path: DEMO_MEDIA_PATH,
    filename: "Blade_Runner_2049_2017_2160p_HDR.mkv",
    sizeBytes: 63_654_674_432,
    modifiedMs: 1_757_700_000_000,
    durationSec: DURATION,
  },
  {
    path: "D:/Media/Dune_Part_Two_2024_2160p.mkv",
    filename: "Dune_Part_Two_2024_2160p.mkv",
    sizeBytes: 48_318_382_080,
    modifiedMs: 1_759_000_000_000,
    durationSec: 9_996,
  },
  {
    path: "D:/Media/Perfect_Days_2023_1080p.mkv",
    filename: "Perfect_Days_2023_1080p.mkv",
    sizeBytes: 6_710_886_400,
    modifiedMs: 1_751_000_000_000,
    durationSec: 7_458,
  },
  {
    path: "D:/Media/Sicario_2015_1080p.mp4",
    filename: "Sicario_2015_1080p.mp4",
    sizeBytes: 3_865_470_976,
    modifiedMs: 1_745_000_000_000,
    durationSec: 7_320,
  },
];

const DEMO_PALETTES: Array<[string, string]> = [
  ["#1c2a3a", "#0b1018"],
  ["#3d2418", "#130d0b"],
  ["#243528", "#0b120e"],
  ["#37203a", "#110b13"],
  ["#33301b", "#110f08"],
];

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function demoFolderVideos(): VideoEntry[] {
  return DEMO_VIDEOS.map(({ durationSec: _durationSec, ...entry }) => ({ ...entry }));
}

/** A lightweight SVG stand-in so the browser demo has real-looking thumbnails. */
export async function demoThumbnail(path: string): Promise<VideoThumbnail> {
  await new Promise((resolve) => setTimeout(resolve, 180));
  const video = DEMO_VIDEOS.find((entry) => entry.path === path);
  const label = (video?.filename ?? path.split(/[\\/]/).pop() ?? "Video").replace(/\.[^.]+$/, "");
  let hash = 0;
  for (const character of label) hash = (hash * 31 + character.charCodeAt(0)) | 0;
  const [from, to] = DEMO_PALETTES[Math.abs(hash) % DEMO_PALETTES.length];
  const title = escapeXml(label.length > 32 ? `${label.slice(0, 31)}…` : label);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180" viewBox="0 0 320 180">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs>
<rect width="320" height="180" fill="url(#g)"/>
<rect x="10" y="10" width="300" height="160" fill="none" stroke="rgba(255,255,255,0.16)"/>
<circle cx="160" cy="78" r="18" fill="none" stroke="rgba(255,255,255,0.28)"/>
<path d="M154 68l16 10-16 10z" fill="rgba(255,255,255,0.5)"/>
<text x="160" y="128" text-anchor="middle" font-family="monospace" font-size="11" fill="rgba(255,255,255,0.82)">${title}</text>
<text x="160" y="148" text-anchor="middle" font-family="monospace" font-size="8" letter-spacing="2" fill="rgba(255,255,255,0.38)">DEMO FRAME</text>
</svg>`;
  return {
    dataUrl: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
    durationSec: video?.durationSec ?? null,
  };
}

const MEDIA: MediaInfo = {
  path: DEMO_MEDIA_PATH,
  filename: "Blade_Runner_2049_2017_2160p_HDR.mkv",
  title: "Blade Runner 2049 · 2160p HDR10",
  duration: DURATION,
  width: 3840,
  height: 2160,
  fps: FPS,
  isVfr: false,
};

const VIDEO: VideoParams = {
  width: 3840,
  height: 2160,
  fps: FPS,
  isVfr: false,
  pixelAspect: 1,
};

const TRACKS: TrackInfo[] = [
  {
    id: 1,
    kind: "video",
    title: "HEVC Main 10 · HDR10",
    language: null,
    codec: "hevc",
    selected: true,
    external: false,
    default: true,
    forced: false,
  },
  {
    id: 2,
    kind: "audio",
    title: "DTS-HD MA 7.1",
    language: "eng",
    codec: "dts-hd",
    selected: true,
    external: false,
    default: true,
    forced: false,
  },
  {
    id: 3,
    kind: "audio",
    title: "Dolby Digital 5.1 · Commentary",
    language: "eng",
    codec: "ac3",
    selected: false,
    external: false,
    default: false,
    forced: false,
  },
  {
    id: 4,
    kind: "sub",
    title: "English (SDH)",
    language: "eng",
    codec: "ass",
    selected: true,
    external: false,
    default: true,
    forced: false,
  },
  {
    id: 5,
    kind: "sub",
    title: "Français",
    language: "fre",
    codec: "pgssub",
    selected: false,
    external: false,
    default: false,
    forced: false,
  },
];

function pad(value: number, size = 2): string {
  return String(value).padStart(size, "0");
}

function demoFilename(options: CaptureOptions, timestampMs: number): string {
  const seconds = timestampMs / 1000;
  const stamp = `${pad(Math.floor(seconds / 3600))}-${pad(Math.floor(seconds / 60) % 60)}-${pad(
    Math.floor(seconds) % 60,
  )}.${pad(Math.round((seconds % 1) * 1000), 3)}`;
  const ext = options.format === "png" ? "png" : "jpg";
  const rendered = options.template
    .replaceAll("{video_name}", MEDIA.filename.replace(/\.[^.]+$/, ""))
    .replaceAll("{timestamp}", stamp)
    .replaceAll("{frame}", String(Math.round(seconds * FPS)))
    .replaceAll("{subs_flag}", options.includeSubtitles ? "subs" : "raw")
    .replaceAll("{ext}", ext);
  return rendered.trim() || `frame_${stamp}.${ext}`;
}

export class DemoEngine {
  private listener: Listener | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private time = 1_004.52;
  private paused = true;
  private speed = 1;
  private seekSequence = 0;
  private loaded = false;

  attach(listener: Listener): void {
    this.listener = listener;
    if (!this.loaded) this.load(MEDIA.path);
  }

  detach(): void {
    this.listener = null;
    this.stopTimer();
  }

  private emit(event: PlayerEvent): void {
    this.listener?.(event);
  }

  private stopTimer(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private startTimer(): void {
    if (this.timer !== null) return;
    this.timer = setInterval(() => {
      if (this.paused) return;
      this.time = Math.min(DURATION, this.time + 0.033 * this.speed);
      this.emit({ event: "timePos", data: this.time });
      if (this.time >= DURATION) {
        this.paused = true;
        this.stopTimer();
        this.emit({ event: "paused", data: true });
      }
    }, 33);
  }

  load(path: string): void {
    this.loaded = true;
    const media: MediaInfo =
      path && path !== MEDIA.path
        ? {
            ...MEDIA,
            path,
            filename: path.split(/[\\/]/).pop() ?? MEDIA.filename,
          }
        : MEDIA;
    this.time = 1_004.52;
    this.paused = true;
    this.speed = 1;

    this.emit({ event: "media", data: media });
    this.emit({ event: "duration", data: media.duration });
    this.emit({ event: "videoParams", data: VIDEO });
    this.emit({ event: "tracks", data: TRACKS.map((track) => ({ ...track })) });
    this.emit({ event: "paused", data: true });
    this.emit({ event: "speed", data: 1 });
    this.emit({ event: "timePos", data: this.time });
  }

  isLoaded(): boolean {
    return this.loaded;
  }

  togglePause(): void {
    this.setPaused(!this.paused);
  }

  setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    this.emit({ event: "paused", data: paused });
    if (paused) this.stopTimer();
    else this.startTimer();
  }

  seek(seconds: number): number {
    const seekId = ++this.seekSequence;
    this.emit({ event: "seeking", data: true });
    this.time = Math.min(DURATION, Math.max(0, seconds));
    this.emit({ event: "timePos", data: this.time });
    this.emit({ event: "seeking", data: false });
    this.emit({ event: "seekSettled", data: seekId });
    return seekId;
  }

  seekRelative(delta: number): number {
    return this.seek(this.time + delta);
  }

  step(direction: 1 | -1): void {
    this.setPaused(true);
    this.time = Math.min(DURATION, Math.max(0, this.time + direction / FPS));
    this.emit({ event: "timePos", data: this.time });
  }

  setSpeed(speed: number): void {
    this.speed = speed;
    this.emit({ event: "speed", data: speed });
  }

  setSubtitleVisibility(visible: boolean): void {
    this.emit({
      event: "tracks",
      data: TRACKS.map((track) => ({
        ...track,
        selected: track.kind === "sub" ? visible : track.selected,
      })),
    });
  }

  setTrack(kind: "sub" | "audio", id: number): void {
    this.emit({
      event: "tracks",
      data: TRACKS.map((track) =>
        track.kind === kind ? { ...track, selected: track.id === id } : track,
      ),
    });
  }

  async capture(options: CaptureOptions): Promise<CaptureResult> {
    const started = performance.now();
    await new Promise((resolve) => setTimeout(resolve, 180));
    const timestampMs = Math.round(this.time * 1000);
    const filename = demoFilename(options, timestampMs);
    const path = `${options.directory.replace(/[\\/]$/, "")}/${filename}`;
    const result: CaptureResult = {
      path,
      filename,
      width: VIDEO.width,
      height: VIDEO.height,
      mode: options.includeSubtitles ? "subs" : "raw",
      timestampMs,
      elapsedMs: Math.round(performance.now() - started),
    };
    this.emit({ event: "captureComplete", data: result });
    return result;
  }
}

export const demoEngine = new DemoEngine();
