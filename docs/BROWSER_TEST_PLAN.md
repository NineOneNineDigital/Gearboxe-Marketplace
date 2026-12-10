# Isolated seller-to-buyer browser test plan

**Browser foundation implemented; hosted seller-to-buyer journey not yet passed.**
The workspace now pins Playwright Test and provides four read-only Chromium public
smokes: seller entry/inventory navigation, ZIP-to-nationwide search with keyword
filter preservation, mobile empty-search radius/nationwide recovery, and signed-out
wanted-board navigation. The ZIP
lookup response is deterministic; the inventory backend is not mocked. The
runner requires an explicit loopback or exact-allowlisted staging target before
opening a browser. Current CI still runs lint, types, Node tests and builds with
nonfunctional provider fixtures; it does not run these browser tests against a
backend. These public checks do not establish real auth, uploads, moderation or
private messaging/offer coverage.

Run against a separately started local web server with isolated provider
configuration:

```sh
pnpm --filter @gearboxe/web exec playwright install chromium
E2E_TARGET_KIND=local E2E_BASE_URL=http://127.0.0.1:3105 pnpm --filter @gearboxe/web test:e2e:public
```

The default runner uses its managed Chromium. On a Mac with Chrome installed,
`E2E_BROWSER_CHANNEL=chrome` may be used for local diagnosis. The runner disables
screenshots, video and traces because browser artifacts can disclose credentials
or private content. `test-results` and `playwright-report` are gitignored.

A guarded local authenticated smoke now checks that tagged disposable seller
and verified-email buyer accounts can sign in, Pending listings remain private,
and the seller's Pending listing controls do not link to an unavailable public
page. It uses only the development Clerk and Convex providers configured in
`apps/web/.env.local` and requires the web server at `http://localhost:3000`.
Supply paths to a development fixture manifest and a private (mode 0600)
credential JSON file outside Git, then run:

```sh
E2E_TARGET_KIND=local E2E_BASE_URL=http://localhost:3000 \
  E2E_FIXTURE_MANIFEST=/private/tmp/gearboxe-e2e-RUN.json \
  E2E_CREDENTIALS_FILE=/private/tmp/gearboxe-e2e-RUN-credentials.json \
  pnpm --filter @gearboxe/web test:e2e:authenticated
```

The runner refuses other frontend origins and non-development providers.
Playwright may still write a failure page snapshot; authenticated runs put all
artifacts in a private temporary directory and must share only a sanitized
error summary. Never upload the raw artifact or the credential file.
These two checks do not publish test inventory or replace the full moderated
seller-to-buyer journey and protected CI gate below.

The offer browser slice is available as `test:e2e:offers` for an explicitly
prepared development fixture. Use the same guarded local target and private
credential file as above. The manifest must add `offerVehicleId`,
`offerVehicleTitle`, `offerBuyerADisplayName`, and `offerVehicleState: "active"`
for a **separate** approved listing whose exact title includes the manifest
`runId`. It must include verified-email `buyer-a` and `buyer-b`, the seller,
and an unrelated account. Before the first offer, the test checks each Clerk
account's synthetic role/run tag and verifies that the live public listing is
active, title-matched, and owned by the tagged seller. Enable the offer switch in both the local
frontend and its matching development backend before running. This test changes
that listing to Reserved, so do not reuse a listing needed by the Active or
Sold browser phases. It checks the browser's offer → counter → accept path,
competing-offer display, the tagged listing's Reserved badge in nationwide
search, Reserved structured metadata, new-offer controls, unrelated-thread
view, and direct backend denial for an unrelated account reading or listing the
private accepted offer. It does
not prove concurrent acceptance, server-side stale-version denial, notification
delivery, ZIP visibility, isolated staging, or CI readiness. Do not
run it against production or the shared-development Preview as a substitute
for the isolated launch gate.

After either a pass or partial failure, record the tagged listing and offer
state. If it reached Reserved, use the normal seller or authorized support
agreement closeout to mark it Sold or Available again; withdraw it if it becomes
Available. If it is still Active, withdraw the tagged listing through normal
seller controls after recording any open proposals. Do not reuse that listing
for another offer test: a release starts a new offer generation, and prior
proposal history stays with the tagged accounts until the approved retention
clock applies. Prepare a fresh tagged Active listing for each run. Never
bulk-delete untagged development inventory or participant history to reset this
suite.

On December 1, a tagged synthetic development run completed the local
rejection/correction/resubmission/approval and enhanced title/lien review
sequence through authorized Convex mutations. A separate guarded Chrome suite
then passed two checks against the local web app and shared development
providers: approved public VIN and buyer/seller messaging with unrelated-account
denial, plus public branded-title and lien disclosures. The seller and buyer
accounts are disposable development fixtures; the moderator was promoted through
the audited Users & roles flow. Run the post-approval suite with the same private
manifest and credential paths with `test:e2e:active`. A subsequent Sold-closeout check
passed: the direct URL showed only the approved sold summary without the VIN,
while the buyer could still read the existing conversation. The backend denied
an unrelated account's direct conversation read and queued generic seller
notifications. Email outbox records remained `pending`; provider delivery has
not been verified. Run the pre-approval (`test:e2e:authenticated`) suite while
both fixtures are Pending, the approved (`test:e2e:active`) suite after both
become Active, then `test:e2e:sold` while the standard fixture is still Active;
record it as Sold afterward. These results do not establish an
isolated hosted CI gate, offer lifecycle, real email delivery, or safe cleanup.
The synthetic enhanced-review listing was subsequently Withdrawn and verified
absent from public detail; the standard listing is Sold. Tagged accounts, media,
and intentionally retained history still require scoped cleanup.
The founder chose to keep the tagged test moderator as Admin for further
development signoff; return that account to User during final fixture cleanup.

The mobile seller-share check is a separate `test:e2e:share` script. It needs
only one tagged approved Active listing, the seller entry in the development
manifest, and that seller's password in the private credential file. Before
sign-in it checks the Clerk seller tag and public listing ownership, status,
title, VIN, core specs, and photo. It opens the owner-only share dialog, compares
the ready-to-post preview with the copied clipboard text, and downloads a PNG
card from the approved lead photo. It checks the PNG signature and deletes the
test download.
Run it with the same guarded local target and environment variables shown above,
substituting `test:e2e:share`.

