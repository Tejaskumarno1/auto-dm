/** Metadata-only health; never claims a live Meta verification. */
export type ConnectionHealth = {
  state: "missing" | "expired" | "expiring" | "stored";
  label: string;
  detail: string;
  needsAttention: boolean;
};
const DAY_MS = 86_400_000;
export function instagramConnectionHealth(
  tokenStored: boolean,
  expiry: Date | string | null,
  now = new Date(),
): ConnectionHealth {
  if (!tokenStored)
    return { state: "missing", label: "Not connected", detail: "Reconnect Instagram", needsAttention: true };
  if (expiry) {
    const ms = new Date(expiry).getTime() - now.getTime();
    if (!Number.isFinite(ms) || ms <= 0)
      return {
        state: "expired",
        label: "Access expired",
        detail: "Reconnect Instagram",
        needsAttention: true,
      };
    if (ms <= 7 * DAY_MS)
      return {
        state: "expiring",
        label: "Access expires soon",
        detail: `About ${Math.ceil(ms / DAY_MS)} day(s) left · reconnect`,
        needsAttention: true,
      };
    return {
      state: "stored",
      label: "Access stored",
      detail: "Expiry not reached · not a live API check",
      needsAttention: false,
    };
  }
  return {
    state: "stored",
    label: "Access stored",
    detail: "No scheduled expiry · not a live API check",
    needsAttention: false,
  };
}

export function webhookSubscriptionHealth(
  mode: "webhook" | "n8n",
  subscription: { ok: boolean; at: string } | null,
) {
  if (mode === "n8n")
    return {
      label: "n8n relay configured",
      detail: "Check relay diagnostics if delivery fails",
      needsAttention: false,
    };
  if (!subscription)
    return { label: "Subscription unverified", detail: "Check webhook diagnostics", needsAttention: true };
  if (!subscription.ok)
    return { label: "Subscription failed", detail: "Check webhook diagnostics", needsAttention: true };
  return {
    label: "Last subscription succeeded",
    detail: "Stored result · not a live check",
    needsAttention: false,
  };
}
