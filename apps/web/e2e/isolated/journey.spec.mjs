import { expect, test } from "@playwright/test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { disposableLocalDeployment } from "../target-guard.mjs";

const require = createRequire(import.meta.url);
const { createClerkClient } = require("@clerk/backend");
const { ConvexHttpClient } = require("convex/browser");
const { makeFunctionReference } = require("convex/server");

const manifest = JSON.parse(readFileSync(process.env.E2E_FIXTURE_MANIFEST, "utf8"));
const credentials = JSON.parse(readFileSync(process.env.E2E_CREDENTIALS_FILE, "utf8"));
const seller = manifest.users?.find(user => user.role === "seller");
const moderator = manifest.users?.find(user => user.role === "moderator");
const buyer = manifest.users?.find(user => user.role === "buyer-a");
const buyerB = manifest.users?.find(user => user.role === "buyer-b");
const unrelated = manifest.users?.find(user => user.role === "unrelated");
if (manifest.environment !== "development" || !/^[a-f0-9]{24}$/.test(manifest.runId) ||
    seller?.email !== credentials.seller?.email || !credentials.seller.password ||
    moderator?.email !== credentials.moderator?.email || !credentials.moderator.password ||
    buyer?.email !== credentials["buyer-a"]?.email || !credentials["buyer-a"].password ||
    buyer.emailVerified !== true || buyer.phoneVerified !== null ||
    buyerB?.email !== credentials["buyer-b"]?.email || !credentials["buyer-b"].password ||
    buyerB.emailVerified !== true ||
    unrelated?.email !== credentials.unrelated?.email || !credentials.unrelated.password) {
  throw new Error("Tagged development seller, moderator, buyer and unrelated credentials are required");
}

async function signInMarketplace(page, account) {
  await page.goto("/sign-in", { waitUntil: "domcontentloaded" });
  await page.getByRole("textbox", { name: "Email address" }).fill(account.email);
  await page.getByRole("textbox", { name: "Password" }).fill(account.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/myAccount(?:\?|$)/);
}
async function withFixtureRole(role, operation) {
  return withFixtureToken(role, async jwt => {
    const client = new ConvexHttpClient(process.env.E2E_CONVEX_URL);
    client.setAuth(jwt);
    return operation(client);
  });
}

async function withFixtureToken(role, operation) {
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
    return await operation(jwt);
  } finally {
    await clerk.sessions.revokeSession(session.id);
  }
}

function localConvexCli(args) {
  const cwd = fileURLToPath(new URL("../..", import.meta.url));
  const local = Object.fromEntries(readFileSync(new URL("../../.env.local", import.meta.url), "utf8")
    .split(/\r?\n/).filter(line => line && !line.startsWith("#") && line.includes("="))
    .map(line => { const i = line.indexOf("="); return [line.slice(0, i), line.slice(i + 1).trim()]; }));
  if (process.env.E2E_ISOLATED_BACKEND !== "1" || process.env.MARKETPLACE_ENV !== "development" ||
      process.env.E2E_TARGET_KIND !== "local" || process.env.VERCEL ||
      !disposableLocalDeployment(local.CONVEX_DEPLOYMENT, process.env) ||
      local.NEXT_PUBLIC_CONVEX_URL !== "http://127.0.0.1:3210" ||
      process.env.E2E_CONVEX_URL !== local.NEXT_PUBLIC_CONVEX_URL ||
      process.env.CONVEX_DEPLOY_KEY || process.env.CONVEX_DEPLOYMENT ||
      process.env.CONVEX_SELF_HOSTED_URL || process.env.CONVEX_SELF_HOSTED_ADMIN_KEY) {
    throw new Error("Local Convex test command requires a disposable loopback backend");
  }
  if (args.some(arg => ["--prod", "--preview-name", "--deployment-name"].includes(arg))) {
    throw new Error("Local Convex test command cannot select a hosted deployment");
  }
  const env = { ...process.env };
  for (const key of ["CONVEX_DEPLOY_KEY", "CONVEX_DEPLOYMENT", "CONVEX_SELF_HOSTED_URL",
    "CONVEX_SELF_HOSTED_ADMIN_KEY", "CONVEX_URL", "NEXT_PUBLIC_CONVEX_URL",
    "CLERK_SECRET_KEY", "E2E_CREDENTIALS_FILE"]) delete env[key];
  const result = spawnSync("pnpm", ["exec", "convex", ...args], {
    cwd, env, encoding: "utf8", timeout: args[0] === "import" ? 120_000 : 45_000,
    maxBuffer: 1024 * 1024,
  });
  if (result.status !== 0) throw new Error(`Guarded local Convex ${args[0]} command failed`);
  return result.stdout.trim();
}

