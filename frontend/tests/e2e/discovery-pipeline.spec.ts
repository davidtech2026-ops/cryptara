import { expect, test } from "../../e2e/fixtures/test";
import { setWalletSessionCookie } from "../../e2e/fixtures/auth";
import { installMockEvmWallet, mockEvmWalletSession } from "../../e2e/fixtures/mockEvmWallet";
import { EVM_WALLET } from "../../e2e/fixtures/tokens";
import { mockTokenScanResult } from "../../e2e/fixtures/mock-data";

const BASE_URL = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";

test.describe("Discovery pipeline (issue #280)", () => {
  test("renders candidates with chain badges and chain/classification filters update list", async ({ page, context }) => {
    await installMockEvmWallet(page);
    await mockEvmWalletSession(page, EVM_WALLET);
    await setWalletSessionCookie(context, BASE_URL, EVM_WALLET);

    await page.goto(`/discovery?wallet=${encodeURIComponent(EVM_WALLET)}`);
    await expect(page.getByRole("heading", { name: "Discovery candidates, scans, watchlists, and alerts" })).toBeVisible();

    // Offline fallback candidates are deterministic (no live network in test).
    await expect(page.getByText("WETH").first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("USDC").first()).toBeVisible();
    await expect(page.locator("li").filter({ hasText: "WETH" }).getByText("base").first()).toBeVisible();
    await expect(page.locator("li").filter({ hasText: "USDC" }).getByText("stellar-public").first()).toBeVisible();

    // Chain filter narrows list.
    await page.getByRole("link", { name: "Stellar", exact: true }).click();
    await expect(page).toHaveURL(/chain=stellar-public/);
    await expect(page.getByText("WETH")).toHaveCount(0);
    await expect(page.getByText("USDC").first()).toBeVisible();

    // Classification filter updates watchlist view / URL.
    await page.getByRole("link", { name: "Watch", exact: true }).click();
    await expect(page).toHaveURL(/classification=watch/);
    await expect(page.getByText("No watchlist entries match the selected filters.")).toBeVisible();

    // Reset to all.
    await page.getByRole("link", { name: "All", exact: true }).first().click();
    await expect(page.getByText("WETH").first()).toBeVisible();
  });

  test("candidate handoff to scan and add discovered token to watchlist", async ({ page, context, request }) => {
    await installMockEvmWallet(page);
    await mockEvmWalletSession(page, EVM_WALLET);
    await setWalletSessionCookie(context, BASE_URL, EVM_WALLET);
    await request.post(`${BASE_URL}/api/dev/reset`);

    await page.goto(`/discovery?wallet=${encodeURIComponent(EVM_WALLET)}`);
    await expect(page.getByText("WETH").first()).toBeVisible({ timeout: 15_000 });

    // Clicking through from discovered candidate to full AI Risk Report scan (handoff carries identity).
    const wethCard = page.locator("li").filter({ hasText: "WETH" }).first();
    const href = await wethCard.getByRole("link", { name: "Run scan →" }).getAttribute("href");
    expect(href).toContain("/discovery/scan");
    expect(href).toContain("chain=base");
    expect(href).toContain("symbol=WETH");

    await page.route("**/api/scan/token", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(mockTokenScanResult({ symbol: "WETH", name: "Wrapped Ether", chain: "base" })),
      });
    });
    await page.goto(`/scan?query=${encodeURIComponent("0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2")}&chain=base&run=1`);
    await expect(page.getByText("AI Risk Report")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("heading", { name: "WETH" })).toBeVisible();

    // Add discovered token to watchlist and verify it appears in discovery watchlist.
    const addRes = await request.post(`${BASE_URL}/api/watchlist`, {
      headers: {
        "Content-Type": "application/json",
        Cookie: `gr_wallet_session=${(await context.cookies()).find((c) => c.name === "gr_wallet_session")?.value ?? ""}`,
      },
      data: {
        action: "add",
        walletAddress: EVM_WALLET,
        chain: "base",
        contractAddress: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2",
        symbol: "WETH",
        tokenName: "Wrapped Ether",
        source: "manual",
      },
    });
    expect(addRes.ok()).toBeTruthy();

    await page.goto(`/discovery?wallet=${encodeURIComponent(EVM_WALLET)}`);
    await expect(page.getByText("Watchlist for")).toBeVisible();
    await expect(page.locator("li").filter({ hasText: "WETH" }).getByRole("link", { name: "Rescan →" })).toBeVisible();
  });
});
