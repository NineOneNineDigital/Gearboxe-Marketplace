# Backup and recovery decision for marketplace launch

**Target decision, December 8:** The founder kept the rolling 30-day backup
target and asked for an external export plan. No backup schedule, export,
restore, plan upgrade, new storage service, or production credential import has
been approved or configured by this document. Do not publish the target as an
actual provider setting until it has been verified.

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

## Selected direction and implementation proposal

Use a daily [Convex ZIP export](https://docs.convex.dev/cli/reference/export) of
the explicitly named production deployment **with file storage included**.
The preferred external destination to evaluate is a dedicated, private,
nonversioned Amazon S3 bucket. Use unique object keys, HTTPS transport,
server-side encryption with a separately administered KMS key, and an upload
identity limited to the backup prefix. A separate cleanup identity should
remove accessible exports after 30 days; a bucket lifecycle rule should back
up that deletion. Nonversioned storage avoids retaining noncurrent copies
behind an apparently deleted object. S3 lifecycle expiration is asynchronous,
so the policy must describe a 30-day *target*, not a guaranteed physical
deletion instant. [S3 encryption](https://docs.aws.amazon.com/AmazonS3/latest/userguide/default-bucket-encryption.html)
· [S3 expiration behavior](https://docs.aws.amazon.com/AmazonS3/latest/userguide/lifecycle-expire-general-considerations.html)

An isolated scheduled runner can use a development-tested export command and
short-lived, repository-and-environment-scoped AWS credentials. It must fail
unless its Convex deploy key matches the explicitly named source deployment;
it must never infer the current developer's default target. Keep the Convex key
and AWS role configuration in restricted secret storage, not source or logs.
Create the ZIP in a private temporary directory, record its hash, byte count,
UTC creation time, deployment name and code revision, verify the encrypted
object after upload, then delete the local ZIP immediately. Convex also creates
a provider-side export; inventory its disposal behavior separately. No archive
should enter GitHub artifacts, build outputs, or the application database.

Before activation, approve the AWS account/bucket/KMS owners, backup and
restore operators, production Convex export credential, schedule, monthly cost
ceiling, alert destination, and the safe deletion mechanism. A first synthetic
export should measure size and cost without copying real production data. The
production workflow and all credentials remain disabled until that review.
Optional short-lived native snapshots may improve recovery but cannot satisfy
the 30-day target alone.

Manual snapshots or an untracked laptop ZIP are not a reliable substitute for
scheduled, access-controlled recovery. Native snapshots alone do not meet the
approved 30-day target. The selected direction cannot be marked complete from
documentation: the operator must verify the actual deployed configuration,
successful scheduled artifacts, access, expiry and a restore drill.

## Acceptance sequence before launch

1. Record the selected 30-day target, storage/cost authorization, backup owner
   and trained backup. Keep production unchanged until these are explicit.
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
5. Alert on a missing or failed daily export, a hash/size mismatch, an
   unexpectedly old accessible export, or a gap in the recoverable 30-day
   window. Periodically prove both the oldest recoverable point and deletion
   of accessible copies past the target. Inventory provider-internal copies
   separately; a bucket listing alone cannot prove their physical expiry.

This is a proposed operational choice for [GBXMRKT-19](https://linear.app/mxndev/issue/GBXMRKT-19)
and [GBXMRKT-46](https://linear.app/mxndev/issue/GBXMRKT-46), not a change to
their approved acceptance criteria.
