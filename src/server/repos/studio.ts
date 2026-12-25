import "server-only";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { campaigns, rules, type Campaign, type Rule } from "@/server/db/schema";
import { getActiveAccount } from "@/server/instagram/account";
import { getSetting } from "@/server/settings";
import { getDashboardStats } from "@/server/repos/stats";
import { AppError } from "@/server/errors";
import { studioDraftIds, studioRuleData, type StudioDraft, type StudioEdit } from "@/server/studio-api";

function campaignView(c: Campaign) {
  return {
    id: c.id,
    name: c.name,
    description: c.description,
    mediaIds: c.mediaIds?.length ? c.mediaIds : c.mediaId ? [c.mediaId] : [],
    isActive: c.isActive,
    startsAt: c.startsAt,
    endsAt: c.endsAt,
  };
}
function ruleView(r: Rule) {
  return {
    id: r.id,
    name: r.name,
    keywords: r.keywords,
    matchMode: r.matchMode,
    publicReplies: r.publicReplies,
    dmMessage: r.dmMessage,
    dmButtonTitle: r.dmButtonTitle,
    dmButtonUrl: r.dmButtonUrl,
    oncePerUser: r.oncePerUser,
    followGateEnabled: r.followGateEnabled,
    isActive: r.isActive,
  };
}
function isConnected(account: Awaited<ReturnType<typeof getActiveAccount>>) {
  return (
    !!account?.accessTokenEnc && (!account.tokenExpiresAt || account.tokenExpiresAt.getTime() > Date.now())
  );
}
async function activeAccount(required = true) {
  const account = await getActiveAccount();
  if (!account || (required && !isConnected(account)))
    throw new AppError("CONFLICT", "Connect Instagram in AutoDM first");
  return account;
}

export async function studioStatus() {
  const [account, processing, summary] = await Promise.all([
    getActiveAccount(),
    getSetting("processing.enabled"),
    getDashboardStats(),
  ]);
  return {
    ok: true,
    account: account
      ? {
          externalId: account.igUserId,
          username: account.username,
          connected: isConnected(account),
          tokenExpiresAt: account.tokenExpiresAt,
        }
      : null,
    processingEnabled: processing ?? true,
    summary,
    followGateAvailable: false,
    followGateReason:
      "Meta Advanced Access for instagram_manage_messages is not approved for this integration.",
  };
}
export async function studioCampaigns(offset = 0) {
  const account = await getActiveAccount();
  if (!account) return { campaigns: [], hasMore: false };
  const rows = await db
    .select()
    .from(campaigns)
    .where(eq(campaigns.accountId, account.id))
    .orderBy(desc(campaigns.createdAt))
    .limit(101)
    .offset(offset);
  return { campaigns: rows.slice(0, 100).map(campaignView), hasMore: rows.length > 100 };
}
export async function studioCampaignDetail(id: string) {
  const account = await activeAccount(false);
  const [c] = await db
    .select()
    .from(campaigns)
    .where(and(eq(campaigns.id, id), eq(campaigns.accountId, account.id)))
    .limit(1);
  if (!c) throw new AppError("NOT_FOUND", "Campaign not found for the connected account");
  const rs = await db.select().from(rules).where(eq(rules.campaignId, id)).limit(101);
  return { campaign: campaignView(c), rules: rs.slice(0, 100).map(ruleView), hasMoreRules: rs.length > 100 };
}
export async function studioCreateDraft(draft: StudioDraft) {
  const account = await activeAccount();
  if (account.igUserId !== draft.accountExternalId)
    throw new AppError("CONFLICT", "Studio Instagram account does not match AutoDM's connected account");
  const data = studioRuleData(draft.rule);
  const ids = studioDraftIds(account.id, draft.mediaId);
  return db.transaction(async (tx) => {
    const [c] = await tx
      .insert(campaigns)
      .values({
        id: ids.campaignId,
        accountId: account.id,
        name: draft.name,
        mediaId: draft.mediaId,
        mediaIds: [draft.mediaId],
        isActive: false,
        description: "Created from Not Just Tej Studio. Review and activate explicitly.",
      })
      .onConflictDoNothing({ target: campaigns.id })
      .returning();
    if (!c) {
      const [existing] = await tx
        .select()
        .from(campaigns)
        .where(and(eq(campaigns.id, ids.campaignId), eq(campaigns.accountId, account.id)))
        .limit(1);
      if (!existing || !(existing.mediaIds ?? [existing.mediaId]).includes(draft.mediaId))
        throw new AppError("CONFLICT", "The linked campaign was changed; review it in AutoDM");
      return { campaign: campaignView(existing), reused: true };
    }
    await tx.insert(rules).values({ ...data, id: ids.ruleId, campaignId: c.id });
    return { campaign: campaignView(c), reused: false };
  });
}
export async function studioEditDraft(id: string, input: StudioEdit) {
  const account = await activeAccount(false);
  const data = studioRuleData(input.rule);
  return db.transaction(async (tx) => {
    const [c] = await tx
      .select()
      .from(campaigns)
      .where(and(eq(campaigns.id, id), eq(campaigns.accountId, account.id)))
      .for("update");
    if (!c) throw new AppError("NOT_FOUND", "Campaign not found");
    if (c.isActive) throw new AppError("CONFLICT", "Pause the campaign before editing its rule");
    const [r] = await tx
      .select()
      .from(rules)
      .where(and(eq(rules.id, input.ruleId), eq(rules.campaignId, id)))
      .for("update");
    if (!r) throw new AppError("NOT_FOUND", "Rule not found");
    if (r.followGateEnabled || r.matchMode === "any")
      throw new AppError("CONFLICT", "Edit this specialised rule directly in AutoDM");
    const [edited] = await tx
      .update(rules)
      .set({ ...data, isActive: r.isActive, priority: r.priority, updatedAt: new Date() })
      .where(eq(rules.id, r.id))
      .returning();
    const [changed] = await tx
      .update(campaigns)
      .set({ name: input.name, updatedAt: new Date() })
      .where(eq(campaigns.id, id))
      .returning();
    return { campaign: campaignView(changed!), rule: ruleView(edited!) };
  });
}
export async function studioSetCampaignActive(id: string, active: boolean) {
  const account = await activeAccount(active);
  return db.transaction(async (tx) => {
    const [c] = await tx
      .select()
      .from(campaigns)
      .where(and(eq(campaigns.id, id), eq(campaigns.accountId, account.id)))
      .for("update");
    if (!c) throw new AppError("NOT_FOUND", "Campaign not found");
    if (active) {
      const rs = await tx
        .select()
        .from(rules)
        .where(and(eq(rules.campaignId, id), eq(rules.isActive, true)));
      if (!rs.length) throw new AppError("CONFLICT", "Add an active rule before activating");
      if (rs.some((r) => r.followGateEnabled || r.matchMode === "any"))
        throw new AppError("CONFLICT", "Activate this specialised campaign directly in AutoDM");
      if (!(c.mediaIds?.length || c.mediaId))
        throw new AppError("CONFLICT", "All-post campaigns must be activated directly in AutoDM");
    }
    const [changed] = await tx
      .update(campaigns)
      .set({ isActive: active, updatedAt: new Date() })
      .where(eq(campaigns.id, id))
      .returning();
    return { campaign: campaignView(changed!) };
  });
}