On December 7, the share suite passed 1/1 in an independent local Chrome context
against shared development Clerk and Convex. A new tagged disposable seller and
clearly labeled test listing (`cb87a1c4011f7fa5f56cf7da`) were created through
five real processed synthetic photo uploads, ownership attestation, seller
submission, and separate Admin approval. The 390 × 844 touch check matched the
post preview to the copied clipboard text, found no VIN in the post or
availability on the photo card, and downloaded a PNG with the expected header;
the downloaded file was deleted. The seller then withdrew the test listing.
Public detail and owner share queries both returned null, and direct URL HTML
showed generic unavailable wording without the former title or VIN. The tagged
seller account remains a development fixture for later cleanup. This run does
not establish protected hosted mobile signoff or prove every generated card
pixel matches its preview. The earlier tagged standard listing remains Sold.

On December 2, the read-only post-Sold Chrome check passed against the tagged
development fixtures. An anonymous direct Sold URL showed the limited vehicle
summary without the former listing title, VIN, photos, or contact controls; its
similar-cars link reached inventory. The separate Withdrawn URL showed the
generic unavailable view at a 390 × 844 viewport and its browse link also
reached inventory. This is local frontend and shared-development backend
evidence. Other inactive states, deleted-seller links, and the protected hosted
Preview still need the GBXMRKT-38 signoff matrix.

A second tagged development batch on December 1 replayed the phases with fresh
VINs and newly processed five-view media. The public Chrome smoke passed 3/3;
Pending passed 2/2; Active passed 2/2, including direct backend denial of an
unrelated account reading the actual conversation; and the read-only post-Sold
check passed 1/1. The combined Sold test did mark the listing Sold and verify
its public summary, but timed out looking up the buyer's conversation by a
title that is intentionally replaced after closeout. Its locator now uses the
fixture vehicle ID; that combined test needs a new Active fixture for a clean
rerun. `test:e2e:post-sold` can verify the Sold state on an already closed
fixture without replaying the mutation. The enhanced listing was Withdrawn after testing and verified absent
from public detail. Generic seller notifications and pending email outbox rows
were observed; email delivery remains unverified. Workspace lint, types, unit
tests, and both production builds passed after granting the build access to
Google Fonts. This is local shared-development evidence, not the isolated
hosted CI gate required to close GBXMRKT-3.
An independent review then scoped the Pending seller-control assertions to
the two fixture IDs.

On December 2, a fresh tagged development seller outside the Triangle submitted
two synthetic Austin, Texas listings with five processed views each. The scoped
Pending Chrome suite passed 2/2. The moderator rejected and reviewed the
standard listing, the seller corrected and resubmitted it, and the moderator
approved it. The rebuilt-title and outstanding-lien fixture could not be
approved before enhanced review; it passed after the review decision. Active
Chrome passed 2/2, covering public VIN and disclosures, buyer save and message,
seller reply, and unrelated-account denial through the backend. The corrected
Sold Chrome test passed 1/1, as did the post-Sold/Withdrawn check 1/1. Both
synthetic listings are now out of public discovery. This run used the local
frontend and shared development Clerk/Convex resources; isolated hosted CI,
offer/browser paths, delivery checks, and full cleanup remain open for
GBXMRKT-3.

On December 2, the protected `dev` Preview at merge commit `8ece3170` passed a
limited signed-in hosted run using the shared development Clerk and Convex
resources. An existing development member account rendered the dashboard,
listings, messages, favorites, notifications, and wanted-request pages without
an error or sign-in redirect. A tagged saved search persisted after reload and
was deleted; a favorite persisted after reload and was removed. A fresh tagged
synthetic seller submitted an Austin listing with five processed photo views.
The signed-in buyer saw no title, VIN, or contact action while it was Pending.
After the tagged moderator approved it through the development backend, the
hosted detail showed the full VIN and buyer actions. The buyer sent one tagged
inquiry through the hosted UI; the seller received it and a generic in-app
notice, then replied through an authenticated backend mutation. The buyer saw
the reply live and after reload; their hosted notification linked to the thread
without message text. An unrelated disposable account was denied backend read
access. The seller marked the listing Sold through an authenticated backend
mutation; the hosted public detail hid its title, VIN and photos while the
buyer could still read the thread history. The tagged search and favorite were
removed, and the synthetic listing is no longer in public discovery. The
development seller account and ordinary conversation history remain tagged for
later scoped cleanup. This pass does not verify hosted seller/moderator UI,
email delivery, structured offers, isolated providers, or a CI browser gate.

On December 2, a separate tagged synthetic Austin listing with five processed
photos passed a local 390 × 844 seller Share check: copied post matched its
preview, the approved lead image loaded, and the downloaded PNG was 1200 × 1200.
Visual inspection found that the canvas image bled into the card's text panel;
the local crop fix was retested and the photo now ends at the panel boundary.
The synthetic listing was Withdrawn afterward and its public detail was hidden.
GBXMRKT-37 still needs the fix reviewed and deployed before hosted signoff.

For staging, `E2E_TARGET_KIND=staging` also requires `MARKETPLACE_ENV=staging`,
`E2E_BASE_URL`, `E2E_ALLOWED_FRONTEND_ORIGIN`, `E2E_CONVEX_URL`,
`E2E_ALLOWED_CONVEX_URL`, `E2E_CLERK_ISSUER`, and
`E2E_ALLOWED_CLERK_ISSUER`. Each actual origin must exactly match its explicit
allowlist value. The guard rejects product domains and non-HTTPS staging URLs.
The operator must still verify that the deployed frontend really uses those
Convex and Clerk targets; environment values supplied to a test command alone
cannot prove a deployed build's configuration. The guard is covered by a Node
test. No staging credentials or target values belong in this document.

The `dev` Vercel Preview shares the existing development Convex and Clerk
resources. It is an access-protected preview. On November 25, Vercel
Authentication showed Require Log In enabled and a cookie-free request redirected
to Vercel sign-in. Marketplace-signed-out browser checks used a Vercel-authenticated
Chrome session; only approved Vercel team members should reach the shared data.
A limited signed-in favorite/message check passed with a development account;
the full seller-to-buyer journey has not. It may run the read-only public smokes
after the operator confirms the deployed target IDs, allowlists and authorized
test access, but it does not satisfy the signed-in seller-to-buyer journey below.
The shared development backend was updated from PR #9 at `ea5d600b`, with
`APP_URL=http://localhost:3000` and the exact
`DEV_PREVIEW_APP_URL=https://dev-gearboxe-marketplace.vercel.app`. The vehicle
upload preflight allowed that origin and rejected an unrelated origin. This
does not establish safe fixture ownership, provider delivery or the complete
browser journey. A local backend push can still change shared test data and
functions. Keep the full-journey gate open until authenticated upload and
seller-to-buyer flows pass with disposable accounts, or a separate isolated
test environment is provisioned.

## Full-journey isolation and prerequisites

