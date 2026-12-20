/**
 * The seek rail.
 *
 * A div-based slider rather than `input[type=range]`: the played/unplayed
 * split, the tick ruler and the frame tooltip are all custom, and pointer
 * capture gives us drag behaviour that a native range input cannot match.
 *
 * Performance contract: this component subscribes to `timePos` directly so the
 * 60 Hz playback updates never reach `TransportBar`. While dragging it keeps a
 * local preview position and hands the first real move to the seek scheduler
 * immediately for a fast keyframe preview; releasing dispatches the exact
 * landing at once.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";

import { cn } from "@/components/ui/primitives";
import { clamp, formatTimecode, frameAt } from "@/lib/format";
import { seekTo } from "@/lib/playerController";
import { useVideoOverlay } from "@/lib/video-overlays";
import { usePlayerStore } from "@/stores/playerStore";

const TICK_COUNT = 21;

interface HoverPoint {
  ratio: number;
  seconds: number;
}

export default function TimelineScrubber() {
  const timePos = usePlayerStore((state) => state.timePos);
  const duration = usePlayerStore((state) => state.duration);
  const status = usePlayerStore((state) => state.status);
  const fps = usePlayerStore((state) =>
    state.media ? state.media.fps : (state.video?.fps ?? null),
  );

  const ready = status === "ready" && duration > 0;
  const loading = status === "loading";
  const trackRef = useRef<HTMLDivElement | null>(null);
  const lastRef = useRef(0);
  const draggingRef = useRef(false);
  const readyRef = useRef(ready);

  const [preview, setPreview] = useState<number | null>(null);
  const [hover, setHover] = useState<HoverPoint | null>(null);
  const tipRef = useRef<HTMLDivElement | null>(null);
  useVideoOverlay(tipRef, Boolean(hover && ready));

  readyRef.current = ready;

  const secondsAt = useCallback((clientX: number): HoverPoint => {
    const rect = trackRef.current?.getBoundingClientRect();
    const max = usePlayerStore.getState().duration;
    if (!rect || rect.width === 0 || max <= 0) return { seconds: 0, ratio: 0 };
    const ratio = clamp((clientX - rect.left) / rect.width, 0, 1);
    return { seconds: ratio * max, ratio };
  }, []);

  useEffect(() => {
    if (!loading) return;
    setHover(null);
    setPreview(null);
  }, [loading]);

  const clampToStore = useCallback((seconds: number): number => {
    const max = usePlayerStore.getState().duration;
    return clamp(seconds, 0, max > 0 ? max : 0);
  }, []);

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (!readyRef.current || event.button !== 0) return;
    event.preventDefault();
    const point = secondsAt(event.clientX);
    event.currentTarget.setPointerCapture(event.pointerId);
    draggingRef.current = true;
    lastRef.current = point.seconds;
    setPreview(point.seconds);
    setHover(point);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (!readyRef.current) return;
    const point = secondsAt(event.clientX);
    setHover(point);
    if (!draggingRef.current) return;
    lastRef.current = point.seconds;
    setPreview(point.seconds);
    void seekTo(point.seconds, false, true);
  };

  const finishScrub = (event: ReactPointerEvent<HTMLDivElement>, cancelled: boolean): void => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    const target = clampToStore(cancelled ? lastRef.current : secondsAt(event.clientX).seconds);
    setPreview(null);
    void seekTo(target, true);
  };

  const handlePointerLeave = (): void => {
    if (!draggingRef.current) setHover(null);
  };

  const max = duration > 0 ? duration : 0;
  const position = clamp(preview ?? timePos, 0, max);
  const ratio = max > 0 ? clamp(position / max, 0, 1) : 0;
  const frame = fps ? frameAt(position, fps) : null;
  const tooltipFrame = hover && fps ? frameAt(hover.seconds, fps) : null;

  if (loading) {
    return (
      <div
        role="progressbar"
        aria-label="Loading video timeline"
        aria-busy="true"
        className="relative flex h-[26px] w-full cursor-progress touch-none select-none items-center"
      >
        <div
          aria-hidden
          className="relative h-[3px] w-full overflow-hidden rounded-full bg-white/[0.14]"
        >
          <div className="absolute inset-y-0 left-0 w-2/5 animate-loading-sweep rounded-full bg-gradient-to-r from-transparent via-amber/90 to-transparent" />
        </div>
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-[4px] flex items-start justify-between opacity-30"
        >
          {Array.from({ length: TICK_COUNT }, (_, index) => (
            <span
              key={index}
              className={cn("w-px bg-white/20", index % 5 === 0 ? "h-[5px]" : "h-[3px]")}
            />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div
      ref={trackRef}
      role="slider"
      aria-label="Seek timeline"
      aria-orientation="horizontal"
      aria-valuemin={0}
      aria-valuemax={Math.round(max * 1000)}
      aria-valuenow={Math.round(position * 1000)}
      aria-valuetext={
        ready
          ? `${formatTimecode(position, { millis: true })}${
              frame === null ? "" : `, frame ${frame}`
            }`
          : "No media loaded"
      }
      aria-disabled={!ready}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={(event) => finishScrub(event, false)}
      onPointerCancel={(event) => finishScrub(event, true)}
      onPointerLeave={handlePointerLeave}
      className={cn(
        "group/scrub relative flex h-[26px] w-full touch-none select-none items-center rounded-full",
        ready ? "cursor-pointer" : "cursor-default",
      )}
    >
      <div
        aria-hidden
        className="relative h-[3px] w-full overflow-hidden rounded-full bg-white/[0.14]"
      >
        <div
          className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-[#c9821f] to-amber shadow-[0_0_12px_-2px_rgba(243,163,58,0.55)]"
          style={{ width: `${ratio * 100}%` }}
        />
      </div>

      {ready ? (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-[4px] flex items-start justify-between opacity-0 transition-opacity duration-200 group-hover/scrub:opacity-100"
        >
          {Array.from({ length: TICK_COUNT }, (_, index) => (
            <span
              key={index}
              className={cn("w-px bg-white/20", index % 5 === 0 ? "h-[5px]" : "h-[3px]")}
            />
          ))}
        </div>
      ) : null}

      {ready ? (
        <span
          aria-hidden
          className="pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 transition-transform duration-150 group-hover/scrub:scale-x-[1.8]"
          style={{ left: `${ratio * 100}%` }}
        >
          <span
            className={cn(
              "block h-3.5 w-[3px] rounded-[1px] bg-amber shadow-[0_0_10px_rgba(243,163,58,0.55)]",
              preview !== null && "bg-amber-hi",
            )}
          />
        </span>
      ) : null}

      {hover && ready ? (
        <div
          ref={tipRef}
          aria-hidden
          className="pointer-events-none absolute bottom-[calc(100%_+_9px)] z-50 -translate-x-1/2 whitespace-nowrap rounded-md border border-line/80 bg-[#0b0e12] px-2 py-1 leading-none text-text shadow-[0_12px_30px_-14px_rgba(0,0,0,0.9)]"
          style={{ left: `${clamp(hover.ratio * 100, 4, 96)}%` }}
        >
          <span className="timecode text-[0.6875rem]">
            {formatTimecode(hover.seconds, { millis: true })}
          </span>
          {tooltipFrame === null ? null : (
            <span className="timecode ml-2 text-[0.625rem] text-faint">f {tooltipFrame}</span>
          )}
        </div>
      ) : null}
    </div>
  );
}
