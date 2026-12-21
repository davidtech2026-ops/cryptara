import { expect, test } from "../../e2e/fixtures/test";
import { installMockEvmWallet, mockEvmWalletSession } from "../../e2e/fixtures/mockEvmWallet";

test.describe("Offline mode (issue #281)", () => {
  test("shows offline banner on disconnect and clears after reconnect", async ({ page, context }) => {
    await page.goto("/scan");
    await expect(page.getByRole("button", { name: "Run token agents" })).toBeEnabled();

    await context.setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event("offline")));

    const banner = page.getByRole("status").filter({ hasText: "Offline read-only mode" });
    await expect(banner).toBeVisible({ timeout: 10_000 });
    await expect(banner).toContainText("Showing locally cached snapshots");
    await expect(page.getByRole("link", { name: /View cached data/ })).toBeVisible();

    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event("online")));

    await expect(page.getByText("Connection restored")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole("button", { name: "Refresh now" })).toBeVisible();
  });

  test("disables mutating actions while offline and shows guard notice", async ({ page, context }) => {
    await installMockEvmWallet(page);
    await mockEvmWalletSession(page);

    await page.goto("/scan");
    const runButton = page.getByRole("button", { name: "Run token agents" });
    const deepScan = page.getByRole("button", { name: "Run deep scan agents" });
    await expect(runButton).toBeEnabled();
    await expect(deepScan).toBeEnabled();

    await context.setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event("offline")));
    await expect(page.getByText("Offline read-only mode")).toBeVisible({ timeout: 10_000 });

    await expect(runButton).toBeDisabled();
    await expect(deepScan).toBeDisabled();

    await deepScan.click({ force: true });
    await expect(page.getByRole("alert")).toContainText("Offline Protection Active");
    await expect(page.getByRole("alert")).toContainText("You are currently offline");

    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
  });

  test("offline page shows cached snapshot guidance and staleness timestamps", async ({ page }) => {
    await page.addInitScript(() => {
      const now = "2026-01-02T12:00:00.000Z";
      window.localStorage.setItem(
        "cryptara:offline-readonly:v1",
        JSON.stringify({
          scans: [
            {
              id: "base:MEME:0xabc",
              capturedAt: now,
              source: "token scan",
              data: {
                symbol: "MEME",
                chain: "base",
                overallRiskScore: 67,
                summary: "Cached scan summary.",
              },
            },
          ],
          portfolios: [
            {
              id: "0x742d35Cc6634C0532925a3b844Bc9e7595f2bD18",
              capturedAt: now,
              source: "portfolio",
              data: {
                walletAddress: "0x742d35Cc6634C0532925a3b844Bc9e7595f2bD18",
                holdings: [{ symbol: "USDC" }, { symbol: "WETH" }],
                riskScore: 42,
              },
            },
          ],
        }),
      );
      window.localStorage.setItem("cryptara:watchlist:v1", JSON.stringify({ items: [{ symbol: "MEME", chain: "base", addedAt: now }] }));
    });

    await page.goto("/offline");

    await expect(page.getByRole("heading", { name: "Cached snapshot inspection" })).toBeVisible();
    await expect(page.getByText("2 cached snapshots")).toBeVisible();
    await expect(page.getByText("Cached Token Scans")).toBeVisible();
    await expect(page.getByText("Cached Portfolio Snapshots")).toBeVisible();
    await expect(page.getByText("MEME").first()).toBeVisible();
    await expect(page.getByText("Stale risk score")).toBeVisible();
    await expect(page.getByText("Portfolio risk")).toBeVisible();
    await expect(page.getByText("Saved Watchlist Tokens (1)")).toBeVisible();
    await expect(page.getByText("Local read-only sandbox")).toBeVisible();
    await expect(page.locator("time").first()).toBeVisible();
  });
});
