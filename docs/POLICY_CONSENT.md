# Marketplace policy consent — disabled infrastructure

[GBXMRKT-26](https://linear.app/mxndev/issue/GBXMRKT-26) requires explicit signup acceptance of founder-approved Terms and Privacy versions. As of December 3, 2026, the founder supplied Gearboxe as the operator name, confirmed the monitored help inbox, and approved retention durations. [GBXMRKT-2](https://linear.app/mxndev/issue/GBXMRKT-2) still needs the public mailing address, final effective wording, immutable version URLs and effective dates. `/terms` and `/privacy` contain development-only review drafts and return 404 outside development. These drafts must never become acceptance evidence.

## What is implemented

`convex/lib/policyConsent.ts` deliberately sets both `PUBLISHED_POLICY_PAIR` and `SIGNUP_CONSENT_CUTOVER_AT` to `null`. `users.publishedPolicies` returns `null`; `users.acceptPolicies` rejects all attempts without creating records. There is no environment switch to activate draft consent. Email and Google **signup** now hand off through `/accept-policies`, which preserves a validated local return path. While no policies are published, that page continues without recording acceptance. The former signup checkbox against draft policy links was removed. Existing users sign in normally without a new acceptance record, as the founder directed on November 15. The new server action guard is dormant with both values null; this preparation does not satisfy the launch gate today.

For a future reviewed release, the acceptance mutation requires authenticated, provisioned, nonsuspended identity, explicit acceptance, and an exact match with the server's published version pair. It uses server time and server-owned version links/effective dates. Each user/version pair has one immutable evidence row, looked up and inserted in the same Convex transaction. Retries return the original record ID and timestamp; a later pair creates a separate row. Convex transaction conflict retries provide concurrent-write protection; real simultaneous-client behavior still needs staging verification.

Evidence is stored in the separate `policyAcceptances` table with Convex user ID, Clerk user ID, terms/privacy versions, exact policy URLs/effective dates, and server acceptance timestamp. No evidence fields are added to `users`, public seller projections or listing responses. `users.policyAcceptanceHistory` reads only the authenticated owner's history. `users.inspectPolicyAcceptanceHistory` requires an active admin or super-admin and a support reason, returns at most 50 rows per page, and atomically writes `policy_acceptance_read` to `adminAuditLog`. Other support staff receive no implicit access.

`users.currentPolicyStatus` gives the signed-in account its current published pair, provisioning state, whether that exact pair has an acceptance record, and whether a signed pre-cutover creation time exempts it. When a pair is live, signup waits for that registry query before enabling email or Google signup, then displays the linked notice next to each action. A short-lived, same-tab intent carries that button action through Clerk verification or redirect; it is not itself policy evidence. The intent is bound to Clerk's newly created user ID at successful email verification or the Google callback. After provisioning, the consent handoff records acceptance through the server mutation only if the stored ID matches the active Clerk account and the intent still matches the current pair. Missing, stale, wrong-account, or unavailable intent falls back to an unchecked acceptance form. If the session is lost, sign-in returns to the validated consent handoff without carrying the auto-accept intent across accounts. A pre-cutover account continues from that handoff without a new record. Existing sign-ins continue without being inferred to have consented. A stale pair is rejected by the server and must be reviewed again. Server-side creation and engagement mutations, including seller availability renewal, now call `requireMarketplaceConsent`; the final activation review must verify direct API behavior with a published pair.

## Provisioning and legacy treatment

Clerk's signed webhook provisions the Convex user independently. It never copies checkbox or unsafe-metadata values into consent evidence. A Clerk account can therefore exist before its Convex user or any acceptance record. Acceptance before provisioning fails without side effects; after provisioning the same explicit action can retry. An unsigned request, missing JWT, unknown account or suspended account cannot record acceptance.

Existing users remain without acceptance evidence and may continue using the marketplace without a new acceptance step, per the founder's November 15 decision. Do not backfill acceptance timestamps or infer acceptance from account creation, sign-in, a prior checkbox, or policy publication. New accounts created after publication still need an acceptance record before protected marketplace actions; define the reliable account cutoff and direct-action enforcement before activation. Records remain separate from user rows and are not cascaded away by the existing Clerk deletion callback. Consent evidence now follows the approved account lifetime plus six calendar years after deletion, with scoped holds. Hosted purge verification and effective policy publication remain required.

The signed Clerk creation timestamp is stored separately as optional `users.clerkCreatedAt` when a valid `user.created` or `user.updated` webhook arrives. It is immutable while the account is active and cleared on deletion. Existing `users.createdAt` remains Convex provisioning time and must not classify a delayed webhook as a new signup. Legacy rows without a valid Clerk timestamp remain unclassified; backfill and audit them before activating a distinct, immutable signup-enforcement cutover. Missing timestamps must not silently become consent evidence or a legacy exemption.

The manual backfill is now implemented but has **not been run on a hosted deployment**. A deployment operator can page `users:consentBackfillAudit` (at most 50 underlying rows per call) to find active rows missing a signed timestamp, then pass at most 10 distinct Convex user IDs to `users:backfillClerkCreationTimes`. The internal action reads each account from Clerk with the Convex deployment's `CLERK_SECRET_KEY`, checks the returned Clerk ID and creation time, and patches only the missing timestamp. A second internal mutation rechecks account identity and deletion state before writing. Missing Clerk accounts remain unresolved; API failures abort the call without fabricating timestamps. Partial batches can be retried safely because existing timestamps are never rewritten. No email, profile, or verification fields are fetched into Convex user updates. These functions are internal and have no public route or schedule.

Before setting the cutover, run the audit to completion on the intended deployment, backfill the real active accounts, repeat the audit, and investigate every remaining unclassified row. Development seed accounts may not exist in Clerk and must not be given invented timestamps. Check the Clerk instance and Convex deployment match before invoking a batch; do not invoke this operation on production without an approved release plan. Record only deployment, batch counts, unresolved internal IDs, and redacted outcomes in the operational evidence. The audit's cursor advances over all underlying user rows, including already classified and deleted rows; continue until `isDone` even when a page has no missing accounts.

## Activation work and decisions still required

1. Founder approves final policy wording, operator identity, immutable versions/URLs, effective dates, and the approved consent-retention wording. Preserve the content at each accepted URL throughout the approved evidence lifetime; do not reuse a version for changed text.
2. Complete the account-provisioning flow and protected-action boundary. The prepared flow allows an authenticated Clerk/Convex account pending consent. New signup actions display a linked policy notice and can record the exact version pair after provisioning; the manual form remains for missing or changed intent. The dormant server guard covers listing/wanted creation and edits, buyer engagement, offers and counters, private photo replies, and new media upload leases. It exempts known pre-cutover accounts and permits safety, removal, decline/cancellation, closeout, and reads through their existing authorization checks. Audit every direct mutation and internal upload path before activation; the guard is not live while both registry values are null.
3. Preserve the intended return path and form progress. On version mismatch, reload the current pair, clear the acceptance control, and require a new explicit action. Retry transient provisioning/network failures without substituting a newer pair or creating contradictory evidence.
4. Document the legacy-account exemption and reliable new-account cutoff. Use a signup-enforcement cutover distinct from policy-text effective dates; backfill preexisting Clerk accounts so delayed webhook delivery does not misclassify them. Future material-update re-consent is a separate founder decision: adding a new published version must never silently rewrite old evidence or automatically impose an unapproved update rule.
5. Complete new-account direct-route and protected-action checks, approved immutable policy routes, and both server registry values in one reviewed activation change. A partially configured registry fails closed for protected actions; the current intentionally disabled state cannot be mistaken for launch approval. Test direct mutation calls, including cleanup and existing-obligation exceptions, against a synthetic active pair and the hosted candidate. The prepared handoff and dormant guard alone are not a launch-ready signup gate.
6. Publish the approved privacy retention statement. Working wording for review: “We keep the policy versions you explicitly accepted, your account identifiers and the acceptance time as evidence of that acceptance. Authorized staff access is restricted and recorded.” The approved duration is account lifetime plus six calendar years after deletion, subject to specific documented holds. The local daily retention sweep implements that clock; hosted verification remains pending. No effective-policy records can currently be created.

## Founder inputs outstanding as of December 3, 2026

The founder supplied `Gearboxe` as the operator name and `help@gearboxe.com` as
the policy contact. Use that name exactly; do not invent a corporate suffix.
The founder confirmed they will monitor this inbox for privacy/deletion requests.
The public mailing address is still outstanding.

Already approved: no automatic MVP expiry for ordinary conversations and private
photos; participant-only read-only history after account deletion; original
wanted title/budget/criteria retained privately; and a separate six-calendar-month
closed-offer action purge. Do not ask the founder to decide these again.

Before effective publication, present one final Terms/Privacy version for founder
approval with an effective date and the approved retention table documented in
`ACCOUNT_DELETION.md`. The December 3 approval covers consent, payments/events,
safety, identity, audit, privacy requests, exports and inert blocks; these are
no longer open duration decisions. Raw ownership documents retain their existing
30-day access expiry and storage cleanup. The founder has no established
financial year-end; leave financial purge configuration unset until one is
established rather than assuming December 31. Payment records are retained
while this prerequisite is missing.

Engineering/operations must establish actual provider backup expiry, export
locations and disposal, post-restore deletion handling, and scheduled-purge
evidence. These are verification tasks, not facts for the founder to guess.
Final publication also requires the new-account cutoff and server-side consent
enforcement described above. A founder's copy approval alone does not complete
those technical release gates. The reviewed policy version can take effect with
the approved launch; no effective date has been assigned yet.

## Verification before release

Run `pnpm --filter @gearboxe/web exec node --experimental-strip-types --test scripts/policy-consent.test.mjs`, web lint and typecheck. Synthetic policy fixtures test the record primitive, dormant gate helper, and bounded manual backfill; they do not publish or approve policies. Tests cover disabled/missing consent, stale versions, future effective dates, authenticated identity/server timestamps, retry idempotency, version history, provisioning lag, duplicate Clerk callbacks, legacy/new cohort classification, incomplete registry rejection, public projection privacy and audited administrator reads.

After the activation change and hosted environment recovery, use isolated staging with real Clerk/Convex. Test desktop/mobile email and Google signup button intent, policy links without losing progress, missing/stale intent fallback, legacy-account exemption without false records, missing consent and direct protected requests by a new account, a policy change during signup, callback/network retry, and simultaneous acceptance calls. Verify exactly one original timestamp per pair through the owner's history; repeat as another ordinary account and confirm denial. An administrator should use `users.inspectPolicyAcceptanceHistory` with the test account's Convex ID, a case reason and pagination options, then verify its audit event. Record deployment IDs, approved versions, UTC time and redacted outcomes. Do not use production accounts or public test listings. GBXMRKT-26 remains incomplete until these gates pass.
