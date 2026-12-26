import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_WEBHOOK_BODY_BYTES } from "./webhook";

const { getSetting } = vi.hoisted(() => ({ getSetting: vi.fn() }));
vi.mock("@/server/settings", () => ({ getSetting, ensureVerifyToken: vi.fn() }));
import { authenticateWebhook, readRawBody, readRawBytes } from "./inbound";

const SECRET = "fixture-not-production-key-123456789";
const sign = (body: Buffer) => "sha256=" + createHmac("sha256", SECRET).update(body).digest("hex");
const body = Buffer.from(
  JSON.stringify({ object: "instagram", entry: [{ id: "123456", time: 1, changes: [] }], caption: "café" }),
);
const post = (data: Buffer, signature?: string) =>
  new Request("https://fixture.test/webhook", {
    method: "POST",
    body: new Uint8Array(data),
    headers: signature ? { "x-hub-signature-256": signature } : {},
  });

afterEach(() => vi.clearAllMocks());

describe("bounded webhook body and signature", () => {
  it("preserves exact valid UTF-8 bytes, authenticates before parsing, and queries the secret once", async () => {
    getSetting.mockResolvedValue(SECRET);
    await expect(authenticateWebhook(post(body, sign(body)))).resolves.toMatchObject({
      entries: 1,
      entryIds: ["123456"],
    });
    expect(getSetting).toHaveBeenCalledTimes(1);
    expect(getSetting).toHaveBeenCalledWith("meta.appSecret");
    await expect(readRawBody(post(body))).resolves.toBe(body.toString("utf8"));
  });

  it("rejects malformed or missing signatures without reading body or DB", async () => {
    for (const signature of [undefined, "sha256=bad", "sha1=" + "0".repeat(64)]) {
      const req = post(body, signature);
      await expect(authenticateWebhook(req)).rejects.toMatchObject({ reason: "signature_invalid" });
      expect(getSetting).not.toHaveBeenCalled();
    }
  });

  it("rejects a body over 1 MB streamed without Content-Length and cancels the stream", async () => {
    let pulls = 0;
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls++;
        controller.enqueue(new Uint8Array(600_000));
        if (pulls >= 4) controller.close();
      },
      cancel,
    });
    const req = new Request("https://fixture.test/webhook", {
      method: "POST",
      body: stream,
      headers: { "x-hub-signature-256": "sha256=" + "a".repeat(64) },
      duplex: "half",
    } as RequestInit);
    await expect(authenticateWebhook(req)).rejects.toMatchObject({ reason: "too_large" });
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(pulls).toBeLessThan(4);
    expect(getSetting).not.toHaveBeenCalled();
  });

  it("allows exactly the byte limit but not a larger declared length", async () => {
    await expect(readRawBytes(post(Buffer.alloc(MAX_WEBHOOK_BODY_BYTES)))).resolves.toHaveLength(
      MAX_WEBHOOK_BODY_BYTES,
    );
    const req = new Request("https://fixture.test", {
      method: "POST",
      body: "x",
      headers: { "content-length": String(MAX_WEBHOOK_BODY_BYTES + 1) },
    });
    await expect(readRawBytes(req)).resolves.toBeNull();
  });

  it("rejects valid signature on malformed UTF-8 instead of decoding replacement text", async () => {
    getSetting.mockResolvedValue(SECRET);
    const malformed = Buffer.concat([
      Buffer.from('{"object":"instagram","entry":[],"x":"'),
      Buffer.from([0xff]),
      Buffer.from('"}'),
    ]);
    await expect(authenticateWebhook(post(malformed, sign(malformed)))).rejects.toMatchObject({
      reason: "invalid_payload",
    });
  });
});
