/**
 * The floating transport dock.
 *
 * Layout: the seek rail spans the full width, the lower row is a three-zone
 * console — timecode, transport, then speed/tracks/capture. The dock retracts
 * while a film is playing and the pointer is resting, and comes back on any
 * pointer, focus or keyboard activity. It never retracts while paused, while a
 * seek is settling, while the settings drawer is open, or while a toast is up.
 *
 * Only this file's leaf components subscribe to `timePos`; the dock itself
 * listens to coarse state so playback does not re-render it 60 times a second.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { Gauge } from "lucide-react";

import PlaybackControls from "./PlaybackControls";
import TimelineScrubber from "./TimelineScrubber";
import TrackControls from "./TrackControls";
import CaptureButtons from "./CaptureButtons";
import { Menu, MenuItem } from "@/components/transport/chrome";
import { cn } from "@/components/ui/primitives";
import { formatFps, formatTimecode, frameAt } from "@/lib/format";
import { changeSpeed } from "@/lib/playerController";
import { usePlayerStore } from "@/stores/playerStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useUiStore } from "@/stores/uiStore";

const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4] as const;
const IDLE_MS = 2500;

function speedLabel(speed: number): string {
  return `${speed}×`;
}

/**
 * The frame-level readout and its narrow-width fallback must share one base —
 * dropping only the millis instead of switching notation when the dock gets
 * tight.
 */
function counter(seconds: number | null, withMillis: boolean): string {
  const full = formatTimecode(seconds, { millis: true });
  return withMillis ? full : full.slice(0, -4);
}

/**
 * Big position readout. Isolated so the 60 Hz tick never reaches the dock.
 *
 * Millis are dropped below 1160px; the frame/fps line appears only when there
 * is room for it.
 */
function TimecodeReadout({ playing, disabled }: { playing: boolean; disabled: boolean }) {
  const timePos = usePlayerStore((state) => state.timePos);
  const duration = usePlayerStore((state) => state.duration);
  const fps = usePlayerStore((state) => (state.media ? state.media.fps : null));

  const seconds = disabled ? null : timePos;
  const total = disabled || duration <= 0 ? null : duration;
  const frame = seconds !== null && fps ? frameAt(seconds, fps) : null;

  return (
    <div className="min-w-0">
      <div className="flex items-baseline gap-2">
        <span
          aria-hidden
          className={cn(
            "mb-[3px] h-1.5 w-1.5 shrink-0 self-center rounded-full transition-colors duration-300",
            disabled ? "bg-line" : playing ? "animate-pulse-amber bg-amber" : "bg-amber/40",
          )}
        />
        <span className="timecode whitespace-nowrap text-[1.5rem] font-medium leading-none tracking-[-0.04em] text-text">
          <span className="hidden min-[1160px]:inline">{counter(seconds, true)}</span>
          <span className="min-[1160px]:hidden">{counter(seconds, false)}</span>
        </span>
        <span className="timecode whitespace-nowrap text-[0.6875rem] leading-none text-faint">
          / {formatTimecode(total)}
        </span>
      </div>

      {frame !== null ? (
        <div className="mt-2 hidden items-center gap-2 pl-3.5 min-[1240px]:flex">
          <span className="timecode text-[0.5625rem] leading-none text-faint">
            frame <span className="text-muted">{frame.toLocaleString("en-US")}</span>
          </span>
          <span aria-hidden className="h-px w-2.5 bg-line/80" />
          <span className="timecode text-[0.5625rem] leading-none text-faint">
            {formatFps(fps)} fps
          </span>
        </div>
      ) : null}
    </div>
  );
}

function SpeedMenu({ disabled }: { disabled: boolean }) {
  const speed = usePlayerStore((state) => state.speed);

  return (
    <Menu
      label="Playback speed"
      icon={<Gauge size={14} strokeWidth={1.75} />}
      value={<span className="timecode text-[0.625rem] text-muted">{speedLabel(speed)}</span>}
      active={speed !== 1}
      disabled={disabled}
      width={148}
    >
      {(close) =>
        SPEEDS.map((value) => (
          <MenuItem
            key={value}
            selected={value === speed}
            onSelect={() => {
              close();
              void changeSpeed(value);
            }}
          >
            <span className="timecode text-[0.75rem]">{speedLabel(value)}</span>
            {value === 1 ? (
              <span className="ml-auto text-[0.5625rem] text-faint">normal</span>
            ) : null}
          </MenuItem>
        ))
      }
    </Menu>
  );
}

