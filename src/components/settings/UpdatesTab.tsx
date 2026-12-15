import {
  AlertTriangle,
  Check,
  Download,
  ExternalLink,
  Loader2,
  RefreshCw,
  RotateCw,
} from "lucide-react";

import { Button } from "@/components/ui/primitives";
import { isTauri } from "@/lib/bridge";
import { formatBytes } from "@/lib/format";
import { useSettingsStore } from "@/stores/settingsStore";
import { useUpdaterStore } from "@/stores/updaterStore";

function SectionHeading({ children }: { children: string }) {
  return (
    <div className="flex items-center gap-2.5">
      <h3 className="text-[0.625rem] font-semibold uppercase tracking-[0.18em] text-faint">
        {children}
      </h3>
      <span aria-hidden className="h-px flex-1 bg-line/50" />
    </div>
  );
}

function ProgressBar({ percent, label }: { percent: number | null; label: string }) {
  const value = percent === null ? null : Math.round(percent);
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value ?? undefined}
      className="h-2 w-full overflow-hidden rounded-full bg-white/[0.08]"
    >
      <div
        className={
          value === null
            ? "h-full w-full animate-pulse-amber rounded-full bg-amber/70"
            : "h-full rounded-full bg-gradient-to-r from-amber to-amber-hi transition-[width] duration-200 ease-out"
        }
        style={value === null ? undefined : { width: `${value}%` }}
      />
    </div>
  );
}

