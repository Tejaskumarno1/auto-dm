"use client";

import { useEffect, useRef } from "react";
import Link, { useLinkStatus } from "next/link";
import { Info, KeyRound, Link2, Loader2, Settings2, Workflow } from "lucide-react";
import { InstagramIcon } from "@/components/icons";
import type { SettingsTab } from "@/server/dashboard-data";
import { cn } from "@/lib/utils";

const SECTIONS = [
  { tab: "account", label: "Account", icon: KeyRound },
  { tab: "instagram", label: "Instagram", icon: InstagramIcon },
  { tab: "processing", label: "Processing", icon: Settings2 },
  { tab: "n8n", label: "n8n", icon: Workflow },
  { tab: "studio", label: "Studio", icon: Link2 },
  { tab: "about", label: "About", icon: Info },
] as const;

/**
 * These are separate server-rendered sections, not in-memory tabs. Real links send
 * one navigation per activation and give keyboard users a native Enter action.
 * No RSC prefetch fan-out on viewport/focus: only the requested section loads.
 */
export function SettingsNav({ active, aboutMarker }: { active: SettingsTab; aboutMarker?: React.ReactNode }) {
  const root = useRef<HTMLElement>(null);
  useEffect(() => {
    root.current
      ?.querySelector<HTMLElement>('[aria-current="page"]')
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active]);

  return (
    <div className="overflow-x-auto">
      <nav
        ref={root}
        aria-label="Settings sections"
        className="bg-muted text-muted-foreground inline-flex h-9 w-max min-w-full items-center justify-center rounded-lg p-[3px] sm:min-w-0"
      >
        {SECTIONS.map(({ tab, label, icon: Icon }) => (
          <Link
            key={tab}
            href={tab === "account" ? "/settings" : `/settings?tab=${tab}`}
            replace
            scroll={false}
            prefetch={false}
            data-settings-fallback="replace"
            aria-current={active === tab ? "page" : undefined}
            className={cn(
              "focus-visible:ring-ring/50 text-foreground dark:text-muted-foreground inline-flex h-[calc(100%-1px)] flex-1 items-center justify-center gap-1.5 rounded-md border border-transparent px-2 py-1 text-sm font-medium whitespace-nowrap outline-none focus-visible:ring-[3px]",
              active === tab &&
                "bg-background dark:bg-input/30 dark:border-input dark:text-foreground shadow-sm",
            )}
          >
            <Icon className="hidden size-4 sm:block" aria-hidden />
            {label}
            {tab === "about" ? aboutMarker : null}
            <SectionPending />
          </Link>
        ))}
      </nav>
    </div>
  );
}

function SectionPending() {
  const { pending } = useLinkStatus();
  return pending ? (
    <>
      <Loader2 className="size-3.5 motion-safe:animate-spin" aria-hidden />
      <span className="sr-only" role="status">
        Loading section
      </span>
    </>
  ) : null;
}
