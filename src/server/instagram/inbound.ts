import "server-only";
import { AppError } from "@/server/errors";
import { ensureVerifyToken, getSetting } from "@/server/settings";
import { noStore } from "./http";
import {
  checkVerifyRequest,
  entryIds,
  describeUnrecognized,
  extractCommentEvents,
  extractPostbackEvents,
  MAX_WEBHOOK_BODY_BYTES,
  parseWebhookPayload,
  verifySignature,
  type CommentEvent,
  type PostbackEvent,
} from "./webhook";

export const SIGNATURE_HEADER = "x-hub-signature-256";

export interface AuthenticatedWebhook {
  /** Number of `entry[]` items in the payload. */
  entries: number;
  /** `entry[].id` values (receiving account ids), for diagnostics. */
  entryIds: string[];
  events: CommentEvent[];
  /** Follow gate button taps (`messaging_postbacks`). */
  postbacks: PostbackEvent[];
  /** Structure-only description when nothing was recognised (see `describeUnrecognized`). */
  unrecognized: string[];
}

/** Why a webhook POST was rejected; recorded in `webhook_requests.result`. */
export type WebhookRejectReason = "too_large" | "not_configured" | "signature_invalid" | "invalid_payload";

/** {@link AppError} thrown by {@link authenticateWebhook}, carrying a machine-readable reason. */
export class WebhookRejectedError extends AppError {
  constructor(
    readonly reason: WebhookRejectReason,
    code: ConstructorParameters<typeof AppError>[0],
    message: string,
  ) {
    super(code, message);
  }
}

/** Maps an error thrown while authenticating a webhook to the result stored for diagnostics. */
export function rejectionResult(err: unknown): WebhookRejectReason | "error" {
  return err instanceof WebhookRejectedError ? err.reason : "error";
}

/** Bound the exact raw bytes even when Content-Length is missing or dishonest. */
export async function readRawBytes(req: Request): Promise<Buffer | null> {
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > MAX_WEBHOOK_BODY_BYTES) {
    void req.body?.cancel().catch(() => {});
    return null;
  }
  if (!req.body) return Buffer.alloc(0);
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_WEBHOOK_BODY_BYTES) {
        void reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks, total);
  } finally {
    reader.releaseLock();
  }
}

/** Bounded text for signed-request form callbacks (deauthorization/deletion). */
export async function readRawBody(req: Request): Promise<string | null> {
  const bytes = await readRawBytes(req);
  return bytes === null ? null : new TextDecoder().decode(bytes);
}

/**
 * Shared POST pipeline for Meta webhooks (direct or relayed by n8n): size limit → signature check
 * against `meta.appSecret` on the exact raw body → Zod parse → comment events.
 * Throws {@link AppError}: VALIDATION (too large / bad payload), NOT_CONFIGURED (no app secret),
 * UNAUTHORIZED (bad or missing signature).
 */
export async function authenticateWebhook(req: Request): Promise<AuthenticatedWebhook> {
  // A malformed or missing signature cannot be legitimate. Avoid allocating
  // the body or opening a database connection for that unauthenticated request.
  const signature = req.headers.get(SIGNATURE_HEADER);
  if (!signature || !/^sha256=[0-9a-f]{64}$/i.test(signature.trim())) {
    void req.body?.cancel().catch(() => {});
    throw new WebhookRejectedError(
      "signature_invalid",
      "UNAUTHORIZED",
      "Invalid or missing X-Hub-Signature-256",
    );
  }
  const raw = await readRawBytes(req);
  if (raw === null) throw new WebhookRejectedError("too_large", "VALIDATION", "Payload too large");
  const appSecret = await getSetting("meta.appSecret");
  if (!appSecret) {
    throw new WebhookRejectedError(
      "not_configured",
      "NOT_CONFIGURED",
      "Instagram app secret is not configured",
    );
  }
  if (!verifySignature(raw, signature, appSecret)) {
    throw new WebhookRejectedError(
      "signature_invalid",
      "UNAUTHORIZED",
      "Invalid or missing X-Hub-Signature-256",
    );
  }
  let payload: ReturnType<typeof parseWebhookPayload> = null;
  try {
    payload = parseWebhookPayload(new TextDecoder("utf-8", { fatal: true }).decode(raw));
  } catch {
    // Signed malformed UTF-8 is not a valid JSON payload.
  }
  if (!payload) throw new WebhookRejectedError("invalid_payload", "VALIDATION", "Invalid webhook payload");
  const events = extractCommentEvents(payload);
  const postbacks = extractPostbackEvents(payload);
  return {
    entries: payload.entry.length,
    entryIds: entryIds(payload),
    events,
    postbacks,
    unrecognized: events.length === 0 && postbacks.length === 0 ? describeUnrecognized(payload) : [],
  };
}

/** Answers Meta's GET verification handshake (`hub.challenge` as text/plain, or 403). */
export async function verificationResponse(params: URLSearchParams): Promise<Response> {
  const challenge = checkVerifyRequest(params, await ensureVerifyToken());
  if (challenge === null) return new Response("Forbidden", { status: 403, headers: noStore("text/plain") });
  return new Response(challenge, { status: 200, headers: noStore("text/plain") });
}
