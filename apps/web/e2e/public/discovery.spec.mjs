import { expect, test } from "@playwright/test";

test("public seller entry and inventory navigation", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /Cars from people who care/i })).toBeVisible();
  const sell = page.getByRole("link", { name: "Sell your vehicle" }).first();
  await expect(sell).toHaveAttribute("href", /\/sign-up\?next=/);
  await page.getByRole("link", { name: /Find cars near you or nationwide/i }).click();
  await expect(page).toHaveURL(/\/vehicles(?:\?|$)/);
  await expect(page.getByRole("heading", { name: "Find vehicles near you" })).toBeVisible();
});

test("homepage ZIP search starts nearby, reports invalid ZIPs, and keeps nationwide browsing available on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("https://api.zippopotam.us/us/27601", route => route.fulfill({
    status: 200, contentType: "application/json",
    body: JSON.stringify({ places: [{ latitude: "35.7796", longitude: "-78.6382" }] }),
  }));
  await page.route("https://api.zippopotam.us/us/99999", route => route.fulfill({ status: 404 }));
  await page.goto("/");
  const zip = page.getByLabel("Search near your ZIP");
  await zip.fill("99999");
  await page.getByRole("button", { name: "Search cars" }).click();
  await expect(page.locator("#marketplace-zip-error")).toHaveText("ZIP code not found.");
  await expect(page).toHaveURL(/\/$/);
  await zip.fill("27601");
  await page.getByRole("button", { name: "Search cars" }).click();
  await expect(page).toHaveURL(url => url.pathname === "/vehicles" && url.searchParams.get("zip") === "27601" && url.searchParams.get("radiusMiles") === "50");
  await expect(page.getByText(/Showing vehicles within 50 miles of 27601/i).first()).toBeVisible();
  await page.goto("/");
  await page.getByLabel("Search near your ZIP").fill("");
  await page.getByRole("button", { name: "Search cars" }).click();
  await expect(page).toHaveURL(url => url.pathname === "/vehicles" && !url.searchParams.has("zip"));
});

test("ZIP starts a 50-mile search and can return to nationwide", async ({ page }) => {
  await page.route("https://api.zippopotam.us/us/27601", route => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ places: [{ latitude: "35.7796", longitude: "-78.6382" }] }),
  }));
  await page.goto("/vehicles");
  await page.getByLabel("Keyword").fill("Toyota");
  await page.getByRole("button", { name: "Show vehicles" }).click();
  await expect(page).toHaveURL(url => url.searchParams.get("search") === "Toyota");
  await page.locator("#discovery-zip").fill("27601");
  await page.getByRole("button", { name: "Search nearby" }).click();
  await expect(page).toHaveURL(url => url.searchParams.get("zip") === "27601" && url.searchParams.get("radiusMiles") === "50" && url.searchParams.get("search") === "Toyota");
  await expect(page.getByText(/Showing vehicles within 50 miles of 27601/i).first()).toBeVisible();
  await page.getByRole("button", { name: "View nationwide" }).first().click();
  await expect(page).toHaveURL(url => url.searchParams.get("search") === "Toyota" && !url.searchParams.has("zip") && !url.searchParams.has("latitude") && !url.searchParams.has("longitude") && !url.searchParams.has("radiusMiles"));
});

test("empty nearby search offers radius expansion and nationwide browsing on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("https://api.zippopotam.us/us/99501", route => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ places: [{ latitude: "61.2181", longitude: "-149.9003" }] }),
  }));
  await page.goto("/vehicles?search=TEST_ONLY_NO_MATCH_99501");
  await page.locator("#discovery-zip").fill("99501");
  await page.getByRole("button", { name: "Search nearby" }).click();
  await expect(page).toHaveURL(url => url.searchParams.get("zip") === "99501" && url.searchParams.get("radiusMiles") === "50");
  const expand = page.getByRole("button", { name: "Expand radius to 100 miles" });
  await expect(expand).toBeVisible();
  await expect(page.getByRole("button", { name: "View nationwide" }).last()).toBeVisible();
  await expand.click();
  await expect(page).toHaveURL(url => url.searchParams.get("radiusMiles") === "100" && url.searchParams.get("search") === "TEST_ONLY_NO_MATCH_99501");
  await page.getByRole("button", { name: "View nationwide" }).last().click();
  await expect(page).toHaveURL(url => url.searchParams.get("search") === "TEST_ONLY_NO_MATCH_99501" && !url.searchParams.has("zip") && !url.searchParams.has("latitude") && !url.searchParams.has("longitude"));
});

test("wanted board is publicly reachable and links to posting", async ({ page }) => {
  await page.goto("/wanted");
  await expect(page.getByRole("heading", { name: "Wanted vehicles" })).toBeVisible();
  const post = page.getByRole("link", { name: "Post a request" });
  await expect(post).toHaveAttribute("href", "/sign-in?next=%2FmyAccount%2Fmy-requests");
  await post.click();
  await expect(page).toHaveURL(/\/sign-in\?next=%2FmyAccount%2Fmy-requests$/);
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
});

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test(`password recovery link opens a working form at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto("/sign-in");
    await page.getByRole("link", { name: "Forgot password?" }).click();
    await expect(page).toHaveURL(/\/forgot-password$/);
    await expect(page.getByRole("heading", { name: "Reset your password" })).toBeVisible();
    await expect(page.getByLabel("Email address")).toBeVisible();
    await expect(page.getByRole("button", { name: "Send reset code" })).toBeVisible();
    await page.getByRole("link", { name: "Back to sign in" }).click();
    await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
  });
}