Local development can now point the web app at a disposable Convex backend on
loopback HTTP, using its paired `NEXT_PUBLIC_CONVEX_URL` and
`NEXT_PUBLIC_CONVEX_SITE_URL` on the same host. This is accepted only with
`MARKETPLACE_ENV=development` outside Vercel; Preview, staging, production and
hosted builds still require HTTPS. The older authenticated Playwright fixtures
are guarded for the shared development Convex cloud deployment. The isolated
suite below uses its own tagged local-backend fixture import.

On December 7, 2026, a disposable local Convex backend and local Next server
using the existing development Clerk instance passed the public Chrome suite
7/7: seller entry, ZIP/nationwide navigation, empty-result expansion, wanted
board, and desktop/mobile password-recovery links. A first attempt with a
nonfunctional Clerk build key failed with Clerk `host_invalid`; the passing
run used the existing development `pk_test_`/`sk_test_` keys without copying
them into the checkout or printing them. No accounts or records were created.
The local backend and browser artifacts were removed. This proves public
browser wiring only, not Clerk authentication, listing uploads, moderation,
messaging, offers, or a CI gate.

A separate disposable local Convex deployment then used the actual development
Clerk JWT issuer. A tagged, previously approved development test account was
checked in Clerk, seeded as an ordinary user only in that local database, and
given a temporary Clerk session. An authenticated `users:current` query against
local Convex returned that account's matching row; the temporary session was
revoked. This proves the Clerk-to-local-Convex authentication bridge, but not
browser sign-in, webhook user provisioning, or the full marketplace journey.

The isolated suite has a guarded fixture importer and browser runner.
Start a **fresh** disposable local Convex backend with `convex dev
--dev-deployment local`, configure its `CLERK_JWT_ISSUER_DOMAIN` to the existing
development Clerk issuer and `APP_URL=http://localhost:3105`, and wait for
functions to become ready. Set `OFFERS_ENABLED=true` on that disposable backend
for the complete journey. Supply only the development `sk_test_`/`pk_test_` keys through a private runner or secret
store, plus a tagged five-role fixture manifest (`seller`, `moderator`,
`buyer-a`, `buyer-b`, `unrelated`) and mode-0600 credential file. The buyer-a
fixture must have verified email and no phone. Run
`pnpm --filter @gearboxe/web test:e2e:isolated:prepare` with
`MARKETPLACE_ENV=development` and `E2E_ISOLATED_BACKEND=1` to validate the
Clerk fixture tags and import user rows into the empty local backend. The
importer refuses a populated users table and never selects a cloud deployment.
Then run `test:e2e:isolated` with those variables and
`E2E_TARGET_KIND=local`, `E2E_BASE_URL=http://localhost:3105`,
`E2E_CONVEX_URL=http://127.0.0.1:3210`,
`E2E_CONVEX_SITE_URL=http://127.0.0.1:3211`, and
`E2E_ISOLATED_OFFERS=true`. The runner then enables the local frontend offer
switch; the journey refuses to run without that explicit flag. Set
`E2E_BROWSER_CHANNEL=chrome` when bundled Chromium is unavailable. Playwright
starts local web and admin servers. The account-only and journey scripts are
`test:e2e:isolated:account` and `test:e2e:isolated:journey`. The journey
creates one tagged listing; use a fresh backend per complete run so the real
seller creation limit does not affect repeated test iterations. Failure
artifacts stay in a private temporary directory. If `E2E_SAFE_REPORT_DIR` is
set, failures also write a mode-0600 checkpoint trace with static phase names
and source locations only. Raw DOM snapshots, credentials and private message
bodies are excluded from that report; do not upload raw Playwright output.
Stop and delete the disposable backend after the run; never import fixtures into shared
development or production. These commands are not yet a CI gate.

On December 7, 2026, the tagged seller import and isolated Chrome account
check passed 1/1 against a fresh disposable local backend. The browser covered
the protected-route redirect, seller sign-in, account page, listing entry link,
and sign-out. A second import attempt correctly refused a populated users
table. The backend was stopped and its disposable state removed. This run did
not create or publish a vehicle or exercise Clerk webhook delivery.

On December 8, 2026, the combined isolated Chrome suite passed 2/2 on a fresh
disposable local backend. An ordinary verified seller saved a draft, confirmed
ownership, uploaded five processed synthetic photos labeled front, rear, left
side, right side and interior, previewed and submitted with no-known-issue
fields blank. Anonymous browsers could not see Draft or Pending. A seller's
direct approval mutation was denied. A tagged moderator rejected with a reason,
the seller resubmitted, and the moderator approved; anonymous browsing then
showed the listing in public inventory and its full VIN. A verified-email buyer
without a phone sent a message and the seller replied. The seller received one
in-app message notice and one email outbox record; a read-only local backend
check found no private inquiry text in the email body. An unrelated signed-in
account could not read
the thread through the page or backend query. The seller marked the listing
Sold and the public link showed only the safe Sold summary. Synthetic photo
shapes prove upload and processing wiring, not visual listing quality. The run
used the browser's approximate location rather than the ZIP lookup. Clerk
webhook delivery and a CI gate remain to be verified.

A second December 8 fresh-backend run passed 2/2 with structured offers enabled.
Two verified buyers submitted private whole-dollar offers. The seller countered
one, its buyer accepted, and the listing remained publicly discoverable with a
Reserved badge and correct structured availability. The other buyer's open
offer stayed visible but had no response actions for buyer or seller; a direct
seller acceptance mutation and stale response were denied. The second buyer
sent an availability message without submitting another offer. Offer-related
in-app notices used generic text, and email delivery records were queued. An
unrelated account could not read the accepted offer. Direct seller listing-status mutation was
denied during the accepted reservation; the seller marked Sold from the private
offer thread with a reason. The public URL then showed the safe Sold fallback.
This is local integration evidence, not hosted or CI signoff. Reservation
cancellation, release/reactivation, stale proposal races, and scheduled follow-up
still need separate signoff.

A later December 8 fresh-backend journey passed 1/1 with additional public
link checks. The moderator's Rejected state showed a generic unavailable page
without title, VIN, or rejection status. After Sold, the anonymous direct link
showed year/make/model and city/state, but no listing title, VIN, old photos, or
message control. At a 390-pixel mobile width, the Sold fallback and similar-car
link were visible; the link opened inventory with its empty-results message and
Clear filters action. This covers Rejected and Sold in the isolated browser, not
every inactive state or deleted-seller public access required by GBXMRKT-38.

