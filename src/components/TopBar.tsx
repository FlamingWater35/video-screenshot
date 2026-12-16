import { FilePlus, Folder, FolderOpen, Maximize2, Settings2 } from "lucide-react";

import { IconButton, Skeleton } from "@/components/ui/primitives";
import { basename, formatFps, formatResolution, truncateMiddle } from "@/lib/format";
import { displayCombo } from "@/lib/keycombo";
import {
  loadExternalSubtitle,
  openFolderDialog,
  openVideoDialog,
  toggleFullscreen,
} from "@/lib/playerController";
import type { ActionId, KeybindMap } from "@/lib/types";
import { usePlayerStore } from "@/stores/playerStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { selectUpdateAvailable, useUpdaterStore } from "@/stores/updaterStore";

const CODEC_LABELS: Record<string, string> = {
  hevc: "HEVC",
  h265: "HEVC",
  h264: "H.264",
  avc: "H.264",
  av1: "AV1",
  vp9: "VP9",
  vp8: "VP8",
  mpeg4: "MPEG-4",
  prores: "ProRes",
};

function codecLabel(codec: string | null | undefined): string | null {
  if (!codec) return null;
  return CODEC_LABELS[codec.toLowerCase()] ?? codec.toUpperCase();
}

function shortcutLabel(combo: string | undefined): string {
  if (!combo) return "";
  const label = displayCombo(combo);
  if (!label || label === "—") return "";
  return label.length === 1 ? label.toUpperCase() : label;
}

function hintFor(keybinds: KeybindMap, action: ActionId): string {
  const label = shortcutLabel(keybinds[action]?.[0]);
  return label ? ` (${label})` : "";
}

/** Film frame with an aperture at its centre — the capture mark. */
function BrandMark() {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="shrink-0 text-amber"
    >
      <rect
        x="3.4"
        y="5.6"
        width="17.2"
        height="12.8"
        rx="2"
        stroke="currentColor"
        strokeWidth="1.15"
        opacity="0.8"
      />
      <path
        d="M6.2 5.6V3.9M9.9 5.6V3.9M13.9 5.6V3.9M17.8 5.6V3.9M6.2 18.4v1.7M9.9 18.4v1.7M13.9 18.4v1.7M17.8 18.4v1.7"
        stroke="currentColor"
        strokeWidth="1.15"
        strokeLinecap="round"
        opacity="0.5"
      />
      <circle cx="12" cy="12" r="3.4" stroke="currentColor" strokeWidth="1.15" opacity="0.9" />
      <circle cx="12" cy="12" r="0.95" fill="currentColor" />
    </svg>
  );
}

