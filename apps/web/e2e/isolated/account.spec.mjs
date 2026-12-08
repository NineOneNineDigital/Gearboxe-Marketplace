import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";

const manifest = JSON.parse(readFileSync(process.env.E2E_FIXTURE_MANIFEST, "utf8"));
const credentials = JSON.parse(readFileSync(process.env.E2E_CREDENTIALS_FILE, "utf8"));
const seller = manifest.users?.find(user => user.role === "seller");
if (manifest.environment !== "development" || !/^[a-f0-9]{24}$/.test(manifest.runId) ||
    !seller?.clerkUserId || seller.email !== credentials.seller?.email ||
    !credentials.seller.password) {
  throw new Error("Tagged development seller credentials are required");
}

test("tagged seller signs in to an isolated local account", async ({ page }) => {
  await page.goto("/myAccount", { waitUntil: "domcontentloaded" });
  await expect(page).toHaveURL(/\/sign-in(?:\?|$)/);
  test.info().annotations.push({ type: "safe-checkpoint", description: "protected account redirected to sign-in" });
  // Clerk may route the protected URL through its hosted sign-in surface.
  // Exercise the marketplace's own sign-in form for the authenticated path.
  await page.goto("/sign-in", { waitUntil: "domcontentloaded" });
  await expect(page).toHaveURL(url => url.origin === process.env.E2E_BASE_URL && url.pathname === "/sign-in");
  await page.getByRole("textbox", { name: "Email address" }).fill(credentials.seller.email);
  await page.getByRole("textbox", { name: "Password" }).fill(credentials.seller.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/myAccount(?:\?|$)/);
  await expect(page.getByRole("heading", { name: "Your details" })).toBeVisible();
  await expect(page.getByRole("main").getByRole("link", { name: "List a vehicle" }).first()).toBeVisible();
  test.info().annotations.push({ type: "safe-checkpoint", description: "seller account and listing entry visible" });
  await page.getByRole("button", { name: /Open account menu for/ }).first().click();
  await page.getByRole("button", { name: "Sign Out" }).click();
  await expect(page).toHaveURL(url => url.origin === process.env.E2E_BASE_URL && url.pathname === "/");
  test.info().annotations.push({ type: "safe-checkpoint", description: "seller signed out" });
});