A fresh-backend rerun then passed the account check and journey in explicit
order. After the Sold fallback, the test invoked the local-only internal seller
deletion mutation to simulate a Clerk deletion event. The same anonymous link
changed to generic unavailable and stopped showing the Sold summary. This
checks public revocation after a local tombstone. A later fresh-backend run
also verified the surviving buyer could read the original inquiry and reply
under “Deleted account” while the message input and Send action were disabled.
Actual signed Clerk-to-hosted deletion delivery and hosted deletion still need
separate signoff. The disposable
backends were stopped and removed.

On December 8, a fresh disposable local backend passed the full journey with a
listing-linked private photo request added before the tagged seller's local
deletion. The verified buyer requested a view, the seller replied with a
processed synthetic private image, and the buyer rendered it. After seller
deletion, the buyer's conversation and request history remained readable, the
image loaded in the browser and by authenticated media GET, and the message and
photo-request write controls were unavailable. A direct follow-up mutation was
denied. Anonymous and unrelated media GETs returned 404; an unrelated account
could not query request entries. The public Sold summary was revoked by seller
deletion. This run used existing tagged development Clerk fixtures and temporary
sessions against only the disposable local Convex backend; the backend state
was removed. The separate run below covers an Active listing. The opposite
participant direction, shared development or hosted delivery, and cleanup of
private media when both participants delete remain open.

A separate fresh-backend run of the journey with
`E2E_ISOLATED_ACTIVE_DELETE=1` passed 1/1 while the approved listing was still
Active. Before the tagged seller's local deletion, its public direct/share URL
showed the title and Car JSON-LD, and public search returned the listing. After
deletion, the same URL showed generic unavailable with no title, VIN, or Car
JSON-LD; its metadata used the generic page title and `noindex`. Public search
no longer showed the listing. The surviving buyer still read the old messages
and private photo request, rendered the private image with nonzero natural
width, and fetched its image bytes with an authenticated media request. The
message and photo-request write controls were unavailable and direct follow-up
was denied. Anonymous and unrelated media requests returned 404. The disposable
local backend state was removed. This adds active-listing revocation evidence;
it does not prove hosted deletion delivery, cache propagation beyond the local
browser, or the opposite participant direction.

Another fresh-backend run passed the ordered account and full journey checks
after adding Withdrawn and moderation-removed public link assertions. The
seller withdrew and reopened the same approved listing; the anonymous direct
link was generic unavailable while withdrawn. A tagged moderator then removed
the listing for a supported reason, and that link again hid its title, VIN and
private status. Restoration required moderator review before the buyer and
offer journey continued to Sold and simulated seller deletion. A later fresh
backend run also covered Expired: a guarded local-only single-table import set
the same listing's availability deadline in the past while preserving its ID,
then the real availability mutation archived it. The anonymous link was generic
unavailable with no title, VIN or expiry status. The seller reopened the listing
as a draft and moderator reapproved it before the buyer/offer path completed.
The ordered account and full journey checks passed. This is local expiry
behavior, not hosted scheduler timing; hosted direct/shared-link signoff remains
open.

The isolated signed-webhook check passed against a separate disposable local
backend on December 8. It generated a temporary signing secret and sent a
synthetic Clerk `user.created` event to the real Convex HTTP route. An invalid
signature was rejected; valid creation, redelivery, update, deletion and late
update produced one user row ending in a non-resurrected tombstone. The local
backend and synthetic secret were deleted afterward. This checks signature and
handler wiring; actual Clerk-to-hosted delivery remains open.

After independent review, sign-in navigations wait for the usable document
instead of a full page load, and all guarded local Convex CLI calls and webhook
HTTP requests have finite timeouts. A fresh local run passed the ordered account
and journey checks plus signed-webhook check with these limits in place.

### Isolated browser gate on `dev`

`.github/workflows/anonymous-convex-probe.yml` is a separate secret-free PR
check. It starts a disposable anonymous backend on a fresh runner, configures
a synthetic Clerk issuer only to load backend functions, and verifies that a
single synthetic counter survives `convex import --replace` with the same ID.
It has no protected environment, Clerk key, browser fixtures, or access to
shared data; it validates CI bootstrap/import behavior, not the signed-in
marketplace journey.

`.github/workflows/isolated-e2e.yml` is prepared to run on pushes to `dev`
after reviewed merges. It starts an anonymous Convex backend on loopback with
the pinned CLI, imports only five tagged development Clerk users, runs the
full browser suite with offers enabled, then tests signed synthetic webhook
delivery. The workflow never uses a Convex deploy
key, shared Convex cloud deployment, Vercel Preview, or production credentials.
It fails closed when the required development credentials are absent. It does
not run on pull requests, so PR code cannot read its Clerk secrets. GitHub CI
uses only the sanitized checkpoint reporter; on failure it uploads those JSON
checkpoints for three days, not Playwright DOM, screenshots, raw logs or fixture
files. The anonymous backend and temporary credential files are removed when
the job exits; the runner is ephemeral.

The empty GitHub environment `isolated-e2e` was created on December 8 and its
deployment branch policy was verified as `dev` only. It has no secrets. Before
the job can run, add these **environment** secrets from the
approved development Clerk fixture set: `GBX_E2E_CLERK_SECRET_KEY`,
`GBX_E2E_CLERK_PUBLISHABLE_KEY`, `GBX_E2E_FIXTURE_MANIFEST_B64`, and
`GBX_E2E_CREDENTIALS_B64`. The latter two are base64-encoded JSON files; the
credential JSON contains passwords for disposable development test accounts.
Do not use repository-level secrets, production Clerk keys or real user
accounts. This environment/secret import changes external access and requires
specific approval. Until it is configured, the `dev` job is expected to fail
without touching hosted backend data. A passing first `dev` run and a reviewed
failure artifact are required before counting this as a CI gate.

- Before running this journey in a hosted environment, provide verified
  multi-origin upload support and isolated test-data ownership on the chosen
  shared development resources, or provision separate staging Convex and Clerk
  resources. Record the frontend,
  backend and Clerk identifiers and the candidate SHA. Never use production
  accounts, tokens, domains, purchase funds, or databases. If separate staging
  Convex is later provisioned, check project identity and
  `MARKETPLACE_ENV=staging`, not deployment type alone.
- Before seeding or deletion, the runner must compare frontend origin, Convex
  URL/site URL and Clerk issuer against an explicit staging allowlist and refuse
  absent, mismatched or production targets. Verify webhook sync and real
  processing of uploads. Use short-lived, staging-scoped credentials in a
  protected secret store; never print them or upload browser auth state.
