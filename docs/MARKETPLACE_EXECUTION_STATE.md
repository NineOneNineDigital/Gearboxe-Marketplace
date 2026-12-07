# Marketplace MVP execution state

**Updated:** December 7, 2026. **Release assessment:** no go. This is an execution snapshot, not the founder's release decision. See [MVP operating model](MVP_OPERATING_MODEL.md), [launch readiness](LAUNCH_READINESS.md), and [GBXMRKT-19](https://linear.app/mxndev/issue/GBXMRKT-19) for product and release criteria.

## Scope and progress

- Linear project **Gearboxe Marketplace MVP Launch** has 47 issues: 9 Done, 18 In Review, 16 In Progress, 3 Backlog, and 1 Canceled. Issue status is not proof of integrated readiness. GBXMRKT-47 tracks GitHub Actions job-startup instability.
- The founder's November 18 decision places daily inventory digest delivery after launch. GBXMRKT-31, GBXMRKT-39, and GBXMRKT-40 remain Backlog; saved search filters remain in launch scope. The Linear project summary was corrected on December 7 to match that decision.
- The live Gearboxe vehicle app and popup event launch are separate from this marketplace MVP. No marketplace vehicle purchase funds are processed by Gearboxe.

## Critical path and blockers

1. **GBXMRKT-1:** establish and verify an isolated, protected staging frontend, Convex deployment, Clerk app, and test email audience. A December 7 Vercel inventory found no accessible dedicated staging project: the old `gearboxe-marketplace-staging` project route returned 404 and team search found only the existing Marketplace project. The Marketplace Convex deployment selector listed only development `intent-setter-978` and production `avid-walrus-227`, with no dedicated staging deployment visible in that project. The protected `dev` Preview shares development providers and does not meet the isolated acceptance gate. Dedicated staging Clerk remains unverified. Production recovery is a separate step and requires founder go/no-go authorization.
2. **GBXMRKT-3:** run the seller → moderator → buyer browser path against the isolated candidate, including offer/counteroffer, reservation, privacy denials, notifications, and safe fixture cleanup. Existing local and shared-development checks are partial evidence.
3. **GBXMRKT-46:** review the new retention jobs, then verify account deletion, scheduled purge/retry, and restore behavior on isolated staging. The jobs have not been deployed. Provider backups remain unverified.
4. **GBXMRKT-2/26:** obtain founder-approved final Terms/Privacy text and effective versions, resolve the public mailing address and provider claims, then verify server-side signup consent. Draft pages cannot be treated as effective policy.
5. **GBXMRKT-13:** name and train a backup moderator and rehearse coverage. This requires a human owner.
6. **GBXMRKT-19:** assemble candidate SHA, green CI/builds, hosted evidence, rollback and support coverage; obtain the founder's dated go/no-go. No revised launch date has been approved.

## Active assignments and integration state

- `origin/dev` at `f03ee1e` includes merged [PR #19](https://github.com/NineOneNineDigital/Gearboxe-Marketplace/pull/19) (seller share-card crop) and [PR #21](https://github.com/NineOneNineDigital/Gearboxe-Marketplace/pull/21) (blocked-favorite guard). Its protected Vercel Preview reported Ready, and the matching shared development Convex code was deployed from `dev` on December 7. [Draft PR #16](https://github.com/NineOneNineDigital/Gearboxe-Marketplace/pull/16) carries the guarded offer browser slice. [Draft PR #18](https://github.com/NineOneNineDigital/Gearboxe-Marketplace/pull/18) carries retention, account deletion, policy-draft and launch-evidence changes, plus a validated signed Clerk creation timestamp for a future consent cohort. [Draft PR #20](https://github.com/NineOneNineDigital/Gearboxe-Marketplace/pull/20) clarifies engagement-report copy. Duplicate PR #17 was closed in favor of #18. These three drafts are not merged.
- PR #18 and PR #16 have been merged forward from current `dev` without conflicts. Preserve their separate work until their acceptance gates are met.
- The GBXMRKT-3 offer browser path in `apps/web/e2e/authenticated/offers.spec.mjs` has not run against a provider-backed isolated target. The separate acceptance environment is still missing.
- No production deployment, live payment, DNS change, or destructive data operation is authorized by this execution snapshot.

## Verification and immediate next actions

- For PR #16, local lint and typecheck passed; 355 web tests and six token tests passed. The new offer test passed syntax and Playwright discovery checks. GitHub CI run 35 passed lint, types, tests, and both builds. The browser scenario has not run; these checks do not verify the hosted offer journey.
- For PR #18, local lint/typecheck, 397 web tests, six token tests, and both local production builds passed on its signed Clerk timestamp change. Independent review found and fixed one tombstone privacy issue. Its latest merged-forward head has not received a fresh GitHub CI job. These code checks do not prove hosted purge, restore, or participant access. Fiscal-year purge configuration remains unset.
- PR #19 passed GitHub CI and merged to `dev`; GBXMRKT-37 remains In Review until a signed-in seller verifies the updated card on the protected Preview. The browser is waiting at development Clerk sign-in for that check. PR #21 also passed GitHub CI, merged to `dev`, and the development backend was updated; GBXMRKT-10 still needs the hosted blocked-buyer signoff.
- GitHub Actions created no jobs for PR #16 and PR #20 after recent updates (`startup_failure`), while PR #21 eventually started and passed. A manual PR #16 run remained queued with zero jobs at the last check. [GBXMRKT-47](https://linear.app/mxndev/issue/GBXMRKT-47) tracks this delivery issue; do not claim current PR heads passed CI until jobs actually run.
- Draft PR #16's Vercel Preview failed at `apps/web/scripts/deployment-target.mjs` with `Shared development backend builds require a Vercel Preview on dev`. This is the configured isolation guard rejecting a feature-branch build with shared development providers; it is not a successful staging deployment. Resolve under GBXMRKT-1 by supplying an isolated provider target, without weakening the guard or pointing this branch at production.
- Execute the offer browser path only with a separate tagged active listing, synthetic seller and two verified test buyers, matched offer switches, and a verified isolated target. Add concurrency, stale-version, notification, and public Reserved-discovery coverage before closing GBXMRKT-3.
- Record the staging target identities and protection under GBXMRKT-1 without secrets. If provider access or an isolated target is missing, document that blocker and continue independent code review and implementation.
- Treat `gearboxe-marketplace-staging.vercel.app` as an old configured share origin, not a verified staging deployment. Confirm the intended protected acceptance URL and provider targets before changing deployment settings.
- Reconcile each In Review issue against its full acceptance criteria. Do not mark offer, reserved-listing, or new marketplace flow issues Done solely from unit tests or the shared-development Preview.
