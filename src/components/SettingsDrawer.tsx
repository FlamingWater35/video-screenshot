import { Check, RotateCcw, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";

import { Button, cn, IconButton } from "@/components/ui/primitives";
import type { SettingsTab } from "@/stores/settingsStore";
import { useSettingsStore } from "@/stores/settingsStore";

import KeybindsTab from "./settings/KeybindsTab";
import OutputTab from "./settings/OutputTab";
import PerformanceTab from "./settings/PerformanceTab";
import UpdatesTab from "./settings/UpdatesTab";
import { selectUpdateAvailable, useUpdaterStore } from "@/stores/updaterStore";

const TABS: readonly { id: SettingsTab; label: string }[] = [
  { id: "keybinds", label: "Keybinds" },
  { id: "output", label: "Output" },
  { id: "performance", label: "Performance" },
  { id: "updates", label: "Updates" },
];

/** How long the footer reset stays armed before it disarms itself. */
const RESET_ARM_MS = 3000;

export default function SettingsDrawer() {
  const open = useSettingsStore((state) => state.drawerOpen);
  const activeTab = useSettingsStore((state) => state.activeTab);
  const setActiveTab = useSettingsStore((state) => state.setActiveTab);
  const setDrawerOpen = useSettingsStore((state) => state.setDrawerOpen);
  const resetAll = useSettingsStore((state) => state.resetAll);
  const demoMode = useSettingsStore((state) => state.demoMode);
  const platform = useSettingsStore((state) => state.platform);
  const updateAvailable = useUpdaterStore(selectUpdateAvailable);

  const panelRef = useRef<HTMLElement>(null);
  const tabRefs = useRef<Partial<Record<SettingsTab, HTMLButtonElement | null>>>({});
  const armTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [resetArmed, setResetArmed] = useState(false);

  const close = useCallback((): void => {
    const state = useSettingsStore.getState();
    if (state.capturingAction) state.cancelKeyCapture();
    setResetArmed(false);
    setDrawerOpen(false);
  }, [setDrawerOpen]);

  // Escape closes the drawer, except while the hotkey recorder owns the key.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      if (useSettingsStore.getState().capturingAction) return;
      close();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, close]);

  // Move focus into the drawer while it is open, then give it back on close.
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panelRef.current?.focus({ preventScroll: true });
    return () => {
      if (!previous || !previous.isConnected) return;
      if (document.activeElement === document.body) previous.focus({ preventScroll: true });
    };
  }, [open]);

  useEffect(() => {
    return () => {
      if (armTimer.current) clearTimeout(armTimer.current);
    };
  }, []);

  const handleReset = (): void => {
    if (!resetArmed) {
      setResetArmed(true);
      if (armTimer.current) clearTimeout(armTimer.current);
      armTimer.current = setTimeout(() => setResetArmed(false), RESET_ARM_MS);
      return;
    }
    if (armTimer.current) clearTimeout(armTimer.current);
    armTimer.current = null;
    setResetArmed(false);
    const state = useSettingsStore.getState();
    if (state.capturingAction) state.cancelKeyCapture();
    resetAll();
  };

  const handleTabKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>): void => {
    const index = TABS.findIndex((tab) => tab.id === activeTab);
    let next: SettingsTab | null = null;
    if (event.key === "ArrowRight") next = TABS[(index + 1) % TABS.length].id;
    else if (event.key === "ArrowLeft") next = TABS[(index - 1 + TABS.length) % TABS.length].id;
    else if (event.key === "Home") next = TABS[0].id;
    else if (event.key === "End") next = TABS[TABS.length - 1].id;
    if (!next) return;
    event.preventDefault();
    setActiveTab(next);
    tabRefs.current[next]?.focus();
  };

  if (!open) return null;

  const badge = demoMode ? "demo" : platform === "unknown" ? "local" : platform;
  const tabContent =
    activeTab === "keybinds" ? (
      <KeybindsTab />
    ) : activeTab === "output" ? (
      <OutputTab />
    ) : activeTab === "performance" ? (
      <PerformanceTab />
    ) : (
      <UpdatesTab />
    );

  return (
    <>
      <div aria-hidden onClick={close} className="fixed inset-x-0 top-16 bottom-[120px] z-30" />

      <section
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-label="Settings"
        className="panel-surface animate-drawer-in fixed right-3 top-16 bottom-[120px] z-40 flex w-96 max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-2xl outline-none"
      >
        <header className="flex shrink-0 items-center justify-between gap-3 px-4 pb-2.5 pt-3.5">
          <div className="flex min-w-0 items-center gap-2">
            <h2 className="text-[0.9375rem] font-semibold leading-none tracking-[-0.01em] text-text">
              Settings
            </h2>
            <span className="rounded-[4px] border border-line/70 bg-white/[0.03] px-1.5 py-[3px] font-mono text-[0.5625rem] uppercase leading-none tracking-[0.16em] text-faint">
              {badge}
            </span>
          </div>
          <IconButton label="Close settings" onClick={close} className="h-7 w-7">
            <X size={15} strokeWidth={2} />
          </IconButton>
        </header>

        <div
          role="tablist"
          aria-label="Settings sections"
          className="flex shrink-0 items-center gap-1 border-b border-line/60 px-3 pb-2"
        >
          {TABS.map((tab) => (
            <button
              key={tab.id}
              ref={(node) => {
                tabRefs.current[tab.id] = node;
              }}
              id={`settings-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              aria-controls="settings-panel"
              tabIndex={activeTab === tab.id ? 0 : -1}
              data-active={activeTab === tab.id ? "true" : "false"}
              onClick={() => setActiveTab(tab.id)}
              onKeyDown={handleTabKeyDown}
              className="tab-pill flex-1"
            >
              <span className="inline-flex items-center justify-center gap-1.5">
                {tab.label}
                {tab.id === "updates" && updateAvailable ? (
                  <span
                    aria-hidden
                    className="h-1.5 w-1.5 rounded-full bg-amber shadow-[0_0_0_2px_rgba(243,163,58,0.14)]"
                  />
                ) : null}
              </span>
            </button>
          ))}
        </div>

        <div
          id="settings-panel"
          role="tabpanel"
          aria-labelledby={`settings-tab-${activeTab}`}
          tabIndex={0}
          className="scroll-area min-h-0 flex-1 overflow-y-auto px-4 py-4 focus-visible:outline-offset-[-2px]"
        >
          {tabContent}
        </div>

        <footer className="flex shrink-0 items-center justify-between gap-2 border-t border-line/60 px-3.5 py-2">
          <span className="flex items-center gap-1.5 text-[0.625rem] text-faint">
            <Check size={11} aria-hidden className="text-ok/80" />
            Changes are saved automatically
          </span>
          <Button
            variant="quiet"
            onClick={handleReset}
            title={
              resetArmed
                ? "Click again to reset every setting"
                : "Restore keybinds, output and playback defaults"
            }
            className={cn(
              "h-7 shrink-0 gap-1.5 px-2 text-[0.6875rem]",
              resetArmed && "text-danger hover:text-danger",
            )}
          >
            <RotateCcw size={11} />
            {resetArmed ? "Confirm reset" : "Reset all"}
          </Button>
          <span aria-live="polite" className="sr-only">
            {resetArmed ? "Press confirm reset again to reset every setting." : ""}
          </span>
        </footer>
      </section>
    </>
  );
}
