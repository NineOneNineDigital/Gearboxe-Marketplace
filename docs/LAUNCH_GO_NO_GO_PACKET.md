# Marketplace launch evidence packet

**Working review, updated December 8, 2026. Decision: no go yet.** This is an evidence
index for [GBXMRKT-19](https://linear.app/mxndev/issue/GBXMRKT-19), not a founder
release decision. The candidate commit, production deployment, and revised launch
date have not been selected.

| Gate | Current evidence | Next pass condition | Owner |
| --- | --- | --- | --- |
| Retention and account deletion ([GBXMRKT-46](https://linear.app/mxndev/issue/GBXMRKT-46)) | Local retention sweeps, holds, and timestamps are implemented. A December 8 disposable Convex rehearsal of PR #18 cancelled 55 pending ownership reviews and one identity review for a deleted user across pages, preserved live and verified records, and repeated without changing state. The December 3 [browser log](BROWSER_TEST_PLAN.md) records two-role hosted wanted-conversation deletion, private-photo rendering, sign-in return, and cleanup restart on Preview `8ece317`. New retention jobs are not deployed. | On an isolated hosted backend, verify due/not-due/held records, interrupted sweep and retry, signed deletion-webhook redelivery, concurrent writes, listing/photo-request deletion, and post-restore replay. Record frontend and backend revisions and fixture cleanup. | Engineering |
| Policy and consent ([GBXMRKT-2](https://linear.app/mxndev/issue/GBXMRKT-2), [GBXMRKT-26](https://linear.app/mxndev/issue/GBXMRKT-26)) | [Terms](../apps/web/src/app/terms/page.tsx) and [Privacy](../apps/web/src/app/privacy/page.tsx) are development-only drafts. The policy registry is disabled; no final acceptance record can be created. Synthetic activated-pair tests now exercise direct saved-search and offer mutations, including the legacy exemption and decline/cancellation. Founder approved retention durations and `Gearboxe`/`help@gearboxe.com`, but not final copy or effective versions. | Obtain public mailing address and exact founder approval; publish immutable versioned text; enable server-side signup evidence and direct-action gating for new accounts while preserving the approved legacy-account exemption; verify hosted signup/API flows. | Founder for copy/address; engineering for activation |
| Backups and recovery | [Convex development](https://dashboard.convex.dev/t/malcolm-nunley/gearboxe-car-bazaar/intent-setter-978/settings/backups) and [production](https://dashboard.convex.dev/t/malcolm-nunley/gearboxe-car-bazaar/avid-walrus-227/settings/backups) showed **Backup Never / No backups** in a December 3 read-only inspection; scheduling has a PRO badge. The founder retained the 30-day target on December 8 and requested an external-export plan. Provider-internal expiry and external export locations are unknown. A local bounded Clerk reconciliation audit now identifies missing post-snapshot deletions, but has not been rehearsed on a restore. | Review and authorize the [daily encrypted external-export proposal](BACKUP_RECOVERY_DECISION.md), including storage/cost owners, scoped credentials, file inclusion, expiry and alerts. Establish actual artifacts, inventory provider-side copies, rehearse an isolated restore with outbound access blocked until deletion replay, and record the oldest recoverable snapshot. Do not promise the rolling 30-day target until verified. | Founder for storage/cost approval; engineering for implementation and rehearsal |
| Financial retention | Founder has not established a financial year-end. `RETENTION_FISCAL_YEAR_END_MONTH` and `RETENTION_FISCAL_YEAR_END_DAY` stay unset; payment/refund purge is disabled independently of other clocks. | Record the deliberate financial year-end before enabling that purge. Validate actual settlement evidence and unresolved refunds; never derive expiry from row creation or assume December 31. | Founder and accounting owner |
| Staging and production ([GBXMRKT-1](https://linear.app/mxndev/issue/GBXMRKT-1), [GBXMRKT-3](https://linear.app/mxndev/issue/GBXMRKT-3)) | December 7 protected Marketplace `dev` [Preview](https://vercel.com/nineonenine/gearboxe-marketplace/8eA4AMb8eWJmB86SnLnX1hGesodt) is Ready at `dff302b1552d9891289b50b6355a0f2d65ad40b8` and shares development Convex and Clerk, as the founder chose for normal Preview checks. It includes national homepage/search, wanted-request corrections, and the vehicle-photo deletion guard from [PR #27](https://github.com/NineOneNineDigital/Gearboxe-Marketplace/pull/27). A controlled `convex dev --once` from the focused dev checkout reported functions ready on `dev:intent-setter-978`; live deletion/upload behavior is not yet verified. Ready, mergeable [PR #36](https://github.com/NineOneNineDigital/Gearboxe-Marketplace/pull/36) adds an isolated local browser gate, but it is not merged or running on `dev`; its approved merge awaits GitHub access. Vercel reports no Marketplace Production deployment; the separate staging project/hostname returns 404. The existing admin project deploys from another repository and is not a verified Marketplace moderator target. | Use the protected `dev` Preview for safe non-destructive journeys; verify its development-only targets, a real Marketplace admin path, and hosted synthetic upload/deletion behavior. Run the isolated browser gate after the approved merge and development-only CI fixture import. Record the tested commit, deployment identities, rollback route, domain, auth, email, and safe production smoke results. | Engineering and release owner |
| Marketplace MVP scope ([GBXMRKT-7](https://linear.app/mxndev/issue/GBXMRKT-7), [GBXMRKT-23](https://linear.app/mxndev/issue/GBXMRKT-23), [GBXMRKT-29](https://linear.app/mxndev/issue/GBXMRKT-29), [GBXMRKT-30](https://linear.app/mxndev/issue/GBXMRKT-30), [GBXMRKT-32](https://linear.app/mxndev/issue/GBXMRKT-32), [GBXMRKT-33](https://linear.app/mxndev/issue/GBXMRKT-33)) | Some hosted wanted, closed-link, and comparison cases passed on Preview `8ece317`; the [browser log](BROWSER_TEST_PLAN.md) names remaining matrix gaps. Offers remain disabled pending policies and expiry verification. | Complete each linked issue's acceptance criteria and isolated buyer/seller/moderator journeys, including offer concurrency and photo-request privacy. Record any unmet requirement explicitly; do not infer completion from a green build. | Engineering and test owner |
| Moderation and support ([GBXMRKT-13](https://linear.app/mxndev/issue/GBXMRKT-13)) | Founder is primary; trained backup is still TBD. | Name, train, and verify least-privilege backup access and holiday coverage; rehearse one-business-day listing review and safety escalation. | Founder |

## Local verification already recorded

The [retention test log](BROWSER_TEST_PLAN.md) records local verification.
Ready [PR #18](https://github.com/NineOneNineDigital/Gearboxe-Marketplace/pull/18)
includes commit `5e306918` with the current `dev` changes, the restore
audit, direct policy-consent guards, synthetic activated-policy entrypoint tests,
pending trust-review cancellation after deletion, and retention fixes for expired
unpaid event reservations and resolved payment errors. Its [GitHub CI
run](https://github.com/NineOneNineDigital/Gearboxe-Marketplace/actions/runs/48114742013)
passed lint, types, 436 web tests, six design-token tests, and both application
builds. The branch Vercel check fails under the existing shared-development
guard, which deploys only from `dev`. This branch has not deployed; local
and CI checks do not establish a running retention job, active policy gate, or
production release.

A December 8 disposable **localhost** Convex probe of the later pagination fix
read 126 overdue preservation holds in pages of 50, 50 and 26 without a cursor
error, and excluded a future hold. With completed-webhook disposal unset, no
rows were removed. With the 31-day setting enabled only in that local probe,
an aged unheld completed row and 120 further aged completed rows were removed
across scheduled pages; held, recent, pending and failed rows survived. The
backend and synthetic data were deleted after the probe. Hosted scheduling,
provider redelivery, backup restoration and founder activation remain open.

Ready [PR #36](https://github.com/NineOneNineDigital/Gearboxe-Marketplace/pull/36)
at `933034fc` has passing [repository checks](https://github.com/NineOneNineDigital/Gearboxe-Marketplace/actions/runs/48099412864)
and a passing [secret-free anonymous Convex probe](https://github.com/NineOneNineDigital/Gearboxe-Marketplace/actions/runs/48099413101).
Fresh disposable local browser runs verified seller-to-buyer flow, private
photo rendering for the surviving buyer after seller deletion, and removal of
an Active listing from public URL/search/SEO surfaces. The branch now waits for
the completed search result before asserting removal and drops checkout credentials
before test secrets enter the CI job. The protected `dev`-push
browser job has not run: its development-only Clerk/fixture secrets are not in
the restricted GitHub environment and the PR has not been merged. These local
results do not prove hosted Clerk deletion delivery or Production readiness.
After earlier local timeouts, a fresh disposable run at `208e896c` passed the
account test and the complete seller, moderator, buyer, photo moderation,
offer, Sold, and deletion browser journey once. The selected public image still
needs a hosted HTTPS render check; local HTTP storage deliberately shows the
gallery fallback. A prior disposable merge of PR #36 `987245f8` with PR #18
`86717feb` had no conflicts and passed combined lint, types, 436 web tests,
six design-token tests, and both CI-fixture builds; neither PR was deployed.

The December 8 production dependency audit of the current lockfile reported
zero critical and zero high advisories across 222 production dependencies. One
moderate `uuid` advisory remains through `svix`; [GBXMRKT-48](https://linear.app/mxndev/issue/GBXMRKT-48)
still requires hosted auth/admin/upload smoke and integrated review.

The December 7 local restore audit adds bounded enumeration, explicit Clerk
instance verification, and fail-closed missing-account checks. Web lint,
typecheck, 419 tests and the production build passed. An independent review
identified a missing Clerk ID needed for cleanup restart; that was corrected.
No backup was configured or restored, and no deletion replay ran against hosted
data. A pre-deletion snapshot can otherwise restore a deleted account without
its tombstone and expose its public content; see the recovery sequence in
[deployment operations](DEPLOYMENT.md).

Convex's documented dashboard snapshots cover table data and optionally file
storage, but omit code, environment variables, and pending scheduled functions.
Its [restore documentation](https://docs.convex.dev/database/backup-restore)
describes a destructive replacement of table data and says files already in the
destination are not deleted. The recovery rehearsal must therefore check code,
configuration, pending work, extra stored files, and deletion replay before the
restored deployment serves users. The documentation does not establish the
retention of provider-internal recovery copies or the settings of this account.

## Decision record to complete

Before public promotion, record the candidate commit and environment IDs, links
to every passing gate, named blockers and owners, the rollback plan, support
coverage, and the founder's dated **go** or **no-go** decision. The earlier
December 30 target is under review; no replacement date is assumed. A no-go
keeps public promotion on hold and assigns the next evidence review date.
