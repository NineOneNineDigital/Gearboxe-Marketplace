# Account deletion implementation status

GBXMRKT-46: Clerk's `user.deleted` webhook now leaves a stable, scrubbed user tombstone. This keeps participant references intact and prevents an old session or a delayed Clerk upsert from restoring access. A delete event that arrives before a create event also creates a tombstone. Repeated delete events safely reschedule cleanup.

Public listing, wanted-request, and comparison-link reads check the owner's tombstone immediately. A scheduled, paginated cleanup archives the owner's listings, closes any active offer cycle (including a reserved winner), removes listing media, scrubs the source wanted requests, deletes comparison links, marks pending seller photo selections stale, and removes saved searches, favorites, recent views, notifications, and email outbox recipient data. It also removes unused ownership upload leases, VIN decode and trust rate-limit records, blocks in either direction involving the deleted user (unless specifically held), and unattached private photo uploads. Pending identity and ownership-document reviews are cancelled in bounded pages so they leave the moderation queue; existing decisions and document objects keep their separate retention schedules. Moderator review actions also reject a deleted account before the cleanup page runs. Deletion clears the user's copied suspension reason and the copied moderation reason on source wanted requests; separate safety and enforcement records follow their approved retention clocks. Private message text, wanted conversation snapshots, and photos already attached to messages stay accessible only to the surviving participant. In-flight private photo processing checks the tombstone before completing. New messages and offers involving the deleted user are rejected, and conversation views use “Deleted account.”

Email delivery checks the user's tombstone once when claiming an outbox row and again immediately before calling the provider. A deletion committed after that final check may still race with an in-flight provider call; provider cancellation cannot be guaranteed after submission.

Vehicle-photo upload and processing now recheck the owner's tombstone at each
write stage. A deletion between a leased upload, source storage, variant
generation or finalization cancels the upload and discards unattached media;
the action cleanup avoids deleting a stored variant twice. This has local
stage and action-level race tests, but still needs a hosted concurrency check.

The founder approved the retention schedule below on December 3, 2026. Account deletion starts only the clocks explicitly tied to deletion; it does not erase payment or safety evidence immediately. The separate six-calendar-month closed-offer action purge is unchanged. These changes are implemented locally; the new retention jobs have not been deployed or exercised against hosted data.

## Approved record schedule

| Record class | Starting event and retention | Implementation and exceptions |
| --- | --- | --- |
| Policy acceptance evidence | Account lifetime, then six calendar years after deletion | Keep minimal account IDs, accepted versions/URLs and server timestamp. Accepted policy text must remain immutable and accessible for that evidence lifetime. Publication is still disabled. |
| Essential payments/refunds | Seven complete years after the financial year containing the final transaction | Requires an explicitly configured financial year-end and proven settlement time. Neither is inferred from account deletion, row creation or generic updates. Unknown dates, unsettled refunds, preservation holds and unresolved dependent records block disposal. |
| Nonfinancial event registration, check-in, waitlist and staffing | One calendar year after the event ends or is cancelled | Requires `events.endsAt` or `cancelledAt`; start time alone is insufficient. Admissions referenced by safety cases or unsettled payments remain protected. An event-wide incident without a registration holds event operations until the incident's safety retention completes. Financial references detach before admission deletion. |
| Safety reports, notes, appeals and event incidents | Two calendar years after final resolution | Open appeals prevent case disposal; final appeal resolution advances the case clock. Open cases require annual operator review. Legacy cases without proven closure dates remain for reconciliation. |
| Minimal confirmed fraud/ban record | Five calendar years after final decision | Separate restricted record containing identifiers, decision type/date and case reference; does not extend retention of all case contents or attachments. Operators record confirmed decisions explicitly. |
| Identity decisions | Current decision while account is active; two calendar years after supersession or account deletion | Superseded decisions are archived separately. Ordinary edits do not fabricate historical decisions. A hold on the source review also protects its archived decisions. |
| Raw ownership documents | 30 days from upload | Existing access expiry remains; paginated storage cleanup skips specific holds without restoring ordinary access. |
| Administrator audit logs | Two calendar years from action | Specific documented holds may extend retention. |
| Privacy requests | Two calendar years after final response | Minimal reference, verification outcome, response summary and denial explanation where applicable. No identity-document copies in the case record. |
| Inert account blocks | Account-deletion cleanup, either direction | Explicit record holds survive; daily sweep removes released holds' eligible blocks later. |
| Ordinary conversations and attached private photos | No automatic MVP expiry | Surviving participants retain read-only history after account deletion, including original wanted-request title, budget and criteria. |
| Temporary support exports | Delete after use, at most 30 days | Managed separately tagged copies are purged automatically; external copies require operator disposal and confirmation. Documented holds override scheduled disposal. |
| Provider backups | Target rolling 30 days | Provider configuration, actual expiry and post-restore deletion replay remain unverified. Application jobs cannot attest to provider backup deletion. |