export default function TopBar() {
  const media = usePlayerStore((state) => state.media);
  const status = usePlayerStore((state) => state.status);
  const loadingPath = usePlayerStore((state) => state.loadingPath);
  const video = usePlayerStore((state) => state.video);
  const tracks = usePlayerStore((state) => state.tracks);

  const demoMode = useSettingsStore((state) => state.demoMode);
  const drawerOpen = useSettingsStore((state) => state.drawerOpen);
  const toggleDrawer = useSettingsStore((state) => state.toggleDrawer);
  const keybinds = useSettingsStore((state) => state.keybinds);
  const updateAvailable = useUpdaterStore(selectUpdateAvailable);

  const hasMedia = status === "ready" && media !== null;
  const loading = status === "loading";
  const pendingFilename = loading && loadingPath ? basename(loadingPath) : null;
  const openHint = hintFor(keybinds, "openFile");
  const settingsHint = hintFor(keybinds, "toggleSettings");
  const fullscreenHint = hintFor(keybinds, "toggleFullscreen");

  const width = video?.width ?? media?.width ?? null;
  const height = video?.height ?? media?.height ?? null;
  const fps = video?.fps ?? media?.fps ?? null;
  const isVfr = video?.isVfr ?? media?.isVfr ?? false;
  const videoTrack = tracks.find((track) => track.kind === "video" && track.selected);
  const codec = codecLabel(
    videoTrack?.codec ?? tracks.find((track) => track.kind === "video")?.codec,
  );

  const meta: Array<string | null> = [
    formatResolution(width, height),
    fps ? `${formatFps(fps)} fps` : null,
    codec,
  ];
  const metaParts = meta.filter((part): part is string => Boolean(part));

  return (
    <header className="drag-region relative z-30 flex h-14 shrink-0 min-w-0 items-center gap-3 border-b border-line/60 bg-void px-3">
      <div className="flex h-full min-w-0 flex-1 items-center gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex shrink-0 items-center gap-2.5">
            <BrandMark />
            <div className="flex flex-col gap-1 leading-none">
              <span className="whitespace-nowrap text-[0.6875rem] font-medium uppercase tracking-[0.2em] text-text/85">
                Video Screenshot
              </span>
              <span className="w-fit rounded-[3px] border border-line/60 bg-white/[0.02] px-1 py-px font-mono text-[0.5625rem] uppercase leading-none tracking-[0.14em] text-faint">
                libmpv
              </span>
            </div>
          </div>

          <span className="h-5 w-px shrink-0 bg-line/60" aria-hidden="true" />

          <button
            type="button"
            aria-label={`Open video${openHint}`}
            title={`Open video${openHint}`}
            onClick={() => void openVideoDialog()}
            className="btn btn-ghost no-drag pointer-events-auto h-8 shrink-0 gap-2 px-2.5 text-[0.75rem]"
          >
            <FolderOpen size={14} strokeWidth={1.9} aria-hidden="true" />
            <span className="hidden md:inline">Open</span>
          </button>
          <button
            type="button"
            aria-label="Open folder"
            title="Open folder"
            onClick={() => void openFolderDialog()}
            className="btn btn-ghost no-drag pointer-events-auto h-8 shrink-0 gap-2 px-2.5 text-[0.75rem]"
          >
            <Folder size={14} strokeWidth={1.9} aria-hidden="true" />
            <span className="hidden lg:inline">Folder</span>
          </button>

          {loading || media ? (
            <div className="no-drag pointer-events-auto flex min-w-0 max-w-[320px] items-center">
              <div className="min-w-0 flex-1 overflow-hidden rounded-lg border border-white/5 bg-black/25 px-2.5 py-1.5 backdrop-blur-md">
                <p
                  className="truncate font-mono text-[0.6875rem] leading-4 text-text/85"
                  title={loading ? (loadingPath ?? undefined) : media?.path}
                >
                  {loading
                    ? (pendingFilename ?? "Loading video…")
                    : truncateMiddle(media?.filename ?? "", 44)}
                </p>
                {loading ? (
                  <div className="mt-1 flex items-center gap-1.5">
                    <span
                      aria-hidden="true"
                      className="h-1 w-1 animate-pulse-amber rounded-full bg-amber"
                    />
                    <Skeleton className="h-2 w-20" />
                    <span aria-hidden="true" className="text-[0.5rem] text-faint/60">
                      ·
                    </span>
                    <Skeleton className="h-2 w-10" />
                  </div>
                ) : metaParts.length > 0 ? (
                  <div className="mt-0.5 hidden items-center gap-1.5 font-mono text-[0.625rem] leading-none text-muted sm:flex">
                    {metaParts.map((part, index) => (
                      <span key={`${part}-${index}`} className="flex items-center gap-1.5">
                        {index > 0 ? (
                          <span className="text-faint/60" aria-hidden="true">
                            ·
                          </span>
                        ) : null}
                        <span className={index === 0 || index === 1 ? "timecode" : undefined}>
                          {part}
                        </span>
                      </span>
                    ))}
                    {isVfr ? (
                      <span
                        title="Variable frame rate — timestamps stay tied to the source"
                        className="ml-0.5 rounded-[3px] border border-amber/30 bg-amber/10 px-1 py-px text-[0.5625rem] uppercase leading-none tracking-[0.14em] text-amber"
                      >
                        VFR
                      </span>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>

        <div className="no-drag ml-auto flex shrink-0 items-center gap-1.5">
          {demoMode ? (
            <span
              title="Demo transport: libmpv is not attached, so playback and captures are simulated."
              className="no-drag pointer-events-auto mr-1 inline-flex items-center gap-1.5 rounded-full border border-amber/25 bg-amber/[0.07] px-2 py-1 font-mono text-[0.5625rem] uppercase leading-none tracking-[0.16em] text-amber/90"
            >
              <span className="h-1 w-1 rounded-full bg-amber" aria-hidden="true" />
              Demo
            </span>
          ) : null}

          <IconButton
            label="Load external subtitle"
            disabled={!hasMedia}
            onClick={() => void loadExternalSubtitle()}
            className="pointer-events-auto disabled:opacity-35"
          >
            <FilePlus size={16} strokeWidth={1.8} aria-hidden="true" />
          </IconButton>

          <span className="mx-0.5 h-4 w-px bg-line/70" aria-hidden="true" />

          <IconButton
            label={`Settings${settingsHint}${updateAvailable ? " — update available" : ""}`}
            active={drawerOpen}
            indicator={updateAvailable}
            onClick={toggleDrawer}
            className="pointer-events-auto"
          >
            <Settings2 size={16} strokeWidth={1.8} aria-hidden="true" />
          </IconButton>

          <IconButton
            label={`Fullscreen${fullscreenHint}`}
            onClick={() => void toggleFullscreen()}
            className="pointer-events-auto"
          >
            <Maximize2 size={15} strokeWidth={1.9} aria-hidden="true" />
          </IconButton>
        </div>
      </div>
    </header>
  );
}
