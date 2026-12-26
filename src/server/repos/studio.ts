import "server-only";
import { and, asc, desc, eq, gte, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { campaigns, deliveries, rules, type Campaign, type Rule } from "@/server/db/schema";
import { getActiveAccount, listMediaForAccount, type MediaItem } from "@/server/instagram/account";
import { getSetting, getTimeZone } from "@/server/settings";
import { addDaysYmd, ymdInZone, zonedMidnight } from "@/lib/timezone";
import { AppError } from "@/server/errors";
import {
  studioDraftIds,
  studioRuleData,
  safeStudioMediaUrl,
  studioMediaTitle,
  type StudioDraft,
  type StudioEdit,
  type StudioRule,
} from "@/server/studio-api";

function campaignView(c: Campaign) {
  return {
    id: c.id,
    name: c.name,
    description: c.description,
    mediaIds: c.mediaIds?.length ? c.mediaIds : c.mediaId ? [c.mediaId] : [],
    isActive: c.isActive,
    thumbnailUrl: safeStudioMediaUrl(c.mediaThumbnailUrl, "thumbnail"),
    permalink: safeStudioMediaUrl(c.mediaPermalink, "permalink"),
    caption: c.mediaCaption,
    createdAt: c.createdAt,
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
    priority: r.priority,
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
  const [account, processing] = await Promise.all([getActiveAccount(), getSetting("processing.enabled")]);
  const summary = await studioSummary(account?.igUserId);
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
// Exported for a query-generation regression; no database is needed to call .toSQL().
export function studioCampaignListQuery(accountId: string, offset: number) {
  return db
    .select({
      campaign: campaigns,
      ruleCount: sql<number>`(select count(*)::int from "rules" as studio_rule where studio_rule."campaign_id" = "campaigns"."id")`,
    })
    .from(campaigns)
    .where(eq(campaigns.accountId, accountId))
    .orderBy(desc(campaigns.createdAt))
    .limit(101)
    .offset(offset);
}
export async function studioCampaigns(offset = 0) {
  const account = await getActiveAccount();
  if (!account) return { campaigns: [], hasMore: false };
  const rows = await studioCampaignListQuery(account.id, offset);
  return {
    campaigns: rows
      .slice(0, 100)
      .map(({ campaign, ruleCount }) => ({ ...campaignView(campaign), ruleCount })),
    hasMore: rows.length > 100,
  };
}
export async function studioCampaignDetail(id: string) {
  const account = await activeAccount(false);
  const [c] = await db
    .select()
    .from(campaigns)
    .where(and(eq(campaigns.id, id), eq(campaigns.accountId, account.id)))
    .limit(1);
  if (!c) throw new AppError("NOT_FOUND", "Campaign not found for the connected account");
  const rs = await db
    .select()
    .from(rules)
    .where(eq(rules.campaignId, id))
    .orderBy(desc(rules.priority), asc(rules.id))
    .limit(101);
  return { campaign: campaignView(c), rules: rs.slice(0, 100).map(ruleView), hasMoreRules: rs.length > 100 };
}
export async function studioCreateDraft(draft: StudioDraft) {
  const account = await activeAccount();
  if (account.igUserId !== draft.accountExternalId)
    throw new AppError("CONFLICT", "Studio Instagram account does not match AutoDM's connected account");
  const data = draft.rule ? studioRuleData(draft.rule) : null;
  let chosen: MediaItem | undefined;
  if (draft.mediaCursor !== undefined) {
    const page = await listMediaForAccount(account, { limit: 24, after: draft.mediaCursor });
    chosen = page.items.find((item) => item.id === draft.mediaId);
    if (!chosen || (await getActiveAccount())?.id !== account.id)
      throw new AppError("CONFLICT", "Select this media again from the connected Instagram account");
  }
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
        mediaThumbnailUrl: safeStudioMediaUrl(chosen?.thumbnailUrl, "thumbnail"),
        mediaPermalink: safeStudioMediaUrl(chosen?.permalink, "permalink"),
        mediaCaption: chosen?.caption?.slice(0, 2200) ?? null,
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
    if (data) await tx.insert(rules).values({ ...data, id: ids.ruleId, campaignId: c.id });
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
    if (r.followGateEnabled) throw new AppError("CONFLICT", "Edit this specialised rule directly in AutoDM");
    const [edited] = await tx
      .update(rules)
      .set({
        ...data,
        priority: input.rule.priority ?? r.priority,
        isActive: input.rule.isActive ?? r.isActive,
        updatedAt: new Date(),
      })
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
      if (rs.some((r) => r.followGateEnabled))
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

export async function studioMedia(cursor: string | null) {
  const account = await activeAccount();
  const page = await listMediaForAccount(account, { limit: 24, after: cursor });
  if ((await getActiveAccount())?.id !== account.id)
    throw new AppError("CONFLICT", "Instagram account changed. Reload media.");
  return {
    items: page.items
      .filter((m) => /^\d{1,64}$/.test(m.id))
      .map((m) => ({
        id: m.id,
        title: studioMediaTitle(m.caption, m.mediaType),
        caption: m.caption?.slice(0, 2200) ?? null,
        mediaType: m.mediaType,
        mediaProductType: m.mediaProductType,
        thumbnailUrl: safeStudioMediaUrl(m.thumbnailUrl, "thumbnail"),
        permalink: safeStudioMediaUrl(m.permalink, "permalink"),
        timestamp: m.timestamp,
      })),
    nextCursor: page.nextCursor && page.nextCursor.length <= 2048 ? page.nextCursor : null,
  };
}
export async function studioAddRule(id: string, input: StudioRule) {
  const account = await activeAccount(false),
    data = studioRuleData(input);
  return db.transaction(async (tx) => {
    const [c] = await tx
      .select()
      .from(campaigns)
      .where(and(eq(campaigns.id, id), eq(campaigns.accountId, account.id)))
      .for("update");
    if (!c) throw new AppError("NOT_FOUND", "Campaign not found");
    if (c.isActive) throw new AppError("CONFLICT", "Pause the campaign before adding rules");
    const existing = await tx.select({ id: rules.id }).from(rules).where(eq(rules.campaignId, id)).limit(100);
    if (existing.length >= 100) throw new AppError("CONFLICT", "Campaign already has 100 rules");
    const [r] = await tx
      .insert(rules)
      .values({ ...data, campaignId: id })
      .returning();
    return { campaign: campaignView(c), rule: ruleView(r!) };
  });
}
export async function studioRename(id: string, name: string) {
  const account = await activeAccount(false);
  const [c] = await db
    .update(campaigns)
    .set({ name, updatedAt: new Date() })
    .where(and(eq(campaigns.id, id), eq(campaigns.accountId, account.id), eq(campaigns.isActive, false)))
    .returning();
  if (!c) throw new AppError("CONFLICT", "Campaign not found or active. Pause before renaming.");
  return { campaign: campaignView(c) };
}

const d = deliveries;
const ag = {
  comments: sql<number>`count(${d.id})::int`,
  matched: sql<number>`count(${d.id}) filter(where ${d.ruleId} is not null or ${d.matchedKeyword} is not null)::int`,
  dmsSent: sql<number>`count(${d.id}) filter(where ${d.dmStatus} = 'sent')::int`,
  repliesSent: sql<number>`count(${d.id}) filter(where ${d.publicReplyStatus} = 'sent')::int`,
  delivered: sql<number>`count(${d.id}) filter(where ${d.status} = 'sent')::int`,
  partial: sql<number>`count(${d.id}) filter(where ${d.status} = 'partial')::int`,
  failed: sql<number>`count(${d.id}) filter(where ${d.status} = 'failed')::int`,
  skipped: sql<number>`count(${d.id}) filter(where ${d.status} = 'skipped')::int`,
};
const emptyKpis = {
  comments: 0,
  matched: 0,
  dmsSent: 0,
  repliesSent: 0,
  delivered: 0,
  partial: 0,
  failed: 0,
  skipped: 0,
};
async function studioSummary(igUserId?: string) {
  if (!igUserId)
    return { commentsToday: 0, comments7d: 0, dmsSent7d: 0, replies7d: 0, failed7d: 0, skipped7d: 0 };
  const now = new Date(),
    zone = await getTimeZone(),
    day = zonedMidnight(ymdInZone(now, zone), zone),
    week = new Date(now.getTime() - 7 * 86400000);
  const [row] = await db
    .select({
      ...ag,
      commentsToday: sql<number>`count(${d.id}) filter(where ${d.createdAt} >= ${day.toISOString()})::int`,
    })
    .from(d)
    .where(and(eq(d.igUserId, igUserId), gte(d.createdAt, week)));
  return {
    commentsToday: row?.commentsToday ?? 0,
    comments7d: row?.comments ?? 0,
    dmsSent7d: row?.dmsSent ?? 0,
    replies7d: row?.repliesSent ?? 0,
    failed7d: (row?.failed ?? 0) + (row?.partial ?? 0),
    skipped7d: row?.skipped ?? 0,
  };
}
export async function studioAnalytics(days: 7 | 30) {
  const account = await getActiveAccount(),
    zone = await getTimeZone(),
    today = ymdInZone(new Date(), zone),
    first = addDaysYmd(today, 1 - days),
    from = zonedMidnight(first, zone);
  if (!account) return { days, kpis: emptyKpis, series: [], campaigns: [] };
  const where = and(eq(d.igUserId, account.igUserId), gte(d.createdAt, from));
  const day = sql<string>`to_char(${d.createdAt} at time zone ${zone}, 'YYYY-MM-DD')`;
  const [kpis, raw, rows] = await Promise.all([
    db.select(ag).from(d).where(where),
    db
      .select({ day, comments: ag.comments, matched: ag.matched, dmsSent: ag.dmsSent })
      .from(d)
      .where(where)
      .groupBy(sql`1`),
    db
      .select({
        id: campaigns.id,
        name: campaigns.name,
        comments: ag.comments,
        matched: ag.matched,
        dmsSent: ag.dmsSent,
      })
      .from(campaigns)
      .leftJoin(d, and(eq(d.campaignId, campaigns.id), where))
      .where(eq(campaigns.accountId, account.id))
      .groupBy(campaigns.id, campaigns.name)
      .orderBy(desc(ag.comments))
      .limit(100),
  ]);
  const byDay = new Map(raw.map((x) => [x.day, x]));
  const series = Array.from({ length: days }, (_, i) => {
    const day = addDaysYmd(first, i);
    return byDay.get(day) ?? { day, comments: 0, matched: 0, dmsSent: 0 };
  });
  return { days, kpis: kpis[0] ?? emptyKpis, series, campaigns: rows };
}
export type StudioActivityStatus = "sent" | "skipped" | "failed" | "partial" | "received" | "processing";
export async function studioActivity(offset: number, status?: StudioActivityStatus) {
  const account = await getActiveAccount();
  if (!account) return { items: [], hasMore: false };
  const rows = await db
    .select({
      id: d.id,
      mediaId: d.mediaId,
      campaignId: d.campaignId,
      campaignName: campaigns.name,
      ruleName: rules.name,
      matchedKeyword: d.matchedKeyword,
      status: d.status,
      skipReason: d.skipReason,
      publicReplyStatus: d.publicReplyStatus,
      dmStatus: d.dmStatus,
      errorCode: d.errorCode,
      source: d.source,
      createdAt: d.createdAt,
      durationMs: d.durationMs,
    })
    .from(d)
    .leftJoin(campaigns, and(eq(campaigns.id, d.campaignId), eq(campaigns.accountId, account.id)))
    .leftJoin(rules, and(eq(rules.id, d.ruleId), eq(rules.campaignId, campaigns.id)))
    .where(and(eq(d.igUserId, account.igUserId), status ? eq(d.status, status) : undefined))
    .orderBy(desc(d.createdAt), desc(d.id))
    .limit(51)
    .offset(offset);
  return { items: rows.slice(0, 50), hasMore: rows.length > 50 };
}
