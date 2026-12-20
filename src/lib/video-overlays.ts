/**
 * Bridges transient HTML overlays (menus and tooltips) to the native video
 * window. On Windows the video is a child window above WebView2, so anything
 * that paints over it has to be cut out of that window's region.
 *
 * Active overlays are measured every animation frame only while at least one
 * is mounted/visible; each rectangle is clipped to the video stage and sent to
 * Rust in stage-relative CSS pixels. When the last overlay closes, an empty
 * list restores the full surface.
 */

import { useEffect } from "react";
import type { RefObject } from "react";

import { setVideoOverlays } from "./bridge";
import type { VideoOverlayRect } from "./types";

const activeOverlays = new Set<HTMLElement>();
let frame: number | null = null;
let lastPayload = "";

function measureOverlays(): VideoOverlayRect[] {
  const stage = document.querySelector<HTMLElement>("[data-video-stage]");
  if (!stage) return [];
  const stageRect = stage.getBoundingClientRect();
  if (stageRect.width <= 0 || stageRect.height <= 0) return [];
  const rects: VideoOverlayRect[] = [];
  for (const element of activeOverlays) {
    if (!element.isConnected) continue;
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    const left = Math.max(rect.left, stageRect.left);
    const top = Math.max(rect.top, stageRect.top);
    const right = Math.min(rect.right, stageRect.right);
    const bottom = Math.min(rect.bottom, stageRect.bottom);
    if (right <= left || bottom <= top) continue;
    const round = (value: number): number => Math.round(value * 2) / 2;
    rects.push({
      left: round(left - stageRect.left),
      top: round(top - stageRect.top),
      right: round(right - stageRect.left),
      bottom: round(bottom - stageRect.top),
    });
  }
  return rects;
}

function report(): void {
  const rects = measureOverlays();
  const payload = JSON.stringify(rects);
  if (payload === lastPayload) return;
  lastPayload = payload;
  void setVideoOverlays(rects).catch(() => undefined);
}

function tick(): void {
  frame = null;
  report();
  if (activeOverlays.size > 0) frame = window.requestAnimationFrame(tick);
}

function schedule(): void {
  if (frame === null) frame = window.requestAnimationFrame(tick);
}

/**
 * Registers `ref.current` as an overlay while `active` is true. The caller
 * keeps the ref on the visible overlay element; hidden elements (for example
 * a CSS-only tooltip) must only pass `active` while they are actually shown.
 */
export function useVideoOverlay<T extends HTMLElement>(
  ref: RefObject<T | null>,
  active: boolean,
): void {
  useEffect(() => {
    const element = ref.current;
    if (!active || !element) return;
    activeOverlays.add(element);
    schedule();
    return () => {
      activeOverlays.delete(element);
      if (activeOverlays.size === 0) lastPayload = "";
      schedule();
    };
  }, [active, ref]);
}
