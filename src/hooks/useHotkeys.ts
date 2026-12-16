import { useEffect, useRef } from "react";

import { comboFromEvent, findActionForKeybind } from "@/lib/keycombo";
import type { ActionId } from "@/lib/types";
import { useSettingsStore } from "@/stores/settingsStore";

export type HotkeyHandlers = Partial<Record<ActionId, (event: KeyboardEvent) => void>>;

export function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT" ||
    target.isContentEditable
  );
}

/**
 * Global shortcut dispatcher.
 *
 * Two guards run before any binding: the keybind recorder owns the keyboard
 * while capturing, and editable fields swallow shortcuts except Escape.
 */
export function useHotkeys(handlers: HotkeyHandlers): void {
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const settings = useSettingsStore.getState();

      if (settings.capturingAction) {
        event.preventDefault();
        event.stopPropagation();
        if (event.key === "Escape") {
          settings.cancelKeyCapture();
          return;
        }
        const combo = comboFromEvent(event);
        if (combo) settings.assignKeybind(settings.capturingAction, combo);
        return;
      }

      if (isEditableElement(event.target)) {
        if (event.key === "Escape" && event.target instanceof HTMLElement) event.target.blur();
        return;
      }

      const action = findActionForKeybind(settings.keybinds, event) as ActionId | null;
      if (!action) return;

      if (
        event.repeat &&
        (action === "captureRaw" || action === "captureSubs" || action === "openFile")
      ) {
        return;
      }

      const handler = handlersRef.current[action];
      if (!handler) return;

      event.preventDefault();
      event.stopPropagation();
      handler(event);
    };

    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, []);
}
