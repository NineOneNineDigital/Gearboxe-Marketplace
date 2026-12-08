import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createClerkClient } = require("@clerk/backend");
const { ConvexHttpClient } = require("convex/browser");
const { makeFunctionReference } = require("convex/server");

function fixtures() {
  const manifestPath = process.env.E2E_FIXTURE_MANIFEST;
  const credentialsPath = process.env.E2E_CREDENTIALS_FILE;
  if (!manifestPath || !credentialsPath) throw new Error("Fixture and credential file paths are required");
  if (statSync(credentialsPath).mode & 0o077) throw new Error("Credential file must be private (mode 0600)");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const credentials = JSON.parse(readFileSync(credentialsPath, "utf8"));
  if (manifest.environment !== "development" || !/^[a-f0-9]{24}$/.test(manifest.runId) ||
      manifest.standardVehicleState !== "active" || manifest.enhancedVehicleState !== "active") {
    throw new Error("Two approved development fixtures are required");
  }
  const account = role => {
    const user = manifest.users.find(entry => entry.role === role);
    const auth = credentials[role];
    if (!user || !auth || user.email !== auth.email || !auth.password) throw new Error(`Missing ${role} fixture`);
    return auth;
  };
  return { manifest, seller: account("seller"), buyer: account("buyer-a"), unrelated: account("unrelated") };
}

async function signIn(page, account) {
  await page.goto("/sign-in");
  await page.getByRole("textbox", { name: "Email address" }).fill(account.email);
  await page.getByRole("textbox", { name: "Password" }).fill(account.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/myAccount(?:\?|$)/);
}

