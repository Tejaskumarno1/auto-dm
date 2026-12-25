import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  generateStudioKey,
  verifyStudioBearer,
  studioDraftIds,
  studioDraftSchema,
  studioRuleData,
  parseStudioInput,
  safeStudioMediaUrl,
  studioMediaTitle,
} from "./studio-api";
const fixture = vi.hoisted(() => ({
  getSetting: vi.fn(),
  status: vi.fn(),
  create: vi.fn(),
  active: vi.fn(),
  campaigns: vi.fn(),
  detail: vi.fn(),
  edit: vi.fn(),
  media: vi.fn(),
  analytics: vi.fn(),
  activity: vi.fn(),
  addRule: vi.fn(),
  rename: vi.fn(),
}));
vi.mock("@/server/settings", () => ({ getSetting: fixture.getSetting }));
vi.mock("@/server/repos/studio", () => ({
  studioStatus: fixture.status,
  studioCampaigns: fixture.campaigns,
  studioCampaignDetail: fixture.detail,
  studioCreateDraft: fixture.create,
  studioEditDraft: fixture.edit,
  studioSetCampaignActive: fixture.active,
  studioMedia: fixture.media,
  studioAnalytics: fixture.analytics,
  studioActivity: fixture.activity,
  studioAddRule: fixture.addRule,
  studioRename: fixture.rename,
}));
import { GET, POST, PATCH } from "@/app/api/v1/studio/[[...path]]/route";
const obj = {
  name: "Example reel",
  accountExternalId: "1234",
  mediaId: "5678",
  rule: {
    name: "Keyword",
    keywords: ["LINK"],
    matchMode: "word" as const,
    publicReplies: [],
    dmMessage: "Here is your link",
    oncePerUser: true,
  },
};
const key = generateStudioKey();
const context = (path: string[]) => ({ params: Promise.resolve({ path }) });
function request(path: string, method = "GET", data?: unknown, bearer = "Bearer " + key.key) {
  return new NextRequest("http://localhost/api/v1/studio/" + path, {
    method,
    headers: { authorization: bearer, "content-type": "application/json" },
    ...(data === undefined ? {} : { body: JSON.stringify(data) }),
  });
}
describe("dedicated Studio integration", () => {
  it("generates a high-entropy key and only accepts the matching digest", () => {
    expect(key.key).toMatch(/^std_[\w-]{43}$/);
    expect(key.digest).toMatch(/^[a-f0-9]{64}$/);
    expect(key.digest).not.toContain(key.key);
    expect(verifyStudioBearer("Bearer " + key.key, key.digest)).toBe(true);
    expect(verifyStudioBearer("Bearer " + key.key, undefined)).toBe(false);
    expect(verifyStudioBearer("Bearer " + key.key, generateStudioKey().digest)).toBe(false);
    expect(verifyStudioBearer("Bearer ard_" + key.key.slice(4), key.digest)).toBe(false);
  });
  it("deduplicates same media/account IDs but separates accounts and media", () => {
    expect(studioDraftIds("account-a", obj.mediaId)).toEqual(studioDraftIds("account-a", obj.mediaId));
    expect(studioDraftIds("account-a", "123")).not.toEqual(studioDraftIds("account-a", obj.mediaId));
    expect(studioDraftIds("account-b", obj.mediaId)).not.toEqual(studioDraftIds("account-a", obj.mediaId));
    const ids = studioDraftIds("account-a", obj.mediaId);
    expect(ids.campaignId).not.toBe(ids.ruleId);
  });
  it("rejects follow-gate, accepts any with no keywords, validates bounds", () => {
    expect(
      studioDraftSchema.safeParse({ ...obj, rule: { ...obj.rule, followGateEnabled: true } }).success,
    ).toBe(false);
    const data = studioRuleData(
      parseStudioInput(studioDraftSchema, {
        ...obj,
        rule: { ...obj.rule, matchMode: "any", keywords: [], priority: 22, isActive: false },
      }).rule!,
    );
    expect(data).toMatchObject({
      followGateEnabled: false,
      matchMode: "any",
      keywords: [],
      priority: 22,
      isActive: false,
    });
    expect(studioDraftSchema.safeParse({ ...obj, rule: { ...obj.rule, priority: 1001 } }).success).toBe(
      false,
    );
    expect(
      studioDraftSchema.safeParse({
        name: obj.name,
        accountExternalId: obj.accountExternalId,
        mediaId: obj.mediaId,
        mediaCursor: null,
      }).success,
    ).toBe(true);
    expect(
      studioDraftSchema.safeParse({
        name: obj.name,
        accountExternalId: obj.accountExternalId,
        mediaId: obj.mediaId,
      }).success,
    ).toBe(false);
  });
  it("rejects n8n-style keys without touching repo", async () => {
    fixture.status.mockClear();
    fixture.getSetting.mockClear();
    const r = await GET(
      request("status", "GET", undefined, "Bearer ard_" + key.key.slice(4)),
      context(["status"]),
    );
    expect(r.status).toBe(401);
    expect(fixture.status).not.toHaveBeenCalled();
    expect(fixture.getSetting).not.toHaveBeenCalled();
  });
  it("authenticates valid status requests without revealing credential", async () => {
    fixture.getSetting.mockResolvedValue(key.digest);
    fixture.status.mockResolvedValue({ ok: true, account: null });
    const r = await GET(request("status"), context(["status"]));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, account: null });
    expect(r.headers.get("cache-control")).toBe("no-store");
  });
  it("allows a validated draft (not arbitrary extra flags) and rejects activation without confirmation", async () => {
    fixture.getSetting.mockResolvedValue(key.digest);
    fixture.create.mockResolvedValue({ campaign: { isActive: false } });
    const r = await POST(request("campaigns", "POST", obj), context(["campaigns"]));
    expect(r.status).toBe(200);
    expect(fixture.create).toHaveBeenCalled();
    fixture.active.mockClear();
    const status = await POST(
      request("campaigns/123e4567-e89b-42d3-a456-426614174000/status", "POST", { active: true }),
      context(["campaigns", "123e4567-e89b-42d3-a456-426614174000", "status"]),
    );
    expect(status.status).toBe(422);
    expect(fixture.active).not.toHaveBeenCalled();
  });
  it("bounds media, analytics and activity and forwards only authenticated requests", async () => {
    fixture.getSetting.mockResolvedValue(key.digest);
    fixture.media.mockResolvedValue({ items: [], nextCursor: null });
    fixture.analytics.mockResolvedValue({ days: 7 });
    fixture.activity.mockResolvedValue({ items: [], hasMore: false });
    expect((await GET(request("media?cursor=abc%2Bxyz"), context(["media"]))).status).toBe(200);
    expect(fixture.media).toHaveBeenCalledWith("abc+xyz");
    expect((await GET(request("media?cursor=" + "x".repeat(2049)), context(["media"]))).status).toBe(422);
    expect((await GET(request("analytics?days=30"), context(["analytics"]))).status).toBe(200);
    expect(fixture.analytics).toHaveBeenCalledWith(30);
    expect((await GET(request("analytics?days=90"), context(["analytics"]))).status).toBe(422);
    expect((await GET(request("activity?offset=50&status=skipped"), context(["activity"]))).status).toBe(200);
    expect(fixture.activity).toHaveBeenCalledWith(50, "skipped");
    expect((await GET(request("activity?offset=-1"), context(["activity"]))).status).toBe(422);
    expect((await GET(request("activity?status=private"), context(["activity"]))).status).toBe(422);
  });
  it("allows only safe Meta media URLs and strips permalink query", () => {
    expect(safeStudioMediaUrl("https://scontent.cdninstagram.com/a.jpg?x=2", "thumbnail")).toContain(
      "cdninstagram.com",
    );
    for (const u of [
      "http://cdninstagram.com/a",
      "https://cdninstagram.com.evil.test/a",
      "https://user:pass@cdninstagram.com/a",
      "https://cdninstagram.com/a?access_token=SECRET",
    ])
      expect(safeStudioMediaUrl(u, "thumbnail")).toBeNull();
    expect(safeStudioMediaUrl("https://www.instagram.com/reel/abc/?igsh=x", "permalink")).toBe(
      "https://www.instagram.com/reel/abc/",
    );
    expect(studioMediaTitle("  Example title\nMore", "VIDEO")).toBe("Example title");
  });
  it("authorizes paused rule and name mutations through narrow endpoints", async () => {
    fixture.getSetting.mockResolvedValue(key.digest);
    fixture.addRule.mockResolvedValue({ rule: {} });
    fixture.rename.mockResolvedValue({ campaign: {} });
    const id = studioDraftIds("a", "1").campaignId;
    const r = await POST(
      request("campaigns/" + id + "/rules", "POST", {
        rule: { ...obj.rule, matchMode: "any", keywords: [] },
      }),
      context(["campaigns", id, "rules"]),
    );
    expect(r.status).toBe(200);
    expect(
      (
        await PATCH(
          request("campaigns/" + id + "/name", "PATCH", { name: "Renamed" }),
          context(["campaigns", id, "name"]),
        )
      ).status,
    ).toBe(200);
    expect(fixture.rename).toHaveBeenCalledWith(id, "Renamed");
  });
  it("tests actual canonical matching and templates without Meta or mutations", async () => {
    fixture.getSetting.mockResolvedValue(key.digest);
    const rule = {
      ...obj.rule,
      keywords: ["café"],
      matchMode: "exact",
      dmMessage: "Hi {username}! Your {keyword}.",
      publicReplies: ["Sent to {username}!"],
    };
    const result = await POST(
      request("test", "POST", { rule, text: "CAFE!!!", username: "demo" }),
      context(["test"]),
    );
    expect(result.status).toBe(200);
    expect(await result.json()).toMatchObject({
      matched: true,
      keyword: "café",
      publicReply: "Sent to demo!",
      dmMessage: "Hi demo! Your café.",
    });
    const any = { ...rule, matchMode: "any", keywords: [] };
    const reply = await POST(
      request("test", "POST", { rule: any, text: "anything", isReply: true }),
      context(["test"]),
    );
    expect(await reply.json()).toMatchObject({ matched: false, dmMessage: null });
  });
  it("does not expose a send or webhook endpoint", async () => {
    fixture.getSetting.mockResolvedValue(key.digest);
    const r = await POST(request("messages/send", "POST", {}), context(["messages", "send"]));
    expect(r.status).toBe(404);
  });
});