- Provision or reuse **synthetic only** Clerk accounts: `seller-outside-triangle`
  (private seller, e.g. Austin TX, verified email and phone, no invitation),
  `moderator` (authorized admin), `buyer-a` and `buyer-b` (verified email,
  phone not required), and `unrelated` (ordinary account). Use dedicated
  non-routable test addresses or provider-approved test inboxes, and synthetic
  phone verification; confirm signed webhook records before tests. Account
  setup, OTP and access method must be approved for the isolated Clerk instance;
  do not bypass production authentication in application code.
- Prepare five distinct synthetic clear vehicle images (front, rear, left,
  right, interior), no identifying metadata, documents or real license plates.
  Use unique test run ID and a syntactically valid, non-production synthetic
  VIN/serial per run; ensure no conflict with live VINs. Use a synthetic 2020
  car, TX city/state, realistic mileage and price, required specifications,
  explicit private-seller and no-lien declarations, and blank known-issue
  details. A second synthetic vehicle has a disclosed branded title or lien,
  synthetic evidence via private upload, and a payoff/transfer plan if liened.
  Do not use actual people, vehicles, lender information or bank account numbers.
- Give each run a unique namespace, test tag and isolated dataset ownership.
  Test email delivery with an isolated sink or controlled test inbox; record
  delivery state without sending to real recipients. Offers require both matched
  staging switches; popup payments remain off. No live payments are involved.

## Browser scenarios and assertions

1. Seller signs up without an invitation, verifies contact, creates draft, enters
   required information, uploads five labeled images and waits for processed
   variants, previews, then submits. Draft and pending are unavailable to an
   anonymous public query/page; full VIN is absent there. Seller self-approval
   is denied. Blank issue details show neutral seller-disclosure wording.
2. Moderator rejects with actionable reason; seller sees it, corrects and
   resubmits. Moderator approves; verify audit and notifications. Exercise the
   enhanced-review vehicle separately: approval fails until authorized documented
   review is complete, then the audited reason and public branded/lien disclosure
   are visible while evidence and payoff text remain private. Confirm buyer
   wording does not claim condition verification.
3. Anonymous buyer discovers the active listing in nationwide and ZIP search,
   sees full public VIN, and opens its detail page. Buyer A signs in with verified
   email and no required phone, sends an inquiry; seller receives in-app and
   email records with generic email content, and replies. Unrelated account
   cannot read the thread; preferences are respected. Use harmless synthetic
   text and never include actual conversation content in test artifacts.
   Include a synthetic legacy approved listing without mapped coordinates and
   verify it remains discoverable nationwide but is absent from the ZIP result.
   A separate nearby mapped listing must appear inside the 50-mile result.
   New submissions must reject missing approximate coordinates, and the operator
   must remediate existing approved unmapped inventory before promotion.
4. Separate fresh listing: buyer A submits whole-dollar offer, seller counters,
   buyer A accepts. Verify reserved badge in nationwide and ZIP results and
   direct detail, and structured metadata does not claim in-stock. Buyer B's
   earlier outstanding offer remains visible to participants but cannot be
   accepted after a winner; stale-version and unrelated-account actions fail.
   A second verified buyer can ask availability but cannot make a new offer.
   Verify only authorized participants see offers and generic notification
   records omit price and private text.
5. Run simultaneous accept attempts in separate browser contexts with an
   explicit barrier: exactly one accepted result and one reservation; assert
   failure on the other, not merely response order. End the accepted agreement,
   verify only the seller chooses Sold or Available, and that Available restarts
   45 days without reviving old offers. On the messaging fixture, mark Sold and
   verify public search and detail update while existing conversation remains
   accessible under privacy rules.

## Additional MVP flow checks on isolated staging

After the core GBXMRKT-3 journey is running, use the same isolated identities
and tagged records to verify the later MVP features:

6. Buyer requests private listing photos; seller replies. Confirm another buyer
   and an anonymous visitor cannot open the private images. Seller selects one
   reply image for public review; verify it remains private until a moderator
   approves it. Test request permissions while the listing is Reserved, then
   verify the seller's share post/card preview and download. A Sold shared URL
   must show only its approved summary; other inactive URLs must be generic.
7. Buyer saves two to four approved listings, creates a comparison link, and
   opens it signed out. Changing favorites must not change the link's members;
   current price and availability must update. Hide a member by withdrawing or
   removing it, then revoke the link and confirm direct URL denial. Delete the
   creator account in the isolated environment and confirm immediate denial of
   its remaining comparison links.
8. Buyer posts a wanted request with private ZIP and public general area; seller
   replies without a listing and attaches private photos. Confirm anonymous
   browsing omits ZIP and identity, unrelated accounts cannot read the thread or
   photos, and buyer dismiss/reopen controls messaging. Close or delete the
   request and confirm the participant still sees the original criteria. Delete
   either participant and confirm the survivor sees read-only history labeled
   “Deleted account,” while public wanted content disappears.

These checks require the same staging isolation, real provider wiring and safe
cleanup as the core journey. The daily inventory email digest is post-launch and
is not part of this release gate.

On December 2, a local Chrome run with the shared development providers used
disposable buyer and seller accounts at a 390 × 844 viewport. The buyer posted a
tagged synthetic wanted request; its public board card omitted the private ZIP.
The seller replied without selecting a listing. Buyer Pass removed the seller's
message control after refresh; explicit Reopen restored it. The buyer then
deleted the public request, and the participant-only thread retained its
original title and budget. The public test request is gone; the private thread
remains as ordinary conversation history. This run did not attach photos, test
notifications or a concurrent send/dismiss race, or use a protected hosted
frontend. GBXMRKT-43/44/45 remain in review for those checks.

On December 8, two authenticated development Convex clients used tagged
disposable buyer and seller accounts for three concurrent wanted-thread Pass
versus Send rounds. Pass committed in all three rounds; the racing send was
rejected twice and accepted once according to ordering. Every fresh send after
Pass was denied, and the seller's generic in-app `wanted_passed` notification
appeared. Explicit Reopen restored messaging. The test request was removed
from the public board afterward, while participant-only history retained its
original context. This closes the deployed concurrency evidence gap for
GBXMRKT-45; at that point protected hosted UI, email delivery, and the
deleted/blocked-user matrix still needed signoff. The test used shared
development providers, not an isolated hosted staging environment.

