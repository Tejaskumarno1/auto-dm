import "server-only";
import { cache } from "react";
import { DEFAULT_TIME_ZONE } from "@/lib/timezone";
import { listApiKeys } from "@/server/api-keys";
import { hasAnyDelivery } from "@/server/repos/deliveries";
import { getActiveAccount } from "@/server/instagram/account";
import { getCampaign } from "@/server/repos/campaigns";
import { getSettings, getSetting } from "@/server/settings";

/**
 * Only use these in authenticated dashboard Server Components. React cache shares a
 * promise within the current render/request, never between users or future requests.
 * Keep the webhook, cron and mutation paths on the uncached repositories.
 */
export const getDashboardAccount = cache(getActiveAccount);
export const getDashboardCampaign = cache(getCampaign);
export const getDashboardSettings = cache(() =>
  getSettings([
    "processing.enabled",
    "webhook.subscription",
    "processing.mode",
    "processing.retentionDays",
    "general.timezone",
    "general.operatorName",
    "general.contactEmail",
  ]),
);

export const getDashboardTimeZone = async () =>
  (await getDashboardSettings())["general.timezone"] ?? DEFAULT_TIME_ZONE;

/** Fetch Meta-specific settings only for the setup checklist or Instagram tab. */
export const getDashboardMetaSettings = cache(async () => {
  const s = await getSettings(["meta.appId", "meta.configId", "meta.appSecret"]);
  return {
    appId: s["meta.appId"],
    configId: s["meta.configId"],
    appSecretConfigured: s["meta.appSecret"] !== undefined,
  };
});

export const SETTINGS_TABS = ["account", "instagram", "processing", "n8n", "studio", "about"] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number];

/** Normalise invalid and duplicate URL parameters to the account tab. */
export function resolveSettingsTab(value: unknown): SettingsTab {
  return SETTINGS_TABS.find((tab) => tab === value) ?? "account";
}

/** Load data only for the selected settings tab; caller must have authenticated. */
export async function loadSettingsPageData(tab: SettingsTab, connectedFlash: boolean) {
  const instagram = tab === "instagram";
  const [settings, account, meta, apiKeys, anyDelivery, studioKeyConfigured] = await Promise.all([
    getDashboardSettings(),
    instagram || connectedFlash ? getDashboardAccount() : null,
    instagram ? getDashboardMetaSettings() : null,
    tab === "n8n" ? listApiKeys() : [],
    instagram ? hasAnyDelivery() : false,
    tab === "studio" ? getSetting("studio.apiKeyHash").then(Boolean) : false,
  ]);
  return {
    settings,
    account,
    meta: meta ? { ...meta, subscription: settings["webhook.subscription"] ?? null } : null,
    apiKeys,
    anyDelivery,
    studioKeyConfigured,
  };
}