function expireFixtureListingLocally(id) {
  const readVehicles = () => JSON.parse(localConvexCli(["data", "vehicles", "--limit", "50", "--format", "jsonArray"]));
  const rows = readVehicles();
  assert.equal(rows.length, 1, "Expiry import requires only the tagged listing in disposable local data");
  assert.equal(rows[0]._id, id);
  const originalCreatedAt = rows[0]._creationTime;
  const dueAt = Date.now() - 1_000;
  const directory = mkdtempSync(join(tmpdir(), "gearboxe-local-expiry-"));
  const file = join(directory, "vehicles.json");
  try {
    writeFileSync(file, JSON.stringify([{ ...rows[0], availabilityDueAt: dueAt }]), { mode: 0o600 });
    localConvexCli(["import", "--table", "vehicles", "--replace", "--yes", file]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
  const imported = readVehicles();
  assert.equal(imported.length, 1);
  assert.equal(imported[0]._id, id);
  assert.equal(imported[0]._creationTime, originalCreatedAt);
  assert.equal(imported[0].availabilityDueAt, dueAt);
  localConvexCli(["run", "vehicles:checkAvailability", JSON.stringify({ id, dueAt })]);
  const expired = readVehicles();
  assert.equal(expired[0].status, "archived");
  assert.equal(expired[0].availabilityExpiredAt, dueAt);
}

function deleteFixtureSellerFromLocalConvex() {
  localConvexCli(["run", "users:deleteFromClerk",
    JSON.stringify({ clerkUserId: seller.clerkUserId })]);
}

test(process.env.E2E_ISOLATED_ACTIVE_DELETE === "1"
  ? "active listing deletion revokes public routes but preserves private photo history"
  : "verified seller submits a five-photo listing while draft and pending remain private", async ({ page, browser }) => {
  if (process.env.E2E_ISOLATED_OFFERS !== "true") {
    throw new Error("Set E2E_ISOLATED_OFFERS=true and enable OFFERS_ENABLED on the disposable local backend");
  }
  // This ordered journey includes a second browser-side moderation round trip.
  test.setTimeout(540_000);
  const startedAt = Date.now();
  const checkpoint = label => test.info().annotations.push({
    type: "safe-checkpoint", description: `${label} (+${Date.now() - startedAt}ms)`,
  });
  const suffix = randomUUID().replaceAll("-", "").slice(0, 11).toUpperCase();
  const title = `TEST ONLY Isolated Draft ${manifest.runId} ${suffix}`;
  const vin = `1GTEST${suffix}`;
  const wantedTitle = `TEST ONLY Wanted Civic ${manifest.runId} ${suffix}`;
  const wantedBuyer = await browser.newContext();
  let wantedRequestId;
  let wantedThreadPath;
  let wantedPhotoId;
  try {
    const buyerWantedPage = await wantedBuyer.newPage();
    await signInMarketplace(buyerWantedPage, credentials["buyer-a"]);
    await buyerWantedPage.goto("/myAccount/my-requests");
    await buyerWantedPage.getByRole("textbox", { name: "Title *" }).fill(wantedTitle);
    await buyerWantedPage.getByRole("spinbutton", { name: "Maximum budget, USD *" }).fill("16000");
    await buyerWantedPage.getByRole("textbox", { name: "Private ZIP code *" }).fill("27601");
    await buyerWantedPage.getByRole("textbox", { name: "Make" }).fill("Honda");
    await buyerWantedPage.getByRole("textbox", { name: "Model" }).fill("Civic");
    await buyerWantedPage.getByRole("spinbutton", { name: "Maximum mileage" }).fill("40000");
    await buyerWantedPage.getByRole("button", { name: "Post request" }).click();
    await expect(buyerWantedPage.getByText("Your request is live.")).toBeVisible();
    const wantedRequests = await withFixtureRole("buyer-a", client => client.query(
      makeFunctionReference("wanted:mine"), {}));
    wantedRequestId = wantedRequests.current.find(request => request.title === wantedTitle)?._id;
    assert.ok(wantedRequestId, "Tagged wanted request should be active");
    checkpoint("buyer posted wanted request with private ZIP");
  } finally {
    await wantedBuyer.close();
  }
  await signInMarketplace(page, credentials.seller);
  checkpoint("seller authenticated");

  await page.goto("/wanted");
  const wantedCard = page.locator(`#request-${wantedRequestId}`);
  await expect(wantedCard).toBeVisible();
  await expect(wantedCard.getByText("27601")).toHaveCount(0);
  await wantedCard.getByRole("button", { name: "Respond privately" }).click();
  const wantedForm = wantedCard.getByRole("form", { name: `Respond to ${wantedTitle}` });
  await expect(wantedForm.getByText("You can respond without publishing a listing.")).toBeVisible();
  await expect(wantedForm.getByLabel("Autofill from one of your approved listings")).toHaveCount(0);
  await wantedForm.getByRole("spinbutton", { name: "Year *" }).fill("2020");
  await wantedForm.getByRole("textbox", { name: "Make *" }).fill("Honda");
  await wantedForm.getByRole("textbox", { name: "Model *" }).fill("Civic");
  await wantedForm.getByRole("spinbutton", { name: "Asking price, USD *" }).fill("18000");
  await wantedForm.getByRole("spinbutton", { name: "Approximate mileage *" }).fill("45000");
  await wantedForm.getByRole("textbox", { name: "City *" }).fill("Raleigh");
  await wantedForm.getByRole("textbox", { name: "State *" }).fill("NC");
  await expect(wantedForm.getByText(/Check your .* against this buyer.s request/)).toBeVisible();
  const wantedReply = `TEST ONLY vehicle exceeds the buyer budget and mileage ${manifest.runId} ${suffix}`;
  await wantedForm.getByRole("textbox", { name: "Short message *" }).fill(wantedReply);
  const wantedSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480"><rect width="640" height="480" fill="#3b617f"/><text x="24" y="90" fill="white" font-size="35">TEST ONLY wanted photo</text></svg>`;
  await wantedForm.getByLabel("Private photos (optional, up to 10)").setInputFiles({
    name: "test-wanted-private.png", mimeType: "image/png", buffer: await sharp(Buffer.from(wantedSvg)).png().toBuffer(),
  });
  await expect(wantedForm.getByRole("img", { name: "Selected photo 1: test-wanted-private.png" })).toBeVisible();
  await wantedForm.getByRole("button", { name: "Send private response" }).click();
  await expect(page).toHaveURL(/\/myAccount\/wanted-messages\/[^/]+$/);
  wantedThreadPath = new URL(page.url()).pathname;
  await expect(page.getByText(wantedReply)).toBeVisible();
  await expect(page.getByRole("img", { name: "Private vehicle photo 1" })).toBeVisible();
  const wantedMessages = await withFixtureRole("buyer-a", client => client.query(
    makeFunctionReference("wantedConversations:listMessages"), {
      conversationId: wantedThreadPath.split("/").at(-1), paginationOpts: { cursor: null, numItems: 10 },
    }));
  wantedPhotoId = wantedMessages.page[0]?.photoIds[0];
  assert.ok(wantedPhotoId, "Wanted response should attach its private photo");
  const wantedMediaUrl = `${process.env.E2E_CONVEX_SITE_URL}/wanted-media/photo?id=${encodeURIComponent(wantedPhotoId)}`;
  assert.equal((await fetch(wantedMediaUrl)).status, 404);
  assert.equal((await withFixtureToken("unrelated", jwt => fetch(wantedMediaUrl, {
    headers: { Authorization: `Bearer ${jwt}` },
  }))).status, 404);
  assert.equal((await withFixtureToken("buyer-a", jwt => fetch(wantedMediaUrl, {
    headers: { Authorization: `Bearer ${jwt}` },
  }))).status, 200);
  checkpoint("unlisted seller replied with private photo and mismatch prompt; unrelated access denied");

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
    const rejectedPage = await browser.newPage();
    try {
      await rejectedPage.goto(`/vehicles/${id}`);
      await expect(rejectedPage.getByRole("heading", { name: "Listing unavailable" })).toBeVisible();
      await expect(rejectedPage.getByText(title)).toHaveCount(0);
      await expect(rejectedPage.getByText(vin)).toHaveCount(0);
      await expect(rejectedPage.getByText("rejected", { exact: true })).toHaveCount(0);
      checkpoint("rejected listing uses generic public fallback");
    } finally {
      await rejectedPage.close();
    }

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

  await page.goto(wantedThreadPath);
  const shareListing = page.getByLabel("Share one of your approved listings");
  await expect(shareListing).toBeVisible();
  await shareListing.selectOption(id);
  const sharedUrl = new URL(`/vehicles/${id}`, process.env.E2E_BASE_URL).href;
  await expect(page.getByRole("textbox", { name: "Message" })).toHaveValue(sharedUrl);
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByText(sharedUrl)).toBeVisible();
  await withFixtureRole("buyer-a", client => client.mutation(
    makeFunctionReference("wanted:close"), { id: wantedRequestId }));
  const closedWanted = await withFixtureRole("buyer-a", client => client.query(
    makeFunctionReference("wanted:mine"), {}));
  assert.ok(closedWanted.past.some(request => request._id === wantedRequestId));
  const wantedAfterClose = await browser.newContext();
  try {
    const buyerWantedPage = await wantedAfterClose.newPage();
    await signInMarketplace(buyerWantedPage, credentials["buyer-a"]);
    await buyerWantedPage.goto(wantedThreadPath);
    await expect(buyerWantedPage.getByText(wantedTitle).first()).toBeVisible();
    await expect(buyerWantedPage.getByText("Budget up to $16,000")).toBeVisible();
    await expect(buyerWantedPage.getByText(wantedReply)).toBeVisible();
    await expect(buyerWantedPage.getByText(sharedUrl)).toBeVisible();
    const privateWantedImage = buyerWantedPage.getByRole("img", { name: "Private vehicle photo 1" });
    await expect(privateWantedImage).toBeVisible();
    await expect.poll(() => privateWantedImage.evaluate(image => image.complete && image.naturalWidth > 0)).toBe(true);
  } finally {
    await wantedAfterClose.close();
  }
  checkpoint("approved listing shared later; closed request preserved buyer snapshot and private photo");

  const publicListing = await browser.newContext();
  try {
    const publicPage = await publicListing.newPage();
    await publicPage.goto("/vehicles", { waitUntil: "domcontentloaded", timeout: 30_000 });
    const discoveredListing = publicPage.locator(`a[href="/vehicles/${id}"]`).first();
    await expect(discoveredListing).toBeVisible();
    await discoveredListing.click();
    await expect(publicPage).toHaveURL(new RegExp(`/vehicles/${id}$`));
    await expect(publicPage.getByRole("heading", { name: title })).toBeVisible();
    await expect(publicPage.getByText(vin)).toBeVisible();
    checkpoint("public inventory discovery and VIN verified");

    await withFixtureRole("seller", client => client.mutation(
      makeFunctionReference("vehicles:changeVehicleStatus"), { id, status: "withdrawn" }));
    await publicPage.goto(`/vehicles/${id}`);
    await expect(publicPage.getByRole("heading", { name: "Listing unavailable" })).toBeVisible();
    await expect(publicPage.getByText(title)).toHaveCount(0);
    await expect(publicPage.getByText(vin)).toHaveCount(0);
    await expect(publicPage.getByText("withdrawn", { exact: true })).toHaveCount(0);
    checkpoint("withdrawn listing uses generic public fallback");
    await withFixtureRole("seller", client => client.mutation(
      makeFunctionReference("vehicles:changeVehicleStatus"), { id, status: "draft" }));
    await withFixtureRole("seller", client => client.mutation(
      makeFunctionReference("vehicles:changeVehicleStatus"), { id, status: "pending" }));
    await withFixtureRole("moderator", client => client.mutation(
      makeFunctionReference("vehicles:approveVehicle"), { id }));
    await publicPage.reload();
    await expect(publicPage.getByRole("heading", { name: title })).toBeVisible();

    await withFixtureRole("moderator", client => client.mutation(
      makeFunctionReference("trust:takedownListing"), { vehicleId: id, reason: "false_information" }));
    await publicPage.goto(`/vehicles/${id}`);
    await expect(publicPage.getByRole("heading", { name: "Listing unavailable" })).toBeVisible();
    await expect(publicPage.getByText(title)).toHaveCount(0);
    await expect(publicPage.getByText(vin)).toHaveCount(0);
    await expect(publicPage.getByText("removed", { exact: true })).toHaveCount(0);
    checkpoint("moderation removal uses generic public fallback");
    await withFixtureRole("moderator", client => client.mutation(
      makeFunctionReference("trust:restoreListing"), { vehicleId: id, reason: "TEST ONLY restore after public fallback check" }));
    await withFixtureRole("moderator", client => client.mutation(
      makeFunctionReference("vehicles:approveVehicle"), { id }));
    await publicPage.reload();
    await expect(publicPage.getByRole("heading", { name: title })).toBeVisible();
    checkpoint("restored listing public after review");

    expireFixtureListingLocally(id);
    await publicPage.goto(`/vehicles/${id}`);
    await expect(publicPage.getByRole("heading", { name: "Listing unavailable" })).toBeVisible();
    await expect(publicPage.getByText(title)).toHaveCount(0);
    await expect(publicPage.getByText(vin)).toHaveCount(0);
    await expect(publicPage.getByText("expired", { exact: true })).toHaveCount(0);
    checkpoint("expired listing uses generic public fallback");
    await withFixtureRole("seller", client => client.mutation(
      makeFunctionReference("vehicles:changeVehicleStatus"), { id, status: "draft" }));
    await withFixtureRole("seller", client => client.mutation(
      makeFunctionReference("vehicles:changeVehicleStatus"), { id, status: "pending" }));
    await withFixtureRole("moderator", client => client.mutation(
      makeFunctionReference("vehicles:approveVehicle"), { id }));
    await publicPage.reload();
    await expect(publicPage.getByRole("heading", { name: title })).toBeVisible();
    checkpoint("expired listing reopened through fresh moderation");
  } finally {
    await publicListing.close();
  }

  const buyerContext = await browser.newContext();
  const buyerBContext = await browser.newContext();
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

    await buyerPage.getByLabel("Front", { exact: true }).check();
    await buyerPage.getByRole("button", { name: "Send private photo request" }).click();
    await expect(buyerPage.getByText("Your private photo request was sent to the seller.")).toBeVisible();
    const photoConversation = await withFixtureRole("buyer-a", client => client.query(
      makeFunctionReference("conversations:getConversationByParticipants"), { vehicleId: id, otherUserId: sellerId }));
    assert.ok(photoConversation, "Buyer conversation should exist for private photo request");
    const photoRequest = await withFixtureRole("buyer-a", client => client.query(
      makeFunctionReference("photoRequests:listHistory"), {
        conversationId: photoConversation._id, paginationOpts: { cursor: null, numItems: 10 },
      }));
    assert.equal(photoRequest.page.length, 1);
    const requestId = photoRequest.page[0]._id;
    await page.reload();
    const photoReply = page.getByRole("textbox", { name: "Reply privately" });
    await expect(photoReply).toBeVisible();
    await photoReply.fill(`TEST ONLY private photo reply ${manifest.runId} ${suffix}`);
    const privateSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480"><rect width="640" height="480" fill="#2d5c78"/><text x="24" y="90" fill="white" font-size="35">TEST ONLY private photo</text></svg>`;
    const privateImage = await sharp(Buffer.from(privateSvg)).png().toBuffer();
    const unselectedSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480"><rect width="640" height="480" fill="#725c44"/><text x="24" y="90" fill="white" font-size="35">TEST ONLY unselected photo</text></svg>`;
    const unselectedImage = await sharp(Buffer.from(unselectedSvg)).png().toBuffer();
    await page.getByLabel("Private reply photos (optional, up to 10)").setInputFiles([
      { name: "test-private.png", mimeType: "image/png", buffer: privateImage },
      { name: "test-unselected.png", mimeType: "image/png", buffer: unselectedImage },
    ]);
    await page.getByRole("button", { name: "Send reply", exact: true }).click();
    await expect(page.getByText("Reply sent privately.")).toBeVisible();
    await expect(buyerPage.getByRole("img", { name: "Private vehicle photo 1" })).toBeVisible();
    const privateEntries = await withFixtureRole("buyer-a", client => client.query(
      makeFunctionReference("photoRequests:listEntries"), {
        requestId, paginationOpts: { cursor: null, numItems: 10 },
      }));
    const privatePhotoIds = privateEntries.page.find(entry => entry.kind === "reply")?.photoIds ?? [];
    assert.equal(privatePhotoIds.length, 2, "Private seller reply should contain two photos");
    const [privatePhotoId, unselectedPhotoId] = privatePhotoIds;
    assert.ok(privatePhotoId, "Private seller reply should contain a photo");
    const mediaUrl = `${process.env.E2E_CONVEX_SITE_URL}/photo-request-media/photo?id=${encodeURIComponent(privatePhotoId)}`;
    checkpoint("buyer requested and rendered seller private photo");

    const publicBeforeSelection = await withFixtureRole("buyer-a", client => client.query(
      makeFunctionReference("vehicles:getPublicVehicleById"), { id }));
    assert.ok(publicBeforeSelection, "Approved listing should remain public during photo review");
    const publicPhotoCount = publicBeforeSelection.photos.length;
    const photoList = page.getByRole("list", { name: "Private reply photos" }).first();
    await expect(photoList.getByRole("listitem")).toHaveCount(2);
    const selectedPhoto = photoList.getByRole("listitem").first();
    await selectedPhoto.getByRole("button", { name: "Select for public review" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Add a caption before selecting" })).toBeVisible();
    const publicCaption = `TEST ONLY selected photo ${manifest.runId} ${suffix}`;
    await selectedPhoto.getByRole("textbox", { name: "Caption for public listing" }).fill(publicCaption);
    await selectedPhoto.getByRole("button", { name: "Select for public review" }).click();
    await expect(page.getByText("Photo submitted for independent review. It remains private until approved.")).toBeVisible();
    await expect(selectedPhoto.getByText("pending", { exact: true })).toBeVisible();
    const publicWhilePending = await withFixtureRole("buyer-a", client => client.query(
      makeFunctionReference("vehicles:getPublicVehicleById"), { id }));
    assert.equal(publicWhilePending?.photos.length, publicPhotoCount);
    assert.equal(publicWhilePending?.photoCaptions.includes(publicCaption), false);
    checkpoint("seller selected one private photo while approved listing stayed live");

    const photoReviewContext = await browser.newContext();
    try {
      const reviewPage = await photoReviewContext.newPage();
      await reviewPage.goto("http://localhost:3002/sign-in");
      await reviewPage.getByRole("textbox", { name: "Email address" }).fill(credentials.moderator.email);
      await reviewPage.getByRole("textbox", { name: "Password" }).fill(credentials.moderator.password);
      await reviewPage.getByRole("button", { name: "Sign in", exact: true }).click();
      await expect(reviewPage).toHaveURL(/localhost:3002\/(?:admin)?(?:\?|$)/);
      await reviewPage.goto("http://localhost:3002/admin/photo-reviews");
      await expect(reviewPage.getByRole("heading", { name: "Selected photo reviews" })).toBeVisible();
      const reviewCard = reviewPage.locator("section").filter({ hasText: title }).filter({ hasText: publicCaption });
      await expect(reviewCard).toBeVisible();
      await reviewCard.getByRole("button", { name: "View private photo" }).click();
      const moderatorPhoto = reviewCard.getByRole("img", { name: "Seller-selected private reply photo for moderation" });
      await expect(moderatorPhoto).toBeVisible();
      await expect.poll(() => moderatorPhoto.evaluate(image => image.complete && image.naturalWidth > 0)).toBe(true);
      await reviewCard.getByRole("button", { name: "Approve public addition" }).click();
      await expect(reviewPage.getByText("Photo approved and added to the public listing.")).toBeVisible();
    } finally {
      await photoReviewContext.close();
    }
    const publicAfterApproval = await withFixtureRole("buyer-a", client => client.query(
      makeFunctionReference("vehicles:getPublicVehicleById"), { id }));
    assert.equal(publicAfterApproval?.photos.length, publicPhotoCount + 1);
    assert.equal(publicAfterApproval?.photoCaptions.filter(caption => caption === publicCaption).length, 1);
    assert.equal(JSON.stringify(publicAfterApproval).includes(privatePhotoId), false);
    assert.equal(JSON.stringify(publicAfterApproval).includes(unselectedPhotoId), false);
    const addedPhotoUrl = publicAfterApproval.photos.at(-1);
    assert.ok(addedPhotoUrl, "Approved photo should have a public URL");
    const publicPhotoPage = await browser.newPage();
    try {
      await publicPhotoPage.goto(`/vehicles/${id}`);
      await publicPhotoPage.getByRole("button", { name: `Show photo ${publicPhotoCount + 1}` }).click();
      await expect(publicPhotoPage.getByText(publicCaption)).toBeVisible();
      const publicUrl = new URL(addedPhotoUrl);
      if (publicUrl.protocol === "http:" && publicUrl.origin === process.env.E2E_CONVEX_URL &&
          publicUrl.pathname.startsWith("/api/storage/")) {
        // The disposable backend serves HTTP. The product deliberately renders
        // its unavailable fallback for non-HTTPS public images.
        await expect(publicPhotoPage.getByText(/This photo couldn.t be loaded/)).toBeVisible();
        const storedPhoto = await fetch(addedPhotoUrl);
        assert.equal(storedPhoto.status, 200);
        assert.match(storedPhoto.headers.get("content-type") ?? "", /^image\//);
        assert.ok((await storedPhoto.arrayBuffer()).byteLength > 0);
      } else {
        assert.equal(publicUrl.protocol, "https:", "Unexpected public photo origin");
        const publishedImage = publicPhotoPage.getByRole("img", { name: publicCaption }).first();
        await expect(publishedImage).toBeVisible();
        await expect.poll(() => publishedImage.evaluate(image => image.complete && image.naturalWidth > 0)).toBe(true);
      }
    } finally {
      await publicPhotoPage.close();
    }
    const unselectedUrl = `${process.env.E2E_CONVEX_SITE_URL}/photo-request-media/photo?id=${encodeURIComponent(unselectedPhotoId)}`;
    assert.equal((await fetch(unselectedUrl)).status, 404);
    assert.equal((await withFixtureToken("buyer-a", jwt => fetch(unselectedUrl, {
      headers: { Authorization: `Bearer ${jwt}` },
    }))).status, 200);
    assert.equal((await withFixtureToken("unrelated", jwt => fetch(unselectedUrl, {
      headers: { Authorization: `Bearer ${jwt}` },
    }))).status, 404);
    checkpoint("independent moderator approved one public addition; other photo stayed private");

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
    assert.equal((await fetch(mediaUrl)).status, 404);
    const unrelatedPhotoBeforeDeletion = await withFixtureToken("unrelated", jwt => fetch(mediaUrl, {
      headers: { Authorization: `Bearer ${jwt}` },
    }));
    assert.equal(unrelatedPhotoBeforeDeletion.status, 404);
    checkpoint("unrelated conversation access denied");

    if (process.env.E2E_ISOLATED_ACTIVE_DELETE === "1") {
      const publicContext = await browser.newContext();
      try {
        const publicPage = await publicContext.newPage();
        await publicPage.goto(`/vehicles/${id}`);
        await expect(publicPage.getByRole("heading", { name: title })).toBeVisible();
        await expect(publicPage.locator('script[type="application/ld+json"]')).toHaveCount(1);
        await publicPage.goto(`/vehicles?search=${encodeURIComponent(manifest.runId)}`);
        await expect(publicPage.getByRole("link", { name: `View ${title}` }).first()).toBeVisible();
        checkpoint("active listing visible by public direct link and search before deletion");

        deleteFixtureSellerFromLocalConvex();
        await publicPage.goto(`/vehicles/${id}`, { waitUntil: "domcontentloaded" });
        await expect(publicPage.getByRole("heading", { name: "Listing unavailable" })).toBeVisible();
        await expect(publicPage.getByText(title)).toHaveCount(0);
        await expect(publicPage.getByText(vin)).toHaveCount(0);
        await expect(publicPage.locator('script[type="application/ld+json"]')).toHaveCount(0);
        await expect(publicPage.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
        await expect(publicPage).toHaveTitle("Vehicle listing | Gearboxe");
        checkpoint("shared direct link and SEO metadata revoked after active seller deletion");

        await publicPage.goto(`/vehicles?search=${encodeURIComponent(manifest.runId)}`);
        await expect(publicPage.getByRole("heading", { name: "No vehicles match that search." })).toBeVisible();
        await expect(publicPage.getByRole("link", { name: `View ${title}` })).toHaveCount(0);
        await expect(publicPage.getByText(title)).toHaveCount(0);
        checkpoint("active listing removed from public search after seller deletion");

        await buyerPage.goto(threadPath, { waitUntil: "domcontentloaded" });
        await expect(buyerPage.getByRole("heading", { name: "Conversation with Deleted account" })).toBeVisible();
        await expect(buyerPage.getByText(inquiry)).toBeVisible();
        await expect(buyerPage.getByText(reply)).toBeVisible();
        await expect(buyerPage.getByText("This participant deleted their account. The existing request history and private photos remain readable, but the conversation is read only.")).toBeVisible();
        const survivorImage = buyerPage.getByRole("img", { name: "Private vehicle photo 1" });
        await expect(survivorImage).toBeVisible();
        await expect.poll(() => survivorImage.evaluate(image => image.complete && image.naturalWidth > 0)).toBe(true);
        await expect(buyerPage.getByRole("textbox", { name: "Message" })).toBeDisabled();
        await expect(buyerPage.getByRole("button", { name: "Send message" })).toBeDisabled();
        await expect(buyerPage.getByRole("textbox", { name: "Reply privately" })).toHaveCount(0);
        const survivorPhoto = await withFixtureToken("buyer-a", jwt => fetch(mediaUrl, {
          headers: { Authorization: `Bearer ${jwt}` },
        }));
        assert.equal(survivorPhoto.status, 200);
        assert.match(survivorPhoto.headers.get("content-type") ?? "", /^image\//);
        assert.ok((await survivorPhoto.arrayBuffer()).byteLength > 0);
        assert.equal((await fetch(mediaUrl)).status, 404);
        const unrelatedPhoto = await withFixtureToken("unrelated", jwt => fetch(mediaUrl, {
          headers: { Authorization: `Bearer ${jwt}` },
        }));
        assert.equal(unrelatedPhoto.status, 404);
        await assert.rejects(withFixtureRole("buyer-a", client => client.mutation(
          makeFunctionReference("photoRequests:followUp"), { requestId, content: "TEST ONLY forbidden follow-up" })),
        /Photo request unavailable|Messaging unavailable|deleted/i);
        checkpoint("surviving buyer retains read-only private photo after active listing deletion");
      } finally {
        await publicContext.close();
      }
      return;
    }

    const buyerBPage = await buyerBContext.newPage();
    await signInMarketplace(buyerBPage, credentials["buyer-b"]);
    await buyerBPage.goto(`/vehicles/${id}`);
    await buyerBPage.getByRole("button", { name: "Make an offer" }).click();
    await buyerBPage.getByRole("textbox", { name: "Offer amount (USD)" }).fill("17000");
    await buyerBPage.getByRole("button", { name: "Submit offer" }).click();
    await expect(buyerBPage).toHaveURL(new RegExp(`/myAccount/messages/${id}/`));
    const buyerBThreadPath = new URL(buyerBPage.url()).pathname;
    await expect(buyerBPage.getByRole("heading", { name: "Private offer:", exact: false })).toBeVisible();

    await buyerPage.goto(`/vehicles/${id}`);
    await buyerPage.getByRole("button", { name: "Make an offer" }).click();
    await buyerPage.getByRole("textbox", { name: "Offer amount (USD)" }).fill("18000");
    await buyerPage.getByRole("button", { name: "Submit offer" }).click();
    await expect(buyerPage).toHaveURL(new RegExp(`/myAccount/messages/${id}/`));
    checkpoint("two verified buyers submitted private whole-dollar offers");

    await page.reload();
    const sellerOffer = page.getByRole("region", { name: "Private offer" }).filter({ hasText: "$18,000" });
    await expect(sellerOffer).toBeVisible();
    await sellerOffer.getByRole("button", { name: "Counteroffer" }).click();
    await sellerOffer.getByRole("textbox", { name: "Counteroffer amount (USD)" }).fill("17500");
    await sellerOffer.getByRole("button", { name: "Confirm counteroffer" }).click();
    await expect(sellerOffer.getByRole("heading", { name: "Private offer: $17,500" })).toBeVisible();
    await buyerPage.goto(threadPath);
    const counter = buyerPage.getByRole("region", { name: "Private offer" }).filter({ hasText: "$17,500" });
    await counter.getByRole("button", { name: "Accept" }).click();
    await counter.getByRole("button", { name: "Confirm accept" }).click();
    await expect(counter.getByText("reserved", { exact: true })).toBeVisible();
    checkpoint("seller countered and buyer accepted nonbinding offer");

    await buyerPage.goto(`/vehicles/${id}`);
    await expect(buyerPage.getByText("This vehicle is Reserved under a nonbinding agreement in principle", { exact: false })).toBeVisible();
    await expect(buyerPage.getByRole("button", { name: "Make an offer" })).toHaveCount(0);
    const listingData = JSON.parse(await buyerPage.locator('script[type="application/ld+json"]').textContent());
    assert.equal(listingData.offers.availability, "https://schema.org/Reserved");
    await buyerPage.goto(`/vehicles?search=${encodeURIComponent(manifest.runId)}`);
    const reservedCard = buyerPage.getByRole("link", { name: `View ${title}` }).locator("..");
    await expect(reservedCard.getByText("Reserved", { exact: true }).first()).toBeVisible();
    await buyerBPage.goto(buyerBThreadPath);
    const outstanding = buyerBPage.getByRole("region", { name: "Private offer" }).filter({ hasText: "$17,000" });
    await expect(outstanding.getByText("This vehicle is Reserved. Your proposal remains visible", { exact: false })).toBeVisible();
    await expect(outstanding.getByRole("button", { name: /Accept|Counteroffer|Withdraw|Decline/ })).toHaveCount(0);
    await buyerBPage.goto(`/vehicles/${id}`);
    await expect(buyerBPage.getByRole("link", { name: "Ask about availability" })).toBeVisible();
    await expect(buyerBPage.getByRole("button", { name: "Make an offer" })).toHaveCount(0);
    await buyerBPage.getByRole("link", { name: "Ask about availability" }).click();
    const availabilityQuestion = `TEST ONLY availability question ${manifest.runId} ${suffix}`;
    await buyerBPage.getByPlaceholder("Type your message...").fill(availabilityQuestion);
    await buyerBPage.getByRole("button", { name: "Send message" }).click();
    await expect(buyerBPage.getByText(availabilityQuestion)).toBeVisible();
    const threads = await withFixtureRole("buyer-a", client => client.query(
      makeFunctionReference("offers:forConversation"), { conversationId: conversation._id, paginationOpts: { cursor: null, numItems: 10 } }));
    const accepted = threads.page.find(thread => thread.vehicleId === id && thread.status === "reserved");
    assert.ok(accepted, "Accepted private offer should exist");
    await assert.rejects(withFixtureRole("buyer-a", client => client.mutation(
      makeFunctionReference("offers:respond"), { threadId: accepted.id, version: accepted.version - 1, action: "accept" })),
    /This offer changed/);
    const buyerBConversation = await withFixtureRole("buyer-b", client => client.query(
      makeFunctionReference("conversations:getConversationByParticipants"), { vehicleId: id, otherUserId: sellerId }));
    assert.ok(buyerBConversation, "Competing buyer conversation should exist");
    const sellerThreads = await withFixtureRole("seller", client => client.query(
      makeFunctionReference("offers:forConversation"), { conversationId: buyerBConversation._id, paginationOpts: { cursor: null, numItems: 10 } }));
    const competing = sellerThreads.page.find(thread => thread.vehicleId === id && thread.status === "open");
    assert.ok(competing, "Competing offer should remain open");
    assert.deepEqual(competing.allowedActions, []);
    await assert.rejects(withFixtureRole("seller", client => client.mutation(
      makeFunctionReference("offers:respond"), { threadId: competing.id, version: competing.version, action: "accept" })),
    /no longer accepts responses/);
    assert.equal(await withFixtureRole("unrelated", client => client.query(
      makeFunctionReference("offers:get"), { threadId: accepted.id })), null);
    const sellerNotices = await withFixtureRole("seller", client => client.query(
      makeFunctionReference("notifications:list"), { paginationOpts: { cursor: null, numItems: 50 } }));
    const buyerNotices = await withFixtureRole("buyer-a", client => client.query(
      makeFunctionReference("notifications:list"), { paginationOpts: { cursor: null, numItems: 50 } }));
    assert.ok(sellerNotices.page.some(notice => notice.kind === "offer_submitted"));
    assert.ok(sellerNotices.page.some(notice => notice.kind === "offer_accepted"));
    assert.ok(buyerNotices.page.some(notice => notice.kind === "offer_countered"));
    for (const notice of [...sellerNotices.page, ...buyerNotices.page].filter(row => row.kind.startsWith("offer_"))) {
      assert.equal(notice.message, "There is an update to a private vehicle offer. Sign in to see the details.");
    }
    const offerDeliveries = await withFixtureRole("moderator", client => client.query(
      makeFunctionReference("notifications:adminDeliveries"), { paginationOpts: { cursor: null, numItems: 50 } }));
    assert.ok(offerDeliveries.page.filter(row => row.category === "messages" && row.userId === sellerId).length >= 3);
    checkpoint("reserved listing public, competing offer inactive, availability message sent, offer notices private");

    await assert.rejects(withFixtureRole("seller", client => client.mutation(
      makeFunctionReference("vehicles:changeVehicleStatus"), { id, status: "sold" })),
    /Finish the current reservation in its private offer/);
    await page.reload();
    const acceptedOffer = page.getByRole("region", { name: "Private offer" }).filter({ hasText: "$17,500" });
    await expect(acceptedOffer.getByText("reserved", { exact: true })).toBeVisible();
    await acceptedOffer.getByRole("button", { name: "Mark sold" }).click();
    await acceptedOffer.getByRole("textbox", { name: "Reason" }).fill("TEST ONLY completed outside Gearboxe");
    await acceptedOffer.getByRole("button", { name: "Confirm mark sold" }).click();
    await expect(acceptedOffer.getByText("sold", { exact: true })).toBeVisible();
    await page.goto("/myAccount/my-listings", { waitUntil: "domcontentloaded" });
    const reservedListing = page.locator(`#listing-${id}`);
    await expect(reservedListing.getByText("sold", { exact: true })).toBeVisible();
    checkpoint("seller finished accepted offer and marked listing sold");
    const soldPage = await browser.newPage();
    try {
      await soldPage.goto(`/vehicles/${id}`);
      await expect(soldPage.getByRole("heading", { name: "This car has sold" })).toBeVisible();
      await expect(soldPage.getByText(title)).toHaveCount(0);
      await expect(soldPage.getByText(vin)).toHaveCount(0);
      await expect(soldPage.locator("main img")).toHaveCount(0);
      await expect(soldPage.getByRole("link", { name: "Message seller" })).toHaveCount(0);
      await expect(soldPage.getByText("2020 Honda Civic")).toBeVisible();
      await expect(soldPage.getByText("Raleigh, NC")).toBeVisible();
      await expect(soldPage).toHaveTitle("2020 Honda Civic has sold | Gearboxe");
      await expect(soldPage.locator('head meta[name="robots"]')).toHaveAttribute("content", /noindex/);
      await expect(soldPage.locator('head meta[property="og:image"], head meta[name="twitter:image"]')).toHaveCount(0);
      await expect(soldPage.locator('script[type="application/ld+json"]')).toHaveCount(0);
      const soldMetadata = await soldPage.locator("head").evaluate(head =>
        [...head.querySelectorAll("title, meta")].map(node =>
          `${node.textContent ?? ""} ${node.getAttribute("content") ?? ""}`).join("\n"));
      assert.ok(!soldMetadata.includes(title) && !soldMetadata.includes(vin) && !soldMetadata.includes("$18,000"),
        "Sold metadata must not expose the former listing title, VIN, or asking price");
      const similarLink = soldPage.getByRole("link", { name: "Browse similar cars" });
      await expect(similarLink).toBeVisible();
      await soldPage.setViewportSize({ width: 390, height: 844 });
      await expect(soldPage.getByRole("heading", { name: "This car has sold" })).toBeVisible();
      await expect(similarLink).toBeVisible();
      await similarLink.click();
      await expect(soldPage).toHaveURL(/\/vehicles(?:\?|$)/);
      await expect(soldPage.getByText("No vehicles match that search.")).toBeVisible();
      await expect(soldPage.getByRole("button", { name: "Clear filters" })).toBeVisible();
      checkpoint("safe public sold fallback verified");
      deleteFixtureSellerFromLocalConvex();
      await soldPage.goto(`/vehicles/${id}`);
      await expect(soldPage.getByRole("heading", { name: "Listing unavailable" })).toBeVisible();
      await expect(soldPage.getByText("This car has sold")).toHaveCount(0);
      await expect(soldPage.getByText("2020 Honda Civic")).toHaveCount(0);
      await expect(soldPage).toHaveTitle("Vehicle listing | Gearboxe");
      await expect(soldPage.locator('head meta[name="robots"]')).toHaveAttribute("content", /noindex/);
      await expect(soldPage.locator('script[type="application/ld+json"]')).toHaveCount(0);
      const unavailableMetadata = await soldPage.locator("head").evaluate(head =>
        [...head.querySelectorAll("title, meta")].map(node =>
          `${node.textContent ?? ""} ${node.getAttribute("content") ?? ""}`).join("\n"));
      assert.ok(!unavailableMetadata.includes("2020 Honda Civic") && !unavailableMetadata.includes(title) &&
        !unavailableMetadata.includes(vin) && !unavailableMetadata.includes("$18,000"),
        "Unavailable metadata must not retain the Sold summary or former listing details");
      checkpoint("deleted seller revokes public sold summary");
      await buyerPage.goto(threadPath, { waitUntil: "domcontentloaded" });
      await expect(buyerPage.getByRole("heading", { name: "Conversation with Deleted account" })).toBeVisible();
      await expect(buyerPage.getByText(inquiry)).toBeVisible();
      await expect(buyerPage.getByText(reply)).toBeVisible();
      await expect(buyerPage.getByRole("textbox", { name: "Message" })).toBeDisabled();
      await expect(buyerPage.getByRole("button", { name: "Send message" })).toBeDisabled();
      await expect(buyerPage.getByText("This participant deleted their account. The existing request history and private photos remain readable, but the conversation is read only.")).toBeVisible();
      await expect(buyerPage.getByRole("img", { name: "Private vehicle photo 1" })).toBeVisible();
      const renderedPhoto = buyerPage.getByRole("img", { name: "Private vehicle photo 1" });
      await expect.poll(() => renderedPhoto.evaluate(image => image.complete && image.naturalWidth > 0)).toBe(true);
      await expect(buyerPage.getByRole("textbox", { name: "Reply privately" })).toHaveCount(0);
      await expect(buyerPage.getByRole("button", { name: "Send private photo request" })).toHaveCount(0);
      const survivorPhoto = await withFixtureToken("buyer-a", jwt => fetch(mediaUrl, {
        headers: { Authorization: `Bearer ${jwt}` },
      }));
      assert.equal(survivorPhoto.status, 200);
      assert.match(survivorPhoto.headers.get("content-type") ?? "", /^image\//);
      assert.ok((await survivorPhoto.arrayBuffer()).byteLength > 0);
      assert.equal((await fetch(mediaUrl)).status, 404);
      const unrelatedPhoto = await withFixtureToken("unrelated", jwt => fetch(mediaUrl, {
        headers: { Authorization: `Bearer ${jwt}` },
      }));
      assert.equal(unrelatedPhoto.status, 404);
      await assert.rejects(withFixtureRole("buyer-a", client => client.mutation(
        makeFunctionReference("photoRequests:followUp"), { requestId, content: "TEST ONLY forbidden follow-up" })),
      /Photo request unavailable|Messaging unavailable|deleted/i);
      await assert.rejects(withFixtureRole("unrelated", client => client.query(
        makeFunctionReference("photoRequests:listEntries"), {
          requestId, paginationOpts: { cursor: null, numItems: 10 },
        })), /Photo request unavailable/);
      checkpoint("survivor rendered private photo after seller deletion; writes and unrelated access denied");
      checkpoint("surviving buyer retains read-only conversation with deleted seller");
    } finally {
      await soldPage.close();
    }
  } finally {
    await unrelatedContext.close();
    await buyerBContext.close();
    await buyerContext.close();
  }
});
