import { expect, test } from "@playwright/test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import sharp from "sharp";

const require = createRequire(import.meta.url);
const { createClerkClient } = require("@clerk/backend");
const { ConvexHttpClient } = require("convex/browser");
const { makeFunctionReference } = require("convex/server");

const manifest = JSON.parse(readFileSync(process.env.E2E_FIXTURE_MANIFEST, "utf8"));
const credentials = JSON.parse(readFileSync(process.env.E2E_CREDENTIALS_FILE, "utf8"));
const seller = manifest.users?.find(user => user.role === "seller");
const moderator = manifest.users?.find(user => user.role === "moderator");
const buyer = manifest.users?.find(user => user.role === "buyer-a");
const unrelated = manifest.users?.find(user => user.role === "unrelated");
if (manifest.environment !== "development" || !/^[a-f0-9]{24}$/.test(manifest.runId) ||
    seller?.email !== credentials.seller?.email || !credentials.seller.password ||
    moderator?.email !== credentials.moderator?.email || !credentials.moderator.password ||
    buyer?.email !== credentials["buyer-a"]?.email || !credentials["buyer-a"].password ||
    buyer.emailVerified !== true || buyer.phoneVerified !== null ||
    unrelated?.email !== credentials.unrelated?.email || !credentials.unrelated.password) {
  throw new Error("Tagged development seller, moderator, buyer and unrelated credentials are required");
}

async function signInMarketplace(page, account) {
  await page.goto("/sign-in");
  await page.getByRole("textbox", { name: "Email address" }).fill(account.email);
  await page.getByRole("textbox", { name: "Password" }).fill(account.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/myAccount(?:\?|$)/);
}
function checkpoint(label) {
  test.info().annotations.push({ type: "safe-checkpoint", description: label });
}

async function withFixtureRole(role, operation) {
  const target = new URL(process.env.E2E_CONVEX_URL || "http://invalid");
  if (!process.env.CLERK_SECRET_KEY?.startsWith("sk_test_") ||
      process.env.E2E_ISOLATED_BACKEND !== "1" || process.env.E2E_TARGET_KIND !== "local" ||
      target.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(target.hostname)) {
    throw new Error("Development Clerk and disposable local Convex are required");
  }
  const fixture = manifest.users.find(user => user.role === role);
  const clerk = createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY });
  const user = await clerk.users.getUser(fixture.clerkUserId);
  if (user.privateMetadata?.purpose !== "marketplace-mvp-acceptance" ||
      user.privateMetadata?.fixtureRole !== role ||
      user.privateMetadata?.runId !== (fixture.fixtureRunId || manifest.runId)) {
    throw new Error("Tagged development fixture required");
  }
  const session = await clerk.sessions.createSession({ userId: user.id });
  try {
    const jwt = (await clerk.sessions.getToken(session.id, "convex", 60)).jwt;
    const client = new ConvexHttpClient(process.env.E2E_CONVEX_URL);
    client.setAuth(jwt);
    return await operation(client);
  } finally {
    await clerk.sessions.revokeSession(session.id);
  }
}

