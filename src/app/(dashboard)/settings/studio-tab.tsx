"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card";
import { CopyButton } from "@/components/copy-button";
import { generateStudioKeyAction, revokeStudioKeyAction } from "./actions";

export function StudioTab({ configured }: { configured: boolean }) {
  const [pending, start] = useTransition();
  const [key, setKey] = useState("");
  const [active, setActive] = useState(configured);
  function generate() {
    if (active && !window.confirm("Rotate the Studio API key? The previously copied key will stop working."))
      return;
    start(async () => {
      const result = await generateStudioKeyAction({ confirm: true });
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      setActive(true);
      setKey(result.data.key);
      toast.success("Studio key created. Copy it now.");
    });
  }
  function revoke() {
    if (!window.confirm("Revoke Studio access? Existing AutoDM campaigns remain unchanged.")) return;
    start(async () => {
      const result = await revokeStudioKeyAction({ confirm: true });
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      setActive(false);
      setKey("");
      toast.success("Studio access revoked.");
    });
  }
  return (
    <Card className="max-w-3xl">
      <CardHeader>
        <CardTitle>Not Just Tej Studio integration</CardTitle>
        <CardDescription>
          Dedicated scoped credential for campaign draft management and read-only activity. This key does not
          work for n8n or sending messages directly.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <p className="text-sm">
          {active ? "A Studio key is configured." : "Studio access is disabled."} Generate a key and paste it
          into Studio Settings → AutoDM.
        </p>
        {key ? (
          <div className="bg-muted grid gap-2 rounded-lg border p-3">
            <p className="text-sm font-medium">Copy now. It is shown only once.</p>
            <div className="flex items-center gap-3">
              <code className="min-w-0 flex-1 text-xs break-all">{key}</code>
              <CopyButton value={key} label="Copy Studio API key" />
            </div>
            <Button variant="outline" onClick={() => setKey("")}>
              Hide key
            </Button>
          </div>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button disabled={pending} onClick={generate}>
            {active ? "Rotate key" : "Generate Studio key"}
          </Button>
          {active ? (
            <Button disabled={pending} variant="destructive" onClick={revoke}>
              Revoke Studio key
            </Button>
          ) : null}
        </div>
        <p className="text-muted-foreground text-sm">
          Studio drafts are paused until you explicitly activate them. Follow-gate is unavailable through
          Studio until Meta approves Advanced Access.
        </p>
      </CardContent>
    </Card>
  );
}
