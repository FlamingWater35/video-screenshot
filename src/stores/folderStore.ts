import { create } from "zustand";

import type { VideoEntry } from "@/lib/types";

export type ThumbnailStatus = "loading" | "ready" | "error";

export interface ThumbnailState {
  status: ThumbnailStatus;
  dataUrl?: string;
  durationSec?: number | null;
}

interface FolderStore {
  /** Folder currently browsed in the left sidebar, or null when no folder was opened. */
  folder: string | null;
  entries: VideoEntry[];
  /** Duration in seconds reported by the thumbnail probe (used by duration sorts). */
  durations: Record<string, number | null>;
  thumbnails: Record<string, ThumbnailState>;
  loading: boolean;
  error: string | null;
  /** Monotonic token so a slow folder scan cannot overwrite a newer selection. */
  requestId: number;
}

const initial: FolderStore = {
  folder: null,
  entries: [],
  durations: {},
  thumbnails: {},
  loading: false,
  error: null,
  requestId: 0,
};

export const useFolderStore = create<FolderStore>(() => ({ ...initial }));

export const folderActions = {
  beginLoad(): number {
    let requestId = 0;
    useFolderStore.setState((state) => {
      requestId = state.requestId + 1;
      return { requestId, loading: true, error: null };
    });
    return requestId;
  },

  isCurrent(requestId: number): boolean {
    return useFolderStore.getState().requestId === requestId;
  },

  finishLoad(requestId: number, folder: string, entries: VideoEntry[]): boolean {
    const state = useFolderStore.getState();
    if (state.requestId !== requestId) return false;
    useFolderStore.setState({
      folder,
      entries,
      durations: {},
      thumbnails: {},
      loading: false,
      error: null,
    });
    return true;
  },

  failLoad(requestId: number, message: string): void {
    useFolderStore.setState((state) =>
      state.requestId === requestId ? { loading: false, error: message } : state,
    );
  },

  clear(): void {
    useFolderStore.setState((state) => ({
      ...initial,
      requestId: state.requestId + 1,
    }));
  },

  setThumbnailLoading(path: string): void {
    useFolderStore.setState((state) => {
      if (!state.entries.some((entry) => entry.path === path)) return state;
      return {
        thumbnails: { ...state.thumbnails, [path]: { status: "loading" } },
      };
    });
  },

  setThumbnailSuccess(path: string, dataUrl: string, durationSec: number | null): void {
    useFolderStore.setState((state) => {
      if (!state.entries.some((entry) => entry.path === path)) return state;
      const duration =
        durationSec != null && Number.isFinite(durationSec) && durationSec > 0 ? durationSec : null;
      return {
        thumbnails: {
          ...state.thumbnails,
          [path]: { status: "ready", dataUrl, durationSec: duration },
        },
        durations: { ...state.durations, [path]: duration },
      };
    });
  },

  setThumbnailError(path: string): void {
    useFolderStore.setState((state) => {
      if (!state.entries.some((entry) => entry.path === path)) return state;
      return {
        thumbnails: { ...state.thumbnails, [path]: { status: "error" } },
      };
    });
  },
};