export default function TransportBar() {
  const status = usePlayerStore((state) => state.status);
  const paused = usePlayerStore((state) => state.paused);
  const seeking = usePlayerStore((state) => state.seeking);
  const drawerOpen = useSettingsStore((state) => state.drawerOpen);
  const toastCount = useUiStore((state) => state.toasts.length);

  const ready = status === "ready";
  const playing = ready && !paused;

  const [idle, setIdle] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const idleTimer = useRef<number | null>(null);

  const wake = useCallback(() => {
    setIdle(false);
    if (idleTimer.current !== null) window.clearTimeout(idleTimer.current);
    idleTimer.current = window.setTimeout(() => {
      idleTimer.current = null;
      setIdle(true);
    }, IDLE_MS);
  }, []);

  useEffect(() => {
    const clearTimer = (): void => {
      if (idleTimer.current !== null) {
        window.clearTimeout(idleTimer.current);
        idleTimer.current = null;
      }
    };

    if (!playing) {
      clearTimer();
      setIdle(false);
      return;
    }

    wake();
    const onActivity = (): void => wake();

    window.addEventListener("pointermove", onActivity, { passive: true });
    window.addEventListener("pointerdown", onActivity, { passive: true });
    window.addEventListener("wheel", onActivity, { passive: true });
    window.addEventListener("focusin", onActivity);
    window.addEventListener("keydown", onActivity);

    return () => {
      clearTimer();
      window.removeEventListener("pointermove", onActivity);
      window.removeEventListener("pointerdown", onActivity);
      window.removeEventListener("wheel", onActivity);
      window.removeEventListener("focusin", onActivity);
      window.removeEventListener("keydown", onActivity);
    };
  }, [playing, wake]);

  const hidden =
    playing && idle && !seeking && !drawerOpen && toastCount === 0 && !hovered && !focused;

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-30 px-3 pb-3">
      <div
        data-hidden={hidden ? "true" : "false"}
        className={cn(
          "pointer-events-auto mx-auto w-full max-w-[1360px] transition-[transform,opacity] duration-300 ease-out will-change-transform",
          hidden && "pointer-events-none translate-y-[calc(100%_+_16px)] opacity-0",
        )}
        onPointerEnter={() => setHovered(true)}
        onPointerLeave={() => setHovered(false)}
        // A mouse interaction ends keyboard-navigation pinning; focus alone
        // (without :focus-visible) should not keep the dock up forever.
        onPointerDownCapture={() => setFocused(false)}
        onFocusCapture={(event) => {
          const target = event.target;
          if (!(target instanceof HTMLElement)) return;
          // Clicking a control focuses it too; only a keyboard focus should pin
          // the dock open, or a single click would disable auto-hide for good.
          window.requestAnimationFrame(() => {
            if (target.isConnected && target.matches(":focus-visible")) setFocused(true);
          });
        }}
        onBlurCapture={(event) => {
          if (
            !(event.relatedTarget instanceof Node) ||
            !event.currentTarget.contains(event.relatedTarget)
          ) {
            setFocused(false);
          }
        }}
      >
        <div className="panel-surface relative rounded-2xl">
          <span
            aria-hidden
            className="pointer-events-none absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-amber/25 to-transparent"
          />

          <div className="px-2.5 pb-1 pt-2">
            <TimelineScrubber />
          </div>

          <div
            aria-hidden
            className="mx-2.5 h-px bg-gradient-to-r from-transparent via-line/70 to-transparent"
          />

          <div className="flex items-center gap-3 px-2.5 pb-2 pt-2">
            <div className="w-[236px] shrink-0 pl-1">
              <TimecodeReadout playing={playing} disabled={!ready} />
            </div>

            <div className="flex min-w-0 flex-1 justify-center">
              <PlaybackControls />
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <SpeedMenu disabled={!ready} />
              <span aria-hidden className="mx-0.5 h-5 w-px bg-line/70" />
              <TrackControls />
              <span aria-hidden className="mx-0.5 h-5 w-px bg-line/70" />
              <CaptureButtons />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