test("verified seller submits a five-photo listing while draft and pending remain private", async ({ page, browser }) => {
  test.setTimeout(240_000);
  const suffix = randomUUID().replaceAll("-", "").slice(0, 11).toUpperCase();
  const title = `TEST ONLY Isolated Draft ${manifest.runId} ${suffix}`;
  const vin = `1GTEST${suffix}`;
  await signInMarketplace(page, credentials.seller);
  checkpoint("seller authenticated");

  await page.goto("/myAccount/new-listing");
  await expect(page.getByRole("heading", { name: "List Your Vehicle" })).toBeVisible();
  await page.locator("#lookup-vin").fill(vin);
  await page.getByRole("button", { name: "Look up VIN" }).click();
  const fallback = page.getByRole("button", { name: "Continue with VIN" });
  await expect(page.getByText("Step 2: Vehicle Information").or(fallback)).toBeVisible();
  if (await fallback.isVisible()) await fallback.click();
  await expect(page.getByText("Step 2: Vehicle Information")).toBeVisible();

  await page.getByRole("textbox", { name: "Listing Title *" }).fill(title);
  await page.locator('button[role="combobox"]').click();
  await page.getByRole("option", { name: "Honda" }).click();
  await page.getByRole("textbox", { name: "Model *" }).fill("Civic");
  await page.locator("#year").fill("2020");
  await page.locator("#mileage").fill("45000");
  await page.locator("#price").fill("18000");
  await page.locator("#vehicleCategory").selectOption("car");
  for (const id of ["trim", "bodyStyle", "engine", "transmission", "drivetrain", "fuelType", "exteriorColor", "interiorColor"]) {
    await page.locator(`#${id}`).fill("Unknown");
  }
  await page.getByRole("button", { name: "Next Step" }).click();
  await expect(page.getByText("Step 3: Description & Photos")).toBeVisible();
  await expect(page.getByText("All changes saved")).toBeVisible();
  await page.goto("/myAccount/my-listings");
  const listing = page.locator('[id^="listing-"]').filter({ hasText: title });
  await expect(listing).toBeVisible();
  await expect(listing.getByText("draft", { exact: true })).toBeVisible();
  const id = (await listing.getAttribute("id"))?.replace(/^listing-/, "");
  if (!id) throw new Error("Tagged draft listing ID is missing");
  checkpoint("seller draft saved");
  const anonymous = await browser.newContext();
  try {
    const publicPage = await anonymous.newPage();
    await publicPage.goto(`/vehicles/${id}`);
    await expect(publicPage.getByRole("heading", { name: "Listing unavailable" })).toBeVisible();
    await expect(publicPage.getByText(title)).toHaveCount(0);
    await expect(publicPage.getByText(vin)).toHaveCount(0);
  } finally {
    await anonymous.close();
  }
  checkpoint("draft hidden from anonymous visitor");

  await page.goto(`/myAccount/safety?next=${encodeURIComponent(`/myAccount/new-listing?edit=${id}`)}`);
  await expect(page.getByRole("heading", { name: "Trust & safety" })).toBeVisible();
  await page.getByLabel("Your listing").selectOption(id);
  await page.getByLabel("Your relationship to the vehicle").selectOption("owner");
  await page.getByLabel("I confirm that the role I selected and the information in this listing are accurate.").check();
  await page.getByRole("button", { name: "Save ownership attestation" }).click();
  await expect(page.getByText("Ownership attestation saved.")).toBeVisible();
  checkpoint("ownership attested");

  await page.goto(`/myAccount/new-listing?edit=${id}`);
  await expect(page.getByText("Step 2: Vehicle Information")).toBeVisible();
  await page.getByRole("button", { name: "Next Step" }).click();
  await expect(page.getByText("Step 3: Description & Photos")).toBeVisible();
  await page.locator("#sellerState").fill("NC");
  await page.locator("#location").fill("Raleigh");
  await page.locator("#locationState").fill("NC");
  await page.context().grantPermissions(["geolocation"], { origin: "http://localhost:3105" });
  await page.context().setGeolocation({ latitude: 35.78, longitude: -78.64 });
  await page.getByRole("button", { name: "Use my approximate location" }).click();
  await expect(page.getByText(/Approximate coordinates:/)).toBeVisible();
  await page.locator("#lienStatus").selectOption("none");
  await page.locator("#titleStatus").selectOption("clean");
  await page.locator("#modifications").fill("None");
  await page.locator("#description").fill("TEST ONLY synthetic Honda Civic listing for the isolated marketplace browser journey.");
  await page.locator("#contactInfo").fill("Contact through Gearboxe messages");

  const views = ["front", "rear", "left side", "right side", "interior"];
  const files = await Promise.all(views.map(async (view, index) => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480"><rect width="640" height="480" fill="${["#356b9e", "#785eaa", "#6b8148", "#a46a53", "#537b79"][index]}"/><rect x="95" y="200" width="450" height="150" rx="25" fill="#f3f1e8"/><circle cx="180" cy="355" r="42" fill="#242a35"/><circle cx="460" cy="355" r="42" fill="#242a35"/><text x="40" y="90" fill="white" font-size="42">TEST ONLY ${view}</text></svg>`;
    return { name: `test-${index + 1}.png`, mimeType: "image/png", buffer: await sharp(Buffer.from(svg)).png().toBuffer() };
  }));
  await page.locator("#vehicle-photo-upload").setInputFiles(files);
  await expect(page.getByText(/5 ready photos/)).toBeVisible({ timeout: 90_000 });
  for (const [index, view] of views.entries()) await page.getByLabel("Photo view").nth(index).selectOption(view);
  await expect(page.getByText(/All required views labeled/)).toBeVisible();
  checkpoint("five processed views ready");
  await expect(page.getByText("All changes saved")).toBeVisible();
  await page.getByRole("button", { name: "Next Step" }).click();
  await expect(page.getByRole("heading", { name: "Preview your listing" })).toBeVisible();
  await page.getByRole("button", { name: "Submit for review" }).click();
  await expect(page).toHaveURL(new RegExp(`/myAccount/my-listings\\?submitted=${id}`));
  const submitted = page.locator(`#listing-${id}`);
  await expect(submitted.getByText("pending", { exact: true })).toBeVisible();
  checkpoint("listing submitted for review");
  const stillAnonymous = await browser.newContext();
  try {
    const publicPage = await stillAnonymous.newPage();
    await publicPage.goto(`/vehicles/${id}`);
    await expect(publicPage.getByRole("heading", { name: "Listing unavailable" })).toBeVisible();
    await expect(publicPage.getByText(title)).toHaveCount(0);
    await expect(publicPage.getByText(vin)).toHaveCount(0);
  } finally {
    await stillAnonymous.close();
  }
  await assert.rejects(withFixtureRole("seller", client => client.mutation(
    makeFunctionReference("vehicles:approveVehicle"), { id })), /Administrator access required/);
  checkpoint("pending private and seller approval denied");

  const adminContext = await browser.newContext();
  try {
    const adminPage = await adminContext.newPage();
    await adminPage.goto("http://localhost:3002/sign-in");
    await adminPage.getByRole("textbox", { name: "Email address" }).fill(credentials.moderator.email);
    await adminPage.getByRole("textbox", { name: "Password" }).fill(credentials.moderator.password);
    await adminPage.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(adminPage).toHaveURL(/localhost:3002\/(?:admin)?(?:\?|$)/);
    await adminPage.goto("http://localhost:3002/admin/listings");
    await expect(adminPage.getByRole("heading", { name: /Manage listings/ })).toBeVisible();
    await adminPage.getByPlaceholder("Search vehicles or sellers").fill(title);
    await adminPage.getByRole("button", { name: new RegExp(title) }).click();
    const dialog = adminPage.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByLabel("Reason for action").fill("TEST ONLY: resubmit after checking the synthetic photos");
    await dialog.getByRole("button", { name: "Reject listing" }).click();
    await expect(dialog.getByText("rejected", { exact: true }).first()).toBeVisible();
    checkpoint("moderator rejected with reason");

    await page.goto(`/myAccount/new-listing?edit=${id}`);
    await expect(page.getByText("Changes requested")).toBeVisible();
    await page.getByRole("button", { name: "Next Step" }).click();
    await page.getByRole("button", { name: "Next Step" }).click();
    await page.getByRole("button", { name: "Resubmit for review" }).click();
    await expect(page).toHaveURL(new RegExp(`/myAccount/my-listings\\?submitted=${id}`));
    await expect(page.locator(`#listing-${id}`).getByText("pending", { exact: true })).toBeVisible();
    checkpoint("seller resubmitted");
    await expect(dialog.getByRole("button", { name: "Approve listing" })).toBeVisible();
    await dialog.getByRole("button", { name: "Approve listing" }).click();
    await expect(dialog.getByText("active", { exact: true }).first()).toBeVisible();
    checkpoint("moderator approved");
  } finally {
    await adminContext.close();
  }

  const publicListing = await browser.newContext();
  try {
    const publicPage = await publicListing.newPage();
    await publicPage.goto("/vehicles");
    const discoveredListing = publicPage.locator(`a[href="/vehicles/${id}"]`).first();
    await expect(discoveredListing).toBeVisible();
    await discoveredListing.click();
    await expect(publicPage).toHaveURL(new RegExp(`/vehicles/${id}$`));
    await expect(publicPage.getByRole("heading", { name: title })).toBeVisible();
    await expect(publicPage.getByText(vin)).toBeVisible();
    checkpoint("public inventory discovery and VIN verified");
  } finally {
    await publicListing.close();
  }

  const buyerContext = await browser.newContext();
  const unrelatedContext = await browser.newContext();
  try {
    const buyerPage = await buyerContext.newPage();
    await signInMarketplace(buyerPage, credentials["buyer-a"]);
    await buyerPage.goto(`/vehicles/${id}`);
    await expect(buyerPage.getByRole("heading", { name: title })).toBeVisible();
    await buyerPage.getByRole("link", { name: "Message seller" }).click();
    await expect(buyerPage).toHaveURL(new RegExp(`/myAccount/messages/${id}/`));
    const threadPath = new URL(buyerPage.url()).pathname;
    const sellerId = threadPath.split("/").at(-1);
    const inquiry = `TEST ONLY inquiry ${manifest.runId} ${suffix}`;
    const reply = `TEST ONLY seller reply ${manifest.runId} ${suffix}`;
    await buyerPage.getByPlaceholder("Type your message...").fill(inquiry);
    await buyerPage.getByRole("button", { name: "Send message" }).click();
    await expect(buyerPage.getByText(inquiry)).toBeVisible();
    const notices = await withFixtureRole("seller", client => client.query(
      makeFunctionReference("notifications:list"), { paginationOpts: { cursor: null, numItems: 50 } }));
    assert.ok(notices.page.some(notice => notice.kind === "new_message" && notice.vehicleId === id));
    const deliveries = await withFixtureRole("moderator", client => client.query(
      makeFunctionReference("notifications:adminDeliveries"), { paginationOpts: { cursor: null, numItems: 50 } }));
    assert.ok(deliveries.page.some(delivery => delivery.category === "messages" && delivery.userId === sellerId));
    checkpoint("verified buyer inquiry sent");
    checkpoint("seller in-app and email records queued");

    await page.goto("/myAccount/messages");
    await page.getByRole("link").filter({ hasText: title }).filter({ hasText: "Gearboxe Test buyer-a" }).click();
    await expect(page.getByText(inquiry)).toBeVisible();
    await page.getByPlaceholder("Type your message...").fill(reply);
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(page.getByText(reply)).toBeVisible();
    await expect(buyerPage.getByText(reply)).toBeVisible();
    checkpoint("seller reply received");

    const unrelatedPage = await unrelatedContext.newPage();
    await signInMarketplace(unrelatedPage, credentials.unrelated);
    await unrelatedPage.goto(threadPath);
    await expect(unrelatedPage.getByText(inquiry)).toHaveCount(0);
    await expect(unrelatedPage.getByText(reply)).toHaveCount(0);
    const conversation = await withFixtureRole("buyer-a", client => client.query(
      makeFunctionReference("conversations:getConversationByParticipants"), { vehicleId: id, otherUserId: sellerId }));
    assert.ok(conversation, "Buyer conversation should exist");
    await assert.rejects(withFixtureRole("unrelated", client => client.query(
      makeFunctionReference("messages:getMessagesByConversation"), {
        conversationId: conversation._id, paginationOpts: { cursor: null, numItems: 10 },
      })), /Conversation not found/);
    checkpoint("unrelated conversation access denied");

    await page.goto("/myAccount/my-listings", { waitUntil: "domcontentloaded" });
    const activeListing = page.locator(`#listing-${id}`);
    await expect(activeListing.getByText("active", { exact: true })).toBeVisible();
    await activeListing.getByRole("button", { name: "Mark sold" }).click();
    await expect(activeListing.getByText("sold", { exact: true })).toBeVisible();
    checkpoint("seller marked listing sold");
    const soldPage = await browser.newPage();
    try {
      await soldPage.goto(`/vehicles/${id}`);
      await expect(soldPage.getByRole("heading", { name: "This car has sold" })).toBeVisible();
      await expect(soldPage.getByText(title)).toHaveCount(0);
      await expect(soldPage.getByText(vin)).toHaveCount(0);
      await expect(soldPage.getByRole("link", { name: "Browse similar cars" })).toBeVisible();
      checkpoint("safe public sold fallback verified");
    } finally {
      await soldPage.close();
    }
  } finally {
    await unrelatedContext.close();
    await buyerContext.close();
  }
});
