/** Pure formatting helpers — safe to use during 60 Hz playback renders. */

const pad = (value: number, size = 2): string => String(Math.abs(value)).padStart(size, "0");

/**
 * Formats a playback position.
 *
 * `HH:MM:SS` for the transport summary, `MM:SS.mmm` when the caller wants
 * frame-level precision (the large timecode readout).
 */
export function formatTimecode(
  seconds: number | null | undefined,
  options?: { millis?: boolean },
): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) {
    return options?.millis ? "--:--.---" : "--:--:--";
  }

  const totalMs = Math.round(seconds * 1000);
  const ms = totalMs % 1000;
  const totalSeconds = Math.floor(totalMs / 1000);
  const s = totalSeconds % 60;
  const m = Math.floor(totalSeconds / 60) % 60;
  const h = Math.floor(totalSeconds / 3600);

  if (options?.millis) {
    const minutes = h > 0 ? h * 60 + m : m;
    return `${pad(minutes)}:${pad(s)}.${pad(ms, 3)}`;
  }

  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

/** Frame counter implied by a timestamp. Approximate on variable frame rate sources. */
export function frameAt(seconds: number, fps: number | null | undefined): number {
  if (!fps || !Number.isFinite(fps) || fps <= 0) return 0;
  return Math.max(0, Math.round(seconds * fps));
}

export function formatFps(fps: number | null | undefined): string {
  if (!fps || !Number.isFinite(fps)) return "—";
  const rounded = Math.round(fps * 1000) / 1000;
  return Number.isInteger(rounded)
    ? String(rounded)
    : rounded.toFixed(3).replace(/0+$/, "").replace(/\.$/, "");
}

export function formatResolution(width: number | null, height: number | null): string {
  if (!width || !height) return "—";
  return `${width} × ${height}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const exponent = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** exponent;
  return `${value >= 10 || exponent === 0 ? Math.round(value) : value.toFixed(1)} ${
    units[exponent]
  }`;
}

export function truncateMiddle(value: string, max = 44): string {
  if (value.length <= max) return value;
  const side = Math.floor((max - 1) / 2);
  return `${value.slice(0, side)}…${value.slice(value.length - side)}`;
}

export function basename(path: string): string {
  const normalized = path.replace(/\\/g, "/");
  return normalized.slice(normalized.lastIndexOf("/") + 1) || normalized;
}

export function relativePathLabel(path: string, max = 42): string {
  const parts = path.replace(/\\/g, "/").split("/").filter(Boolean);
  if (parts.length <= 2) return path;
  const tail = parts.slice(-2).join("/");
  return tail.length >= max ? truncateMiddle(tail, max) : `…/${tail}`;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Renders the output template for the live preview in Settings → Output. */
export function previewTemplate(
  template: string,
  context: { videoName: string; timestamp: string; frame: number; subsFlag: string; ext: string },
): string {
  return template
    .replaceAll("{video_name}", context.videoName)
    .replaceAll("{timestamp}", context.timestamp)
    .replaceAll("{frame}", String(context.frame))
    .replaceAll("{subs_flag}", context.subsFlag)
    .replaceAll("{ext}", context.ext);
}
