/**
 * Bridges transient HTML overlays (menus and tooltips) to the native video
 * window. On Windows the video is a child window above WebView2, so anything
 * that paints over it has to be cut out of that window's region.
 *
 * Active overlays are measured every animation frame only while at least one
 * is mounted/visible; each element's unclipped rectangle and corner radius are
 * sent to Rust in stage-relative CSS pixels. Windows intersects those rounded
 * holes with the video surface, so corners stay rounded over the frame while
 * edges clipped by the stage remain square. When the last overlay closes, an
 * empty list restores the full surface.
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
    if (
      rect.right <= stageRect.left ||
      rect.left >= stageRect.right ||
      rect.bottom <= stageRect.top ||
      rect.top >= stageRect.bottom
    ) {
      continue;
    }
    const style = window.getComputedStyle(element);
    const parseRadius = (value: string): number => Number.parseFloat(value) || 0;
    const radius = Math.max(
      parseRadius(style.borderTopLeftRadius),
      parseRadius(style.borderTopRightRadius),
      parseRadius(style.borderBottomRightRadius),
      parseRadius(style.borderBottomLeftRadius),
    );
    const round = (value: number): number => Math.round(value * 2) / 2;
    rects.push({
      left: round(rect.left - stageRect.left),
      top: round(rect.top - stageRect.top),
      right: round(rect.right - stageRect.left),
      bottom: round(rect.bottom - stageRect.top),
      radius: round(Math.min(radius, rect.width / 2, rect.height / 2)),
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
