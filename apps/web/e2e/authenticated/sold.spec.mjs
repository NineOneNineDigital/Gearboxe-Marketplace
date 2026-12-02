import { expect, test } from "@playwright/test";
import { readFileSync, statSync } from "node:fs";

function fixtures() {
  const manifestPath = process.env.E2E_FIXTURE_MANIFEST;
  const credentialsPath = process.env.E2E_CREDENTIALS_FILE;
  if (!manifestPath || !credentialsPath) throw new Error("Fixture and credential file paths are required");
  if (statSync(credentialsPath).mode & 0o077) throw new Error("Credential file must be private (mode 0600)");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const credentials = JSON.parse(readFileSync(credentialsPath, "utf8"));
  if (manifest.environment !== "development" || !/^[a-f0-9]{24}$/.test(manifest.runId) ||
      manifest.standardVehicleState !== "active") throw new Error("Tagged active development fixture required");
  const account = role => {
    const user = manifest.users.find(entry => entry.role === role);
    const auth = credentials[role];
    if (!user || !auth || user.email !== auth.email || !auth.password) throw new Error(`Missing ${role} fixture`);
    return auth;
  };
  return { manifest, seller: account("seller"), buyer: account("buyer-a") };
}

async function signIn(page, account) {
  await page.goto("/sign-in");
  await page.getByRole("textbox", { name: "Email address" }).fill(account.email);
  await page.getByRole("textbox", { name: "Password" }).fill(account.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/myAccount(?:\?|$)/);
}

test("seller marks listing sold while participant conversation remains available", async ({ browser }) => {
  test.setTimeout(90_000);
  const { manifest, seller, buyer } = fixtures();
  const sellerContext = await browser.newContext();
  const sellerPage = await sellerContext.newPage();
  await signIn(sellerPage, seller);
  await sellerPage.goto("/myAccount/my-listings");
  const listing = sellerPage.locator(`#listing-${manifest.vehicleId}`);
  await expect(listing.getByText(manifest.plannedVehicle.title)).toBeVisible();
  await expect(listing.getByText("active", { exact: true })).toBeVisible();
  await listing.getByRole("button", { name: "Mark sold" }).click();
  await expect(listing.getByText("sold", { exact: true })).toBeVisible();

  const publicContext = await browser.newContext();
  const publicPage = await publicContext.newPage();
  await publicPage.goto(`/vehicles/${manifest.vehicleId}`);
  await expect(publicPage.getByRole("heading", { name: "This car has sold" })).toBeVisible();
  await expect(publicPage.getByText(manifest.plannedVehicle.title)).toHaveCount(0);
  await expect(publicPage.getByText(manifest.plannedVehicle.vin)).toHaveCount(0);

  const buyerContext = await browser.newContext();
  const buyerPage = await buyerContext.newPage();
  await signIn(buyerPage, buyer);
  await buyerPage.goto("/myAccount/messages");
  await buyerPage.locator(`a[href^="/myAccount/messages/${manifest.vehicleId}/"]`).click();
  await expect(buyerPage.getByText(`TEST ONLY inquiry ${manifest.runId}`, { exact: false }).first()).toBeVisible();
  await expect(buyerPage.getByText("Vehicle details are unavailable while this listing is private.")).toBeVisible();

  await buyerContext.close();
  await publicContext.close();
  await sellerContext.close();
});
