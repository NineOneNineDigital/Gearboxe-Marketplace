import { expect, test } from "@playwright/test";
import { readFileSync, statSync } from "node:fs";

test("sold summary hides details while buyer retains conversation", async ({ browser }) => {
  const manifestPath = process.env.E2E_FIXTURE_MANIFEST;
  const credentialsPath = process.env.E2E_CREDENTIALS_FILE;
  if (!manifestPath || !credentialsPath) throw new Error("Fixture and credential file paths are required");
  if (statSync(credentialsPath).mode & 0o077) throw new Error("Credential file must be private (mode 0600)");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const credentials = JSON.parse(readFileSync(credentialsPath, "utf8"));
  const buyerFixture = manifest.users.find(user => user.role === "buyer-a");
  const buyer = credentials["buyer-a"];
  if (manifest.environment !== "development" || !/^[a-f0-9]{24}$/.test(manifest.runId) ||
      manifest.standardVehicleState !== "sold" || !buyer || buyer.email !== buyerFixture?.email || !buyer.password) {
    throw new Error("Tagged Sold development fixture required");
  }

  const publicPage = await browser.newPage();
  await publicPage.goto(`/vehicles/${manifest.vehicleId}`);
  await expect(publicPage.getByRole("heading", { name: "This car has sold" })).toBeVisible();
  await expect(publicPage.getByText(`${manifest.plannedVehicle.year} ${manifest.plannedVehicle.make} ${manifest.plannedVehicle.model}`, { exact: true })).toBeVisible();
  await expect(publicPage.getByText(manifest.plannedVehicle.title)).toHaveCount(0);
  await expect(publicPage.getByText(manifest.plannedVehicle.vin)).toHaveCount(0);
  await expect(publicPage.locator("main img")).toHaveCount(0);
  await expect(publicPage.locator("main").getByRole("button", { name: /message|offer|save/i })).toHaveCount(0);
  const similar = publicPage.getByRole("link", { name: "Browse similar cars" });
  await expect(similar).toHaveAttribute("href", /\/vehicles\?make=/);
  await similar.click();
  await expect(publicPage).toHaveURL(/\/vehicles\?/);
  await expect(publicPage.getByRole("heading", { name: "Cars for sale by owners." })).toBeVisible();

  if (manifest.enhancedVehicleState !== "withdrawn") throw new Error("Tagged Withdrawn development fixture required");
  await publicPage.setViewportSize({ width: 390, height: 844 });
  await publicPage.goto(`/vehicles/${manifest.enhancedVehicleId}`);
  await expect(publicPage.getByRole("heading", { name: "Listing unavailable" })).toBeVisible();
  await expect(publicPage.getByText(manifest.plannedVehicle.title)).toHaveCount(0);
  await expect(publicPage.locator("main img")).toHaveCount(0);
  await expect(publicPage.getByRole("link", { name: "Browse cars" })).toBeVisible();
  await publicPage.getByRole("link", { name: "Browse cars" }).click();
  await expect(publicPage).toHaveURL(/\/vehicles(?:\?|$)/);
  await publicPage.close();

  const buyerPage = await browser.newPage();
  await buyerPage.goto("/sign-in");
  await buyerPage.getByRole("textbox", { name: "Email address" }).fill(buyer.email);
  await buyerPage.getByRole("textbox", { name: "Password" }).fill(buyer.password);
  await buyerPage.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(buyerPage).toHaveURL(/\/myAccount(?:\?|$)/);
  await buyerPage.goto("/myAccount/messages");
  await buyerPage.locator(`a[href^="/myAccount/messages/${manifest.vehicleId}/"]`).click();
  await expect(buyerPage.getByText(`TEST ONLY inquiry ${manifest.runId}`, { exact: false }).first()).toBeVisible();
  await expect(buyerPage.getByText("Vehicle details are unavailable while this listing is private.")).toBeVisible();
  await buyerPage.close();
});
