import { beforeEach, describe, expect, it, vi } from "vitest";

const { graphRequest, select } = vi.hoisted(() => ({
  graphRequest: vi.fn(),
  select: vi.fn(),
}));

vi.mock("@/server/db/client", () => ({
  db: { select },
  retryable: (_label: string, fn: unknown) => fn,
}));
vi.mock("@/server/crypto", () => ({
  decrypt: (value: string) => `decoded-${value}`,
  encrypt: vi.fn(),
}));
vi.mock("./graph", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./graph")>()),
  graphRequest,
}));

import { listMediaForAccount } from "./account";

describe("listMediaForAccount", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("reuses the server-verified account without another DB lookup; reads only the bounded page", async () => {
    graphRequest.mockResolvedValue({
      data: [
        { id: "1234", media_type: "VIDEO", thumbnail_url: "https://example.test/reel", caption: "Reel" },
        { id: "5678", media_type: "IMAGE", media_url: "https://example.test/image" },
      ],
      paging: { next: "https://example.test/next", cursors: { after: "next-cursor" } },
    });
    const page = await listMediaForAccount(
      { igUserId: "9999", accessTokenEnc: "fixture" },
      { limit: 500, after: "cursor" },
    );
    expect(select).not.toHaveBeenCalled();
    expect(graphRequest).toHaveBeenCalledTimes(1);
    expect(graphRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        path: "/9999/media",
        timeoutMs: 4000,
        retries: 1,
        accessToken: "decoded-fixture",
        query: expect.objectContaining({ limit: 50, after: "cursor" }),
      }),
    );
    expect(page.items).toMatchObject([
      { id: "1234", thumbnailUrl: "https://example.test/reel", mediaType: "VIDEO" },
      { id: "5678", thumbnailUrl: "https://example.test/image", mediaType: "IMAGE" },
    ]);
    expect(page.nextCursor).toBe("next-cursor");
  });

  it("performs no DB or Graph calls for a disconnected token", async () => {
    await expect(listMediaForAccount({ igUserId: "9999", accessTokenEnc: "" })).rejects.toThrow(
      "not connected",
    );
    expect(select).not.toHaveBeenCalled();
    expect(graphRequest).not.toHaveBeenCalled();
  });
});
