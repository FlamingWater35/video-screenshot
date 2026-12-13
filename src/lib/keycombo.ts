/**
 * Keyboard canonicalization for the hotkey engine.
 *
 * Bindings are compared against `event.key` (the produced character), not
 * `event.code`, so non-QWERTY layouts behave the way the user expects.
 * Case is significant: `s` captures without subtitles, `S` (Shift+s) burns
 * them in. For named keys Shift becomes an explicit modifier prefix.
 */

const NAMED_KEY_ALIASES: Record<string, string> = {
  " ": "Space",
  Spacebar: "Space",
  ",": "Comma",
  ".": "Period",
  "/": "Slash",
  "\\": "Backslash",
  "-": "Minus",
  "=": "Equal",
  "[": "BracketLeft",
  "]": "BracketRight",
  ";": "Semicolon",
  "'": "Quote",
  "`": "Backquote",
};

const MODIFIER_KEYS = new Set(["Shift", "Control", "Alt", "Meta", "AltGraph", "CapsLock"]);

const NAMED_KEYS = new Set([
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "Insert",
  "Delete",
  "Backspace",
  "Tab",
  "Enter",
  "Escape",
  "Space",
  "Comma",
  "Period",
  "Slash",
  "Backslash",
  "Minus",
  "Equal",
  "BracketLeft",
  "BracketRight",
  "Semicolon",
  "Quote",
  "Backquote",
  ...Array.from({ length: 12 }, (_, index) => `F${index + 1}`),
]);

type KeyEventLike = Pick<KeyboardEvent, "key" | "ctrlKey" | "altKey" | "metaKey" | "shiftKey">;

function isModifierOnly(event: Pick<KeyboardEvent, "key">): boolean {
  return MODIFIER_KEYS.has(event.key);
}

/**
 * Builds the canonical representation for a keydown event.
 * Returns `null` for modifier-only presses and unknown keys.
 */
export function comboFromEvent(event: KeyEventLike): string | null {
  if (!event.key || isModifierOnly(event)) return null;

  const rawKey = event.key;
  const isPrintable = rawKey.length === 1;
  const isLetter = isPrintable && /[a-zA-Z]/.test(rawKey);

  let key: string;
  if (isLetter) {
    // Shift is encoded in the character itself: "s" vs "S".
    key = rawKey;
  } else if (NAMED_KEY_ALIASES[rawKey]) {
    key = NAMED_KEY_ALIASES[rawKey];
  } else if (isPrintable) {
    key = rawKey;
  } else if (NAMED_KEYS.has(rawKey)) {
    key = rawKey;
  } else {
    return null;
  }

  const parts: string[] = [];
  if (event.ctrlKey) parts.push("Ctrl");
  if (event.altKey) parts.push("Alt");
  if (event.metaKey) parts.push("Meta");

  // Letters already encode Shift in their case; every other key needs the
  // modifier spelled out so "Shift+ArrowLeft" cannot collide with "ArrowLeft".
  if (event.shiftKey && !isLetter) parts.push("Shift");

  parts.push(key);
  return parts.join("+");
}

/** Normalizes a persisted binding so hand-written and captured combos compare equal. */
export function normalizeCombo(combo: string): string {
  const trimmed = combo.trim();
  if (!trimmed) return "";

  const tokens = trimmed.split("+").filter((token) => token.length > 0);
  if (tokens.length === 0) return "";

  const key = tokens.pop() as string;
  const modifiers = new Set(tokens.map((token) => token.toLowerCase()));
  const ordered: string[] = [];
  if (modifiers.has("ctrl") || modifiers.has("control")) ordered.push("Ctrl");
  if (modifiers.has("alt") || modifiers.has("option")) ordered.push("Alt");
  if (modifiers.has("meta") || modifiers.has("cmd") || modifiers.has("command"))
    ordered.push("Meta");

  const normalizedKey = NAMED_KEY_ALIASES[key] ?? key;
  const isLetter = normalizedKey.length === 1 && /[a-zA-Z]/.test(normalizedKey);

  let finalKey = normalizedKey;
  if (!isLetter && modifiers.has("shift") && !ordered.includes("Shift")) {
    ordered.push("Shift");
  }
  if (modifiers.has("shift") && isLetter) {
    // A persisted "Shift+s" means the capital letter.
    finalKey = normalizedKey.toUpperCase();
  }

  ordered.push(finalKey);
  return ordered.join("+");
}

/** Human-friendly label for a canonical combo. */
export function displayCombo(combo: string): string {
  const normalized = normalizeCombo(combo);
  if (!normalized) return "—";

  const parts = normalized.split("+");
  const key = parts.pop() as string;

  let keyLabel = key;
  if (key.length === 1 && /[A-Z]/.test(key)) {
    keyLabel = key;
    parts.unshift("Shift");
  } else if (key === "Comma") keyLabel = ",";
  else if (key === "Period") keyLabel = ".";
  else if (key === "Slash") keyLabel = "/";
  else if (key === "Backslash") keyLabel = "\\";
  else if (key === "Minus") keyLabel = "-";
  else if (key === "Equal") keyLabel = "=";
  else if (key === "BracketLeft") keyLabel = "[";
  else if (key === "BracketRight") keyLabel = "]";
  else if (key === "Semicolon") keyLabel = ";";
  else if (key === "Quote") keyLabel = "'";
  else if (key === "Backquote") keyLabel = "`";
  else if (key === "ArrowLeft") keyLabel = "←";
  else if (key === "ArrowRight") keyLabel = "→";
  else if (key === "ArrowUp") keyLabel = "↑";
  else if (key === "ArrowDown") keyLabel = "↓";
  else if (key === "Escape") keyLabel = "Esc";
  else if (key === "Space") keyLabel = "Space";

  return [...parts, keyLabel].join(" + ");
}

export function matchesCombo(event: KeyEventLike, combo: string): boolean {
  const captured = comboFromEvent(event);
  return captured !== null && captured === normalizeCombo(combo);
}

/** Finds the first action bound to the pressed combo. */
export function findActionForKeybind(
  keybinds: Record<string, string[]>,
  event: KeyEventLike,
): string | null {
  const captured = comboFromEvent(event);
  if (!captured) return null;
  for (const [action, combos] of Object.entries(keybinds)) {
    if (combos.some((combo) => normalizeCombo(combo) === captured)) return action;
  }
  return null;
}

/** Returns actions whose binding collides with `combo` (excluding `ignoreAction`). */
export function findConflicts(
  keybinds: Record<string, string[]>,
  combo: string,
  ignoreAction?: string,
): string[] {
  const normalized = normalizeCombo(combo);
  if (!normalized) return [];
  return Object.entries(keybinds)
    .filter(([action]) => action !== ignoreAction)
    .filter(([, combos]) => combos.some((candidate) => normalizeCombo(candidate) === normalized))
    .map(([action]) => action);
}
