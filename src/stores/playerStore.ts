import { create } from "zustand";

import type { MediaInfo, PlayerError, TrackInfo, VideoParams } from "@/lib/types";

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
  /** Frame-step commands accepted by the queue but not yet landed. */
  stepPending: number;
  /** Direction of the active frame-step gesture, or null when idle. */
  stepDirection: 1 | -1 | null;
  /** Last measured request→completion seek latency, used by the automatic seek debounce. */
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
  stepPending: 0,
  stepDirection: null,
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
      stepPending: 0,
      stepDirection: null,
    });
  },

  setError(error: PlayerError): void {
    usePlayerStore.setState({
      status: "error",
      error,
      paused: true,
      loadingPath: null,
      stepPending: 0,
      stepDirection: null,
    });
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
      stepPending: 0,
      stepDirection: null,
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

  setStepPending(stepPending: number): void {
    usePlayerStore.setState({ stepPending });
  },

  setStepDirection(stepDirection: 1 | -1 | null): void {
    if (usePlayerStore.getState().stepDirection !== stepDirection) {
      usePlayerStore.setState({ stepDirection });
    }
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
