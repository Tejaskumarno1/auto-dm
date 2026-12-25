import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  generateStudioKey,
  verifyStudioBearer,
  studioDraftIds,
  studioDraftSchema,
  studioRuleData,
  parseStudioInput,
} from "./studio-api";
const fixture = vi.hoisted(() => ({
  getSetting: vi.fn(),
  status: vi.fn(),
  create: vi.fn(),
  active: vi.fn(),
  campaigns: vi.fn(),
  detail: vi.fn(),
  edit: vi.fn(),
}));
vi.mock("@/server/settings", () => ({ getSetting: fixture.getSetting }));
vi.mock("@/server/repos/studio", () => ({
  studioStatus: fixture.status,
  studioCampaigns: fixture.campaigns,
  studioCampaignDetail: fixture.detail,
  studioCreateDraft: fixture.create,
  studioEditDraft: fixture.edit,
  studioSetCampaignActive: fixture.active,
}));
import { GET, POST } from "@/app/api/v1/studio/[[...path]]/route";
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
  it("rejects follow-gate and any-comment rules from Studio", () => {
    expect(
      studioDraftSchema.safeParse({ ...obj, rule: { ...obj.rule, followGateEnabled: true } }).success,
    ).toBe(false);
    expect(studioDraftSchema.safeParse({ ...obj, rule: { ...obj.rule, matchMode: "any" } }).success).toBe(
      false,
    );
    expect(studioRuleData(parseStudioInput(studioDraftSchema, obj).rule).followGateEnabled).toBe(false);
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
  it("does not expose a send or webhook endpoint", async () => {
    fixture.getSetting.mockResolvedValue(key.digest);
    const r = await POST(request("messages/send", "POST", {}), context(["messages", "send"]));
    expect(r.status).toBe(404);
  });
});
