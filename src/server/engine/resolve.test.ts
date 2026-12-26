import { describe, expect, it, vi } from "vitest";
import type { Campaign, Rule } from "@/server/db/schema";

const { select, from, leftJoin, where, orderBy } = vi.hoisted(() => ({
  select: vi.fn(),
  from: vi.fn(),
  leftJoin: vi.fn(),
  where: vi.fn(),
  orderBy: vi.fn(),
}));
vi.mock("@/server/db/client", () => ({ db: { select } }));
import { groupCampaignRuleRows, loadActiveCampaigns } from "./resolve";

const c1 = { id: "c1", mediaId: null, mediaIds: null } as Campaign;
const c2 = { id: "c2", mediaId: "123", mediaIds: ["123"] } as Campaign;
const c3 = { id: "c3", mediaId: "456", mediaIds: ["456"] } as Campaign;
const r1 = { id: "r1", campaignId: c2.id, isActive: true } as Rule;
const r2 = { id: "r2", campaignId: c2.id, isActive: true } as Rule;
const rows = [
  { campaign: c1, rule: null },
  { campaign: c2, rule: r1 },
  { campaign: c2, rule: r2 },
  { campaign: c3, rule: null },
];

describe("single-query active campaign/rule loading", () => {
  it("preserves ruleless campaigns, order and joined active rules", () => {
    expect(groupCampaignRuleRows(rows)).toEqual([
      { campaign: c1, rules: [] },
      { campaign: c2, rules: [r1, r2] },
      { campaign: c3, rules: [] },
    ]);
  });
  it("fetches one joined query and preserves media-specific tier precedence", async () => {
    select.mockReturnValue({ from });
    from.mockReturnValue({ leftJoin });
    leftJoin.mockReturnValue({ where });
    where.mockReturnValue({ orderBy });
    orderBy.mockResolvedValue(rows);
    const out = await loadActiveCampaigns({ accountId: "fixture-test-account" });
    expect(select).toHaveBeenCalledTimes(1);
    expect(leftJoin).toHaveBeenCalledTimes(1);
    expect(out.map((x) => x.campaign.id)).toEqual(["c2", "c3", "c1"]);
    expect(out[0]?.rules.map((r) => r.id)).toEqual(["r1", "r2"]);
  });
});
