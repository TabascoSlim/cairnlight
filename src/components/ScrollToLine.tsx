"use client";

import { useEffect } from "react";

/**
 * Scrolls to #L{line} once it exists. The browser's own #anchor jump fires
 * before a streamed note has rendered, so it never finds the line.
 */
export function ScrollToLine({ line }: { line: number }) {
  useEffect(() => {
    document.getElementById(`L${line}`)?.scrollIntoView({ block: "center" });
  }, [line]);
  return null;
}