On December 8, a fresh disposable loopback Convex deployment used two
independent development Clerk sessions and Convex clients for each synthetic
buyer and seller. Seven grouped checks passed: the same message text was
rejected across wanted, listing-linked, and private photo-request paths;
blocking and Pass stopped wanted sends without affecting another thread or an
existing listing conversation; a generic `wanted_passed` in-app notice and
queued email outbox entry were recorded; Reopen restored sending; ten actual
new conversations exhausted the shared hourly quota and both listing and
photo-request paths rejected an eleventh; thirty actual messages exhausted the
shared minute quota and all three paths rejected a thirty-first; suspension
denied contact; and a deleted-participant tombstone kept the survivor's history
readable while denying Reopen. Temporary sessions were revoked and the local
backend, rows, and fixture artifacts removed. No email was delivered. This
local isolated matrix complements the earlier deployed Pass/Send race and
mobile UI checks; signed Clerk webhook delivery and hosted UI were not rerun.

A second fresh disposable loopback Convex run on December 8 passed six grouped
GBXMRKT-44 checks. A seller with no listings had incomplete or invalid first
responses rejected without creating a thread, then sent the required vehicle
details with a synthetic PNG. The real upload route converted it to private
WebP; buyer and seller fetched it with `private, no-store`, while an unrelated
account, an anonymous request, and a foreign origin each received 404. Buyer
close, removal, and a local due-time fixture followed by the actual expiry job
removed the public request but kept participant messages, original criteria
without ZIP, and the attached photo readable. A participant report was
recorded; a block and moderator suspension each denied new sends. After the
seller's first response without a listing, an Active synthetic listing appeared
in the seller-only share projection and its link was sent and read in the same
thread. Two focused outside-criteria/mileage helper tests passed. All temporary
sessions, backend rows, and fixture files were removed. The hosted/browser
photo render, autofill selection, outside-criteria prompt, and listing-share
controls still need direct signoff; this run sent no real email.

## Cleanup, evidence and execution

### December 3 buyer-verification check

At local source `15c3a6ba83b2b01fc4fe0fd0af2677303635cd75` with the existing
uncommitted acceptance-test and sharing-kit changes, all 357 web tests passed.
The dedicated local frontend used `localhost:3105` with the shared development
Convex and Clerk providers. A disposable email-verified buyer signed in
successfully. Clerk rejected changing that account's required primary email to
unverified with `breaks_instance_invariant`; this is not evidence that the live
unverified-email path passed. The shared Clerk configuration was not changed.

On the protected `dev-gearboxe-marketplace.vercel.app` frontend, a signed-out
visitor opened the synthetic Hyundai Tucson listing. The Save and Contact
seller sign-in links retained the exact listing and conversation destinations.
Following Save opened the sign-in form, whose Sign up link also retained the
listing destination. No hosted sign-in was completed in this check, and the
hosted deployment SHA was not established. Enabled-offer verification remains
pending: the deployment runbook requires approved policies and verified
six-month deletion before enabling the matched frontend/backend switches.

### December 3 account-deletion check

Run `deletion-dbc204d4acf8` used three newly created, tagged disposable Clerk
development accounts and two synthetic wanted requests on
`dev:intent-setter-978` from 19:38:54 to 19:39:22 UTC on December 3, 2026.
One participant was the buyer in one conversation and
the seller in the other. Each seller response attached a generated test photo
through the real private-upload and processing endpoints. Deleting that
participant through Clerk synchronized the real deletion webhook to Convex.

Both surviving threads retained their original title, budget, make/model,
message and photo. Photo downloads matched their pre-deletion SHA-256 hashes
and retained `private, no-store` caching. New messages and uploads were denied;
anonymous and unrelated accounts could not read the thread or download its
photo. The deleted buyer's request disappeared from the public board. At
390 × 844, the local browser showed “Conversation with Deleted account,” the
read-only notice, and no message composer or Send message button in both roles.

Private media HTTP checks used the configured allowed `localhost:3000` Origin;
the separate local browser ran on port 3105. This does not verify photo display
from the browser's port or a protected hosted frontend. It also does not replace
the remaining hosted listing/photo-request deletion journey, actual webhook
redelivery, concurrency, or approved privacy-policy checks. Existing unit tests
cover both listing/photo-request participant roles and repeated/late callbacks.
On December 7, `scripts/clerk-deletion-webhook.test.mjs` additionally exercised
the Convex HTTP route with a real Svix signature: a forged callback was denied,
and redelivering the same signed deletion preserved the first tombstone while
rescheduling cleanup. This is local route coverage, not a hosted signed-webhook
redelivery or concurrent-write result.

All three accounts from the successful run were deleted, and neither synthetic
request remained on the public board. Accounts from two interrupted setup/assertion
runs were also deleted and their public cleanup verified. Private synthetic
conversation history and attached photos remain under the approved retention
behavior; cleanup did not attempt to erase retained records or unrelated data.

**December 8 isolated listing-deletion follow-up:** Draft PR #36 at
`54b65591` passed its active-listing seller-deletion browser variant against
a fresh anonymous loopback Convex backend. The existing five-role development
Clerk fixture passed tag, verified-email and buyer-without-phone checks before
five users were imported locally. In network-enabled Chrome, the seller drafted,
uploaded five photos and submitted; moderation and buyer messaging/private-photo
reply ran; anonymous and unrelated private-photo reads were denied before
deletion. After the seller's local deletion, the public direct URL and completed
search no longer exposed the Active listing, metadata changed to noindex, and
the surviving buyer rendered the private photo in read-only history with new
writes denied. The separate signed synthetic Clerk webhook check passed
invalid-signature, same-event redelivery, update, deletion and late-update
behavior on that disposable backend. This is real local route/browser wiring,
not delivery from Clerk to hosted Convex. The default offer branch and account
spec were not rerun at this head; their earlier local pass remains separate
evidence. The local backend, frontend, admin server, environment file and
browser artifacts were removed; no shared Convex data or Clerk accounts changed.

