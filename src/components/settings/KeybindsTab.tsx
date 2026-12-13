import { AlertTriangle, RotateCcw } from "lucide-react";

import { Button, SectionTitle } from "@/components/ui/primitives";
import { displayCombo, normalizeCombo } from "@/lib/keycombo";
import { KEYBIND_ACTIONS } from "@/lib/types";
import type { ActionId, KeybindAction } from "@/lib/types";
import { useSettingsStore } from "@/stores/settingsStore";

import KeybindRow from "./KeybindRow";

const GROUP_ORDER: KeybindAction["group"][] = ["Playback", "Seeking", "Capture", "Interface"];

function labelForAction(id: string): string {
  return KEYBIND_ACTIONS.find((action) => action.id === id)?.label ?? id;
}

export default function KeybindsTab() {
  const keybinds = useSettingsStore((state) => state.keybinds);
  const capturingAction = useSettingsStore((state) => state.capturingAction);
  const keybindError = useSettingsStore((state) => state.keybindError);
  const beginKeyCapture = useSettingsStore((state) => state.beginKeyCapture);
  const cancelKeyCapture = useSettingsStore((state) => state.cancelKeyCapture);
  const clearKeybind = useSettingsStore((state) => state.clearKeybind);
  const resetKeybinds = useSettingsStore((state) => state.resetKeybinds);

  // Ownership index: normalized combo → actions that claim it.
  const owners = new Map<string, ActionId[]>();
  for (const [actionId, combos] of Object.entries(keybinds) as [ActionId, string[]][]) {
    for (const combo of combos) {
      const normalized = normalizeCombo(combo);
      if (!normalized) continue;
      const sharing = owners.get(normalized) ?? [];
      if (!sharing.includes(actionId)) sharing.push(actionId);
      owners.set(normalized, sharing);
    }
  }

  const shared = [...owners.entries()].filter(([, actions]) => actions.length > 1);
  const conflictedCombos = new Set(shared.map(([combo]) => combo));
  const boundCount = Object.values(keybinds).filter((combos) => combos.length > 0).length;

  // The store reports conflicts with raw action ids; surface the human label.
  const errorText =
    keybindError?.replace(
      /“([^”]+)”/g,
      (_match: string, id: string) => `“${labelForAction(id)}”`,
    ) ?? null;

  return (
    <div className="flex flex-col gap-5">
      <div className="space-y-2">
        <p className="text-[0.6875rem] leading-relaxed text-muted">
          Shortcuts pause while you type in a field. Case matters:{" "}
          <span className="font-mono text-text">s</span> captures without subtitles,{" "}
          <span className="font-mono text-text">S</span> captures with them.
        </p>

        {errorText ? (
          <p
            role="alert"
            className="flex items-start gap-1.5 rounded-lg border border-danger/40 bg-danger/[0.07] px-2.5 py-2 text-[0.625rem] leading-relaxed text-danger"
          >
            <AlertTriangle size={12} className="mt-px shrink-0" />
            <span>{errorText}</span>
          </p>
        ) : null}

        {shared.length > 0 ? (
          <div
            role="status"
            className="rounded-lg border border-danger/40 bg-danger/[0.07] px-2.5 py-2"
          >
            <p className="flex items-center gap-1.5 text-[0.625rem] font-medium text-danger">
              <AlertTriangle size={12} className="shrink-0" />
              Duplicate shortcuts
            </p>
            <ul className="mt-1 space-y-0.5 text-[0.625rem] leading-relaxed text-danger/80">
              {shared.map(([combo, actions]) => (
                <li key={combo}>
                  {displayCombo(combo)} is bound to {actions.map(labelForAction).join(" and ")}.
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>

      {GROUP_ORDER.map((group) => {
        const actions = KEYBIND_ACTIONS.filter((action) => action.group === group);
        return (
          <section key={group} className="space-y-0.5">
            <div className="flex items-center gap-2.5 px-2 pb-0.5">
              <SectionTitle>{group}</SectionTitle>
              <span aria-hidden className="h-px flex-1 bg-line/50" />
            </div>
            <div className="divide-y divide-line/40">
              {actions.map((action) => (
                <KeybindRow
                  key={action.id}
                  action={action}
                  combos={keybinds[action.id] ?? []}
                  capturing={capturingAction === action.id}
                  conflictedCombos={conflictedCombos}
                  onEdit={() => beginKeyCapture(action.id)}
                  onClear={() => clearKeybind(action.id)}
                  onCancel={cancelKeyCapture}
                />
              ))}
            </div>
          </section>
        );
      })}

      <div className="flex items-center justify-between gap-3 border-t border-line/50 pt-3">
        <span className="text-[0.625rem] text-faint">
          {boundCount} of {KEYBIND_ACTIONS.length} bound
        </span>
        <Button
          variant="quiet"
          onClick={() => {
            cancelKeyCapture();
            resetKeybinds();
          }}
          className="h-7 px-2 text-[0.6875rem]"
        >
          <RotateCcw size={11} />
          Reset all keybinds
        </Button>
      </div>
    </div>
  );
}
