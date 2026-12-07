import { expect, test } from "@playwright/test";
import { readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createClerkClient } = require("@clerk/backend");
const { ConvexHttpClient } = require("convex/browser");
const { makeFunctionReference } = require("convex/server");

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
    !manifest.offerVehicleTitle.includes(manifest.runId) ||
    !manifest.offerBuyerADisplayName?.trim() ||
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
    local,
    seller: account("seller"),
    buyerA: account("buyer-a"),
    buyerB: account("buyer-b"),
    unrelated: account("unrelated"),
  };
}

async function assertOwnedTaggedOfferFixture(manifest, local) {
  const clerk = createClerkClient({ secretKey: local.CLERK_SECRET_KEY });
  for (const role of ["seller", "buyer-a", "buyer-b", "unrelated"]) {
    const fixture = manifest.users.find(user => user.role === role);
    if (!fixture?.clerkUserId) throw new Error(`Missing ${role} Clerk fixture ID`);
    const user = await clerk.users.getUser(fixture.clerkUserId);
    if (user.privateMetadata?.runId !== (fixture.fixtureRunId || manifest.runId) ||
        user.privateMetadata?.fixtureRole !== role) {
      throw new Error(`${role} fixture tag mismatch`);
    }
  }

  const publicVehicle = await new ConvexHttpClient(local.NEXT_PUBLIC_CONVEX_URL)
    .query(makeFunctionReference("vehicles:getPublicVehicleById"), { id: manifest.offerVehicleId });
  if (!publicVehicle || publicVehicle.status !== "active" ||
      publicVehicle.title !== manifest.offerVehicleTitle ||
      !publicVehicle.title.includes(manifest.runId)) {
    throw new Error("Offer listing is not the tagged active public fixture");
  }

  const seller = manifest.users.find(user => user.role === "seller");
  const session = await clerk.sessions.createSession({ userId: seller.clerkUserId });
  try {
    const jwt = (await clerk.sessions.getToken(session.id, "convex", 60)).jwt;
    const client = new ConvexHttpClient(local.NEXT_PUBLIC_CONVEX_URL);
    client.setAuth(jwt);
    const sellerVehicles = await client.query(makeFunctionReference("vehicles:getVehiclesByUser"), { userId: publicVehicle.userId });
    if (!sellerVehicles.some(vehicle => vehicle._id === publicVehicle._id &&
        vehicle.title === manifest.offerVehicleTitle && vehicle.status === "active")) {
      throw new Error("Offer listing does not belong to the tagged seller");
    }
  } finally {
    await clerk.sessions.revokeSession(session.id);
  }
}

async function assertUnrelatedOfferDenial(manifest, local) {
  const clerk = createClerkClient({ secretKey: local.CLERK_SECRET_KEY });
  const withRole = async (role, fn) => {
    const fixture = manifest.users.find(user => user.role === role);
    const user = await clerk.users.getUser(fixture.clerkUserId);
    if (user.privateMetadata?.runId !== (fixture.fixtureRunId || manifest.runId) ||
        user.privateMetadata?.fixtureRole !== role) throw new Error(`${role} fixture tag mismatch`);
    const session = await clerk.sessions.createSession({ userId: user.id });
    try {
      const jwt = (await clerk.sessions.getToken(session.id, "convex", 60)).jwt;
      const client = new ConvexHttpClient(local.NEXT_PUBLIC_CONVEX_URL);
      client.setAuth(jwt);
      return await fn(client);
    } finally {
      await clerk.sessions.revokeSession(session.id);
    }
  };
  const ref = name => makeFunctionReference(name);
  const publicVehicle = await new ConvexHttpClient(local.NEXT_PUBLIC_CONVEX_URL)
    .query(ref("vehicles:getPublicVehicleById"), { id: manifest.offerVehicleId });
  if (!publicVehicle || publicVehicle.status !== "reserved") throw new Error("Expected the tagged Reserved listing");
  const conversation = await withRole("buyer-a", client => client.query(ref("conversations:getConversationByParticipants"), {
    vehicleId: manifest.offerVehicleId, otherUserId: publicVehicle.userId,
  }));
  if (!conversation) throw new Error("Tagged buyer offer conversation missing");
  const threads = await withRole("buyer-a", client => client.query(ref("offers:forConversation"), {
    conversationId: conversation._id, paginationOpts: { cursor: null, numItems: 10 },
  }));
  const accepted = threads.page.find(thread => thread.vehicleId === manifest.offerVehicleId && thread.status === "reserved");
  if (!accepted) throw new Error("Tagged accepted offer missing");
  await withRole("unrelated", async client => {
    if (await client.query(ref("offers:get"), { threadId: accepted.id }) !== null)
      throw new Error("Unrelated account could read the private offer");
    let denied = false;
    try {
      await client.query(ref("offers:forConversation"), { conversationId: conversation._id, paginationOpts: { cursor: null, numItems: 10 } });
    } catch (error) { denied = /Offer unavailable/.test(String(error)); }
    if (!denied) throw new Error("Unrelated account could list private offers");
  });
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
  const { manifest, local, seller, buyerA, buyerB, unrelated } = fixtures();
  const vehicleId = manifest.offerVehicleId;
  await assertOwnedTaggedOfferFixture(manifest, local);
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
      .filter({ hasText: manifest.offerBuyerADisplayName })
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
    const listingData = JSON.parse(await buyerAPage.locator('script[type="application/ld+json"]').textContent());
    expect(listingData.offers.availability).toBe("https://schema.org/Reserved");

    await buyerAPage.goto(`/vehicles?search=${encodeURIComponent(manifest.runId)}`);
    const reservedCard = buyerAPage.getByRole("link", { name: `View ${manifest.offerVehicleTitle}` }).locator("..");
    await expect(reservedCard.getByText("Reserved", { exact: true })).toBeVisible();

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
    await assertUnrelatedOfferDenial(manifest, local);
  } finally {
    await Promise.all(contexts.map(context => context.close()));
  }
});
