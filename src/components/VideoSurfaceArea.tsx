import { Pause, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { MouseEvent as ReactMouseEvent } from "react";

import EmptyStage from "./EmptyStage";
import DemoStill from "./DemoStill";
import { cn } from "@/components/ui/primitives";
import { isDemo } from "@/lib/bridge";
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
  const hasMedia = usePlayerStore((state) => state.status === "ready" && state.media !== null);
  const paused = usePlayerStore((state) => state.paused);

  const [idle, setIdle] = useState(false);
  const [glyph, setGlyph] = useState<GlyphState | null>(null);
  const [glyphVisible, setGlyphVisible] = useState(false);

  const timers = useRef<{
    fade: ReturnType<typeof setTimeout> | null;
    clear: ReturnType<typeof setTimeout> | null;
  }>({ fade: null, clear: null });
  const glyphCounter = useRef(0);

  // Hide the cursor after two motionless seconds of playback, on this layer only.
  useEffect(() => {
    if (!hasMedia || paused) {
      setIdle(false);
      return;
    }

    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = () => {
      setIdle(false);
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => setIdle(true), IDLE_AFTER_MS);
    };

    arm();
    window.addEventListener("pointermove", arm, { passive: true });
    window.addEventListener("pointerdown", arm, { passive: true });

    return () => {
      if (timer) clearTimeout(timer);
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
      className={cn("absolute inset-0 z-10", hasMedia && (idle ? "cursor-none" : "cursor-default"))}
      onClick={handleClick}
      onDoubleClick={handleDoubleClick}
    >
      {hasMedia ? isDemo ? <DemoStill /> : null : <EmptyStage />}

      {glyph ? (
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
