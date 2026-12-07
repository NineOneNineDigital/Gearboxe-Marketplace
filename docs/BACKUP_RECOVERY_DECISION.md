# Backup and recovery decision for marketplace launch

**Decision pending. No backup schedule, export, restore, plan upgrade, or new
storage service has been approved or configured by this document.** The
approved privacy target is a rolling 30-day backup retention period. Do not
publish that target as an actual provider setting until it has been verified.

## Current evidence

The December 3 read-only [development](https://dashboard.convex.dev/t/malcolm-nunley/gearboxe-car-bazaar/intent-setter-978/settings/backups)
and [production](https://dashboard.convex.dev/t/malcolm-nunley/gearboxe-car-bazaar/avid-walrus-227/settings/backups)
checks both showed **Backup Never** and **No backups in this deployment**.
External export locations and provider-internal recovery-copy expiry have not
been inventoried. No restore drill has passed.

Convex's [current backup documentation](https://docs.convex.dev/database/backup-restore)
states that manual snapshots are kept seven days; Pro daily snapshots are kept
seven days and Pro weekly snapshots 14 days. File storage is optional, and
code, environment variables and pending scheduled functions are not included.
Its [CLI export documentation](https://docs.convex.dev/cli/reference/export)
supports a selected deployment and `--include-file-storage`, yielding a ZIP
that can be stored separately. A [ZIP import](https://docs.convex.dev/database/import-export/import)
is not a safe automatic rollback: it consumes database/file bandwidth and
requires an isolated rehearsal and post-snapshot reconciliation. The app's
[restore runbook](DEPLOYMENT.md) covers account-deletion replay; it has not
been exercised on a provider snapshot.

## Founder decision required

| Choice | What it supplies | What remains to approve and verify |
| --- | --- | --- |
| Keep the approved 30-day target | Scheduled encrypted exports that include table data and file storage, retained outside Convex for 30 days, alongside supported short-lived native snapshots if a paid plan is chosen. | Choose and approve storage, access/key ownership, schedule, cost ceiling, deletion proof and operator/backup. Build and rehearse the export, import, restore and post-restore replay process. No service or spend is authorized yet. |
| Revise the target to native retention | Pro daily snapshots kept seven days, with optional weekly snapshots kept 14 days, configured to include file storage. | Founder must approve a shorter target and final policy wording. Pro plan cost, actual deployment settings, oldest recoverable snapshot and isolated restore must still be verified. Daily snapshots give a shorter recovery window than the earlier 30-day target. |

Manual snapshots or an untracked laptop ZIP are not a reliable substitute for
scheduled, access-controlled recovery. Native snapshots alone do not meet the
approved 30-day target. Neither choice can be marked complete from
documentation: the operator must verify the actual deployed configuration,
successful scheduled artifacts, access, expiry and a restore drill.

## Acceptance sequence after a choice

1. Record the founder's retention choice, cost authorization if needed,
   storage/backup owner and trained backup. Keep production unchanged until
   those decisions are explicit.
2. Configure a least-privilege backup/export path for the intended production
   deployment, with file storage included, encryption and a separately held
   key. The CLI export first creates a local ZIP; remove that transient copy
   promptly after verifying its encrypted transfer, and never keep it beyond
   the separately approved 30-day temporary-export maximum. Record the exact
   deployment, schedule and retention settings without copying credentials
   into this repository or Linear.
3. Verify creation and disposal of successive snapshots/exports, including
   the oldest recoverable point. Inventory other provider backups and temporary
   support exports separately; do not infer their expiry from Convex settings.
4. Restore into an isolated target with traffic and outbound jobs blocked.
   Reapply code/configuration, reconcile post-snapshot Clerk deletions and other
   provider writes, restart cleanup and due retention sweeps, then check
   public/private projections before any traffic is allowed. Record the drill
   result and recovery time in the go/no-go packet.

This is a proposed operational choice for [GBXMRKT-19](https://linear.app/mxndev/issue/GBXMRKT-19)
and [GBXMRKT-46](https://linear.app/mxndev/issue/GBXMRKT-46), not a change to
their approved acceptance criteria.
