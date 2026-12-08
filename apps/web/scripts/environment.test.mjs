import assert from "node:assert/strict";
import test from "node:test";
import { validateEnvironment } from "../convex/lib/environment.ts";

const valid = {
  MARKETPLACE_ENV: "staging",
  NEXT_PUBLIC_POPUP_PAYMENTS_ENABLED: "true",
  NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: "pk_test_example",
  CLERK_SECRET_KEY: "sk_test_example",
  NEXT_PUBLIC_CONVEX_URL: "https://staging-example.convex.cloud",
  NEXT_PUBLIC_CONVEX_SITE_URL: "https://staging-example.convex.site",
  NEXT_PUBLIC_APP_URL: "https://staging.example.com",
  APP_URL: "https://staging.example.com",
  STRIPE_SECRET_KEY: "sk_test_example",
  STRIPE_WEBHOOK_SECRET: "whsec_example",
  EVENT_REGISTRATION_PRICE_CENTS: "1000",
  CLERK_JWT_ISSUER_DOMAIN: "https://example.clerk.accounts.dev",
  CLERK_WEBHOOK_SECRET: "whsec_example",
};

test("staging runtime and backend accept isolated test configuration", () => {
  assert.equal(validateEnvironment(valid, "web-runtime").mode, "staging");
  assert.equal(validateEnvironment(valid, "convex").mode, "staging");
});
test("startup rejects missing required secrets without exposing supplied values", () => {
  assert.throws(() => validateEnvironment({ ...valid, CLERK_SECRET_KEY: undefined }, "web-runtime"), /CLERK_SECRET_KEY is required/);
  try {
    validateEnvironment({ ...valid, STRIPE_SECRET_KEY: "private-do-not-print" }, "web-runtime");
    assert.fail("Expected configuration failure");
  } catch (error) {
    assert.doesNotMatch(error.message, /private-do-not-print/);
  }
});
test("production requires live keys; staging forbids live Stripe keys", () => {
  assert.throws(() => validateEnvironment({ ...valid, MARKETPLACE_ENV: "production" }, "web-runtime"), /wrong key type/);
  assert.throws(() => validateEnvironment({ ...valid, STRIPE_SECRET_KEY: "sk_live_example" }, "convex"), /wrong key type/);
  validateEnvironment({ ...valid, MARKETPLACE_ENV: "production", NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: "pk_live_example", CLERK_SECRET_KEY: "sk_live_example", STRIPE_SECRET_KEY: "sk_live_example" }, "web-runtime");
});
test("CI fixture mode cannot start a server or hosted build", () => {
  const env = { ...valid, MARKETPLACE_ENV: "ci", CI: "true" };
  validateEnvironment(env, "web-build");
  assert.throws(() => validateEnvironment(env, "web-runtime"), /CI fixtures/);
  assert.throws(() => validateEnvironment({ ...env, VERCEL: "1" }, "web-build"), /CI fixtures/);
});
test("only local development accepts a paired loopback Convex backend", () => {
  const local = {
    ...valid,
    MARKETPLACE_ENV: "development",
    NEXT_PUBLIC_POPUP_PAYMENTS_ENABLED: "false",
    NEXT_PUBLIC_CONVEX_URL: "http://127.0.0.1:3210",
    NEXT_PUBLIC_CONVEX_SITE_URL: "http://127.0.0.1:3211",
    NEXT_PUBLIC_APP_URL: "http://127.0.0.1:3000",
    STRIPE_SECRET_KEY: undefined,
    STRIPE_WEBHOOK_SECRET: undefined,
    EVENT_REGISTRATION_PRICE_CENTS: undefined,
  };
  assert.equal(validateEnvironment(local, "web-runtime").mode, "development");
  assert.equal(validateEnvironment(local, "web-build").mode, "development");
  for (const override of [
    { MARKETPLACE_ENV: "preview" },
    { MARKETPLACE_ENV: "staging" },
    { MARKETPLACE_ENV: "production" },
    { VERCEL: "1" },
    { NEXT_PUBLIC_CONVEX_SITE_URL: "http://localhost:3211" },
    { NEXT_PUBLIC_CONVEX_SITE_URL: "https://local-test.example.com" },
    { NEXT_PUBLIC_CONVEX_URL: "https://staging-example.convex.cloud" },
    { NEXT_PUBLIC_CONVEX_URL: "http://127.0.0.1:3210/path" },
  ]) assert.throws(() => validateEnvironment({ ...local, ...override }, "web-runtime"));
});
test("invalid origins, mismatched Convex targets, and noninteger fees fail", () => {
  for (const override of [
    { NEXT_PUBLIC_APP_URL: "http://staging.example.com" },
    { NEXT_PUBLIC_APP_URL: "https://user:password@example.com/path" },
    { NEXT_PUBLIC_CONVEX_SITE_URL: "https://production.convex.site" },
    { NEXT_PUBLIC_CONVEX_URL: "https://other.convex.cloud/" },
    { EVENT_REGISTRATION_PRICE_CENTS: "1.5" },
    { EVENT_REGISTRATION_PRICE_CENTS: "0" },
    { MARKETPLACE_ENV: undefined },
  ]) assert.throws(() => validateEnvironment({ ...valid, ...override }, "web-runtime"));
});

test("default and explicitly disabled hosted deployments work without payment settings", () => {
  for (const rollout of [undefined, "false"]) {
    const disabled = { ...valid, NEXT_PUBLIC_POPUP_PAYMENTS_ENABLED: rollout, STRIPE_SECRET_KEY: undefined, STRIPE_WEBHOOK_SECRET: undefined, EVENT_REGISTRATION_PRICE_CENTS: undefined };
    for (const profile of ["web-runtime", "convex"]) {
      assert.equal(validateEnvironment(disabled, profile).paymentsEnabled, false);
      assert.throws(() => validateEnvironment({ ...disabled, NEXT_PUBLIC_POPUP_PAYMENTS_ENABLED: "yes" }, profile), /NEXT_PUBLIC_POPUP_PAYMENTS_ENABLED/);
      assert.throws(() => validateEnvironment({ ...disabled, STRIPE_SECRET_KEY: "sk_live_fixture" }, profile), /STRIPE_SECRET_KEY has the wrong key type/);
      assert.throws(() => validateEnvironment({ ...disabled, STRIPE_WEBHOOK_SECRET: "invalid" }, profile), /STRIPE_WEBHOOK_SECRET has the wrong key type/);
    }
  }
});

test("enabling payments requires valid keys, webhook and a chargeable fee, including development", () => {
  for (const profile of ["web-runtime", "convex"]) {
    for (const mode of ["development", "staging"]) {
      for (const key of ["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "EVENT_REGISTRATION_PRICE_CENTS"]) {
        assert.throws(() => validateEnvironment({ ...valid, MARKETPLACE_ENV: mode, [key]: undefined }, profile), new RegExp(key));
      }
      for (const fee of ["49", "100000000"]) {
        assert.throws(() => validateEnvironment({ ...valid, MARKETPLACE_ENV: mode, EVENT_REGISTRATION_PRICE_CENTS: fee }, profile), /EVENT_REGISTRATION_PRICE_CENTS/);
      }
    }
  }
});

test("backend checkout requires an isolated webhook secret and redirect origin", () => {
  assert.throws(() => validateEnvironment({ ...valid, STRIPE_WEBHOOK_SECRET: undefined }, "convex"), /STRIPE_WEBHOOK_SECRET is required/);
  assert.throws(() => validateEnvironment({ ...valid, APP_URL: "https://user:password@example.com/unsafe" }, "convex"), /APP_URL must be an HTTPS origin/);
});
