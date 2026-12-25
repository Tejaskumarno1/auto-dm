import "server-only";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { ruleSchema } from "@/lib/validation/rule";
import { AppError } from "@/server/errors";

const KEY_RE = /^std_[A-Za-z0-9_-]{43}$/;
const HASH_RE = /^[a-f0-9]{64}$/i;
export function studioBearerLooksValid(header: string | null) {
  const token = /^Bearer (\S+)$/i.exec(header ?? "")?.[1];
  return !!token && KEY_RE.test(token);
}
export function generateStudioKey() {
  const key = "std_" + randomBytes(32).toString("base64url");
  return { key, digest: createHash("sha256").update(key).digest("hex") };
}

/** A dedicated, high-entropy, revocable integration key hash; never accepted by n8n or webhooks. */
export function verifyStudioBearer(header: string | null, digest: string | undefined): boolean {
  if (!digest || !HASH_RE.test(digest)) return false;
  const token = /^Bearer (\S+)$/i.exec(header ?? "")?.[1];
  if (!token || !KEY_RE.test(token)) return false;
  return timingSafeEqual(createHash("sha256").update(token).digest(), Buffer.from(digest, "hex"));
}

export const idSchema = z.uuid();
const mediaId = z.string().regex(/^\d{1,64}$/);
const studioRuleInput = z
  .object({
    name: z.string(),
    keywords: z.array(z.string()),
    matchMode: z.enum(["word", "exact", "contains"]),
    publicReplies: z.array(z.string()).default([]),
    dmMessage: z.string(),
    dmButtonTitle: z.string().optional().nullable(),
    dmButtonUrl: z.string().optional().nullable(),
    oncePerUser: z.boolean().default(true),
  })
  .strict();

export const studioDraftSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    accountExternalId: mediaId,
    mediaId,
    rule: studioRuleInput,
  })
  .strict();
export const studioEditSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    ruleId: idSchema,
    rule: studioRuleInput,
  })
  .strict();
export const studioStateSchema = z.discriminatedUnion("active", [
  z.object({ active: z.literal(true), confirm: z.literal("activate") }).strict(),
  z.object({ active: z.literal(false), confirm: z.literal("pause") }).strict(),
]);

export type StudioDraft = z.infer<typeof studioDraftSchema>;
export type StudioEdit = z.infer<typeof studioEditSchema>;
export type StudioRule = z.infer<typeof studioRuleInput>;

export function parseStudioInput<T>(schema: z.ZodType<T>, data: unknown): T {
  const r = schema.safeParse(data);
  if (!r.success) throw new AppError("VALIDATION", r.error.issues[0]?.message ?? "Invalid Studio input");
  return r.data;
}

/** The canonical AutoDM rule validator remains authoritative; no follow-gate or broad any-comment mode. */
export function studioRuleData(input: StudioRule) {
  return parseStudioInput(ruleSchema, { ...input, priority: 0, isActive: true, followGateEnabled: false });
}

function stableUuid(value: string): string {
  const bytes = createHash("sha256").update(value).digest().subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const h = bytes.toString("hex");
  return [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20)].join("-");
}

/** One deterministic Studio campaign per connected Instagram account + real media id. */
export function studioDraftIds(accountId: string, media: string) {
  return {
    campaignId: stableUuid("autodm-studio-campaign/v1:" + accountId + ":" + media),
    ruleId: stableUuid("autodm-studio-rule/v1:" + accountId + ":" + media),
  };
}
