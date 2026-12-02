import { expect, test } from "@playwright/test";
import { readFileSync, statSync } from "node:fs";

function loadFixtures() {
  const manifestPath = process.env.E2E_FIXTURE_MANIFEST;
  const credentialsPath = process.env.E2E_CREDENTIALS_FILE;
  if (!manifestPath || !credentialsPath) throw new Error("Fixture and credential file paths are required");
  if (statSync(credentialsPath).mode & 0o077) throw new Error("Credential file must be private (mode 0600)");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const credentials = JSON.parse(readFileSync(credentialsPath, "utf8"));
  if (manifest.environment !== "development" || !/^[a-f0-9]{24}$/.test(manifest.runId) ||
      manifest.standardVehicleState !== "pending" || manifest.enhancedVehicleState !== "pending") {
    throw new Error("Two pending development fixtures are required");
  }
  const get = role => {
    const user = manifest.users.find(entry => entry.role === role);
    const auth = credentials[role];
    if (!user || !auth || user.email !== auth.email || !auth.password) throw new Error(`Missing ${role} fixture`);
    return auth;
  };
  const buyerRecord = manifest.users.find(user => user.role === "buyer-a");
  if (buyerRecord?.emailVerified !== true || buyerRecord.phoneVerified !== null) {
    throw new Error("Verified-email buyer without a phone is required");
  }
  return { manifest, seller: get("seller"), buyer: get("buyer-a") };
}

async function signIn(page, credentials) {
  await page.goto("/sign-in");
  await page.getByRole("textbox", { name: "Email address" }).fill(credentials.email);
  await page.getByRole("textbox", { name: "Password" }).fill(credentials.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/myAccount(?:\?|$)/);
}

test("disposable seller can manage two pending listings", async ({ page }) => {
  const { seller, manifest } = loadFixtures();
  await signIn(page, seller);
  await expect(page.getByRole("button", { name: /Open account menu for Gearboxe Test/ })).toBeVisible();
  await expect(page.getByText(manifest.plannedVehicle.title, { exact: true })).toBeVisible();
  await expect(page.locator("li").filter({ hasText: manifest.plannedVehicle.title })
    .getByRole("link", { name: "Manage" })).toBeVisible();
  await page.goto("/myAccount/my-listings");
  for (const id of [manifest.vehicleId, manifest.enhancedVehicleId]) {
    const listing = page.locator(`#listing-${id}`);
    await expect(listing.getByRole("link", { name: "Edit listing" })).toBeVisible();
    await expect(listing.getByRole("link", { name: "View", exact: true })).toHaveCount(0);
  }
  await expect(page.getByText(manifest.plannedVehicle.title)).toBeVisible();
});

test("verified-email buyer without a phone cannot view a pending listing", async ({ page }) => {
  const { buyer, manifest } = loadFixtures();
  await signIn(page, buyer);
  await expect(page.getByRole("button", { name: /Open account menu for Gearboxe Test buyer-a/ })).toBeVisible();
  await expect(page.getByText("Not added")).toBeVisible();
  await page.goto(`/vehicles/${manifest.vehicleId}`);
  await expect(page.getByRole("heading", { name: "Listing unavailable" })).toBeVisible();
  await expect(page.getByText(manifest.plannedVehicle.title)).toHaveCount(0);
  await expect(page.getByText(manifest.plannedVehicle.vin)).toHaveCount(0);
});
