import { Pause, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { MouseEvent as ReactMouseEvent } from "react";
import { listen } from "@tauri-apps/api/event";

import EmptyStage from "./EmptyStage";
import DemoStill from "./DemoStill";
import LoadingStage from "./LoadingStage";
import { cn } from "@/components/ui/primitives";
import {
  isDemo,
  setVideoBounds,
  setVideoCursorHidden,
  setVideoOverlays,
  setVideoVisible,
} from "@/lib/bridge";
import { toggleFullscreen, togglePlayback } from "@/lib/playerController";
import { usePlayerStore } from "@/stores/playerStore";

const IDLE_AFTER_MS = 2000;
const GLYPH_HOLD_MS = 350;
const GLYPH_LINGER_MS = 600;

interface GlyphState {
  id: number;
  x: number;
  y: number;
  kind: "play" | "pause";
}

function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(
    target.closest(
      "button, a, input, textarea, select, label, [role='button'], [data-no-playback]",
    ),
  );
}

export default function VideoSurfaceArea() {
  const status = usePlayerStore((state) => state.status);
  const loadingPath = usePlayerStore((state) => state.loadingPath);
  const hasMedia = usePlayerStore((state) => state.status === "ready" && state.media !== null);
  const paused = usePlayerStore((state) => state.paused);
  const loading = status === "loading";

  const [idle, setIdle] = useState(false);
  const [glyph, setGlyph] = useState<GlyphState | null>(null);
  const [glyphVisible, setGlyphVisible] = useState(false);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const wakeRef = useRef<() => void>(() => {});

  const timers = useRef<{
    fade: ReturnType<typeof setTimeout> | null;
    clear: ReturnType<typeof setTimeout> | null;
  }>({ fade: null, clear: null });
  const glyphCounter = useRef(0);

  // Hide the cursor after two motionless seconds of playback, on this layer only.
  useEffect(() => {
    if (!hasMedia || paused) {
      setIdle(false);
      wakeRef.current = () => {};
      return;
    }

    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = () => {
      setIdle(false);
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        setIdle(true);
        wakeRef.current = arm;
      }, IDLE_AFTER_MS);
    };

    wakeRef.current = arm;
    arm();
    window.addEventListener("pointermove", arm, { passive: true });
    window.addEventListener("pointerdown", arm, { passive: true });

    return () => {
      if (timer) clearTimeout(timer);
      wakeRef.current = () => {};
      window.removeEventListener("pointermove", arm);
      window.removeEventListener("pointerdown", arm);
    };
  }, [hasMedia, paused]);

  useEffect(
    () => () => {
      if (timers.current.fade) clearTimeout(timers.current.fade);
      if (timers.current.clear) clearTimeout(timers.current.clear);
    },
    [],
  );

  useEffect(() => {
    if (!loading) return;
    setGlyph(null);
    setGlyphVisible(false);
  }, [loading]);

  // The native video surface is a child window above the webview, so it must
  // track this element's rectangle instead of filling the whole window.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;

    const report = (): void => {
      const rect = stage.getBoundingClientRect();
      void setVideoBounds(rect.left, rect.top, rect.width, rect.height);
    };

    report();
    const observer = new ResizeObserver(report);
    observer.observe(stage);
    window.addEventListener("resize", report);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", report);
    };
  }, []);

  // The native surface sits above the webview inside this rectangle, so it has
  // to leave while the HTML loading/empty stage owns the viewport.
  useEffect(() => {
    void setVideoVisible(hasMedia);
    return () => {
      void setVideoVisible(false);
    };
  }, [hasMedia]);

  // Native mouse gestures come from the platform layer because the child
  // surface covers this element and owns the pointer.
  useEffect(() => {
    if (isDemo) return;
    // Clear cut-outs left by a previous WebView document (dev reload, HMR).
    // The backend owns the native region; a fresh page starts with none.
    void setVideoOverlays([]).catch(() => undefined);
    let disposed = false;
    const unlisteners: Array<() => void> = [];
    const register = (name: string, handler: () => void): void => {
      void listen(name, () => {
        if (!disposed) handler();
      })
        .then((unlisten) => {
          if (disposed) unlisten();
          else unlisteners.push(unlisten);
        })
        .catch(() => undefined);
    };

    register("video-pointer-move", () => wakeRef.current());
    register("video-click", () => {
      wakeRef.current();
      window.dispatchEvent(new Event("vsc-video-click"));
      void togglePlayback();
    });
    register("video-double-click", () => {
      wakeRef.current();
      window.dispatchEvent(new Event("vsc-video-click"));
      void toggleFullscreen().catch(() => undefined);
    });

    return () => {
      disposed = true;
      for (const unlisten of unlisteners) unlisten();
    };
  }, []);

  // Keep the native cursor in sync with the idle timer above.
  useEffect(() => {
    if (isDemo) return;
    void setVideoCursorHidden(hasMedia && idle);
    return () => {
      void setVideoCursorHidden(false);
    };
  }, [hasMedia, idle]);

  const showGlyph = (x: number, y: number, wasPaused: boolean) => {
    if (timers.current.fade) clearTimeout(timers.current.fade);
    if (timers.current.clear) clearTimeout(timers.current.clear);

    glyphCounter.current += 1;
    setGlyph({ id: glyphCounter.current, x, y, kind: wasPaused ? "play" : "pause" });
    setGlyphVisible(true);

    timers.current.fade = setTimeout(() => setGlyphVisible(false), GLYPH_HOLD_MS);
    timers.current.clear = setTimeout(() => setGlyph(null), GLYPH_LINGER_MS);
  };

  const handleClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!hasMedia) return;
    // The second click of a double-click is handled by the fullscreen gesture.
    if (event.detail > 1) return;
    if (isInteractiveTarget(event.target)) return;

    showGlyph(event.clientX, event.clientY, paused);
    void togglePlayback();
  };

  const handleDoubleClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!hasMedia || isInteractiveTarget(event.target)) return;
    void toggleFullscreen().catch(() => undefined);
  };

  return (
    <div
      ref={stageRef}
      data-video-stage
      className={cn(
        "relative z-10 min-h-0 min-w-0 flex-1",
        // Without a native surface (demo transport) the stage must paint its
        // own background or the transparent window would show the desktop.
        isDemo && "bg-void",
        hasMedia && (idle ? "cursor-none" : "cursor-default"),
      )}
      onClick={handleClick}
      onDoubleClick={handleDoubleClick}
    >
      {loading ? (
        <LoadingStage path={loadingPath} />
      ) : hasMedia ? (
        isDemo ? (
          <DemoStill />
        ) : null
      ) : (
        <EmptyStage />
      )}

      {isDemo && glyph ? (
        <span
          key={glyph.id}
          aria-hidden="true"
          style={{ left: glyph.x, top: glyph.y }}
          className={cn(
            "pointer-events-none absolute z-20 flex h-16 w-16 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-white/15 bg-black/40 text-white/90 backdrop-blur-sm transition-opacity duration-200 ease-out",
            glyphVisible ? "opacity-100" : "opacity-0",
          )}
        >
          {glyph.kind === "play" ? (
            <Play size={24} strokeWidth={1.75} className="ml-0.5" />
          ) : (
            <Pause size={22} strokeWidth={1.75} />
          )}
        </span>
      ) : null}
    </div>
  );
}
