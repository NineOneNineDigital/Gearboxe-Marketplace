import { expect, test } from "@playwright/test";
import { readFileSync, statSync } from "node:fs";

function fixtures() {
  const manifestPath = process.env.E2E_FIXTURE_MANIFEST;
  const credentialsPath = process.env.E2E_CREDENTIALS_FILE;
  if (!manifestPath || !credentialsPath) {
    throw new Error("Fixture and credential file paths are required");
  }
  if (statSync(credentialsPath).mode & 0o077) {
    throw new Error("Credential file must be private (mode 0600)");
  }

  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const credentials = JSON.parse(readFileSync(credentialsPath, "utf8"));
  if (
    manifest.environment !== "development" ||
    !/^[a-f0-9]{24}$/.test(manifest.runId) ||
    !manifest.offerVehicleId ||
    !manifest.offerVehicleTitle ||
    manifest.offerVehicleState !== "active" ||
    manifest.offerVehicleId === manifest.vehicleId ||
    manifest.offerVehicleId === manifest.enhancedVehicleId
  ) {
    throw new Error("A separate active, tagged development offer listing is required");
  }
  const local = Object.fromEntries(readFileSync(new URL("../../.env.local", import.meta.url), "utf8")
    .split(/\r?\n/).filter(line => line && !line.startsWith("#") && line.includes("="))
    .map(line => { const index = line.indexOf("="); return [line.slice(0, index), line.slice(index + 1).trim().replace(/^['"]|['"]$/g, "")]; }));
  if (local.NEXT_PUBLIC_OFFERS_ENABLED !== "true" ||
      (process.env.NEXT_PUBLIC_OFFERS_ENABLED && process.env.NEXT_PUBLIC_OFFERS_ENABLED !== "true")) {
    throw new Error("The development frontend offer switch must be enabled");
  }

  const account = role => {
    const user = manifest.users.find(entry => entry.role === role);
    const auth = credentials[role];
    if (!user || !auth || user.email !== auth.email || !auth.password) {
      throw new Error(`Missing ${role} fixture`);
    }
    if ((role === "buyer-a" || role === "buyer-b") && user.emailVerified !== true) {
      throw new Error(`Verified-email ${role} fixture required`);
    }
    return auth;
  };
  return {
    manifest,
    seller: account("seller"),
    buyerA: account("buyer-a"),
    buyerB: account("buyer-b"),
    unrelated: account("unrelated"),
  };
}

async function signIn(page, account) {
  await page.goto("/sign-in");
  await page.getByRole("textbox", { name: "Email address" }).fill(account.email);
  await page.getByRole("textbox", { name: "Password" }).fill(account.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/myAccount(?:\?|$)/);
}

async function submitOffer(page, vehicleId, dollars) {
  await page.goto(`/vehicles/${vehicleId}`);
  await page.getByRole("button", { name: "Make an offer" }).click();
  await page.getByRole("textbox", { name: "Offer amount (USD)" }).fill(String(dollars));
  await page.getByRole("button", { name: "Submit offer" }).click();
  await expect(page).toHaveURL(new RegExp(`/myAccount/messages/${vehicleId}/`));
  await expect(page.getByRole("heading", { name: "Private offer:", exact: false })).toBeVisible();
  return new URL(page.url()).pathname;
}

test("a counteroffer reserves one listing while another buyer's offer stays private and inactive", async ({ browser }) => {
  test.setTimeout(180_000);
  const { manifest, seller, buyerA, buyerB, unrelated } = fixtures();
  const vehicleId = manifest.offerVehicleId;
  const contexts = [];
  const pageFor = async account => {
    const context = await browser.newContext();
    contexts.push(context);
    const page = await context.newPage();
    await signIn(page, account);
    return page;
  };

  try {
    const buyerBPage = await pageFor(buyerB);
    const buyerBThreadPath = await submitOffer(buyerBPage, vehicleId, 24_000);
    const buyerAPage = await pageFor(buyerA);
    const buyerAThreadPath = await submitOffer(buyerAPage, vehicleId, 25_000);

    const sellerPage = await pageFor(seller);
    await sellerPage.goto("/myAccount/messages");
    await sellerPage.getByRole("link")
      .filter({ hasText: "Gearboxe Test buyer-a" })
      .filter({ hasText: manifest.offerVehicleTitle }).click();
    const buyerAOffer = sellerPage.getByRole("region", { name: "Private offer" })
      .filter({ hasText: "$25,000" });
    await expect(buyerAOffer).toBeVisible();
    await buyerAOffer.getByRole("button", { name: "Counteroffer" }).click();
    await buyerAOffer.getByRole("textbox", { name: "Counteroffer amount (USD)" }).fill("23500");
    await buyerAOffer.getByRole("button", { name: "Confirm counteroffer" }).click();
    await expect(buyerAOffer.getByRole("heading", { name: "Private offer: $23,500" })).toBeVisible();

    await buyerAPage.goto(buyerAThreadPath);
    const counter = buyerAPage.getByRole("region", { name: "Private offer" })
      .filter({ hasText: "$23,500" });
    await counter.getByRole("button", { name: "Accept" }).click();
    await counter.getByRole("button", { name: "Confirm accept" }).click();
    await expect(counter.getByText("reserved", { exact: true })).toBeVisible();

    await buyerAPage.goto(`/vehicles/${vehicleId}`);
    await expect(buyerAPage.getByText("This vehicle is Reserved under a nonbinding agreement in principle", { exact: false })).toBeVisible();
    await expect(buyerAPage.getByRole("button", { name: "Make an offer" })).toHaveCount(0);

    await buyerBPage.goto(buyerBThreadPath);
    const outstanding = buyerBPage.getByRole("region", { name: "Private offer" })
      .filter({ hasText: "$24,000" });
    await expect(outstanding.getByText("This vehicle is Reserved. Your proposal remains visible", { exact: false })).toBeVisible();
    await expect(outstanding.getByRole("button", { name: /Accept|Counteroffer|Withdraw|Decline/ })).toHaveCount(0);
    await buyerBPage.goto(`/vehicles/${vehicleId}`);
    await expect(buyerBPage.getByRole("link", { name: "Ask about availability" })).toBeVisible();
    await expect(buyerBPage.getByRole("button", { name: "Make an offer" })).toHaveCount(0);

    const unrelatedPage = await pageFor(unrelated);
    await unrelatedPage.goto(buyerAThreadPath);
    await expect(unrelatedPage.getByRole("region", { name: "Private offer" })).toHaveCount(0);
  } finally {
    await Promise.all(contexts.map(context => context.close()));
  }
});
