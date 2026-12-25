"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { toast } from "sonner";

export type Flash = { type: "success" | "error" | "info" | "warning"; message: string; description?: string };

/**
 * Shows server-computed one-off messages (e.g. after an OAuth redirect) as toasts, then strips the
 * given query params so a reload doesn't repeat them.
 */
export function FlashToast({ flashes, clearParams }: { flashes: Flash[]; clearParams: string[] }) {
  const pathname = usePathname();
  const shown = useRef(false);

  useEffect(() => {
    if (shown.current || flashes.length === 0) return;
    shown.current = true;
    for (const f of flashes) toast[f.type](f.message, { description: f.description });
    if (window.location.pathname !== pathname) return;
    const next = new URLSearchParams(window.location.search);
    clearParams.forEach((p) => next.delete(p));
    const qs = next.toString();
    window.history.replaceState(null, "", (qs ? `${pathname}?${qs}` : pathname) + window.location.hash);
  }, [flashes, clearParams, pathname]);

  return null;
}
