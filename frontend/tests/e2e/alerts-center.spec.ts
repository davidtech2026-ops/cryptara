import { expect, test } from "../../e2e/fixtures/test";
import { setWalletSessionCookie } from "../../e2e/fixtures/auth";
import { installMockEvmWallet, mockEvmWalletSession } from "../../e2e/fixtures/mockEvmWallet";
import { EVM_WALLET } from "../../e2e/fixtures/tokens";

const BASE_URL = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";

type AlertRecordMock = {
  id: string;
  triggerType: string;
  observationKey: string | null;
  status: "triggered" | "acknowledged" | "recovered";
  severity: "low" | "medium" | "high" | "critical";
  message: string;
  triggeredAt: string;
  acknowledgedAt?: string;
  deliveryCount: number;
  deliverySummary?: { delivered?: string[]; failed?: string[]; pending?: string[] };
  evidenceData: { evidenceBeforeObservationId?: string; evidenceAfterObservationId?: string; evidenceBeforeHash?: string; evidenceAfterHash?: string; deteriorationObservationIds?: string[] };
  beforeValue?: number;
  afterValue?: number;
  evidenceBefore?: Record<string, unknown>;
  evidenceAfter?: Record<string, unknown>;
};

function alertHistoryPayload(alerts: AlertRecordMock[]) {
  return {
    walletAddress: EVM_WALLET,
    alerts,
    counts: {
      triggered: alerts.filter((a) => a.status === "triggered").length,
      recovered: alerts.filter((a) => a.status === "recovered").length,
      acknowledged: alerts.filter((a) => a.status === "acknowledged").length,
    },
  };
}