async function assertUnrelatedBackendDenial(manifest) {
  const env = Object.fromEntries(readFileSync(new URL("../../.env.local", import.meta.url), "utf8")
    .split(/\r?\n/).filter(line => line && !line.startsWith("#") && line.includes("="))
    .map(line => { const i = line.indexOf("="); return [line.slice(0, i), line.slice(i + 1).trim().replace(/^['"]|['"]$/g, "")]; }));
  if (!env.CLERK_SECRET_KEY?.startsWith("sk_test_") || !env.CONVEX_DEPLOYMENT?.startsWith("dev:") ||
      env.MARKETPLACE_ENV !== "development" || !env.NEXT_PUBLIC_CONVEX_URL?.endsWith(".convex.cloud")) {
    throw new Error("Development providers required for conversation denial check");
  }
  const clerk = createClerkClient({ secretKey: env.CLERK_SECRET_KEY });
  const ref = name => makeFunctionReference(name);
  const withRole = async (role, fn) => {
    const fixture = manifest.users.find(user => user.role === role);
    if (!fixture) throw new Error(`Missing ${role} fixture`);
    const user = await clerk.users.getUser(fixture.clerkUserId);
    if (user.privateMetadata?.runId !== (fixture.fixtureRunId || manifest.runId) || user.privateMetadata?.fixtureRole !== role) {
      throw new Error("Fixture tag mismatch");
    }
    const session = await clerk.sessions.createSession({ userId: user.id });
    try {
      const jwt = (await clerk.sessions.getToken(session.id, "convex", 60)).jwt;
      const client = new ConvexHttpClient(env.NEXT_PUBLIC_CONVEX_URL);
      client.setAuth(jwt);
      return await fn(client);
    } finally { await clerk.sessions.revokeSession(session.id); }
  };
  const publicVehicle = await new ConvexHttpClient(env.NEXT_PUBLIC_CONVEX_URL)
    .query(ref("vehicles:getPublicVehicleById"), { id: manifest.vehicleId });
  if (!publicVehicle) throw new Error("Expected active public fixture");
  const conversation = await withRole("buyer-a", client => client.query(ref("conversations:getConversationByParticipants"), {
    vehicleId: manifest.vehicleId, otherUserId: publicVehicle.userId,
  }));
  if (!conversation) throw new Error("Buyer-seller conversation missing");
  await withRole("unrelated", async client => {
    let denied = false;
    try {
      await client.query(ref("messages:getMessagesByConversation"), {
        conversationId: conversation._id, paginationOpts: { cursor: null, numItems: 10 },
      });
    } catch (error) { denied = /Conversation not found/.test(String(error)); }
    if (!denied) throw new Error("Unrelated account could read the private conversation");
  });
}

test("approved listing is public and buyer-seller messages stay private", async ({ browser }) => {
  test.setTimeout(120_000);
  const { manifest, buyer, seller, unrelated } = fixtures();
  const listingPath = `/vehicles/${manifest.vehicleId}`;
  const exchangeId = randomUUID().slice(0, 8);
  const inquiry = `TEST ONLY inquiry ${manifest.runId} ${exchangeId}`;
  const reply = `TEST ONLY seller reply ${manifest.runId} ${exchangeId}`;

  const publicContext = await browser.newContext();
  const publicPage = await publicContext.newPage();
  await publicPage.goto(listingPath);
  await expect(publicPage.getByRole("heading", { name: manifest.plannedVehicle.title })).toBeVisible();
  await expect(publicPage.getByText(manifest.plannedVehicle.vin)).toBeVisible();
  await expect(publicPage.getByRole("link", { name: "Sign in to contact seller" })).toBeVisible();
  await publicContext.close();

  const buyerContext = await browser.newContext();
  const buyerPage = await buyerContext.newPage();
  await signIn(buyerPage, buyer);
  await buyerPage.goto(listingPath);
  const save = buyerPage.getByRole("button", { name: "Save", exact: true });
  const saved = buyerPage.getByRole("button", { name: "Saved", exact: true });
  await expect(save.or(saved)).toBeVisible();
  if (await save.isVisible()) await save.click();
  await expect(saved).toBeVisible();
  await buyerPage.getByRole("link", { name: "Message seller" }).click();
  const buyerThreadPath = new URL(buyerPage.url()).pathname;
  await buyerPage.getByPlaceholder("Type your message...").fill(inquiry);
  await buyerPage.getByRole("button", { name: "Send message" }).click();
  await expect(buyerPage.getByText(inquiry)).toBeVisible();

  const sellerContext = await browser.newContext();
  const sellerPage = await sellerContext.newPage();
  await signIn(sellerPage, seller);
  await sellerPage.goto("/myAccount/messages");
  await sellerPage.getByRole("link")
    .filter({ hasText: manifest.plannedVehicle.title })
    .filter({ hasText: "Gearboxe Test buyer-a" }).click();
  await expect(sellerPage.getByText(inquiry)).toBeVisible();
  await sellerPage.getByPlaceholder("Type your message...").fill(reply);
  await sellerPage.getByRole("button", { name: "Send message" }).click();
  await expect(sellerPage.getByText(reply)).toBeVisible();
  await expect(buyerPage.getByText(reply)).toBeVisible();

  const unrelatedContext = await browser.newContext();
  const unrelatedPage = await unrelatedContext.newPage();
  await signIn(unrelatedPage, unrelated);
  await unrelatedPage.goto(buyerThreadPath);
  await expect(unrelatedPage.getByText(inquiry)).toHaveCount(0);
  await expect(unrelatedPage.getByText(reply)).toHaveCount(0);
  await assertUnrelatedBackendDenial(manifest);

  await unrelatedContext.close();
  await sellerContext.close();
  await buyerContext.close();
});

test("enhanced-review listing shows its title and lien disclosures publicly", async ({ page }) => {
  const { manifest } = fixtures();
  await page.goto(`/vehicles/${manifest.enhancedVehicleId}`);
  await expect(page.getByRole("heading", { level: 1, name: /TEST ONLY/i })).toBeVisible();
  await expect(page.getByText("Outstanding lien disclosed")).toBeVisible();
  await expect(page.getByText("Rebuilt", { exact: true })).toBeVisible();
  await expect(page.getByText("TEST ONLY: reviewed the synthetic rebuilt-title disclosure", { exact: false })).toHaveCount(0);
});

test("seller can preview, copy and download the approved share kit on mobile", async ({ browser }) => {
  const { manifest, seller } = fixtures();
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    permissions: ["clipboard-read", "clipboard-write"],
    acceptDownloads: true,
  });
  const page = await context.newPage();
  await signIn(page, seller);
  await page.goto("/myAccount/my-listings");
  const listing = page.locator(`#listing-${manifest.vehicleId}`);
  await listing.getByRole("button", { name: `Share ${manifest.plannedVehicle.year} ${manifest.plannedVehicle.make} ${manifest.plannedVehicle.model}` }).click();

  const dialog = page.getByRole("dialog", { name: "Share your listing" });
  await expect(dialog).toBeVisible();
  const post = dialog.getByRole("textbox", { name: "Ready-to-post text preview" });
  await expect(post).toHaveValue(new RegExp(`/vehicles/${manifest.vehicleId}`));
  const previewText = await post.inputValue();
  expect(previewText).not.toContain(manifest.plannedVehicle.vin);
  await dialog.getByRole("button", { name: "Copy post" }).click();
  await expect(dialog.getByRole("status")).toContainText("Post copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(previewText);

  const card = dialog.locator('[aria-label="Photo card preview"]');
  await expect(card.getByRole("img", { name: /Approved lead photo/ })).toBeVisible();
  await expect(card).toContainText(`${manifest.plannedVehicle.year} ${manifest.plannedVehicle.make} ${manifest.plannedVehicle.model}`);
  await expect(card).not.toContainText(/available|reserved/i);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    dialog.getByRole("button", { name: "Download photo card" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe(`gearboxe-${manifest.vehicleId}-photo-card.png`);
  expect(await download.failure()).toBeNull();
  const image = readFileSync(await download.path());
  expect(image.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  await expect(dialog.getByRole("status")).toContainText("Photo card downloaded");
  await download.delete();
  await context.close();
});
