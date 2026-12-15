import { AlertTriangle } from "lucide-react";
import { useEffect, useState } from "react";

import { Field, Kbd, SectionTitle, SegmentedControl, Switch } from "@/components/ui/primitives";
import { clamp } from "@/lib/format";
import { displayCombo } from "@/lib/keycombo";
import { PREVIEW_SCALE_OPTIONS, previewPercentFor } from "@/lib/preview-scale";
import { usePlayerStore } from "@/stores/playerStore";
import { useSettingsStore } from "@/stores/settingsStore";

const MIN_SEEK = 1;
const MAX_SEEK = 120;

function SectionHeading({ children }: { children: string }) {
  return (
    <div className="flex items-center gap-2.5">
      <SectionTitle>{children}</SectionTitle>
      <span aria-hidden className="h-px flex-1 bg-line/50" />
    </div>
  );
}

function comboLabel(combo: string | undefined): string {
  if (!combo) return "Unbound";
  return displayCombo(combo).replaceAll("ArrowLeft", "←").replaceAll("ArrowRight", "→");
}

interface SeekFieldProps {
  id: string;
  label: string;
  value: number;
  onChange: (value: number) => void;
}

/** Seconds input that commits while typing and snaps back to a valid value on blur. */
function SeekField({ id, label, value, onChange }: SeekFieldProps) {
  const [draft, setDraft] = useState(String(value));

  useEffect(() => {
    setDraft(String(value));
  }, [value]);

  const commit = (raw: string): void => {
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isFinite(parsed)) {
      setDraft(String(value));
      return;
    }
    const next = clamp(parsed, MIN_SEEK, MAX_SEEK);
    setDraft(String(next));
    onChange(next);
  };

  return (
    <Field label={label} hint="seconds" htmlFor={id}>
      <input
        id={id}
        type="number"
        min={MIN_SEEK}
        max={MAX_SEEK}
        step={1}
        inputMode="numeric"
        value={draft}
        onChange={(event) => {
          const raw = event.target.value;
          setDraft(raw);
          const parsed = Number.parseInt(raw, 10);
          if (Number.isFinite(parsed) && parsed >= MIN_SEEK && parsed <= MAX_SEEK) onChange(parsed);
        }}
        onBlur={(event) => commit(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") commit(event.currentTarget.value);
        }}
        className="field tabular-nums"
      />
    </Field>
  );
}

function RuntimeRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5">
      <dt className="text-[0.625rem] uppercase tracking-[0.14em] text-faint">{label}</dt>
      <dd className="truncate font-mono text-[0.6875rem] text-muted" title={value}>
        {value}
      </dd>
    </div>
  );
}

