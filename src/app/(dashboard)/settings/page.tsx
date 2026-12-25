import { daysUntil } from "@/lib/format";
import { Suspense } from "react";
import type { Metadata } from "next";
import { Info, KeyRound, Settings2, Workflow } from "lucide-react";
import { TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageHeader } from "@/components/page-header";
import { UrlTabs } from "@/components/url-tabs";
import { FlashToast, type Flash } from "@/components/flash-toast";
import { InstagramIcon } from "@/components/icons";
import { appUrl } from "@/env";
import { requireUser } from "@/server/auth/guard";
import { loadSettingsPageData, resolveSettingsTab, SETTINGS_TABS } from "@/server/dashboard-data";
import { oauthRedirectUri } from "@/server/instagram/oauth";
import { AccountTab } from "./account-tab";
import { InstagramTab } from "./instagram-tab";
import { WebhookDiagnosticsPanel } from "./webhook-diagnostics-panel";
import { ProcessingTab } from "./processing-tab";
import { RetentionCard } from "./retention-card";
import { TimeZoneCard } from "./timezone-card";
import { N8nTab } from "./n8n-tab";
import { AboutTab, AboutTabSkeleton, AboutUpdateMarker } from "./about-tab";

export const metadata: Metadata = { title: "Settings" };

const OAUTH_ERRORS: Record<string, string> = {
  missing_app_credentials: "Add your Meta App ID and App Secret first.",
  missing_configuration: "Add your Facebook Login for Business configuration ID first.",
  multiple_accounts:
    "This AutoDM setup connects one Instagram account. Share exactly one account in the Meta configuration, then reconnect.",
  access_denied: "Instagram authorization was cancelled.",
  invalid_state: "The connection request expired or was tampered with. Please try again.",
  missing_code: "Instagram didn't return an authorization code. Please try again.",
  missing_permissions: "Some permissions were not granted. Allow all requested permissions and try again.",
  token_exchange_failed: "Couldn't exchange the authorization code. Check the App Secret and redirect URI.",
  profile_fetch_failed: "Connected, but couldn't read the account profile. Please try again.",
};

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; connected?: string; error?: string; warning?: string }>;
}) {
  const [user, sp] = await Promise.all([requireUser(), searchParams]);
  const tab = resolveSettingsTab(sp.tab);
  const instagram = tab === "instagram";
  // Hidden Radix panels are still evaluated on the server if passed as children.
  // Render only the selected panel, so Account never waits on unrelated services.
  const { settings, account, meta, apiKeys, anyDelivery } = await loadSettingsPageData(
    tab,
    sp.connected === "1",
  );

  const flashes: Flash[] = [];
  if (sp.connected === "1")
    flashes.push({
      type: "success",
      message: "Instagram connected",
      description: account ? `Signed in as @${account.username}` : undefined,
    });
  if (sp.warning === "subscribe_failed")
    flashes.push({
      type: "warning",
      message: "Couldn't subscribe to comment webhooks",
      description:
        "Check the webhook settings in your Meta app, then use “Re-subscribe webhooks” under Webhook diagnostics.",
    });
  if (sp.error)
    flashes.push({
      type: "error",
      message: "Instagram connection failed",
      description: OAUTH_ERRORS[sp.error] ?? "Please try again.",
    });

  const base = appUrl();

  return (
    <div className="grid grid-cols-1 gap-6">
      <FlashToast flashes={flashes} clearParams={["connected", "error", "warning"]} />
      <PageHeader title="Settings" description="Account, Instagram connection and automation behaviour." />
      <UrlTabs defaultValue="account" values={SETTINGS_TABS} className="gap-6">
        <div className="overflow-x-auto">
          <TabsList className="w-max min-w-full sm:min-w-0">
            <TabsTrigger value="account">
              <KeyRound className="hidden sm:block" aria-hidden /> Account
            </TabsTrigger>
            <TabsTrigger value="instagram">
              <InstagramIcon className="hidden size-4 sm:block" /> Instagram
            </TabsTrigger>
            <TabsTrigger value="processing">
              <Settings2 className="hidden sm:block" aria-hidden /> Processing
            </TabsTrigger>
            <TabsTrigger value="n8n">
              <Workflow className="hidden sm:block" aria-hidden /> n8n
            </TabsTrigger>
            <TabsTrigger value="about">
              <Info className="hidden sm:block" aria-hidden /> About
              {tab === "about" ? (
                <Suspense fallback={null}>
                  <AboutUpdateMarker />
                </Suspense>
              ) : null}
            </TabsTrigger>
          </TabsList>
        </div>
        {tab === "account" ? (
          <TabsContent value="account">
            <AccountTab
              username={user.username}
              operatorName={settings["general.operatorName"] ?? ""}
              contactEmail={settings["general.contactEmail"] ?? ""}
            />
          </TabsContent>
        ) : null}
        {instagram && meta ? (
          <TabsContent value="instagram">
            <InstagramTab
              appId={meta.appId ?? ""}
              configId={meta.configId ?? ""}
              appSecretConfigured={meta.appSecretConfigured}
              account={
                account
                  ? {
                      username: account.username,
                      name: account.name,
                      profilePictureUrl: account.profilePictureUrl,
                      tokenExpiresAt: account.tokenExpiresAt,
                      tokenDaysLeft: account.tokenExpiresAt ? daysUntil(account.tokenExpiresAt) : null,
                      tokenType: account.tokenType,
                    }
                  : null
              }
              webhookUrl={`${base}/api/webhooks/instagram`}
              redirectUri={oauthRedirectUri()}
              receivedEvents={anyDelivery}
              mode={settings["processing.mode"] ?? "webhook"}
              metaReview={{
                privacyPolicy: `${base}/privacy`,
                termsOfService: `${base}/terms`,
                dataDeletionInstructions: `${base}/data-deletion`,
                deauthorizeCallback: `${base}/api/instagram/deauthorize`,
                dataDeletionCallback: `${base}/api/instagram/data-deletion`,
              }}
              contactConfigured={!!settings["general.operatorName"] && !!settings["general.contactEmail"]}
            />
            <Suspense
              fallback={<p className="text-muted-foreground text-sm">Loading webhook diagnostics…</p>}
            >
              <WebhookDiagnosticsPanel
                accountConnected={!!account}
                webhookUrl={`${base}/api/webhooks/instagram`}
                mode={settings["processing.mode"] ?? "webhook"}
                subscription={meta.subscription}
              />
            </Suspense>
          </TabsContent>
        ) : null}
        {tab === "processing" ? (
          <TabsContent value="processing">
            <div className="grid gap-6">
              <ProcessingTab
                mode={settings["processing.mode"] ?? "webhook"}
                enabled={settings["processing.enabled"] ?? true}
              />
              <RetentionCard retentionDays={settings["processing.retentionDays"] ?? 365} />
              <TimeZoneCard timeZone={settings["general.timezone"] ?? "UTC"} />
            </div>
          </TabsContent>
        ) : null}
        {tab === "n8n" ? (
          <TabsContent value="n8n">
            <N8nTab keys={apiKeys} appUrl={base} mode={settings["processing.mode"] ?? "webhook"} />
          </TabsContent>
        ) : null}
        {tab === "about" ? (
          <TabsContent value="about">
            <Suspense fallback={<AboutTabSkeleton />}>
              <AboutTab timeZone={settings["general.timezone"] ?? "UTC"} />
            </Suspense>
          </TabsContent>
        ) : null}
      </UrlTabs>
    </div>
  );
}
