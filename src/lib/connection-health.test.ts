import { describe, expect, it } from "vitest";
import { instagramConnectionHealth, webhookSubscriptionHealth } from "./connection-health";
const now = new Date("2026-12-25T00:00:00Z");

describe("metadata-only connection health", () => {
  it("differentiates missing, expired and expiring credentials from stored access", () => {
    expect(instagramConnectionHealth(false, null, now).state).toBe("missing");
    expect(instagramConnectionHealth(true, now, now).state).toBe("expired");
    expect(instagramConnectionHealth(true, "2026-12-30T00:00:00Z", now).state).toBe("expiring");
    expect(instagramConnectionHealth(true, "2027-02-01T00:00:00Z", now)).toMatchObject({
      state: "stored",
      needsAttention: false,
    });
    expect(instagramConnectionHealth(true, null, now).detail).toContain("not a live API check");
  });
  it("never presents a stored subscription success as a live webhook check", () => {
    expect(webhookSubscriptionHealth("webhook", null).needsAttention).toBe(true);
    expect(webhookSubscriptionHealth("webhook", { ok: false, at: now.toISOString() }).needsAttention).toBe(
      true,
    );
    expect(webhookSubscriptionHealth("webhook", { ok: true, at: now.toISOString() }).detail).toContain(
      "not a live check",
    );
    expect(webhookSubscriptionHealth("n8n", null).needsAttention).toBe(false);
  });
});
