import type { Metadata } from "next";
import { PolicyDraft, PolicySection } from "../policy-draft";

export const metadata: Metadata = { title: "Privacy draft | Gearboxe", robots: { index: false, follow: false } };

export default function PrivacyPage() {
  return <PolicyDraft title="Privacy Policy draft">
    <PolicySection title="Who operates the marketplace">
      <p>Gearboxe operates this private-party vehicle marketplace. The mailing address must be confirmed before this policy becomes effective. Privacy requests may be sent to help@gearboxe.com, monitored by Gearboxe&apos;s founder.</p>
    </PolicySection>
    <PolicySection title="Information we collect">
      <p>Account and verification information may include your name, email, phone number, account identifiers, verification status, preferences, and support requests. Sellers provide vehicle details, VIN, photos, city and state, a private vehicle ZIP or approximate coordinates for nearby search, disclosures, ownership attestations, and sometimes private ownership documents. Buyers and sellers provide messages and other marketplace actions. The site also handles basic technical and security information needed to operate accounts, detect abuse, and troubleshoot service.</p>
    </PolicySection>
    <PolicySection title="How information is used">
      <p>We use information to operate accounts, review and display listings, connect buyers and sellers, send service notifications, respond to support and safety reports, detect misuse, and maintain the service. We may use listing and engagement activity to understand whether the marketplace works. Any future marketing use or optional analytics must be reviewed against the actual implementation before this draft is approved.</p>
    </PolicySection>
    <PolicySection title="What other people can see">
      <p>Approved listings show vehicle details, photos, city and state, seller display information, and the full VIN. Draft, pending, and rejected listings are not public. Seller email, phone, vehicle ZIP, approximate coordinates, private documents, and precise location are not published in listing responses. Marketplace messages are visible to their participants. Gearboxe may review stored messages when necessary to respond to safety or support reports. If you voluntarily share personal contact information in a message or photo, the recipient may see it.</p>
    </PolicySection>
    <PolicySection title="Service providers and other disclosures">
      <p>The current application uses Clerk for account authentication, Convex for application data and file storage, Autosend for transactional email when configured, and vehicle information services for VIN decoding. A ZIP lookup service may receive a buyer&apos;s search ZIP or a seller&apos;s vehicle ZIP used to place a listing in nearby results. These services process information needed for their functions. We may disclose information to respond to valid legal requests or to address safety, fraud, and abuse. The exact provider list and settings must be confirmed before approval.</p>
    </PolicySection>
    <PolicySection title="Browser storage and communications">
      <p>Authentication may use cookies or similar browser storage. The app uses browser storage for features such as recently viewed listings and keeping your place in inventory. Transactional messages may include account, listing, and conversation notices; notification preferences are available in your account where supported. This draft does not describe advertising cookies or claim that none exist until the deployed site is checked.</p>
    </PolicySection>
    <PolicySection title="Retention and security">
      <p>Ordinary private conversations and their attached photos have no automatic expiry in the first version of the marketplace. Selling a vehicle or closing a wanted request does not remove that conversation history. If a buyer deletes a wanted request, it disappears from the public board and the buyer&apos;s Past requests, while existing participants retain the original title, budget, and vehicle criteria privately in their conversations.</p>
      <p>Deleting an account removes its public profile and content. The other participant can still read existing conversations and attached private photos under “Deleted account,” but cannot send further messages in those conversations. Retained messages and photos may contain personal details that participants voluntarily shared; deleting an account does not remove every such detail from the other participant&apos;s history.</p>
      <p>Closed structured-offer action history follows a separate six-calendar-month deletion schedule. Ordinary messages and photos follow the separate rules above. Private ownership documents are accessible for 30 days after upload and then expire; cleanup of storage objects may finish later. Certain sensitive fields on inactive listings are scheduled for removal after 90 days of inactivity. These deletion schedules and provider backup/export handling must be verified before this draft becomes effective.</p>
      <p>The approved schedule keeps policy acceptance evidence for the account lifetime plus six years after deletion; essential payment and refund records for seven years after the financial year of the final transaction; and nonfinancial event records for one year after the event. Payment deletion requires an established financial year-end, which Gearboxe has not yet set. In-app administrator reads of private ownership documents and policy acceptance records are controlled and audited. No online service can promise perfect security.</p>
      <p>Safety reports and appeals remain for two years after final resolution, with annual review of unresolved cases. Minimal confirmed fraud or ban decisions remain for five years after the final decision. Current identity decisions remain while an account is active; replaced decisions and decisions for deleted accounts remain for two years after replacement or deletion. Administrator audit records remain for two years from the action, and minimal privacy-request records for two years after the final response. Inert block references are removed during account cleanup.</p>
      <p>Specific documented preservation holds may extend these periods and require a responsible person and review date. Temporary support exports are deleted after use, within 30 days unless held. The backup target is a rolling 30 days, but actual provider settings and post-restore deletion checks remain to be verified before publication. Missing historical closure, event-end or settlement dates require review before deletion can proceed.</p>
    </PolicySection>
    <PolicySection title="Your choices and requests">
      <p>You can manage account contact details and notification preferences through your account, and update or close listings where available. For an access, correction, deletion, or other privacy request, contact help@gearboxe.com. We will verify the request and explain any information that must be retained for safety, legal, or operational reasons. Applicable rights may vary by location.</p>
    </PolicySection>
    <PolicySection title="Changes and contact">
      <p>Before launch, this policy needs a final operator identity, effective date, version, provider and data-practice check, and founder approval. Later material changes should be dated and communicated through the site or account contact methods. Contact help@gearboxe.com with questions.</p>
    </PolicySection>
  </PolicyDraft>;
}
