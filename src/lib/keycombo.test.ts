import { describe, expect, it } from "vitest";

import { comboFromEvent, matchesCombo } from "./keycombo";

const base = { ctrlKey: false, altKey: false, metaKey: false };

describe("key combos", () => {
  it("keeps lowercase and uppercase letters distinct", () => {
    const lower = comboFromEvent({ ...base, shiftKey: false, key: "s" });
    const upper = comboFromEvent({ ...base, shiftKey: true, key: "S" });

    expect(lower).toBe("s");
    expect(upper).toBe("S");
    expect(matchesCombo({ ...base, shiftKey: true, key: "S" }, "s")).toBe(false);
    expect(matchesCombo({ ...base, shiftKey: false, key: "s" }, "s")).toBe(true);
  });

  it("prefixes shift for named keys", () => {
    expect(comboFromEvent({ ...base, shiftKey: true, key: "ArrowLeft" })).toBe("Shift+ArrowLeft");
    expect(comboFromEvent({ ...base, ctrlKey: true, shiftKey: false, key: "ArrowRight" })).toBe(
      "Ctrl+ArrowRight",
    );
  });

  it("ignores standalone modifier presses", () => {
    expect(comboFromEvent({ ...base, shiftKey: true, key: "Shift" })).toBeNull();
  });
});
