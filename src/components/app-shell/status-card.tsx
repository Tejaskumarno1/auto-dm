import Link from "next/link";
import { PauseCircle, PlayCircle } from "lucide-react";
import { InstagramIcon } from "@/components/icons";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { type ConnectionHealth, webhookSubscriptionHealth } from "@/lib/connection-health";
import { cn } from "@/lib/utils";

export type ShellStatus = {
  account: { username: string; profilePictureUrl: string | null; health: ConnectionHealth } | null;
  subscription: { ok: boolean; at: string } | null;
  processingEnabled: boolean;
  mode: "webhook" | "n8n";
};

export function StatusCard({ status, onNavigate }: { status: ShellStatus; onNavigate?: () => void }) {
  const webhook = webhookSubscriptionHealth(status.mode, status.subscription);
  return (
    <div className="bg-background/60 grid gap-3 rounded-lg border p-3 text-sm">
      {status.account ? (
        <div className="flex min-w-0 items-center gap-2.5">
          <Avatar className="size-8">
            {status.account.profilePictureUrl ? (
              <AvatarImage src={status.account.profilePictureUrl} alt="" />
            ) : null}
            <AvatarFallback className="text-xs">
              {status.account.username.slice(0, 2).toUpperCase()}
            </AvatarFallback>
          </Avatar>
          <div className="min-w-0">
            <p className="truncate font-medium">@{status.account.username}</p>
            <Link
              href="/settings?tab=instagram"
              onClick={onNavigate}
              className={cn(
                "block text-xs underline-offset-2 hover:underline",
                status.account.health.needsAttention ? "text-warning" : "text-muted-foreground",
              )}
            >
              {status.account.health.label}
            </Link>
            <p className="text-muted-foreground text-[11px]">{status.account.health.detail}</p>
          </div>
        </div>
      ) : (
        <Link
          href="/settings?tab=instagram"
          onClick={onNavigate}
          className="text-muted-foreground hover:text-foreground flex min-h-11 items-center gap-2 rounded-sm lg:min-h-6"
        >
          <InstagramIcon className="size-4" aria-hidden />
          <span>Instagram not connected</span>
        </Link>
      )}
      {status.account ? (
        <Link
          href="/settings?tab=instagram#webhook-diagnostics"
          onClick={onNavigate}
          className={cn(
            "rounded-sm text-xs",
            webhook.needsAttention ? "text-warning" : "text-muted-foreground",
          )}
        >
          <span className="font-medium">{webhook.label}</span>
          <span className="block text-[11px]">{webhook.detail}</span>
        </Link>
      ) : null}
      <Link
        href="/settings?tab=processing"
        onClick={onNavigate}
        className={cn(
          "flex min-h-11 items-center gap-2 rounded-sm text-xs font-medium lg:min-h-6",
          status.processingEnabled ? "text-success" : "text-warning",
        )}
      >
        {status.processingEnabled ? (
          <PlayCircle className="size-4" aria-hidden />
        ) : (
          <PauseCircle className="size-4" aria-hidden />
        )}
        {status.processingEnabled ? "Automation on" : "Automation paused"}
        <span className="text-muted-foreground font-normal">
          · {status.mode === "n8n" ? "via n8n" : "direct webhook"}
        </span>
      </Link>
    </div>
  );
}
