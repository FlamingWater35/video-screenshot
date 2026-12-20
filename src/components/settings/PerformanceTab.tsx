import { AlertTriangle } from "lucide-react";
import { useEffect, useState } from "react";

import { Field, Kbd, SectionTitle, SegmentedControl, Switch } from "@/components/ui/primitives";
import { clamp } from "@/lib/format";
import { displayCombo } from "@/lib/keycombo";
import {
  CACHE_PROFILE_OPTIONS,
  DEBOUNCE_MODE_OPTIONS,
  FRAME_STEP_MODE_OPTIONS,
  RENDER_PATH_OPTIONS,
  cacheBudgetFor,
  debounceDelayMs,
  effectiveCacheProfile,
} from "@/lib/performance";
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

function formatMemory(mb: number | null): string {
  if (mb === null) return "unknown";
  if (mb >= 1024) return `${Number((mb / 1024).toFixed(mb % 1024 === 0 ? 0 : 1))} GB`;
  return `${mb} MB`;
}

function formatMiB(bytes: number): string {
  return `${Math.round(bytes / (1024 * 1024))} MiB`;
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
  const platform = useSettingsStore((state) => state.platform);
  const demoMode = useSettingsStore((state) => state.demoMode);
  const runtime = useSettingsStore((state) => state.runtime);
  const seekShortBack = useSettingsStore((state) => state.keybinds.seekShortBack[0] ?? "");
  const seekLongBack = useSettingsStore((state) => state.keybinds.seekLongBack[0] ?? "");
  const video = usePlayerStore((state) => state.video);
  const seekLatencyMs = usePlayerStore((state) => state.seekLatencyMs);

  const isLinux = platform === "linux";
  const isWindows = platform === "windows";
  const recommended = runtime?.safeGraphicsRecommended ?? false;
  const memoryMb = runtime?.totalMemoryMb ?? null;
  const effectiveCache = effectiveCacheProfile(playback.cacheProfile, memoryMb);
  const budget = cacheBudgetFor(playback.cacheProfile, memoryMb);
  const debounceDelay = debounceDelayMs(playback.debounceMode, seekLatencyMs);

  return (
    <div className="flex flex-col gap-6">
      <section className="space-y-2.5">
        <SectionHeading>Rendering</SectionHeading>

        {isWindows ? (
          <>
            <SegmentedControl
              value={playback.renderPath}
              options={[...RENDER_PATH_OPTIONS]}
              onChange={(renderPath) => updatePlayback({ renderPath })}
            />

            <p className="text-[0.625rem] leading-relaxed text-muted">
              Auto prefers Direct3D 11, which keeps hardware-decoded frames on the GPU without a
              copy and uses the least CPU. OpenGL is the compatibility fallback when the D3D11
              surface is unavailable.
            </p>

            <p className="text-[0.625rem] leading-relaxed text-faint">
              Render path changes apply from the next launch.
            </p>
          </>
        ) : (
          <p className="text-[0.625rem] leading-relaxed text-faint">
            {isLinux
              ? "Linux renders through the GTK/OpenGL surface when the overlay is available; the render-path switch is Windows-only."
              : "The render-path switch is Windows-only; this preview uses the browser fallback."}
          </p>
        )}
      </section>

      <section className="space-y-2">
        <SectionHeading>Decoding</SectionHeading>

        <Switch
          checked={playback.hwdec}
          onChange={(hwdec) => updatePlayback({ hwdec })}
          label="Hardware decoding"
          description="Auto-safe: uses D3D11VA/VAAPI when the GPU supports the stream and falls back to software when it does not."
        />
      </section>

      <section className="space-y-2.5">
        <SectionHeading>Memory &amp; cache</SectionHeading>

        <SegmentedControl
          value={playback.cacheProfile}
          options={[...CACHE_PROFILE_OPTIONS]}
          onChange={(cacheProfile) => updatePlayback({ cacheProfile })}
        />

        <p className="text-[0.625rem] leading-relaxed text-muted">
          The demuxer cache keeps decoded packets around so forward and backward seeks do not
          re-read the file. Auto picks Low on 8 GB of RAM or less, Balanced up to 16 GB, and
          Generous above that.
        </p>

        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[0.625rem] text-faint">
          <span>
            {playback.cacheProfile === "auto"
              ? `auto · ${effectiveCache} (${formatMemory(memoryMb)} RAM)`
              : effectiveCache}
          </span>
          <span aria-hidden="true">·</span>
          <span>{formatMiB(budget.maxBytes)} read-ahead / back-buffer</span>
          <span aria-hidden="true">·</span>
          <span>{budget.readaheadSecs} s ahead</span>
        </div>
      </section>

      <section className="space-y-2.5">
        <SectionHeading>Input &amp; seeking</SectionHeading>

        <SegmentedControl
          value={playback.debounceMode}
          options={[...DEBOUNCE_MODE_OPTIONS]}
          onChange={(debounceMode) => updatePlayback({ debounceMode })}
        />

        <p className="text-[0.625rem] leading-relaxed text-muted">
          Dragging plays fast keyframe previews so the picture keeps up with the pointer; releasing
          the rail always lands on the exact frame. Preview seeks may overlap and newer targets
          replace older pending ones, so a slow decoder never builds a backlog. Capture, stepping
          and playback wait for the exact resting frame. Auto follows the last measured seek
          latency.
        </p>

        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[0.625rem] text-faint">
          <span>
            {playback.debounceMode === "auto"
              ? `auto · ${debounceDelay} ms delay`
              : `${debounceDelay} ms delay`}
          </span>
          {seekLatencyMs !== null ? (
            <>
              <span aria-hidden="true">·</span>
              <span>last seek {Math.round(seekLatencyMs)} ms</span>
            </>
          ) : null}
          <span aria-hidden="true">·</span>
          <span>
            {video ? `source ${video.width} × ${video.height}` : "capture at source resolution"}
          </span>
        </div>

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

        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-3">
            <span className="text-[0.625rem] font-medium uppercase tracking-[0.14em] text-faint">
              Frame stepping
            </span>
            <SegmentedControl
              value={playback.frameStepMode}
              options={[...FRAME_STEP_MODE_OPTIONS]}
              onChange={(frameStepMode) => updatePlayback({ frameStepMode })}
            />
          </div>
          <p className="text-[0.625rem] leading-relaxed text-muted">
            Auto keeps exact mpv frame stepping for forward steps and uses a faster exact relative
            seek for backward steps on constant-frame-rate video; VFR sources stay on the exact
            frame-back-step. Fast uses that relative seek even on VFR (it lands on the nearest
            frame, which may be off by one), while Accurate always uses mpv&rsquo;s step commands.
          </p>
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
          <RuntimeRow label="Memory" value={formatMemory(memoryMb)} />
          <RuntimeRow label="CPU threads" value={runtime ? String(runtime.logicalCpus) : "—"} />
          <RuntimeRow
            label="Thumbnail probes"
            value={runtime ? String(runtime.thumbnailConcurrency) : "—"}
          />
          <RuntimeRow label="Mode" value={demoMode ? "demo" : "native"} />
        </dl>
      </section>
    </div>
  );
}
