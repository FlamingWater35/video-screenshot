import { useEffect, useRef } from "react";

import * as bridge from "@/lib/bridge";
import { AutoPreviewMonitor, previewPercentFor } from "@/lib/preview-scale";
import { describeError, openPath, resetSeekLatency, takeSeekLatency } from "@/lib/playerController";
import type { PlayerEvent } from "@/lib/types";
import { playerActions, usePlayerStore } from "@/stores/playerStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useUiStore } from "@/stores/uiStore";

/**
 * Wires the Rust channel (or the browser demo transport) into the stores.
 * Mounted exactly once by <App />.
 */
export function usePlayerBridge(): void {
  const attached = useRef(false);
  const monitor = useRef<AutoPreviewMonitor | null>(null);
  if (monitor.current === null) monitor.current = new AutoPreviewMonitor();

  useEffect(() => {
    if (attached.current) return;
    attached.current = true;

    const handle = (event: PlayerEvent): void => {
      switch (event.event) {
        case "timePos":
          playerActions.setTimePos(event.data);
          break;
        case "duration":
          playerActions.setDuration(event.data);
          break;
        case "paused":
          playerActions.setPaused(event.data);
          break;
        case "speed":
          playerActions.setSpeed(event.data);
          break;
        case "tracks":
          playerActions.setTracks(event.data);
          break;
        case "videoParams":
          playerActions.setVideo(event.data);
          break;
        case "media":
          monitor.current?.reset();
          resetSeekLatency();
          playerActions.setAutoPreviewPercent(100);
          playerActions.setSeekLatency(null);
          playerActions.setMedia(event.data);
          break;
        case "seeking": {
          if (!event.data) {
            const now = performance.now();
            const latency = takeSeekLatency(now);
            if (latency !== null) {
              const tracker = monitor.current;
              if (tracker) {
                const percent = tracker.report(latency, now);
                playerActions.setSeekLatency(latency);
                if (percent !== usePlayerStore.getState().autoPreviewPercent) {
                  playerActions.setAutoPreviewPercent(percent);
                }
              }
            }
          }
          playerActions.setSeeking(event.data);
          break;
        }
        case "captureComplete": {
          const result = event.data;
          useUiStore.getState().triggerFlash();
          useUiStore.getState().pushToast({
            kind: "capture",
            title: result.filename,
            detail: `${result.width} × ${result.height} · ${
              result.mode === "subs" ? "with subtitles" : "raw frame"
            } · ${result.elapsedMs} ms`,
            path: result.path,
            mode: result.mode,
          });
          break;
        }
        case "error": {
          playerActions.setError(event.data);
          useUiStore.getState().pushToast({
            kind: "error",
            title: "Engine error",
            detail: event.data.message,
          });
          break;
        }
        default:
          break;
      }
    };

    void (async () => {
      try {
        await bridge.attachPlayerChannel(handle);
      } catch (error) {
        const described = describeError(error);
        playerActions.setError(described);
        useUiStore.getState().pushToast({
          kind: "error",
          title: "Could not attach the player",
          detail: described.message,
        });
        return;
      }

      // Only open the startup file after the channel is live, otherwise the
      // Media event can be emitted before the frontend is listening and the
      // loading state would never resolve.
      const path = await bridge.getStartupFile().catch(() => null);
      if (path) await openPath(path);
    })();

    return () => {
      bridge.detachPlayerChannel();
    };
  }, []);

  const previewScale = useSettingsStore((state) => state.playback.previewScale);
  const hwdec = useSettingsStore((state) => state.playback.hwdec);
  const hydrated = useSettingsStore((state) => state.hydrated);
  const autoPreviewPercent = usePlayerStore((state) => state.autoPreviewPercent);
  const previewPercent = previewPercentFor(previewScale, autoPreviewPercent);

  useEffect(() => {
    if (!hydrated) return;
    void bridge.applyEngineConfig({ previewScale, previewPercent, hwdec }).catch((error) => {
      console.warn("Could not apply engine config", error);
    });
  }, [hydrated, previewScale, previewPercent, hwdec]);
}
