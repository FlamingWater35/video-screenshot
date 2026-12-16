import { create } from "zustand";

import type { MediaInfo, PlayerError, PreviewPercent, TrackInfo, VideoParams } from "@/lib/types";

export type PlayerStatus = "idle" | "loading" | "ready" | "error";

interface PlayerStore {
  status: PlayerStatus;
  media: MediaInfo | null;
  video: VideoParams | null;
  tracks: TrackInfo[];
  timePos: number;
  duration: number;
  paused: boolean;
  speed: number;
  seeking: boolean;
  error: PlayerError | null;
  capturing: boolean;
  subtitleVisible: boolean;
  /** Path of the video being opened, while status is "loading". */
  loadingPath: string | null;
  /** Percentage currently selected by the auto preview monitor. */
  autoPreviewPercent: PreviewPercent;
  /** Last measured request→completion seek latency, for the settings panel. */
  seekLatencyMs: number | null;
}

const initial: PlayerStore = {
  status: "idle",
  media: null,
  video: null,
  tracks: [],
  timePos: 0,
  duration: 0,
  paused: true,
  speed: 1,
  seeking: false,
  error: null,
  capturing: false,
  subtitleVisible: true,
  loadingPath: null,
  autoPreviewPercent: 100,
  seekLatencyMs: null,
};

export const usePlayerStore = create<PlayerStore>(() => ({ ...initial }));

export const playerActions = {
  reset(): void {
    usePlayerStore.setState({ ...initial });
  },

  setLoading(path: string | null = null): void {
    usePlayerStore.setState({
      status: "loading",
      error: null,
      loadingPath: path,
      paused: true,
      seeking: false,
    });
  },

  setError(error: PlayerError): void {
    usePlayerStore.setState({ status: "error", error, paused: true, loadingPath: null });
  },

  setMedia(media: MediaInfo): void {
    usePlayerStore.setState({
      media,
      status: "ready",
      duration: media.duration,
      error: null,
      paused: true,
      timePos: 0,
      capturing: false,
      loadingPath: null,
    });
  },

  setTimePos(timePos: number): void {
    usePlayerStore.setState({ timePos });
  },

  setDuration(duration: number): void {
    usePlayerStore.setState({ duration });
  },

  setPaused(paused: boolean): void {
    usePlayerStore.setState({ paused });
  },

  setSpeed(speed: number): void {
    usePlayerStore.setState({ speed });
  },

  setTracks(tracks: TrackInfo[]): void {
    const hasVisibleSubtitle = tracks.some((track) => track.kind === "sub" && track.selected);
    usePlayerStore.setState({ tracks, subtitleVisible: hasVisibleSubtitle });
  },

  setVideo(video: VideoParams): void {
    usePlayerStore.setState({ video });
  },

  setSeeking(seeking: boolean): void {
    usePlayerStore.setState({ seeking });
  },

  setCapturing(capturing: boolean): void {
    usePlayerStore.setState({ capturing });
  },

  setSubtitleVisible(subtitleVisible: boolean): void {
    usePlayerStore.setState({ subtitleVisible });
  },

  setAutoPreviewPercent(autoPreviewPercent: PreviewPercent): void {
    usePlayerStore.setState({ autoPreviewPercent });
  },

  setSeekLatency(seekLatencyMs: number | null): void {
    usePlayerStore.setState({ seekLatencyMs });
  },
};

export const selectSubtitleTracks = (state: PlayerStore): TrackInfo[] =>
  state.tracks.filter((track) => track.kind === "sub");

export const selectAudioTracks = (state: PlayerStore): TrackInfo[] =>
  state.tracks.filter((track) => track.kind === "audio");

export const selectHasMedia = (state: PlayerStore): boolean =>
  state.status === "ready" && state.media !== null;
