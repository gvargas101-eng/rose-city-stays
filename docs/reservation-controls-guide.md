# Rose City Stays reservation controls

## Open a reservation from the Master Calendar

In **Admin → Master Calendar**, click or tap a colored reservation bar. Keyboard users can focus the bar and press Enter or Space. The details window shows the original full check-in and checkout dates, nights, property, guest and booking channel—even when part of the reservation falls outside the visible calendar.

Contacts and itemized website charges appear only when the exact reservation is safely matched. The Hostaway reservation total is not labeled as money received. Owner-created unpaid reservations remain unpaid. Escape or the close button closes the window; clicking a reservation does not start a new booking.

## Guest cancellation requests

Direct-booking guests can use **My Bookings → Request cancellation**, or `/request-cancellation`. They enter the email used for booking and click **Find my reservation**. Current/upcoming website reservations appear with property and stay dates only. A single result is selected automatically; if several appear, the guest chooses the stay. Its website reference is included automatically—there is no required reference field.

If the stay is not listed or lookup is unavailable, the guest can send an **email-only request** and optionally describe the property/dates in the reason. The queue labels these as **Email lookup — host to locate reservation**. The lookup includes website and owner-created direct reservations, is normalized, bounded to 20 results, and rate-limited to 10 lookups per email and 60 per IP each hour. Stays remain findable through their checkout date in Tyler (America/Chicago); it excludes earlier-ended, canceled, failed, pending-checkout, and unlinked records. It does not query other booking platforms or disclose contacts, prices, payment data, door codes, or ID documents. Email alone is not identity verification: someone who knows a booking email could view these limited property/date results. The guest must still acknowledge request-only handling, and the host must verify the original contact before acting.

Review requests under **Admin → Cancellation Requests**, expand the cancellation review, and select the exact website booking. Verify the requester through the **original contact on the reservation**, not just the email or phone typed into the request. The website checks the current Hostaway reservation ID, property, full stay dates and original email before allowing approval. A public reference is a hint, not cancellation authority.

Load the preview to review the booked policy, request-date cutoff, refund/no-refund outcome, deposit, outstanding collections and both email recipients. The cutoff uses the preserved submission date in Tyler, not the day you review it. The selected policy is **14 or more days: 100% of the discounted nightly rate; 7–13 days: 50%; fewer than 7 days: no refund. Cleaning fees and taxes are non-refundable.** No-shows and early departures are non-refundable. Existing bookings retain their original terms. Missing historical acceptance or unclear money allocation requires original policy text, the exact owner-reviewed refund amount and evidence in manual finance review; today's policy is never silently substituted.

Automatic refunds require an unchanged standard website booking, a verified original captured USD Stripe receipt and discounted lodging line, and no earlier/pending refund, dispute, manual credits, property change or extension. Booking total is not assumed to be funds received. A manual/owner/external refund amount is a documented decision, **not an automatic charge or refund**. Complete it through the original payment channel, then use **Record external refund** with the real transaction reference and evidence. This records your confirmation, not independent provider verification.

After confirming original-contact verification and any listed follow-up consent, use **Approve cancellation & notify** and review the final confirmation. This performs and verifies the linked Hostaway cancellation, keeps the website/calendar canceled, revokes applicable website links and expires issued open checkouts, attempts the eligible original Stripe refund and uncaptured website deposit release, and submits separate guest and owner emails. Captured deposits are never described as released authorizations. Existing Hostaway scheduled charges/holds may need follow-up: the public API does not provide a verified general online-charge-cancel operation, and reservation cancellation is not assumed to stop them. Known partial completion requires explicit consent before proceeding.

Each step has its own saved status. **Completed** requires verified reservation cancellation, settled/no-refund finance, checked current collections, resolved/not-required deposit, and both emails accepted by the email provider. Acceptance is not proof of inbox delivery. Use **Resume** after fixing a step or to reconcile a pending refund; it does not create another approval or blindly repeat a refund. Uncertain emails are not automatically resent: check the sending mailbox/provider and record its verified outcome with the email reconciliation controls. A confirmed refund outcome update is separate from an earlier pending notice. No unattended retry schedule is implied.

The administrative-review option only saves notes or closes an unapproved request; use explicit approval for actual cancellation. Live approval requires a runtime email sender: `CANCELLATION_SMTP_HOST`, optional `CANCELLATION_SMTP_PORT` (default 465), `CANCELLATION_SMTP_USER`, `CANCELLATION_SMTP_PASSWORD`, `CANCELLATION_EMAIL_FROM`, and `CANCELLATION_OWNER_EMAIL`. Supply protected credentials through the secure configuration form, never source files or chat. Sender setup is pending the owner's choice.

Airbnb, Vrbo and other third-party guests should request cancellation through the platform where they booked.

## Limit discount codes by guest email

Use **Admin → Discount Codes**. Each code has a default lifetime guest cap, normally **3 uses**, plus optional campaign-wide cap, expiry and property restrictions. The discount applies only to the nightly subtotal, not cleaning, tax, add-ons or security deposits.

Expand the code's **Guest Lifetime Allowance**, enter the booking email and select **Look up usage**. The panel shows successful uses, pending checkout reservations, effective cap and remaining capacity. Set **Absolute lifetime use cap**, then **Save lifetime cap**. For example, if a guest has used a code 3 times, a cap of 5 permits 2 more uses—not 5 extra uses. A cap of 0 blocks new coupon checkouts. **Restore default** removes the override without erasing history.

Limits are enforced again on the server at checkout, not just when the guest types a code. Concurrent pending checkouts reserve capacity; successful payments count once. Abandoned checkouts do not become permanent successful uses. A payable or uncertain checkout retains capacity until Stripe confirms its terminal unpaid state or the owner reconciles it. Existing issued checkouts are not revoked by lowering a cap.

Custom owner credits without a campaign coupon remain separate from coupon usage. Limits identify a guest by normalized booking email; they cannot prove two different email addresses belong to the same person.

## Release status

Validated December 2, 2026: **839 tests across 54 test files passed**, along with TypeScript, the production build and diff checks. New cancellation interactions and provider recovery were checked with synthetic/mocked data; no real cancellations, refunds, deposit releases or guest/owner emails were submitted for testing. The additive cancellation ledger has 22 verified columns and unique booking/request guards; it contained zero operation records after validation.

The tested code update is being saved for publication. Automated email activation remains blocked until the owner selects and securely configures the runtime sender. Live cancellation approval is intentionally unavailable before that setup; publishing code alone does not prove email delivery. Existing reservations are not canceled, charged, refunded or given new deposit holds by this update.
