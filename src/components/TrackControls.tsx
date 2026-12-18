/**
 * Subtitle and audio track pickers.
 *
 * The engine exposes tracks as flat metadata; both menus are built from the
 * same store slice so they always describe what libmpv is actually doing
 * (selected track, codec, external file, forced flag).
 */

import { AudioLines, FolderOpen, Subtitles } from "lucide-react";

import { Menu, MenuItem, MenuSeparator } from "@/components/transport/chrome";
import { Skeleton, cn } from "@/components/ui/primitives";
import {
  loadExternalSubtitle,
  selectAudioTrack,
  selectSubtitleTrack,
  toggleSubtitles,
} from "@/lib/playerController";
import type { TrackInfo } from "@/lib/types";
import { usePlayerStore } from "@/stores/playerStore";

function languageCode(track: TrackInfo | undefined): string {
  if (!track) return "—";
  if (track.language) return track.language.slice(0, 3).toUpperCase();
  return `T${track.id}`;
}

function trackTitle(track: TrackInfo): string {
  if (track.title) return track.title;
  if (track.language) return `${track.language.toUpperCase()} track`;
  return `Track ${track.id}`;
}

function Badge({ children, tone = "muted" }: { children: string; tone?: "muted" | "amber" }) {
  return (
    <span
      className={cn(
        "shrink-0 rounded-[3px] border px-1 py-px text-[0.5rem] font-medium uppercase leading-[0.95rem] tracking-[0.1em]",
        tone === "amber" ? "border-amber/30 text-amber/85" : "border-line/90 text-faint",
      )}
    >
      {children}
    </span>
  );
}

export default function TrackControls() {
  const tracks = usePlayerStore((state) => state.tracks);
  const subtitleVisible = usePlayerStore((state) => state.subtitleVisible);
  const loading = usePlayerStore((state) => state.status === "loading");
  const hasMedia = usePlayerStore((state) => state.status === "ready" && state.media !== null);

  const subtitleTracks = tracks.filter((track) => track.kind === "sub");
  const audioTracks = tracks.filter((track) => track.kind === "audio");
  const activeSubtitle = subtitleTracks.find((track) => track.selected);
  const activeAudio = audioTracks.find((track) => track.selected);

  const subtitlesOff = !subtitleVisible || subtitleTracks.length === 0;
  const subtitleValue = hasMedia && !subtitlesOff ? languageCode(activeSubtitle) : "OFF";
  const audioValue = hasMedia ? languageCode(activeAudio) : "—";

  const chooseSubtitle = async (id: number): Promise<void> => {
    const visible = usePlayerStore.getState().subtitleVisible;
    // Reveal first: `toggleSubtitles` re-selects whatever track it considers
    // active, so selecting afterwards is what actually sticks (and a track
    // picked while captions were hidden should be visible, not just pre-armed).
    if (!visible) await toggleSubtitles();
    await selectSubtitleTrack(id);
  };

  const chooseSubtitlesOff = async (): Promise<void> => {
    if (usePlayerStore.getState().subtitleVisible) await toggleSubtitles();
  };

  return (
    <div className="flex shrink-0 items-center gap-1">
      <Menu
        label="Subtitle track"
        text="Subs"
        icon={<Subtitles size={14} strokeWidth={1.75} />}
        value={
          loading ? (
            <Skeleton className="h-2.5 w-6" />
          ) : (
            <span
              className={cn(
                "timecode text-[0.625rem] tracking-[0.06em]",
                subtitlesOff ? "text-faint" : "text-text",
              )}
            >
              {subtitleValue}
            </span>
          )
        }
        active={!loading && !subtitlesOff}
        disabled={!hasMedia}
        busy={loading}
        width={304}
      >
        {(close) => (
          <>
            <MenuItem
              selected={subtitlesOff}
              onSelect={() => {
                close();
                void chooseSubtitlesOff();
              }}
            >
              <span className="truncate">Off</span>
            </MenuItem>

            {subtitleTracks.length > 0 ? <MenuSeparator /> : null}

            {subtitleTracks.map((track) => (
              <MenuItem
                key={track.id}
                selected={subtitleVisible && track.selected}
                onSelect={() => {
                  close();
                  void chooseSubtitle(track.id);
                }}
              >
                <span className="timecode w-6 shrink-0 text-[0.5625rem] tracking-[0.08em] text-faint">
                  {languageCode(track)}
                </span>
                <span className="min-w-0 flex-1 truncate">{trackTitle(track)}</span>
                {track.external ? <Badge tone="amber">external</Badge> : null}
                {track.forced ? <Badge>forced</Badge> : null}
                {track.codec ? (
                  <span className="timecode shrink-0 pl-1 text-[0.5625rem] text-faint">
                    {track.codec}
                  </span>
                ) : null}
              </MenuItem>
            ))}

            <MenuSeparator />

            <MenuItem
              role="menuitem"
              icon={<FolderOpen size={13} strokeWidth={1.75} />}
              onSelect={() => {
                close();
                void loadExternalSubtitle();
              }}
            >
              <span className="truncate">Load subtitle file…</span>
            </MenuItem>
          </>
        )}
      </Menu>

      <Menu
        label="Audio track"
        text="Audio"
        icon={<AudioLines size={14} strokeWidth={1.75} />}
        value={
          loading ? (
            <Skeleton className="h-2.5 w-5" />
          ) : (
            <span className="timecode text-[0.625rem] tracking-[0.06em] text-text">
              {audioValue}
            </span>
          )
        }
        active={false}
        disabled={!hasMedia || audioTracks.length === 0}
        busy={loading}
        width={304}
      >
        {(close) => (
          <>
            {audioTracks.map((track) => (
              <MenuItem
                key={track.id}
                selected={track.selected}
                onSelect={() => {
                  close();
                  void selectAudioTrack(track.id);
                }}
              >
                <span className="timecode w-6 shrink-0 text-[0.5625rem] tracking-[0.08em] text-faint">
                  {languageCode(track)}
                </span>
                <span className="min-w-0 flex-1 truncate">{trackTitle(track)}</span>
                {track.external ? <Badge tone="amber">external</Badge> : null}
                {track.codec ? (
                  <span className="timecode shrink-0 pl-1 text-[0.5625rem] text-faint">
                    {track.codec}
                  </span>
                ) : null}
              </MenuItem>
            ))}
            {audioTracks.length === 0 ? (
              <p className="px-2 py-2 text-[0.6875rem] text-faint">No audio tracks</p>
            ) : null}
          </>
        )}
      </Menu>
    </div>
  );
}
