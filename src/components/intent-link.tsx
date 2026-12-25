"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ComponentProps } from "react";

type Props = Omit<ComponentProps<typeof Link>, "prefetch"> & {
  /** Prefetch the loading shell automatically (use for bounded primary nav, not long lists). */
  prefetchShell?: boolean;
};

/**
 * Let Next.js manage route caching, but only prefetch the full dynamic target after
 * deliberate hover or keyboard focus. Fast pointer sweeps don't trigger a request
 * for every campaign or activity row. Authenticated data remains in Next's client
 * router cache and uses the existing short stale time and mutation invalidations.
 */
export function IntentLink({
  prefetchShell = false,
  onMouseEnter,
  onMouseLeave,
  onFocus,
  onBlur,
  ...props
}: Props) {
  const [intent, setIntent] = useState(false);
  const hovered = useRef(false);
  const focused = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  function clearTimer() {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }
  function schedule() {
    clearTimer();
    timer.current = setTimeout(() => {
      timer.current = null;
      setIntent(true);
    }, 140);
  }
  function endIntent() {
    if (focused.current || hovered.current) return;
    clearTimer();
    setIntent(false);
  }
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );

  return (
    <Link
      {...props}
      prefetch={intent ? true : prefetchShell ? null : false}
      onMouseEnter={(e) => {
        hovered.current = true;
        schedule();
        onMouseEnter?.(e);
      }}
      onMouseLeave={(e) => {
        hovered.current = false;
        endIntent();
        onMouseLeave?.(e);
      }}
      onFocus={(e) => {
        focused.current = true;
        schedule();
        onFocus?.(e);
      }}
      onBlur={(e) => {
        focused.current = false;
        endIntent();
        onBlur?.(e);
      }}
    />
  );
}