export default function PerformanceTab() {
  const playback = useSettingsStore((state) => state.playback);
  const updatePlayback = useSettingsStore((state) => state.updatePlayback);
  const setPreviewScale = useSettingsStore((state) => state.setPreviewScale);
  const platform = useSettingsStore((state) => state.platform);
  const demoMode = useSettingsStore((state) => state.demoMode);
  const runtime = useSettingsStore((state) => state.runtime);
  const seekShortBack = useSettingsStore((state) => state.keybinds.seekShortBack[0] ?? "");
  const seekLongBack = useSettingsStore((state) => state.keybinds.seekLongBack[0] ?? "");
  const video = usePlayerStore((state) => state.video);
  const autoPreviewPercent = usePlayerStore((state) => state.autoPreviewPercent);
  const seekLatencyMs = usePlayerStore((state) => state.seekLatencyMs);

  const previewPercent = previewPercentFor(playback.previewScale, autoPreviewPercent);
  const isAuto = playback.previewScale === "auto";
  const isLinux = platform === "linux";
  const recommended = runtime?.safeGraphicsRecommended ?? false;

  return (
    <div className="flex flex-col gap-6">
      <section className="space-y-2.5">
        <SectionHeading>Preview</SectionHeading>

        <SegmentedControl
          value={playback.previewScale}
          options={[...PREVIEW_SCALE_OPTIONS]}
          onChange={setPreviewScale}
        />

        <p className="text-[0.625rem] leading-relaxed text-muted">
          The preview renders at a percentage of the video viewport, then scales up to fill it.
          Captured frames always come from the full-resolution source.
        </p>

        {isAuto ? (
          <p className="text-[0.625rem] leading-relaxed text-faint">
            Auto starts at 100% and steps down when seeks run slow, then steps back up when they are
            consistently quick.
          </p>
        ) : null}

        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[0.625rem] text-faint">
          <span>
            {isAuto ? `auto · ${previewPercent}% of viewport` : `${previewPercent}% of viewport`}
          </span>
          {isAuto && seekLatencyMs !== null ? (
            <>
              <span aria-hidden="true">·</span>
              <span>last seek {Math.round(seekLatencyMs)} ms</span>
            </>
          ) : null}
          <span aria-hidden="true">·</span>
          <span>
            {video ? `capture ${video.width} × ${video.height}` : "capture at source resolution"}
          </span>
        </div>
      </section>

      <section className="space-y-2">
        <SectionHeading>Decoding</SectionHeading>

        <Switch
          checked={playback.hwdec}
          onChange={(hwdec) => updatePlayback({ hwdec })}
          label="Hardware decoding"
          description="Auto-safe: falls back to software when the GPU decoder cannot take the stream."
        />
      </section>

      <section className="space-y-2.5">
        <SectionHeading>Seeking</SectionHeading>

        <div className="grid grid-cols-2 gap-3">
          <SeekField
            id="settings-seek-short"
            label="Short seek"
            value={playback.seekShort}
            onChange={(seekShort) => updatePlayback({ seekShort })}
          />
          <SeekField
            id="settings-seek-long"
            label="Long seek"
            value={playback.seekLong}
            onChange={(seekLong) => updatePlayback({ seekLong })}
          />
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[0.625rem] text-faint">
          <span className="flex items-center gap-1.5">
            <Kbd>{comboLabel(seekShortBack)}</Kbd>
            seeks back {playback.seekShort} s
          </span>
          <span className="flex items-center gap-1.5">
            <Kbd>{comboLabel(seekLongBack)}</Kbd>
            seeks back {playback.seekLong} s
          </span>
        </div>
      </section>

      <section className="space-y-2">
        <SectionHeading>Compatibility</SectionHeading>

        <Switch
          checked={playback.safeGraphics}
          onChange={(safeGraphics) => updatePlayback({ safeGraphics })}
          label="Safe graphics"
          description={
            isLinux
              ? "Skips DMA-BUF rendering for NVIDIA + WebKitGTK, where it can leave the video layer blank."
              : "Linux only. Not used on this platform."
          }
          disabled={!isLinux}
        />

        {isLinux ? (
          <p className="text-[0.625rem] leading-relaxed text-faint">
            Applies from the next window launch. Enable it when the video area stays blank on an
            NVIDIA driver.
          </p>
        ) : null}

        {isLinux && recommended && !playback.safeGraphics ? (
          <p className="flex items-start gap-1.5 text-[0.625rem] leading-snug text-amber">
            <AlertTriangle size={11} className="mt-px shrink-0" />
            <span>This machine reports an NVIDIA driver that usually needs the workaround.</span>
          </p>
        ) : null}

        {demoMode ? (
          <p className="text-[0.625rem] leading-relaxed text-faint">
            Demo mode: switches are stored, but no engine reacts to them.
          </p>
        ) : null}
      </section>

      <section className="space-y-1">
        <SectionHeading>Runtime</SectionHeading>

        <dl className="divide-y divide-line/40">
          <RuntimeRow label="Platform" value={platform} />
          <RuntimeRow label="mpv" value={runtime?.mpvVersion ?? "—"} />
          <RuntimeRow label="Video output" value={runtime?.vo ?? "—"} />
          <RuntimeRow label="Mode" value={demoMode ? "demo" : "native"} />
        </dl>
      </section>
    </div>
  );
}
