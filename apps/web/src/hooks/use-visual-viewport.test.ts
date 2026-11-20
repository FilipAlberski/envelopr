import { describe, expect, it } from "vitest";
import { keyboardInset } from "./use-visual-viewport";

describe("keyboard inset", () => {
  it("is empty without a keyboard", () => {
    expect(keyboardInset(844, { height: 844, offsetTop: 0 })).toEqual({ bottom: 0, height: 844 });
    expect(keyboardInset(844, null)).toEqual({ bottom: 0, height: 844 });
  });

  it("lifts the sheet above the keyboard, also when iOS scrolled the page", () => {
    expect(keyboardInset(844, { height: 508, offsetTop: 0 })).toEqual({ bottom: 336, height: 508 });
    expect(keyboardInset(844, { height: 508, offsetTop: 120 })).toEqual({
      bottom: 216,
      height: 508,
    });
  });
});
