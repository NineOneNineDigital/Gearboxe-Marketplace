# Nationwide buyer promotion plan

**Draft for founder approval.** No campaign has been launched, assets approved,
channels booked, or external messages sent under this plan. The founder must
approve the channel owners, audience mix, creative and soft-launch go/no-go
before publication. Paid spend is **$0 for the first 30 days**: no ads, boosts,
or paid placements. After 30 days, consider a separate founder spend decision
only with qualified-conversation conversion data; no spend is authorized here.

## Objective and audience

Help U.S. buyers discover available private-party vehicles and start useful
buyer–seller exchanges. Reach buyers nationally through organic, social and
community channels while being clear that initial inventory may be sparse and
concentrated around Raleigh–Durham–Chapel Hill. Do not imply nationwide supply
density or that a vehicle is nearby without checking current inventory. Thirty
approved listings is an inventory-learning milestone, not a campaign threshold
or seller access gate.

Eligible U.S. private sellers can self-service list without an invitation;
Triangle founding-seller outreach offers optional assistance on the same review
terms. Browsing, standard listings and marketplace messaging are free at launch.
Gearboxe does not handle vehicle-purchase payment or guarantee condition,
ownership, inspection, title transfer, or a completed sale. Popup events and
partner services are not part of this marketplace launch.

## Channels and ownership

| Channel | Proposed use | Approval and owner |
| --- | --- | --- |
| Organic owned web and social | Explain the marketplace, inventory coverage and ZIP search; link to verified public inventory. | Founder approves creative; publishing owner TBD. |
| Relevant social communities | Share useful, accurate inventory and discovery information where posting rules and consent permit. | Community-specific rules and moderator permission checked by owner TBD. |
| Local and national communities | Participate where welcomed; distinguish Triangle supply from the nationwide audience and invite eligible sellers to self-service. | Owner and approved placements TBD; no unsolicited mass messages. |

Keep direct Triangle seller outreach separate from buyer promotion; see
[founding sellers](FOUNDING_SELLERS.md). First-month audience mix and individual
community selection are TBD. Record the rule checked, permission if needed,
asset version, owner, destination and planned date for each proposed placement.
Do not post, message, buy media or contact communities solely on the basis of
this document.

## Entry experience and launch checks

