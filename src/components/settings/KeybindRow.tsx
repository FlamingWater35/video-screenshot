import { Pencil, X } from "lucide-react";

import { cn, IconButton } from "@/components/ui/primitives";
import { displayCombo, normalizeCombo } from "@/lib/keycombo";
import type { KeybindAction } from "@/lib/types";

interface KeybindRowProps {
  action: KeybindAction;
  /** Canonical combos bound to this action, in user order. */
  combos: string[];
  capturing: boolean;
  /** Normalized combos that are also bound to a different action. */
  conflictedCombos: ReadonlySet<string>;
  onEdit: () => void;
  onClear: () => void;
  onCancel: () => void;
}

/**
 * One shortcut row. The actual key recording lives in the global `useHotkeys`
 * dispatcher — this component only renders the state and asks the store to
 * begin or cancel a capture.
 */
export default function KeybindRow({
  action,
  combos,
  capturing,
  conflictedCombos,
  onEdit,
  onClear,
  onCancel,
}: KeybindRowProps) {
  const bound = combos.length > 0;

  return (
    <div
      data-capturing={capturing ? "true" : undefined}
      className={cn(
        "relative flex items-center gap-3 rounded-lg px-2 py-2.5",
        capturing ? "bg-amber/[0.055]" : "transition-colors hover:bg-white/[0.025]",
      )}
    >
      {capturing ? (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-0 animate-pulse-amber rounded-lg border border-amber/70"
        />
      ) : null}

      <div className="min-w-0 flex-1">
        <div
          className={cn(
            "truncate text-[0.8125rem] leading-5",
            bound || capturing ? "text-text" : "text-muted",
          )}
        >
          {action.label}
        </div>
        <div
          className={cn(
            "truncate text-[0.625rem] leading-4",
            capturing ? "text-amber-hi/90" : "text-faint",
          )}
        >
          {capturing ? "Esc to cancel" : action.hint}
        </div>
      </div>

      {capturing ? (
        <div className="flex shrink-0 items-center gap-2">
          <span
            aria-live="polite"
            className="animate-pulse-amber text-[0.6875rem] font-medium text-amber-hi"
          >
            Press any key…
          </span>
          <button
            type="button"
            onClick={onCancel}
            className="btn btn-quiet h-7 px-2 text-[0.6875rem]"
          >
            Cancel
          </button>
        </div>
      ) : (
        <div className="flex shrink-0 items-center gap-2">
          <div className="flex items-center gap-1">
            {bound ? (
              combos.map((combo) => {
                const conflicted = conflictedCombos.has(normalizeCombo(combo));
                return (
                  <span
                    key={combo}
                    title={conflicted ? "Also bound to another action" : undefined}
                    className={cn("keycap", conflicted && "border-danger/60 text-danger")}
                  >
                    {displayCombo(combo)}
                  </span>
                );
              })
            ) : (
              <span className="text-[0.6875rem] text-faint">Unassigned</span>
            )}
          </div>
          <div className="flex items-center gap-0.5">
            <IconButton label={`Change shortcut for ${action.label}`} size="sm" onClick={onEdit}>
              <Pencil size={12} strokeWidth={2} />
            </IconButton>
            {bound ? (
              <IconButton label={`Clear shortcut for ${action.label}`} size="sm" onClick={onClear}>
                <X size={12} strokeWidth={2} />
              </IconButton>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
