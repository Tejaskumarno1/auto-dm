import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getSettings: vi.fn(),
  getSetting: vi.fn(),
  getActiveAccount: vi.fn(),
  getCampaign: vi.fn(),
  listApiKeys: vi.fn(),
  hasAnyDelivery: vi.fn(),
}));
vi.mock("@/server/settings", () => ({ getSettings: mocks.getSettings, getSetting: mocks.getSetting }));
vi.mock("@/server/instagram/account", () => ({ getActiveAccount: mocks.getActiveAccount }));
vi.mock("@/server/repos/campaigns", () => ({ getCampaign: mocks.getCampaign }));
vi.mock("@/server/api-keys", () => ({ listApiKeys: mocks.listApiKeys }));
vi.mock("@/server/repos/deliveries", () => ({ hasAnyDelivery: mocks.hasAnyDelivery }));

import { getDashboardMetaSettings, loadSettingsPageData, resolveSettingsTab } from "./dashboard-data";

beforeEach(() => {
  vi.resetAllMocks();
  mocks.getSettings.mockImplementation(async (keys: string[]) =>
    Object.fromEntries(
      keys.map((key) => [key, key === "meta.appSecret" ? "sensitive-test-secret" : undefined]),
    ),
  );
  mocks.getActiveAccount.mockResolvedValue({ id: "account-test" });
  mocks.listApiKeys.mockResolvedValue([{ id: "key-test" }]);
  mocks.hasAnyDelivery.mockResolvedValue(true);
});

describe("selective dashboard settings reads", () => {
  it.each(["account", "processing", "about"] as const)("does not load hidden %s tab data", async (tab) => {
    const data = await loadSettingsPageData(tab, false);
    expect(mocks.getSettings).toHaveBeenCalledTimes(1);
    expect(mocks.getSettings.mock.calls[0]?.[0]).not.toContain("meta.appSecret");
    expect(mocks.getActiveAccount).not.toHaveBeenCalled();
    expect(mocks.listApiKeys).not.toHaveBeenCalled();
    expect(mocks.hasAnyDelivery).not.toHaveBeenCalled();
    expect(data.meta).toBeNull();
  });

  it("loads Instagram data but not n8n keys when Instagram is opened", async () => {
    const data = await loadSettingsPageData("instagram", false);
    expect(mocks.getSettings).toHaveBeenCalledTimes(2);
    expect(
      mocks.getSettings.mock.calls.filter(([keys]) => keys.includes("webhook.subscription")),
    ).toHaveLength(1);
    expect(mocks.getActiveAccount).toHaveBeenCalledTimes(1);
    expect(mocks.hasAnyDelivery).toHaveBeenCalledTimes(1);
    expect(mocks.listApiKeys).not.toHaveBeenCalled();
    expect(data.anyDelivery).toBe(true);
    expect(data.meta?.appSecretConfigured).toBe(true);
    expect(JSON.stringify(data.meta)).not.toContain("sensitive-test-secret");
  });

  it("Studio only reads its own encrypted key configured flag", async () => {
    mocks.getSetting.mockResolvedValue("secret-digest");
    const data = await loadSettingsPageData("studio", false);
    expect(data.studioKeyConfigured).toBe(true);
    expect(mocks.getSetting).toHaveBeenCalledWith("studio.apiKeyHash");
    expect(mocks.listApiKeys).not.toHaveBeenCalled();
    expect(JSON.stringify(data)).not.toContain("secret-digest");
  });

  it("loads just the API keys for n8n beyond shared settings", async () => {
    const data = await loadSettingsPageData("n8n", false);
    expect(mocks.getSettings).toHaveBeenCalledTimes(1);
    expect(mocks.listApiKeys).toHaveBeenCalledTimes(1);
    expect(mocks.getActiveAccount).not.toHaveBeenCalled();
    expect(mocks.hasAnyDelivery).not.toHaveBeenCalled();
    expect(data.apiKeys).toEqual([{ id: "key-test" }]);
  });

  it("loads the account on a connected flash even outside Instagram", async () => {
    const data = await loadSettingsPageData("account", true);
    expect(mocks.getActiveAccount).toHaveBeenCalledTimes(1);
    expect(data.account).toEqual({ id: "account-test" });
    expect(mocks.hasAnyDelivery).not.toHaveBeenCalled();
  });

  it("returns only a configured flag for Meta app secret", async () => {
    const meta = await getDashboardMetaSettings();
    expect(meta.appSecretConfigured).toBe(true);
    expect(JSON.stringify(meta)).not.toContain("sensitive-test-secret");
  });

  it.each([undefined, "", "unknown", ["instagram", "about"]])("falls back for invalid tab %j", (input) => {
    expect(resolveSettingsTab(input)).toBe("account");
  });

  it("preserves a valid tab", () => {
    expect(resolveSettingsTab("instagram")).toBe("instagram");
  });
});
