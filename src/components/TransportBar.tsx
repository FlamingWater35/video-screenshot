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

import { Gauge, RotateCcw } from "lucide-react";

import PlaybackControls from "./PlaybackControls";
import TimelineScrubber from "./TimelineScrubber";
import TrackControls from "./TrackControls";
import CaptureButtons from "./CaptureButtons";
import CaptureToastStack from "./CaptureToastStack";
import { Menu } from "@/components/transport/chrome";
import { SLIDER_TONE, Skeleton, Slider, cn } from "@/components/ui/primitives";
import { formatFps, formatTimecode, frameAt } from "@/lib/format";
import { PLAYBACK_SPEEDS, nearestSpeedIndex, speedAtIndex, speedLabel } from "@/lib/playback-speed";
import { changeSpeed } from "@/lib/playerController";
import { usePlayerStore } from "@/stores/playerStore";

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
function TimecodeReadout({
  playing,
  disabled,
  loading,
}: {
  playing: boolean;
  disabled: boolean;
  loading: boolean;
}) {
  const timePos = usePlayerStore((state) => state.timePos);
  const duration = usePlayerStore((state) => state.duration);
  const fps = usePlayerStore((state) => (state.media ? state.media.fps : null));

  const seconds = disabled ? null : timePos;
  const total = disabled || duration <= 0 ? null : duration;
  const frame = seconds !== null && fps ? frameAt(seconds, fps) : null;

  if (loading) {
    return (
      <div role="status" aria-label="Loading video" className="min-w-0">
        <div className="flex items-baseline gap-2">
          <span
            aria-hidden
            className="mb-[3px] h-1.5 w-1.5 shrink-0 animate-pulse-amber self-center rounded-full bg-amber/80"
          />
          <Skeleton className="h-6 w-[8.25rem]" />
          <Skeleton className="h-3 w-11" />
        </div>
        <div className="mt-2 hidden items-center gap-2 pl-3.5 min-[1240px]:flex">
          <Skeleton className="h-2.5 w-16" />
          <span aria-hidden className="h-px w-2.5 bg-line/80" />
          <Skeleton className="h-2.5 w-10" />
        </div>
      </div>
    );
  }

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

function SpeedMenu({ disabled, loading }: { disabled: boolean; loading: boolean }) {
  const speed = usePlayerStore((state) => state.speed);
  const index = nearestSpeedIndex(speed);

  return (
    <Menu
      label="Playback speed"
      icon={<Gauge size={14} strokeWidth={1.75} />}
      value={
        loading ? (
          <Skeleton className="h-2.5 w-9" />
        ) : (
          <span className="timecode inline-block w-9 text-right text-[0.625rem] text-muted">
            {speedLabel(speed)}
          </span>
        )
      }
      active={!loading && speed !== 1}
      disabled={disabled}
      busy={loading}
      width={282}
      panelRole="dialog"
      triggerClassName="pl-1.5 pr-2"
    >
      {() => (
        <div className="px-2 pb-1.5 pt-1.5">
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-[0.625rem] font-medium uppercase tracking-[0.14em] text-faint">
              Speed
            </span>
            <span className="flex items-center gap-2">
              <span className="timecode text-[0.9375rem] leading-none text-text">
                {speedLabel(speed)}
              </span>
              <button
                type="button"
                aria-label="Reset playback speed to 1×"
                title="Reset to 1×"
                disabled={speed === 1}
                onClick={() => void changeSpeed(1)}
                className={cn(
                  "inline-flex h-6 items-center gap-1 rounded-md border px-1.5 text-[0.5625rem] font-medium uppercase tracking-[0.1em] transition-colors",
                  speed === 1
                    ? "cursor-default border-line/40 text-faint/50"
                    : "border-line/70 bg-white/[0.03] text-muted hover:border-amber/45 hover:bg-amber/[0.08] hover:text-text",
                )}
              >
                <RotateCcw size={11} strokeWidth={2} aria-hidden="true" />
                Reset
              </button>
            </span>
          </div>

          <Slider
            value={index}
            min={0}
            max={PLAYBACK_SPEEDS.length - 1}
            step={1}
            showValue={false}
            className={cn(SLIDER_TONE, "mt-3")}
            aria-label="Playback speed"
            aria-valuetext={speedLabel(speed)}
            onChange={(nextIndex) => void changeSpeed(speedAtIndex(nextIndex))}
          />

          <div aria-hidden className="mx-[6px] mt-2 flex items-center justify-between">
            {PLAYBACK_SPEEDS.map((value, point) => (
              <span
                key={value}
                className={cn(
                  "h-1 w-1 rounded-full transition-colors",
                  point === index ? "bg-amber" : "bg-line",
                )}
              />
            ))}
          </div>

          <div className="mt-1 flex justify-between font-mono text-[0.5rem] text-faint" aria-hidden>
            <span>0.25×</span>
            <span>8×</span>
          </div>
        </div>
      )}
    </Menu>
  );
}

export default function TransportBar() {
  const status = usePlayerStore((state) => state.status);
  const paused = usePlayerStore((state) => state.paused);

  const ready = status === "ready";
  const loading = status === "loading";
  const playing = ready && !paused;

  return (
    <div className="relative z-30 shrink-0 bg-void px-3 pb-3 pt-2">
      <CaptureToastStack />
      <div className="mx-auto w-full max-w-[1360px]">
        <div
          aria-busy={loading}
          className={cn(
            "panel-surface relative rounded-2xl transition-shadow duration-300",
            loading && "ring-1 ring-amber/10",
          )}
        >
          <span
            aria-hidden
            className={cn(
              "pointer-events-none absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent to-transparent transition-colors duration-300",
              loading ? "via-amber/60" : "via-amber/25",
            )}
          />

          <div className="px-2.5 pb-1 pt-2">
            <TimelineScrubber />
          </div>

          <div
            aria-hidden
            className="mx-2.5 h-px bg-gradient-to-r from-transparent via-line/70 to-transparent"
          />

          <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 px-2.5 pb-2 pt-2">
            <div className="flex min-w-0 items-center justify-between gap-3 pl-1">
              <TimecodeReadout playing={playing} disabled={!ready} loading={loading} />
              <SpeedMenu disabled={!ready} loading={loading} />
            </div>

            <div className="justify-self-center">
              <PlaybackControls />
            </div>

            <div className="flex w-max shrink-0 items-center justify-end justify-self-end gap-1">
              <TrackControls />
              <span aria-hidden className="h-5 w-px bg-line/70" />
              <CaptureButtons />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
