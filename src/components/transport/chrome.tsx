/**
 * Small shared chrome for the transport dock.
 *
 * The dock has three dropdowns (speed, subtitles, audio) and a lot of icon-only
 * controls, so tooltips and menu behaviour live here instead of being rebuilt
 * three times. Everything is hand-rolled: the app ships no UI kit beyond the
 * primitives in `components/ui`.
 */

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, ReactNode } from "react";
import { Check, ChevronDown } from "lucide-react";

import { cn } from "@/components/ui/primitives";

interface TipProps {
  label: string;
  /** Short secondary line — usually the keybinding hint. */
  hint?: string;
  children: ReactNode;
  className?: string;
}

/**
 * Hover/focus tooltip that sits above a control.
 *
 * Deliberately not `title`: the native tooltip cannot show a keycap and would
 * double up with this one, so callers pass an empty `title` on the control.
 */
export function Tip({ label, hint, children, className }: TipProps) {
  return (
    <span className={cn("group/tip relative inline-flex", className)}>
      {children}
      <span
        role="tooltip"
        className="pointer-events-none absolute bottom-[calc(100%_+_9px)] left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-md border border-line/80 bg-[#0b0e12] px-2 py-1 text-[0.625rem] leading-none text-muted opacity-0 shadow-[0_14px_32px_-16px_rgba(0,0,0,0.95)] transition-opacity duration-150 group-hover/tip:opacity-100 group-focus-within/tip:opacity-100"
      >
        <span>{label}</span>
        {hint ? (
          <span className="timecode rounded-[4px] border border-line/80 bg-white/[0.05] px-1 py-0.5 text-[0.5625rem] text-faint">
            {hint}
          </span>
        ) : null}
      </span>
    </span>
  );
}

interface MenuProps {
  /** Accessible name for the trigger and the menu itself. */
  label: string;
  icon: ReactNode;
  /** Optional visible label, shown only when the dock has room. */
  text?: string;
  /** Current value, rendered in mono next to the icon. */
  value?: ReactNode;
  disabled?: boolean;
  /** True while the underlying media is loading; keeps the loading skeleton visible. */
  busy?: boolean;
  /** Amber accent for a non-default state (e.g. speed ≠ 1). */
  active?: boolean;
  width?: number;
  align?: "start" | "end";
  /** A slider panel is a dialog; list menus stay menus. */
  panelRole?: "menu" | "dialog";
  /** Overrides the trigger's default horizontal padding (`px-2`). */
  triggerClassName?: string;
  children: (close: () => void) => ReactNode;
}

/**
 * Trigger button + anchored panel.
 *
 * Closes on outside pointerdown, Escape (restoring focus) and Tab. Opens with
 * ArrowDown/ArrowUp and moves the caret to the selected item, so the menus are
 * usable from the keyboard alone.
 */