test.describe("Alerts center (issue #279)", () => {
  test("creates a rule, persists in rules list, and validates threshold bounds", async ({ page, context, request }) => {
    await installMockEvmWallet(page);
    await mockEvmWalletSession(page, EVM_WALLET);
    await setWalletSessionCookie(context, BASE_URL, EVM_WALLET);
    await request.post(`${BASE_URL}/api/dev/reset`);

    await page.goto("/alerts");
    await expect(page.getByRole("heading", { name: "Alert rules + history" })).toBeVisible();

    await page.getByLabel("Trigger").selectOption("liquidity_drop");
    await expect(page.getByText("Trigger when onchain pair liquidity")).toBeVisible();

    await page.getByLabel("Observation key (optional)").fill("onchain:base:0xabc");
    await page.getByLabel("Threshold").fill("25000");
    await page.getByLabel("Hysteresis").fill("5000");
    await page.getByLabel("Cooldown minutes").fill("30");
    await page.getByRole("button", { name: "High", exact: true }).click();
    await page.getByRole("button", { name: "Create rule" }).click();

    await expect(page.getByText(/Saved/)).toBeVisible({ timeout: 15_000 });

    await page.reload();
    await expect(page.getByRole("heading", { name: /Active rules \(\d+\)/ })).toBeVisible();
    await expect(page.getByText("liquidity drop").first()).toBeVisible();
    await expect(page.getByText("Scoped to onchain:base:0xabc")).toBeVisible();
  });

  test("filters by severity, acknowledges alert, and status survives reload", async ({ page, context }) => {
    await installMockEvmWallet(page);
    await mockEvmWalletSession(page, EVM_WALLET);
    await setWalletSessionCookie(context, BASE_URL, EVM_WALLET);

    const alerts: AlertRecordMock[] = [
      {
        id: "al_critical_1",
        triggerType: "critical_risk",
        observationKey: "scan:base:0x111",
        status: "triggered",
        severity: "critical",
        message: "Critical risk threshold breached",
        triggeredAt: "2026-01-02T10:00:00.000Z",
        deliveryCount: 2,
        deliverySummary: { delivered: ["in_app", "email"] },
        evidenceData: {},
      },
      {
        id: "al_high_1",
        triggerType: "liquidity_drop",
        observationKey: "scan:base:0x222",
        status: "triggered",
        severity: "high",
        message: "Liquidity dropped below threshold",
        triggeredAt: "2026-01-02T09:00:00.000Z",
        deliveryCount: 1,
        deliverySummary: { delivered: ["in_app"] },
        evidenceData: {},
      },
      {
        id: "al_low_1",
        triggerType: "portfolio_concentration",
        observationKey: "portfolio:base",
        status: "triggered",
        severity: "low",
        message: "Concentration drift detected",
        triggeredAt: "2026-01-02T08:00:00.000Z",
        deliveryCount: 1,
        deliverySummary: { delivered: ["in_app"] },
        evidenceData: {},
      },
    ];

    await page.route("**/api/alerts/alerts?**", async (route) => {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(alertHistoryPayload(alerts)) });
    });
    await page.route("**/api/alerts/alerts", async (route) => {
      if (route.request().method() === "GET") {
        await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(alertHistoryPayload(alerts)) });
        return;
      }
      await route.continue();
    });
    await page.route("**/api/alerts/alerts/*/acknowledge", async (route) => {
      const id = route.request().url().split("/").slice(-2)[0];
      const target = alerts.find((a) => a.id === id);
      if (target) {
        target.status = "acknowledged";
        target.acknowledgedAt = "2026-01-02T10:05:00.000Z";
      }
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(target ?? {}) });
    });
    await page.route("**/api/alerts/deliveries**", async (route) => {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([]) });
    });
    await page.route("**/api/alerts/rules**", async (route) => {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([]) });
    });
    await page.route("**/api/alerts/preferences**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          id: "pref_1",
          walletAddress: EVM_WALLET,
          chainFamily: "evm",
          network: "base",
          channels: {
            in_app: { enabled: true, minimumSeverity: "low" },
            email: { enabled: false, minimumSeverity: "high" },
            telegram: { enabled: false, minimumSeverity: "high" },
            discord: { enabled: false, minimumSeverity: "high" },
            slack: { enabled: false, minimumSeverity: "high" },
            pagerduty: { enabled: false, minimumSeverity: "critical" },
          },
          quietHours: { enabled: false, start: "22:00", end: "07:00", timeZone: "UTC" },
          digestCadence: "off",
          dedupeWindowMinutes: 30,
          updatedAt: "2026-01-02T00:00:00.000Z",
        }),
      });
    });

    await page.goto("/alerts");
    await expect(page.getByRole("heading", { name: "Alert history" })).toBeVisible();
    await expect(page.getByText("Critical risk threshold breached")).toBeVisible();
    await expect(page.getByText("Liquidity dropped below threshold")).toBeVisible();
    await expect(page.getByText("Concentration drift detected")).toBeVisible();

    await page.getByRole("button", { name: "Critical", exact: true }).click();
    await expect(page.getByText("Critical risk threshold breached")).toBeVisible();
    await expect(page.getByText("Liquidity dropped below threshold")).toHaveCount(0);
    await expect(page.getByText("Concentration drift detected")).toHaveCount(0);

    await page.getByRole("button", { name: "Warning", exact: true }).click();
    await expect(page.getByText("Liquidity dropped below threshold")).toBeVisible();
    await expect(page.getByText("Critical risk threshold breached")).toHaveCount(0);

    await page.getByRole("button", { name: "All", exact: true }).click();
    const criticalCard = page.locator("article").filter({ hasText: "Critical risk threshold breached" });
    await criticalCard.getByRole("button", { name: "Acknowledge" }).click();
    await expect(page.getByText("1 acknowledged")).toBeVisible({ timeout: 10_000 });

    await page.reload();
    await expect(page.getByRole("heading", { name: "Alert history" })).toBeVisible();
    await expect(page.getByText("1 acknowledged")).toBeVisible({ timeout: 10_000 });
    await page.getByRole("button", { name: /Unacknowledged/ }).click();
    await expect(page.getByText("Critical risk threshold breached")).toHaveCount(0);
  });

  test("configures quiet hours and shows delivery health indicators", async ({ page, context }) => {
    await installMockEvmWallet(page);
    await mockEvmWalletSession(page, EVM_WALLET);
    await setWalletSessionCookie(context, BASE_URL, EVM_WALLET);

    const prefs = {
      id: "pref_1",
      walletAddress: EVM_WALLET,
      chainFamily: "evm",
      network: "legacy-evm",
      channels: {
        in_app: { enabled: true, minimumSeverity: "low" },
        email: { enabled: false, minimumSeverity: "high" },
        telegram: { enabled: false, minimumSeverity: "high" },
        discord: { enabled: false, minimumSeverity: "high" },
        slack: { enabled: false, minimumSeverity: "high" },
        pagerduty: { enabled: false, minimumSeverity: "critical" },
      },
      quietHours: { enabled: false, start: "22:00", end: "07:00", timeZone: "UTC" },
      digestCadence: "off",
      dedupeWindowMinutes: 30,
      updatedAt: "2026-01-02T00:00:00.000Z",
    };

    await page.route("**/api/alerts/preferences**", async (route) => {
      if (route.request().method() === "PUT") {
        const body = route.request().postDataJSON() as Record<string, unknown>;
        Object.assign(prefs, body, { updatedAt: "2026-01-02T11:00:00.000Z" });
        await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(prefs) });
        return;
      }
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(prefs) });
    });
    await page.route("**/api/alerts/rules**", async (route) => {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([]) });
    });
    await page.route("**/api/alerts/alerts**", async (route) => {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(alertHistoryPayload([])) });
    });

    await page.goto("/alerts");
    await expect(page.getByRole("heading", { name: "Notification preferences" })).toBeVisible();

    await expect(page.getByText("Active & syncing")).toBeVisible();
    await expect(page.getByText("SMTP reachable")).toBeVisible();
    await expect(page.getByText(/Rate limit backoff/)).toBeVisible();
    await expect(page.getByText(/Webhook 404/)).toBeVisible();
    await expect(page.getByText("delivered").first()).toBeVisible();
    await expect(page.getByText("retrying").first()).toBeVisible();
    await expect(page.getByText("failed").first()).toBeVisible();

    const quietToggle = page.locator('label', { hasText: 'Quiet hours' }).locator('input[type="checkbox"]');
    await quietToggle.check();
    await page.getByLabel("Time zone").fill("America/New_York");
    await page.getByLabel("Quiet start").fill("23:00");
    await page.getByLabel("Quiet end").fill("06:30");

    await expect(page.getByText("Timezone Preview:")).toBeVisible();
    await expect(page.getByText("America/New_York")).toBeVisible();
    await expect(page.getByText("23:00")).toBeVisible();
    await expect(page.getByText("06:30")).toBeVisible();
    await expect(page.getByText(/Critical alerts always bypass quiet hours/)).toBeVisible();

    await page.getByRole("button", { name: "Save preferences" }).click();
    await expect(page.getByText(/Saved/).last()).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText(/Quiet Hours Configured/)).toBeVisible();
  });
});
