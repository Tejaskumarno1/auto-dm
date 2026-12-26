import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";

const mock = vi.hoisted(() => ({
  after: vi.fn(),
  authenticate: vi.fn(),
  diagnostic: vi.fn(),
  process: vi.fn(),
  postbacks: vi.fn(),
}));
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: mock.after,
}));
vi.mock("@/server/instagram/inbound", () => ({
  authenticateWebhook: mock.authenticate,
  rejectionResult: vi.fn(),
  verificationResponse: vi.fn(),
}));
vi.mock("@/server/repos/webhook-requests", () => ({
  recordWebhookRequest: mock.diagnostic,
  recordWebhookRequestLater: vi.fn(),
}));
vi.mock("@/server/engine/process-comment", () => ({ processCommentEvents: mock.process }));
vi.mock("@/server/engine/follow-gate", () => ({ handleFollowGatePostbacks: mock.postbacks }));

import { POST } from "./route";

describe("webhook diagnostic scheduling", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mock.authenticate.mockResolvedValue({
      entries: 1,
      entryIds: ["fixture"],
      events: [{ commentId: "123" }],
      postbacks: [],
      unrecognized: [],
    });
    mock.process.mockResolvedValue([{ status: "sent" }]);
    mock.postbacks.mockResolvedValue([]);
  });
  it("starts actual processing despite a slow diagnostic write, waits for both without changing ack", async () => {
    let finishDiagnostic!: () => void;
    mock.diagnostic.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finishDiagnostic = resolve;
        }),
    );
    const req = new Request("https://fixture.test/api/webhooks/instagram", { method: "POST" }) as NextRequest;
    const response = await POST(req);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ received: 1 });
    expect(mock.process).not.toHaveBeenCalled();
    const work = mock.after.mock.calls[0]?.[0]() as Promise<void>;
    expect(mock.process).toHaveBeenCalledTimes(1);
    expect(mock.diagnostic).toHaveBeenCalledTimes(1);
    finishDiagnostic();
    await work;
  });
});