Completed Stripe webhook receipts keep only the event ID, completion status, and timestamps needed for exact-event replay protection; provider object IDs and retry diagnostics are cleared on success. Pending and failed receipts retain the source and error needed for recovery. A daily bounded cleanup is prepared for completed receipts more than 31 days after first receipt, with scoped preservation holds respected. It remains **disabled** unless `STRIPE_WEBHOOK_COMPLETED_RETENTION_DAYS=31` is explicitly set in the target Convex deployment after founder privacy approval. Stripe permits manual resend for up to 30 days; the extra day is an operational buffer, not a claim about Stripe's storage retention. Pending/failed receipts are never swept by this job and need operator reconciliation. These processing receipts are separate from seven-year essential payment/refund accounting records. [Stripe webhook delivery and resend limits](https://docs.stripe.com/webhooks#event-delivery-behaviors).

Calendar anniversaries use UTC and clamp February 29 to February 28 in non-leap years. Daily sweeps run in bounded pages, so deletion occurs on the next completed sweep after eligibility. Missing historical dates are deliberately retained; do not bulk backfill `createdAt` or `updatedAt` as resolution, settlement or event-end dates.

## Retention operations

All public `retention:*` operations require an active administrator. There is no dedicated retention console yet; use authenticated operator tooling against the intended deployment.

- `placeHold` identifies a specific table/record, reason, responsible active administrator and review date within one year. `overdueHolds` lists overdue reviews. `reviewHold` with `nextReviewAt` renews review; omitting it explicitly releases the hold. An overdue review never silently releases evidence. Holds on an event protect its retention dependencies; holds on individual records are otherwise scoped, not a blanket hold on an account.
- `reviewRecords` paginates safety cases, privacy cases, confirmed enforcement records and exports. Review open safety cases flagged `reviewOverdue` annually, then call `acknowledgeCaseReview`. Resolve or explicitly hold records as appropriate; a review is not a resolution. Registration/payment groups with over 20 links are conservatively retained for operator reconciliation. Safety-case closure checks use indexed lookups regardless of appeal count.
- `recordEnforcement` records an already confirmed fraud/ban decision; it does not itself ban an account. `recordPrivacyRequest` and `resolvePrivacyRequest` track the founder-monitored help inbox without copying full correspondence or identity documents. Include the denial reason in `responseSummary` when relevant. An exact repeated final response is idempotent; a new follow-up needs a new case.
- `registerExport` tracks each temporary copy. Managed copies must be uploaded separately with content type carrying `gearboxe=retention-export`; ordinary listing, ownership and conversation uploads must never be registered. After use, call `disposeExport`; external files must first be deleted at their actual location and require `externalDisposalConfirmed: true`. Review overdue external copies daily. Disposal registry and released-hold metadata are minimized to two years; active holds remain until explicitly released.
- Establish verified legacy dates individually from source evidence before any backfill. `events:updateEvent` accepts an explicit validated `endsAt`. Existing resolved cases and old payments lacking authoritative timestamps need a separate reviewed reconciliation; this change does not guess those dates.

`retention:sweep` and `eventRetention:cleanup` are internal daily jobs. Both accept their documented phase and cursor for scoped recovery; restart from the first phase with a null cursor after investigating a failure. Ownership-document cleanup retains its separate schedule. Holds and dependent unresolved cases are checked transactionally with deletion. A current safety/identity workflow may update a held source record; identity decisions are archived before replacement. A hold is a disposal restriction, not an immutable snapshot of every future edit.

## Isolated local listing and photo-request check

On December 7 (ET), commit `f1250639` was deployed to a disposable local Convex backend with two synthetic users, one Active listing, a conversation, a photo request, one attached private photo, and one unattached private upload. Before deletion, both storage objects existed and the listing row held a synthetic VIN, contact text, and public-photo reference. Running `users:deleteFromClerk` for the synthetic seller and allowing the scheduled cleanup to finish left a scrubbed “Deleted account” tombstone, archived the listing, cleared its VIN/contact/photos, and made `discovery:sharedListing` return `unavailable`. The earlier message, photo-request thread, and attached private photo/storage object remained; the unattached photo row and storage object were removed. Repeating the deletion mutation preserved the original `deletedAt` and those outcomes. The backend and fixtures were discarded afterward.

This first check verifies real local Convex storage and scheduled cleanup behavior, not hosted Clerk delivery, authenticated participant photo downloads, or an isolated provider restore. Unit tests cover both listing/photo-request participant directions; the hosted journey remains required.