**December 8 photo-request concurrency follow-up:** Fresh disposable anonymous
Convex deployments used the tagged development Clerk fixture with two separate
buyer sessions and actual Convex mutations. Two simultaneous
`photoRequests.open` calls for one buyer/listing yielded one success, one
one-open rejection, and exactly one request, pair, conversation, entry,
notification and email outbox. A second run verified duplicate-content
rejection across listing message → photo request and shared limits of ten new
conversations/hour and thirty messages/minute across both clients and paths.
At the boundaries, local data held ten conversations, 25 listing messages,
five photo requests/pairs/entries and thirty notifications/outbox; rejected
actions added no rows. These checks plus the focused lifecycle, privacy and
deletion tests completed [GBXMRKT-34](https://linear.app/mxndev/issue/GBXMRKT-34).

A separate disposable backend exercised actual manual and offer-backed
reservation mutations for [GBXMRKT-36](https://linear.app/mxndev/issue/GBXMRKT-36).
In the observed manual race, buyer follow-up committed before seller
Active → Reserved; subsequent new requests and stale follow-up were denied,
while seller reply/decline on the existing request stayed available. After
`offers.submit` and seller acceptance, only the accepted buyer could open or
follow up. The opposite simultaneous ordering and hosted private-projection
check were not observed at that point, so GBXMRKT-36 stayed In Review. All three
anonymous backends and their synthetic rows were removed, and temporary Clerk sessions
were revoked; no shared Convex data or Clerk accounts changed.

**December 8 reservation-first follow-up:** A fourth fresh disposable Convex
backend exercised five grouped photo-request permission cases with tagged
Clerk accounts and complete synthetic listings. A manual request had a real
private PNG-to-WebP photo reply. A reserve and buyer follow-up were launched
together with a deliberate barrier that let Active → Reserved commit first;
the stale buyer follow-up then rejected without an entry, and a third buyer's
new request also rejected. The seller could reply and decline the preexisting
request. Participants could read the private entry/photo, an unrelated account
and anonymous media fetch could not, and public listing data omitted the private
note/photo ID. Manual Reserved → Active passed the five-photo readiness check
and restored prior follow-up plus a fresh request. In a separate accepted-offer
reservation, the accepted buyer could open and follow up while another buyer
could not. Sold, Withdrawn, and expired/archived states denied new requests
while seller decline and participant history remained. This establishes the
opposite transaction order; it is a controlled commit barrier, not a second
unbarriered network race. Sessions, backend, rows, and temporary fixtures were
removed. Hosted visual/private UI was not exercised in this run.

**December 8 private-photo moderation follow-up:** A fresh disposable Convex
backend with tagged buyer, seller, unrelated buyer, and moderator accounts
passed five grouped GBXMRKT-35 cases. The seller uploaded two synthetic PNGs
through the private HTTP route; both processed and attached to one reply. The
buyer fetched them, while unrelated and anonymous readers received 404. Only
the seller could select a photo, with a required caption. The approved listing
stayed public without new media while the selection was pending; the buyer
could not see the pending selection and the moderator queue could. An
independent moderator approved one photo. The public projection then contained
its copied media URL and caption, not the unselected photo; public and private
storage IDs differed, an approval audit row existed, and reselection was
denied. The unselected private photo remained participant-only. A second
selection became stale after seller withdrawal and published nothing. After
Sold, and after a local deleted-account tombstone, the surviving buyer retained
private photo and entry history while unrelated access stayed denied. This
was not a signed Clerk deletion webhook or a browser UI journey. Temporary
sessions, backend, and fixture artifacts were removed; the visual selection,
moderation, and page-render path still needs signoff.

Draft PR #36 now extends the ordered isolated browser journey through seller
selection, caption validation, independent moderator preview/approval, public
copy, and unselected-photo denial. The disposable backend configuration also
sets the local admin origin so its private preview can load. On December 8, one
guarded run passed these new UI steps, including moderator approval and the
public-copy/private-denial checkpoint, but the overall journey reached its old
420-second timeout later during buyer-B sign-in. After raising the bounded
test timeout and checking that the selected public image renders when its URL
is trusted HTTPS, a fresh local run stopped earlier on an existing rejected
listing navigation timeout before reaching the new block. The complete updated
suite has **not** passed. Local Convex public media uses HTTP loopback and the
product intentionally shows a gallery fallback for that origin; the new test
checks the copied image bytes there but cannot prove hosted HTTPS rendering.
All disposable backends, sessions, and test artifacts were cleaned up. Keep
GBXMRKT-35 and the parent browser gate open until a complete isolated run and
hosted image UI signoff pass.

A focused disposable rerun of PR #36 stopped immediately after that new
moderation checkpoint using a temporary test-only early return in a detached
worktree. It passed 1/1 in about one minute: seller selection, independent
moderator preview/approval, copied public media/caption, and unselected private
photo access all reached their assertions. The permanent test's local media
guard was corrected to match Convex's actual `http://127.0.0.1:3210/api/storage/`
URL, then independently reviewed and pushed to PR #36. The temporary early
return was removed with the worktree. This focused pass does not establish a
green full offer/Sold/deletion journey or hosted HTTPS image rendering.

At PR #36 head `208e896c`, a subsequent fresh disposable anonymous Convex run
passed the complete guarded local browser sequence once: tagged account test
1/1 and seller, moderation, buyer, private-photo selection/approval, offer,
Sold, and deletion journey 1/1 in about 1.3 minutes. The test used five tagged
development Clerk users, actual browser and Convex routes, and no shared
backend writes. The safe failure report was empty. The backend, sessions,
temporary worktree, and test artifacts were removed, and the PR branch stayed
clean. This supersedes the earlier local full-journey timeout as current-head
local evidence, while the earlier failure remains a reliability observation.
The public gallery deliberately displays its fallback for disposable HTTP
storage URLs; actual hosted HTTPS rendering and signed Clerk webhook delivery
remain unverified. The protected GitHub browser CI gate has not run.

**December 8 reserved discovery follow-up:** A fresh disposable local Convex
backend held three complete synthetic listings with five stored photo records
each. Anonymous nationwide search returned all three. Raleigh 50-mile search
returned the Raleigh and Durham cars but excluded Charlotte; a Charlotte
radius, keyword, sedan/price facets, and one-item cursor pagination returned
their expected rows. A buyer saved and replayed the ZIP filters. Manual
Active → Reserved kept the Honda in public detail, metadata, share projection,
and ZIP search with `reserved` status and no contact information. Direct new
offer submission was denied with offers enabled, while a verified buyer sent
an availability question. Reserved → Active updated the index; later Sold and
Withdrawn removed their cars from search. Sold direct share showed the reduced
summary, Withdrawn showed unavailable, new inquiries were denied, and a prior
Honda conversation stayed readable. The fixture bypassed moderation only to
seed complete synthetic inventory on the isolated backend. Sessions and backend
were removed. Hosted Reserved UI, a buyer-entered ZIP through the geocoder,
responsive search, and hosted saved-search replay remain unverified for
[GBXMRKT-25](https://linear.app/mxndev/issue/GBXMRKT-25).

### December 3 hosted follow-up

Vercel's deployment detail confirmed that the tested
`dev-gearboxe-marketplace.vercel.app` alias points to Preview
`ATDAZdLeAtyKfWnRXJVRAXKtLeM7`, source
`8ece317055846b027cfdcef8a97fa806c117e7c9` on `dev`.
[Deployment evidence](https://vercel.com/nineonenine/gearboxe-marketplace/ATDAZdLeAtyKfWnRXJVRAXKtLeM7).
These checks still use shared development providers, not an isolated production
candidate or a CI acceptance gate.

**Wanted conversation retention:** run `hosted-d93069c8b50f` repeated the
two-role real Clerk deletion and private-media checks with three new disposable
accounts. The survivor signed in through Clerk's development email-code flow.
Both hosted conversations showed “Deleted account,” original request context,
the prior message, and a fully loaded 640 × 480 private image. Neither had a
message composer or Send message button; the buyer's Pass control was disabled.
Both also passed at 390 × 844 after reload, with no page overflow. Signing out,
opening a protected conversation, and completing sign-in returned to that exact
conversation. This covers the protected-route Clerk return, not the custom
password form's listing `next` flow or a truly unverified-email account.

The existing internal cleanup recovery function was invoked only for the
already tombstoned fixture. Both threads remained read-only and their photos
remained downloadable afterward with the hosted Origin. This is cleanup-restart
evidence, not a replay of the signed HTTP webhook, a forced interrupted cleanup,
or a concurrent-write test. All three accounts were deleted at teardown and
neither test request remained public; attached private test history is retained.
Development test sign-in follows [Clerk's documented test-email flow](https://clerk.com/docs/guides/development/testing/test-emails-and-phones)
and does not verify real email delivery.

**Closed listing links:** existing tagged Sold and Withdrawn fixtures were
opened on the hosted frontend, including signed-out mobile views. Sold showed
only year/make/model and city/state with “This car has sold”; its similar-cars
link reached filtered inventory. Withdrawn showed only “Listing unavailable”
and its browse link reached inventory. Neither main view showed the former
listing title, VIN, photos or contact controls. Other inactive states and
deleted-seller links still need their matrix checks.

**Shared comparisons:** run `compare-869e86593220` created a four-car comparison
through authenticated development mutations. A fifth member was rejected, and
adding a different favorite left the comparison's four members unchanged.
The signed-out hosted page showed all four expected cars and prices. Revocation
through the owner mutation removed the table from the already-open page, and
reload still showed “This comparison is unavailable.” The test account was
deleted. At that checkpoint, mobile comparison layout, live member price/status
changes, unavailable members, creator deletion, and the owner UI remained
separate checks; viewport measurement in this multi-tab check did not establish
a mobile comparison pass.

**December 8 isolated comparison follow-up:** On draft PR #36 checkout
`54b65591`, two disposable anonymous local Convex/browser runs used synthetic
comparison records and existing development Clerk test keys only in the local
Next process. Signed-out Chrome at 390 × 844 rendered four cars and five table
headers, showed the current asking price, kept the page inside the viewport
while the table region scrolled horizontally, and omitted synthetic private
contact. A fresh signed-out browser reflected a price change from $12,000 to
$11,950 and Reserved status. Deleting the comparison disabled the same direct
URL. In a second run, making three members Withdrawn, Sold, or moderation
removed produced a safe empty view with a three-unavailable notice and no old
titles, contact, or table. Tombstoning the synthetic comparison owner immediately
made the direct URL show “This comparison is unavailable” with no table or
titles. Initial local middleware timeouts were sandbox DNS isolation: the
development Clerk domain responded after the local Next process received
network access. Both anonymous backends, services, and fixtures were removed;
no shared Convex or Clerk account data changed. This closes the rendering child
[GBXMRKT-42](https://linear.app/mxndev/issue/GBXMRKT-42), but a synthetic
tombstone does not verify real Clerk deletion webhook delivery or the parent
comparison launch journey.

Use staging-only authorized test tooling, scoped by the unique run namespace,
for cleanup. Because published/sold listings, conversations, offers, moderation
logs and registration links have intentional retention, ordinary seller delete
is not a general reset. Prefer a disposable isolated backend per run or an
explicitly approved internal staging-only cleanup that removes only tagged test
records and associated storage. Verify counts return to baseline; on failure,
quarantine the environment, report the orphaned run ID to its owner and do not
wipe unrelated records. Do not add a public cleanup endpoint or reuse production
secrets. Define Clerk account cleanup separately and ensure delayed jobs cannot
mutate the next run.

Capture the tested SHA, frontend/backend/Clerk staging identifiers, run ID,
UTC times, scenario results and cleanup result. Disable or redact screenshot,
trace, network and video capture around authentication, private evidence,
messages and offer content; traces can contain tokens and request bodies. If a
failure cannot be safely redacted, retain a sanitized step/error summary instead
of uploading the raw artifact. Use restricted short-retention CI artifacts;
never include secrets, private documents, VINs or message bodies in Linear.

**Existing commands:** `pnpm install --frozen-lockfile`, `pnpm lint`,
`pnpm typecheck`, `pnpm test`, and `pnpm build` reproduce current CI checks; none
runs this browser journey. `pnpm --filter @gearboxe/web dev` and
`pnpm --filter @gearboxe/admin dev` start local frontends only after separately
configuring isolated providers; they do not create staging accounts or data.

**Next browser implementation:** extend the public foundation to a protected
seller/moderator/buyer suite after the shared environment can safely support
both web origins and isolated synthetic test records, or separate staging resources
exist. Add a protected CI job only for trusted
code with staging-scoped secrets, its managed Chromium and explicit target
guards; untrusted pull requests must not receive those secrets. A separate
post-deploy staging invocation must test the candidate's deployed origin and
record its SHA. The complete signed-in journey and cleanup must pass before
GBXMRKT-3 can be marked done.


### December 3 approved-retention implementation checks

Local implementation on `codex/staging-signoff-2026-12-02` adds bounded daily
retention sweeps, scoped holds and lifecycle timestamps. Root lint and typecheck
passed; all 394 web tests and six design-token tests passed. Both production
builds passed after retrying the Google Fonts download with network access.
Convex code generation completed; repository typechecks cover the backend. Tests include
calendar/leap-day boundaries, disabled unknown fiscal-year configuration,
unknown legacy dates, pending refunds, grouped payment callback safety,
held records, annual case-review flags, preserved private history and
150-appeal case cleanup. Independent review identified and resolved unbounded
nested appeal reads and a large-case cleanup dead end; final review found no
remaining actionable issue in those paths.

Read-only Convex Dashboard checks found Backup Never and no existing backups
on both `intent-setter-978` and `avid-walrus-227`. See `DEPLOYMENT.md` for provider
links and limitations. New retention jobs were not deployed or invoked on
hosted records. Due-date/hold fixtures, interrupted sweeps, signed webhook
redelivery, concurrent writes and post-restore replay remain hosted release
checks. Policy publication still requires the mailing address and final version
approval/enforcement; fiscal-year configuration stays unset as directed.
