import "server-only";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { ruleSchema } from "@/lib/validation/rule";
import { matchComment, templateKeyword } from "@/server/engine/match";
import { renderTemplate } from "@/server/engine/template";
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
    matchMode: z.enum(["word", "exact", "contains", "any"]),
    publicReplies: z.array(z.string()).default([]),
    dmMessage: z.string(),
    dmButtonTitle: z.string().optional().nullable(),
    dmButtonUrl: z.string().optional().nullable(),
    oncePerUser: z.boolean().default(true),
    priority: z.number().int().min(-1000).max(1000).optional(),
    isActive: z.boolean().optional(),
  })
  .strict();

export const studioDraftSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    accountExternalId: mediaId,
    mediaId,
    rule: studioRuleInput.optional(),
    mediaCursor: z.string().max(2048).nullable().optional(),
  })
  .strict()
  .refine(
    (v) => v.rule !== undefined || v.mediaCursor !== undefined,
    "Choose a connected Instagram media item",
  );
export const studioEditSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    ruleId: idSchema,
    rule: studioRuleInput,
  })
  .strict();
export const studioAddRuleSchema = z.object({ rule: studioRuleInput }).strict();
export const studioNameSchema = z.object({ name: z.string().trim().min(1).max(100) }).strict();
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

/** The canonical AutoDM rule validator remains authoritative; never enables follow-gate. */
export function studioRuleData(input: StudioRule) {
  return parseStudioInput(ruleSchema, {
    ...input,
    keywords: input.matchMode === "any" ? [] : input.keywords,
    priority: input.priority ?? 0,
    isActive: input.isActive ?? true,
    followGateEnabled: false,
  });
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

/** Only Instagram/Meta HTTPS public media URLs, never provider access tokens or arbitrary hosts. */
export function safeStudioMediaUrl(value: string | null | undefined, type: "thumbnail" | "permalink") {
  if (!value || value.length > 4096) return null;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    const domain = (suffix: string) => host === suffix || host.endsWith("." + suffix);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.port ||
      url.hash ||
      [...url.searchParams.keys()].some((k) =>
        /^(access_token|appsecret_proof|authorization|token)$/i.test(k),
      )
    )
      return null;
    if (type === "permalink")
      return domain("instagram.com") && /^\/(p|reel|tv)\//.test(url.pathname)
        ? url.origin + url.pathname
        : null;
    return domain("cdninstagram.com") || domain("fbcdn.net") || domain("instagram.com") ? url.href : null;
  } catch {
    return null;
  }
}
export function studioMediaTitle(caption: string | null, mediaType: string | null) {
  return (
    caption?.trim().split(/\r?\n/)[0]?.slice(0, 100) ||
    (mediaType === "VIDEO" ? "Instagram reel" : "Instagram post")
  );
}

export const studioTestSchema = z
  .object({
    rule: studioRuleInput,
    text: z.string().trim().min(1).max(2200),
    username: z.string().max(64).optional(),
    isReply: z.boolean().optional(),
  })
  .strict();
export function studioTestComment(input: z.infer<typeof studioTestSchema>) {
  const rule = studioRuleData(input.rule),
    hit = matchComment(input.text, [rule], { isReply: input.isReply });
  if (!hit)
    return {
      matched: false,
      keyword: null,
      publicReply: null,
      dmMessage: null,
      dmButtonTitle: null,
      dmButtonUrl: null,
    };
  const vars = { username: input.username, keyword: templateKeyword(hit.keyword) };
  return {
    matched: true,
    keyword: hit.keyword,
    publicReply: rule.publicReplies[0] ? renderTemplate(rule.publicReplies[0], vars) : null,
    dmMessage: renderTemplate(rule.dmMessage, vars),
    dmButtonTitle: rule.dmButtonTitle,
    dmButtonUrl: rule.dmButtonUrl,
  };
}