An additional December 7 local Convex race check used a Sharp-generated valid PNG and the real `photoRequestMediaProcessing.processUpload` action. The control image reached `ready` before deletion; deleting its synthetic owner then removed the unattached row and processed detail object. In the concurrent run, `users:deleteFromClerk` succeeded while image processing rejected, and scheduled cleanup removed the unfinished row and source object. The disposable deployment's `_storage` inventory was empty afterward. An initial invalid PNG fixture was discarded and is not counted as evidence. This covers one local mutation/action ordering plus the process-before-delete control; it does not prove every hosted interleaving, authenticated participant access, or restore behavior.

The same day, a separate disposable local Convex deployment ran the actual `retention:sweep` mutation from `policyAcceptances` through its scheduled follow-on phases against synthetic policy, enforcement, privacy-request and audit records. It removed the due records, retained active/recent records and an unresolved request, and preserved an old enforcement decision with an active record-specific hold. Releasing that synthetic hold and rerunning the enforcement phase deleted the old decision; a repeated policy phase deleted zero. The local backend and fixtures were removed. This verifies those four record classes and scheduled phase chaining in a real local database, but not hosted crons, large-page interruption, provider backups/exports or a post-restore replay.

A later disposable local Convex deployment at commit `c4f714f6` tested a page boundary with 65 overdue and one recent administrator audit record. The first real `retention:sweep` call scanned and deleted 30 records; scheduled continuations removed the other 35 overdue records. The recent record remained, and a fresh call from a null cursor deleted zero. The backend, its synthetic records, and the temporary checkout were removed. This proves real local pagination, scheduled continuation and repeatability for this phase. The separate fixture test simulates losing a scheduled continuation and restarting from the beginning; an actual interrupted hosted scheduler and restore still need rehearsal.

## Remaining release checks

- Rehearse the new scheduled sweeps, holds, due-date boundaries, interruption/retry and late provider callbacks on an isolated deployment before rollout. No new retention job has run against hosted data in this change.
- Confirm provider backups/export locations, expiry, actual deletion and post-restore deletion replay. Keep the restoration target private until scrubbed accounts and expired records have been removed again.
- An isolated restore must reconcile every restored user against the pre-incident Clerk instance before reopening. `users:auditRestoredAccounts` provides a bounded read-only page; see `DEPLOYMENT.md` for the replay procedure. A pre-deletion snapshot can otherwise resurrect a deleted seller's public content.
- A local restore simulation now confirms that a Clerk 404 on the verified instance identifies a restored live seller, and manually replaying `users:deleteFromClerk` hides the seller's public vehicle immediately and remains idempotent. This does not replace an isolated provider snapshot restore drill.
- Finish the hosted listing/photo-request participant journeys, signed webhook replay/order, and concurrency. December 3 hosted wanted conversations passed both deleted-participant roles, photo retention/access and cleanup restart; see `BROWSER_TEST_PLAN.md` for exact limitations.
- Publish approved policy wording with the outstanding mailing address, immutable versions/effective date and server-side consent enforcement. Approval of durations alone does not activate policies or offers.
- Configure a financial year-end only after Gearboxe establishes one. The founder has not established it because the business is not yet generating revenue. Payment deletion remains disabled while configuration is absent; nonfinancial retention does not depend on it.

## Operator recovery for a failed cleanup page

Confirm the target account is already tombstoned and identify the failed scheduled cleanup job in the deployment logs. A repeated `user.deleted` webhook reschedules cleanup, but deployment operators can also invoke the internal `accountDeletion:restart` mutation against the intended deployment with a 10–500 character incident reason. For an isolated deployment, the command shape is:

```sh
pnpm --filter @gearboxe/web exec convex run --deployment-name <deployment-name> accountDeletion:restart '{"clerkUserId":"<deleted-clerk-user-id>","reason":"Cleanup page failed during incident review"}'
```

The function refuses a missing or live account, writes `account_deletion_cleanup_restarted` to `adminAuditLog`, and schedules cleanup again from the first phase. The phases are repeatable; attached private conversation photos and preserved records are not deleted by a restart. Check the scheduled jobs and public projections afterward. Do not use the restart entry point to initiate an account deletion; the signed Clerk `user.deleted` webhook establishes the tombstone.

After first deploying the pending-review cancellation phase, run the internal
`accountDeletion:backfillPendingTrustReviews` mutation with `{ "cursor": null }`
on the intended non-production deployment, then review its scheduled jobs and
the moderation queue. It scans users in pages of 50 and schedules only already
tombstoned users' review cleanup; a retry from a null cursor is safe. Each
scheduled cleanup then continues through the remaining idempotent deletion
phases, so monitor those jobs as well. This catches accounts deleted before the
new phase existed and deletion chains that had already passed it. Repeat this
rehearsal on the intended release candidate before Production rollout, then
record the Production run and verify that no
pending identity or ownership-document reviews remain for deleted users. Do
not invoke this against Production before the release is approved.

Local checks: `pnpm --filter @gearboxe/web typecheck` and `pnpm --filter @gearboxe/web exec node --experimental-strip-types --test scripts/account-deletion.test.mjs`.
