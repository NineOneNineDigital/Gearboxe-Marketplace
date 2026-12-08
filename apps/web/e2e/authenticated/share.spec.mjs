import { expect, test } from "@playwright/test";
import { readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createClerkClient } = require("@clerk/backend");
const { ConvexHttpClient } = require("convex/browser");
const { makeFunctionReference } = require("convex/server");

function loadFixtures() {
  const manifestPath = process.env.E2E_FIXTURE_MANIFEST;
  const credentialsPath = process.env.E2E_CREDENTIALS_FILE;
  if (!manifestPath || !credentialsPath) throw new Error("Fixture and credential file paths are required");
  if (statSync(credentialsPath).mode & 0o077) throw new Error("Credential file must be private (mode 0600)");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const credentials = JSON.parse(readFileSync(credentialsPath, "utf8"));
  const seller = manifest.users?.find(entry => entry.role === "seller");
  if (manifest.environment !== "development" || !/^[a-f0-9]{24}$/.test(manifest.runId) ||
      manifest.standardVehicleState !== "active" || !manifest.vehicleId ||
      !manifest.plannedVehicle?.title || !manifest.plannedVehicle.vin ||
      !manifest.plannedVehicle.year || !manifest.plannedVehicle.make || !manifest.plannedVehicle.model ||
      !seller?.clerkUserId ||
      seller.email !== credentials.seller?.email || !credentials.seller.password) {
    throw new Error("One approved tagged Active development listing and seller credential are required");
  }
  return { manifest, seller: credentials.seller, sellerFixture: seller };
}

async function verifyFixture({ manifest, sellerFixture }) {
  const local = Object.fromEntries(readFileSync(new URL("../../.env.local", import.meta.url), "utf8")
    .split(/\r?\n/).filter(line => line && !line.startsWith("#") && line.includes("="))
    .map(line => { const i = line.indexOf("="); return [line.slice(0, i), line.slice(i + 1).trim().replace(/^['"]|['"]$/g, "")]; }));
  if (local.MARKETPLACE_ENV !== "development" || !local.CLERK_SECRET_KEY?.startsWith("sk_test_") ||
      !local.CONVEX_DEPLOYMENT?.startsWith("dev:") || !local.NEXT_PUBLIC_CONVEX_URL?.endsWith(".convex.cloud")) {
    throw new Error("Development providers required for seller-share check");
  }
  const clerk = createClerkClient({ secretKey: local.CLERK_SECRET_KEY });
  const user = await clerk.users.getUser(sellerFixture.clerkUserId);
  if (user.privateMetadata?.runId !== (sellerFixture.fixtureRunId || manifest.runId) ||
      user.privateMetadata?.fixtureRole !== "seller" ||
      user.privateMetadata?.purpose !== "marketplace-mvp-acceptance" ||
      user.primaryEmailAddress?.emailAddress !== sellerFixture.email) {
    throw new Error("Seller fixture tag mismatch");
  }
  const session = await clerk.sessions.createSession({ userId: user.id });
  try {
    const jwt = (await clerk.sessions.getToken(session.id, "convex", 60)).jwt;
    const sellerClient = new ConvexHttpClient(local.NEXT_PUBLIC_CONVEX_URL, { logger: false });
    sellerClient.setAuth(jwt);
    const account = await sellerClient.query(makeFunctionReference("users:current"), {});
    const publicVehicle = await new ConvexHttpClient(local.NEXT_PUBLIC_CONVEX_URL, { logger: false })
      .query(makeFunctionReference("vehicles:getPublicVehicleById"), { id: manifest.vehicleId });
    if (!account || !publicVehicle || publicVehicle.userId !== account._id ||
        publicVehicle.status !== "active" || publicVehicle.title !== manifest.plannedVehicle.title ||
        publicVehicle.vin !== manifest.plannedVehicle.vin ||
        publicVehicle.year !== manifest.plannedVehicle.year ||
        publicVehicle.make !== manifest.plannedVehicle.make ||
        publicVehicle.model !== manifest.plannedVehicle.model ||
        !publicVehicle.photos?.length) {
      throw new Error("Seller-share listing is not the tagged seller's approved Active listing");
    }
  } finally {
    await clerk.sessions.revokeSession(session.id);
  }
}

test("seller can preview, copy and download the approved share kit on mobile", async ({ browser }) => {
  test.setTimeout(120_000);
  const { manifest, seller, sellerFixture } = loadFixtures();
  await verifyFixture({ manifest, sellerFixture });
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    permissions: ["clipboard-read", "clipboard-write"],
    acceptDownloads: true,
  });
  try {
    const page = await context.newPage();
    await page.goto("/sign-in");
    await page.getByRole("textbox", { name: "Email address" }).fill(seller.email);
    await page.getByRole("textbox", { name: "Password" }).fill(seller.password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).toHaveURL(/\/myAccount(?:\?|$)/);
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
  } finally {
    await context.close();
  }
});
