import { useEffect, useState } from "react";

export interface KeyboardInset {
  /** Distance from the layout viewport's bottom to the visible area's bottom (the keyboard). */
  bottom: number;
  /** Height of the visible area. */
  height: number;
}

/** Visible area of the page left by the on-screen keyboard. */
export function keyboardInset(
  innerHeight: number,
  viewport: { height: number; offsetTop: number } | null,
): KeyboardInset {
  if (!viewport) return { bottom: 0, height: innerHeight };
  return {
    bottom: Math.max(0, Math.round(innerHeight - viewport.offsetTop - viewport.height)),
    height: Math.round(viewport.height),
  };
}

function readInset() {
  return keyboardInset(
    typeof window === "undefined" ? 0 : window.innerHeight,
    typeof window === "undefined" ? null : (window.visualViewport ?? null),
  );
}

/**
 * Tracks the visual viewport, which shrinks when the on-screen keyboard opens. iOS keeps fixed
 * elements on the (unchanged) layout viewport, so a bottom sheet would end up under the
 * keyboard with its top pushed out of sight.
 */
export function useKeyboardInset(enabled = true): KeyboardInset {
  const [inset, setInset] = useState(readInset);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!enabled || !viewport) return;
    const update = () => setInset(readInset());
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
    };
  }, [enabled]);
  return inset;
}
