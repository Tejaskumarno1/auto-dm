import { describe, expect, it } from "vitest";
import { studioCampaignListQuery } from "./studio";
describe("Studio campaign count SQL", () => {
  it("qualifies inner rule and outer campaign identifiers and bounds the account-scoped page", () => {
    const q = studioCampaignListQuery("123e4567-e89b-42d3-a456-426614174000", 100).toSQL();
    expect(q.sql).toContain('studio_rule."campaign_id" = "campaigns"."id"');
    expect(q.sql).toContain('"campaigns"."account_id"');
    expect(q.params).toContain("123e4567-e89b-42d3-a456-426614174000");
    expect(q.params).toContain(101);
    expect(q.params).toContain(100);
  });
});
