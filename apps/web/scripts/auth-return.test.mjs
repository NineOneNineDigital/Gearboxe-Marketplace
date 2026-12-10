import assert from "node:assert/strict";
import test from "node:test";
import { listingEditorSignInPath, listingReturnPath, policyConsentPath, signInReturnPath } from "../lib/auth-return.ts";

test("seller editor authentication preserves create and valid edit destinations", () => {
  for (const [editId, expected] of [
    [null, "/myAccount/new-listing"],
    ["ab123", "/myAccount/new-listing?edit=ab123"],
    ["ab123&next=https://outside.example", "/myAccount/new-listing"],
  ]) {
    const url = new URL(listingEditorSignInPath(editId), "https://gearboxe.test");
    assert.equal(url.pathname, "/sign-in");
    assert.equal(signInReturnPath(url.search), expected);
  }
});

test("sign-in return path accepts public listings and exact seller editor destinations", () => {
  assert.equal(listingReturnPath("?next=%2Fvehicles%2Fabc123"), "/vehicles/abc123");
  assert.equal(listingReturnPath("?next=%2Fvehicles%2Fabc123%3Foffer%3D1"), "/vehicles/abc123?offer=1");
  for (const path of ["/myAccount/new-listing", "/myAccount/new-listing?edit=ab123"]) {
    assert.equal(listingReturnPath(`?next=${encodeURIComponent(path)}`), path);
  }
  const conversation = "/myAccount/messages/vehicle123/seller456";
  assert.equal(listingReturnPath(`?next=${encodeURIComponent(conversation)}`), conversation);
  assert.equal(listingReturnPath("?next=%2FmyAccount%2Fmy-requests"), "/myAccount/my-requests");
  for (const next of ["//outside.example", "https://outside.example", "/myAccount", "/myAccount/my-requests?next=https://outside.example", "/myAccount/my-requests/other", "/vehicles/id?admin=1", "/vehicles/id?offer=1&next=https://outside.example", "/vehicles/id?offer=%2Foutside.example", "/vehicles/id/extra", "/vehicles/%2foutside.example", "/myAccount/new-listing?edit=abc&next=https://example.test", "/myAccount/new-listing?edit=%2Foutside.example", "/myAccount/messages/vehicle/seller?next=https://example.test", "/myAccount/messages/vehicle/%2Foutside.example"]) {
    assert.equal(listingReturnPath(`?next=${encodeURIComponent(next)}`), "/myAccount");
  }
});

test("policy consent handoff preserves only validated local return paths", () => {
  const listing = "/vehicles/abc123?offer=1";
  const handoff = policyConsentPath(`?next=${encodeURIComponent(listing)}`);
  assert.equal(handoff, `/accept-policies?next=${encodeURIComponent(listing)}`);
  assert.equal(listingReturnPath(new URL(handoff, "https://gearboxe.test").search), listing);
  assert.equal(policyConsentPath("?next=https%3A%2F%2Foutside.example"), "/accept-policies?next=%2FmyAccount");
});

test("a lost signup session resumes consent without carrying acceptance intent across accounts", () => {
  const destination = "/myAccount/my-requests";
  const token = "c0e9688d-2cc9-4ba4-852f-9a08a3315525";
  const handoff = `/accept-policies?next=${encodeURIComponent(destination)}&policyIntent=${token}`;
  assert.equal(signInReturnPath(`?next=${encodeURIComponent(handoff)}`),
    `/accept-policies?next=${encodeURIComponent(destination)}`);
  assert.equal(signInReturnPath(`?next=${encodeURIComponent(policyConsentPath(`?next=${encodeURIComponent(destination)}`))}`),
    `/accept-policies?next=${encodeURIComponent(destination)}`);
  assert.equal(signInReturnPath(`?next=${encodeURIComponent("/vehicles/car123")}`), "/vehicles/car123");
  for (const hostile of [
    "/accept-policies?next=https://outside.example&policyIntent=bad",
    `/accept-policies?next=${encodeURIComponent(destination)}&policyIntent=${token}&return=https://outside.example`,
    `/accept-policies?next=${encodeURIComponent(destination)}&next=%2Fvehicles%2Fother`,
  ]) {
    const result = signInReturnPath(`?next=${encodeURIComponent(hostile)}`);
    assert.ok(result === "/myAccount" || result === "/accept-policies?next=%2FmyAccount");
    assert.equal(result.includes("outside.example"), false);
  }
});


test("offer notification return path remains local and preserves only an opaque offer ID", () => {
  const path = "/myAccount/messages?offer=abc123";
  assert.equal(listingReturnPath(`?next=${encodeURIComponent(path)}`), path);
  for (const next of ["/myAccount/messages?offer=abc&next=https://outside.example", "/myAccount/messages?offer=%2Foutside.example", "//outside.example/myAccount/messages?offer=abc"]) {
    assert.equal(listingReturnPath(`?next=${encodeURIComponent(next)}`), "/myAccount");
  }
});