export function Menu({
  label,
  icon,
  text,
  value,
  disabled,
  busy,
  active,
  width = 264,
  align = "end",
  panelRole = "menu",
  triggerClassName = "px-2",
  children,
}: MenuProps) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const panelId = useId();
  const [placement, setPlacement] = useState<{
    top: number;
    left: number;
    maxHeight: number;
  } | null>(null);

  const close = useCallback(() => {
    setOpen(false);
    triggerRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;

    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      setOpen(false);
    };

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      close();
    };

    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open, close]);

  useEffect(() => {
    if (!open) return;
    const frame = window.requestAnimationFrame(() => {
      const panel = panelRef.current;
      if (!panel) return;
      const autofocus = panel.querySelector<HTMLElement>('[data-menu-autofocus="true"]');
      const selected = panel.querySelector<HTMLElement>('[data-selected="true"]');
      const first = panel.querySelector<HTMLElement>('[role^="menuitem"]');
      const slider = panel.querySelector<HTMLElement>('input[type="range"]');
      (autofocus ?? selected ?? first ?? slider)?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open]);

  // The native video window sits above the webview, so a transport menu
  // opened upward would be covered once it crosses the dock's top edge.
  // Keep the panel inside the dock instead of anchoring it to the trigger.
  useLayoutEffect(() => {
    if (!open) {
      setPlacement(null);
      return;
    }
    const update = (): void => {
      const trigger = triggerRef.current;
      const panel = panelRef.current;
      if (!trigger || !panel) return;
      const triggerRect = trigger.getBoundingClientRect();
      const boundary = trigger.closest(".panel-surface")?.getBoundingClientRect();
      const minTop = Math.max(8, (boundary?.top ?? 0) + 8);
      const maxBottom = (boundary?.bottom ?? window.innerHeight) - 8;
      const maxHeight = Math.max(64, maxBottom - minTop);
      const naturalHeight = Math.min(panel.scrollHeight, maxHeight, 340);
      const rawLeft = align === "end" ? triggerRect.right - width : triggerRect.left;
      const left = Math.min(Math.max(8, rawLeft), Math.max(8, window.innerWidth - width - 8));
      const top = Math.max(minTop, triggerRect.top - 8 - naturalHeight);
      setPlacement((previous) =>
        previous &&
        previous.top === top &&
        previous.left === left &&
        previous.maxHeight === maxHeight
          ? previous
          : { top, left, maxHeight },
      );
    };
    update();
    const frame = window.requestAnimationFrame(update);
    window.addEventListener("resize", update);
    const observer =
      panelRef.current && typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : null;
    if (observer && panelRef.current) observer.observe(panelRef.current);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", update);
      observer?.disconnect();
    };
  }, [open, align, width]);

  const onPanelKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (panelRole !== "menu") {
      if (event.key === "Tab") setOpen(false);
      return;
    }

    const panel = panelRef.current;
    if (!panel) return;
    const items = Array.from(
      panel.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemradio"]'),
    );
    if (items.length === 0) return;

    const index = items.indexOf(document.activeElement as HTMLElement);
    const move = (next: number): void => {
      event.preventDefault();
      items[(next + items.length) % items.length]?.focus();
    };

    switch (event.key) {
      case "ArrowDown":
        move(index + 1);
        break;
      case "ArrowUp":
        move(index < 0 ? items.length - 1 : index - 1);
        break;
      case "Home":
        move(0);
        break;
      case "End":
        move(items.length - 1);
        break;
      case "Escape":
        event.preventDefault();
        close();
        break;
      case "Tab":
        setOpen(false);
        break;
      default:
        break;
    }
  };

  const onTriggerKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>): void => {
    if (disabled) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
    }
  };

  return (
    <div className="relative inline-flex shrink-0">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup={panelRole}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        aria-label={label}
        title={label}
        disabled={disabled}
        aria-busy={busy || undefined}
        onClick={() => setOpen((current) => !current)}
        onKeyDown={onTriggerKeyDown}
        className={cn(
          "no-drag inline-flex h-8 items-center gap-1.5 rounded-[9px] border transition-colors",
          triggerClassName,
          open || active
            ? "border-amber/35 bg-amber/[0.09] text-text"
            : "border-line/60 bg-white/[0.025] text-muted hover:border-line hover:bg-white/[0.05] hover:text-text",
          disabled &&
            !busy &&
            "cursor-not-allowed opacity-40 hover:border-line/60 hover:bg-white/[0.025] hover:text-muted",
          busy && "cursor-progress opacity-75",
        )}
      >
        <span className="flex shrink-0 items-center">{icon}</span>
        {text ? (
          <span className="hidden whitespace-nowrap text-[0.6875rem] font-medium leading-none min-[1340px]:inline">
            {text}
          </span>
        ) : null}
        {value ? <span className="flex items-center leading-none">{value}</span> : null}
        <ChevronDown
          size={12}
          strokeWidth={2}
          aria-hidden
          className={cn(
            "shrink-0 text-faint transition-transform duration-150",
            open && "rotate-180",
          )}
        />
      </button>

      {open ? (
        <div
          ref={panelRef}
          id={panelId}
          role={panelRole}
          aria-label={label}
          tabIndex={-1}
          onKeyDown={onPanelKeyDown}
          style={
            {
              width,
              top: placement?.top ?? 0,
              left: placement?.left ?? 0,
              maxHeight: Math.min(placement?.maxHeight ?? 340, 340),
              visibility: placement ? "visible" : "hidden",
            } satisfies CSSProperties
          }
          className="panel-surface scroll-area fixed z-50 overflow-y-auto rounded-xl p-1"
        >
          {children(close)}
        </div>
      ) : null}
    </div>
  );
}

interface MenuItemProps {
  children: ReactNode;
  onSelect: () => void;
  selected?: boolean;
  role?: "menuitem" | "menuitemradio";
  /** Leading glyph shown in the check column when the item is not selected. */
  icon?: ReactNode;
}

export function MenuItem({
  children,
  onSelect,
  selected = false,
  role = "menuitemradio",
  icon,
}: MenuItemProps) {
  return (
    <button
      type="button"
      role={role}
      aria-checked={role === "menuitemradio" ? selected : undefined}
      data-selected={selected ? "true" : "false"}
      onClick={onSelect}
      className={cn(
        "flex w-full items-center gap-2 rounded-lg px-2 py-[7px] text-left text-[0.75rem] leading-tight transition-colors",
        selected
          ? "bg-white/[0.06] text-text"
          : "text-muted hover:bg-white/[0.045] hover:text-text",
      )}
    >
      <span aria-hidden className="flex h-3.5 w-3.5 shrink-0 items-center justify-center">
        {selected ? <Check size={13} strokeWidth={2.25} className="text-amber" /> : icon}
      </span>
      <span className="flex min-w-0 flex-1 items-center gap-2">{children}</span>
    </button>
  );
}

export function MenuSeparator() {
  return <div role="separator" className="mx-1 my-1 h-px bg-line/70" />;
}