export default function UpdatesTab() {
  const phase = useUpdaterStore((state) => state.phase);
  const check = useUpdaterStore((state) => state.check);
  const progress = useUpdaterStore((state) => state.progress);
  const error = useUpdaterStore((state) => state.error);
  const restartPrompt = useUpdaterStore((state) => state.restartPrompt);
  const checkForUpdates = useUpdaterStore((state) => state.checkForUpdates);
  const download = useUpdaterStore((state) => state.download);
  const apply = useUpdaterStore((state) => state.apply);
  const deferRestart = useUpdaterStore((state) => state.deferRestart);
  const openRelease = useUpdaterStore((state) => state.openRelease);
  const runtime = useSettingsStore((state) => state.runtime);
  const version = runtime?.version ?? "unknown";
  const latest = check?.latestVersion ?? null;
  const busy =
    phase === "checking" || phase === "downloading" || phase === "ready" || phase === "installing";

  if (!isTauri) {
    return (
      <div className="flex flex-col gap-5">
        <section className="space-y-2.5">
          <SectionHeading>Updates</SectionHeading>
          <div className="rounded-xl border border-line/70 bg-white/[0.02] px-3 py-3">
            <p className="text-[0.8125rem] text-text">Updates are checked in the desktop app.</p>
            <p className="mt-1 text-[0.625rem] leading-relaxed text-faint">
              The browser preview does not have a native updater. Installed Windows builds and Linux
              AppImages can download and install new versions from Settings.
            </p>
            <Button
              variant="ghost"
              onClick={() => void openRelease()}
              className="mt-3 h-8 gap-1.5 px-2.5 text-[0.6875rem]"
            >
              <ExternalLink size={12} aria-hidden />
              View releases
            </Button>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <section className="space-y-2.5">
        <SectionHeading>Application</SectionHeading>
        <div className="flex items-center justify-between gap-3 rounded-xl border border-line/70 bg-white/[0.02] px-3 py-2.5">
          <div>
            <p className="text-[0.8125rem] text-text">Video Screenshot</p>
            <p className="mt-0.5 font-mono text-[0.625rem] text-faint">installed version</p>
          </div>
          <span className="rounded-[5px] border border-line/70 bg-black/25 px-2 py-1 font-mono text-[0.6875rem] text-muted">
            v{version}
          </span>
        </div>
      </section>

      <section className="space-y-2.5">
        <SectionHeading>Updates</SectionHeading>

        {phase === "idle" || phase === "checking" ? (
          <div className="rounded-xl border border-line/70 bg-white/[0.02] px-3 py-3">
            <div className="flex items-center gap-2 text-[0.8125rem] text-text">
              {phase === "checking" ? (
                <Loader2 size={14} className="animate-spin text-amber" aria-hidden />
              ) : (
                <RefreshCw size={14} className="text-faint" aria-hidden />
              )}
              <span>{phase === "checking" ? "Checking for updates…" : "Updates"}</span>
            </div>
            <p className="mt-1 text-[0.625rem] leading-relaxed text-faint">
              {phase === "checking"
                ? "Looking for the latest published release on GitHub."
                : "Updates are checked automatically after launch."}
            </p>
            {phase === "idle" ? (
              <Button
                variant="ghost"
                onClick={() => void checkForUpdates()}
                className="mt-3 h-8 gap-1.5 px-2.5 text-[0.6875rem]"
              >
                <RefreshCw size={12} aria-hidden />
                Check for updates
              </Button>
            ) : null}
          </div>
        ) : null}

        {phase === "up-to-date" ? (
          <div className="rounded-xl border border-line/70 bg-white/[0.02] px-3 py-3">
            <div className="flex items-center gap-2 text-[0.8125rem] text-text">
              <Check size={14} className="text-ok" aria-hidden />
              <span>You're on the latest version.</span>
            </div>
            <p className="mt-1 text-[0.625rem] leading-relaxed text-faint">
              {latest ? `v${latest} is the newest release.` : "No newer release was found."}
            </p>
            <Button
              variant="quiet"
              onClick={() => void checkForUpdates()}
              className="mt-2 h-8 gap-1.5 px-2.5 text-[0.6875rem]"
            >
              <RefreshCw size={12} aria-hidden />
              Check again
            </Button>
          </div>
        ) : null}

        {phase === "available" && check ? (
          <div className="rounded-xl border border-amber/30 bg-amber/[0.05] px-3 py-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[0.8125rem] text-text">
                  {check.selfUpdate ? "Update available" : "New release available"}
                </p>
                <p className="mt-1 font-mono text-[0.6875rem] text-amber">
                  v{version} → v{latest}
                </p>
              </div>
              <span className="shrink-0 rounded-full border border-amber/30 bg-amber/10 px-2 py-0.5 font-mono text-[0.5625rem] uppercase tracking-[0.14em] text-amber">
                New
              </span>
            </div>
            <p className="mt-2 text-[0.625rem] leading-relaxed text-muted">
              {check.selfUpdate
                ? `Download and install the new version${
                    check.assetSize ? ` (${formatBytes(check.assetSize)})` : ""
                  }. Your settings and captures stay untouched.`
                : "This build cannot update itself. Open the release page to download the new version for this platform."}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {check.selfUpdate ? (
                <Button
                  variant="primary"
                  onClick={() => void download()}
                  className="h-8 gap-1.5 px-3 text-[0.6875rem]"
                >
                  <Download size={13} aria-hidden />
                  Update to v{latest}
                </Button>
              ) : (
                <Button
                  variant="primary"
                  onClick={() => void openRelease()}
                  className="h-8 gap-1.5 px-3 text-[0.6875rem]"
                >
                  <ExternalLink size={13} aria-hidden />
                  Open latest release
                </Button>
              )}
              {check.selfUpdate ? (
                <Button
                  variant="quiet"
                  onClick={() => void openRelease()}
                  className="h-8 gap-1.5 px-2.5 text-[0.6875rem]"
                >
                  Release notes
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}

        {phase === "downloading" && check ? (
          <div className="rounded-xl border border-line/70 bg-white/[0.02] px-3 py-3">
            <div className="flex items-baseline justify-between gap-3">
              <p className="text-[0.8125rem] text-text">Downloading v{latest}…</p>
              <span className="font-mono text-[0.6875rem] text-amber">
                {progress?.percent === null || progress?.percent === undefined
                  ? ""
                  : `${Math.round(progress.percent)}%`}
              </span>
            </div>
            <div className="mt-3">
              <ProgressBar
                percent={progress?.percent ?? null}
                label={`Downloading update v${latest}`}
              />
            </div>
            <p className="mt-2 font-mono text-[0.625rem] text-faint">
              {progress
                ? `${formatBytes(progress.downloaded)}${
                    progress.total ? ` of ${formatBytes(progress.total)}` : ""
                  }`
                : "Starting download…"}
            </p>
            <p className="mt-1 text-[0.625rem] leading-relaxed text-faint">
              The download continues while this panel is open. The app will ask before restarting.
            </p>
          </div>
        ) : null}

        {phase === "ready" && check ? (
          <div className="space-y-2.5">
            <div className="rounded-xl border border-line/70 bg-white/[0.02] px-3 py-3">
              <div className="flex items-center gap-2 text-[0.8125rem] text-text">
                <Check size={14} className="text-ok" aria-hidden />
                <span>Update v{latest} is ready.</span>
              </div>
              <div className="mt-3">
                <ProgressBar percent={100} label="Update download complete" />
              </div>
              <p className="mt-2 font-mono text-[0.625rem] text-faint">100% · verified checksum</p>
            </div>

            {restartPrompt ? (
              <div className="rounded-xl border border-amber/35 bg-amber/[0.06] px-3 py-3">
                <p className="text-[0.8125rem] font-medium text-text">
                  Restart to finish updating?
                </p>
                <p className="mt-1 text-[0.625rem] leading-relaxed text-muted">
                  Video Screenshot will close, install v{latest} and reopen automatically.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button
                    variant="primary"
                    onClick={() => void apply()}
                    className="h-8 gap-1.5 px-3 text-[0.6875rem]"
                  >
                    <RotateCw size={13} aria-hidden />
                    Restart and update
                  </Button>
                  <Button
                    variant="quiet"
                    onClick={deferRestart}
                    className="h-8 gap-1.5 px-2.5 text-[0.6875rem]"
                  >
                    Later
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-line/70 bg-white/[0.02] px-3 py-2.5">
                <p className="mr-auto text-[0.625rem] leading-relaxed text-muted">
                  Restart when you're ready; the update is downloaded and verified.
                </p>
                <Button
                  variant="primary"
                  onClick={() => void apply()}
                  className="h-8 gap-1.5 px-3 text-[0.6875rem]"
                >
                  <RotateCw size={13} aria-hidden />
                  Restart and update
                </Button>
              </div>
            )}
          </div>
        ) : null}

        {phase === "installing" ? (
          <div className="rounded-xl border border-line/70 bg-white/[0.02] px-3 py-3">
            <div className="flex items-center gap-2 text-[0.8125rem] text-text">
              <Loader2 size={14} className="animate-spin text-amber" aria-hidden />
              <span>Restarting to finish the update…</span>
            </div>
            <p className="mt-1 text-[0.625rem] leading-relaxed text-faint">
              The app will reopen automatically in the new version.
            </p>
            <div className="mt-3">
              <ProgressBar percent={100} label="Installing update" />
            </div>
          </div>
        ) : null}

        {phase === "error" ? (
          <div className="rounded-xl border border-danger/35 bg-danger/[0.06] px-3 py-3">
            <div className="flex items-start gap-2">
              <AlertTriangle size={14} className="mt-0.5 shrink-0 text-danger" aria-hidden />
              <div className="min-w-0">
                <p className="text-[0.8125rem] text-text">Update error</p>
                <p className="mt-1 break-words text-[0.625rem] leading-relaxed text-muted">
                  {error ?? "Something went wrong while updating."}
                </p>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              {check?.available && check.selfUpdate ? (
                <Button
                  variant="primary"
                  onClick={() => void download()}
                  className="h-8 gap-1.5 px-3 text-[0.6875rem]"
                >
                  <Download size={13} aria-hidden />
                  Try update again
                </Button>
              ) : check?.available ? (
                <Button
                  variant="primary"
                  onClick={() => void openRelease()}
                  className="h-8 gap-1.5 px-3 text-[0.6875rem]"
                >
                  <ExternalLink size={13} aria-hidden />
                  Open latest release
                </Button>
              ) : (
                <Button
                  variant="primary"
                  onClick={() => void checkForUpdates()}
                  className="h-8 gap-1.5 px-3 text-[0.6875rem]"
                >
                  <RefreshCw size={13} aria-hidden />
                  Try again
                </Button>
              )}
              <Button
                variant="quiet"
                onClick={() => void openRelease()}
                className="h-8 gap-1.5 px-2.5 text-[0.6875rem]"
              >
                <ExternalLink size={12} aria-hidden />
                Release page
              </Button>
            </div>
          </div>
        ) : null}

        {!busy && phase !== "error" && check && !check.available && phase !== "up-to-date" ? (
          <p className="text-[0.625rem] text-faint">
            Updates are checked automatically after launch.
          </p>
        ) : null}
      </section>

      <p className="text-[0.625rem] leading-relaxed text-faint">
        Installed Windows builds and Linux AppImages update in place and verify downloads against
        the release's SHA-256 checksums. Portable builds, the `.deb` package and portable tarballs
        link to the release page instead.{" "}
        <button
          type="button"
          onClick={() => void openRelease()}
          className="text-muted underline decoration-line underline-offset-2 hover:text-text"
        >
          Latest release
        </button>
      </p>
    </div>
  );
}