Before any promotion, the founder records the [soft-launch go/no-go](https://linear.app/mxndev/issue/GBXMRKT-19/run-public-soft-launch-readiness-review-and-founder-gono-go).
Verify the reviewed production release, approved policy and consent, seller and
buyer paths, safety/support readiness, staffed moderation and backup, and the
end-to-end browser rehearsal. A working public inventory page must show
nationwide listings before ZIP entry, offer ZIP-first search with a visible
50-mile default after entry, and make broadening to all U.S. inventory obvious
when nearby results are empty. Verify these behaviors on mobile and desktop,
including sparse areas, invalid ZIPs and no results; do not claim them merely
because this plan describes them.

Check canonical links and search indexing, social preview title/image, mobile
layout, sign-in and verified-email messaging, seller signup, moderation status,
email delivery and support copy. Confirm the promoted URL is live and the
inventory examples and locations are current. Record any failure and block
promotion until resolved or the founder explicitly changes the go/no-go.

December 2 local browser evidence: the public Chrome suite passed 4/4 checks
against the development app. At 390 × 844, a deliberately empty ZIP search
offered both a 100-mile expansion and a nationwide option; expanding and then
going nationwide preserved the keyword filter. The ZIP lookup response was
fixed in the browser test, and the shared development inventory was not used
to claim any particular national coverage. Repeat the flow on the protected
hosted candidate and production release before promoting a public URL.

December 7 local follow-up: the homepage hero now accepts a ZIP, validates it
before navigation, and starts a 50-mile inventory search. Leaving ZIP blank
opens nationwide inventory. The public Chrome discovery suite passed 5/5 at
the loopback development app, including an invalid ZIP and the mobile homepage
journey. Social and search metadata now describe U.S. browsing without implying
that nearby supply is guaranteed. These changes are on a draft branch, not a
reviewed hosted or production release; campaign attribution and approval remain
open below.

## Controlled schedule and pause

- **Before launch:** Founder approves owners, copy, assets, community rules,
  attribution design, coverage and rollback contact. No public promotion before
  the go decision.
- **First week:** Publish a small, approved organic set in stages. The named
  campaign owner (TBD) reviews inventory accuracy, qualified exchanges, spam and
  fraud reports, support demand, email delivery and moderation backlog daily;
  log observations, sample sizes and action owners. The founder or named backup
  must be reachable to pause placements and respond to incidents.
- **Days 8–30:** Review weekly by geographic audience and message with context
  on inventory and samples. Adjust organic activity only within approved copy
  and community rules. Paid spend stays $0.
- **Pause:** The campaign owner or founder stops scheduled posts and asks
  community owners to remove or correct placements when links fail, inventory
  claims become misleading, fraud/spam rises, or support/moderation exceeds
  capacity. Escalate to the founder and safety lead, record incident and owner,
  and use the deployment rollback procedure if the product itself is affected.
  Resume only after corrective checks and founder approval.

## Measurement and privacy

The lead outcome is a **qualified buyer–seller exchange**: a verified buyer's
first inquiry about an Active listing followed by a seller response. A seller
counter, acceptance, or bare decline of an offer counts. Count Reserved
availability questions separately. The existing directional target of ten
qualified exchanges in 30 days is for learning, not a release gate or a
guaranteed outcome.

The admin engagement report omits pairs an operator explicitly excludes as
test traffic or confirmed abuse. Exclusion and restoration require an audited
reason; the report shows the excluded-pair count alongside included aggregates.
The bounded review list contains only opaque pair, listing, and buyer IDs plus
inquiry type, source, time, response status, and exclusion state. Operators
should use case references rather than message text, offer details, or contact
information in audit reasons. Unreviewed test or spam activity may still count.

Use approved, privacy-reviewed internal attribution and aggregate counts for
landing visits → ZIP searches → approved-listing views → verified buyer signups
→ first inquiries → seller replies → qualified exchanges. Define event sources,
deduplication, time windows and missing instrumentation before comparing rates;
this document does not assert those events are implemented. Break down results
by broad geographic audience and message only where samples and privacy rules
permit; show counts, denominators, dates, and sparse-inventory context. Clicks
and signups are supporting signals, not proof of channel success. Track support
load, moderation age, fraud and unanswered inquiries alongside conversion.

Do not send full ZIP codes, message text, private documents, or contact details
to ad or analytics vendors without separate privacy approval. Do not infer a
person's exact location from campaign attribution. Confirm privacy, retention,
consent and access controls before enabling any new tracking.

### Current measurement coverage

| Proposed measure | Current source | What it can establish |
| --- | --- | --- |
| Landing visits and campaign source | No dedicated marketplace landing-visit or campaign-source record was found in the web app. | Not measurable from the current internal report. Do not calculate visit-to-signup conversion. |
| ZIP searches and empty-result recovery | `discoveryAnalytics` stores daily aggregate counts for ZIP entry, zero results, radius expansion, nationwide selection, and listing clicks. | Directional activity counts only. The public mutation is best effort, capped at 10,000 per event per day, and has no visitor or campaign key. |
| Approved-listing views | `vehicles.recordView` deduplicates by listing, visitor session, and day; seller analytics shows listing view counts. | Listing-level interest, not unique campaign visitors or a cross-step funnel. |
| Verified buyer signups | Clerk synchronization stores the current email-verification flag on the user row. | Current account state. There is no campaign attribution or reliable verified-signup event timestamp in this report. |
| First inquiries, seller replies, qualified exchanges | `engagementPairs` records a buyer–listing inquiry pair and first seller response; the admin weekly report separates Active exchanges from Reserved availability questions and supports audited test/spam exclusions. | Directional seven-day demand and response rates. It is capped at 500 pairs per report and begins when tracking started; it cannot be joined to anonymous visits or a channel. |

Until a privacy-reviewed attribution design fills those gaps, publish counts
with their separate denominators and dates. Do not present them as one
visitor-to-conversation conversion funnel or rank channels by conversion.

## Draft copy — founder approval required

**Buyer:** “Explore private-party vehicles on Gearboxe. Browse nationwide, or
enter a ZIP to see what's nearby. Early listings may be concentrated around the
Raleigh–Durham–Chapel Hill area; availability varies by location.”

**Seller:** “Eligible private sellers across the U.S. can submit a listing for
review—no invitation required. Standard listings are free at launch. Optional
onboarding help is available for participating sellers.”

Review copy against actual product behavior and inventory immediately before
publication. Do not imply Gearboxe verifies every seller claim or provides
inspection, title, or payment services.

## Draft launch assets and placement record

These are proposed organic assets, not approved or published messages. Replace
`[marketplace URL]` with the verified canonical public URL only after the
go/no-go decision. Check the live inventory and current policy copy on the day
each asset is used.

| Asset/version | Proposed copy | Use and review |
| --- | --- | --- |
| NB-01 national buyer post | “Looking for a private-party car? Browse Gearboxe listings across the U.S. or enter your ZIP to see what's nearby. Early inventory may be concentrated around Raleigh–Durham–Chapel Hill, so expand your search if your area is quiet. [marketplace URL]” | Owned organic social; confirm search, ZIP fallback and current coverage. |
| TB-01 Triangle buyer post | “Shopping for a car around Raleigh, Durham or Chapel Hill? Explore current private-party listings on Gearboxe. A verified-email account can message sellers through the marketplace. Browse what is available today: [marketplace URL]” | Local organic social; confirm at least one relevant approved listing before posting. |
| SS-01 seller invitation post | “Eligible private sellers in any U.S. state or DC can create a free Gearboxe listing and submit it for review. No invitation is needed. Selected Triangle sellers may receive additional onboarding help. Get started: [marketplace URL]” | Owned channels; confirm signup, moderation capacity and support route. |
| CC-01 community contribution | “For anyone comparing private-party vehicles, Gearboxe lets you search by ZIP or browse nationwide. Inventory varies by area, with early outreach focused on the Triangle. Here is the current public inventory if community rules allow a link: [marketplace URL]” | Use only after the named owner checks that community's rules and records permission where required. |

### Proposed first-month sequence

The founder must approve the sequence and name a publisher and pause contact
before a placement is scheduled. “Day” is relative to the recorded public
go/no-go, not a promised calendar date. Each placement still requires the live
inventory, destination, support-capacity and community-rule checks above.

| Window | Proposed placement | Check before continuing |
| --- | --- | --- |
| Day 0 | Publish NB-01 on an approved owned channel after production smoke. | Confirm the national browse route and ZIP expansion work on mobile; record the exact post URL and owner. |
| Day 1 | Publish SS-01 on an approved owned channel. | Confirm open U.S. seller signup, listing review capacity and a monitored help inbox. |
| Days 2–3 | Publish TB-01 only if a current Triangle search has relevant approved inventory. | Record the checked search and remove or postpone the local claim if inventory is absent. |
| Days 3–7 | Propose CC-01 separately to each selected community; post only where its rules permit and permission is recorded when required. | Review daily support/moderation load, spam reports and actual buyer–seller responses before adding another placement. |
| Weeks 2–4 | Reuse only founder-approved assets where current listings and channel rules still support them; review weekly before scheduling the next set. | Compare dated counts with inventory and sample sizes. Keep paid placements at $0. |

Before publication, record each placement in an approved private campaign tracker:

| Field | Entry required |
| --- | --- |
| Asset and version | Exact approved text/image version and link destination |
| Channel and audience | Owned page or specific community; broad geographic audience only |
| Rule check | Posting rule checked, permission contact if required, and date |
| Approver and publisher | Named founder approver and named publishing owner |
| Scheduled and actual time | Time zone, planned time, actual time, or cancellation reason |
| Inventory check | Date checked, region claim supported, approved-listing count used internally |
| First-week review | Reach/click context, inquiries, qualified exchanges, moderation/support load, pause decision |

The tracker must not contain buyer ZIPs, private messages, seller documents, or
contact details. A placement is ready only when the owner, rule check, approved
asset, live URL and pause contact are filled in. Do not schedule publication
until the release go/no-go is recorded.
