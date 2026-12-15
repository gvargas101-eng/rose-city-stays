# Rose City Stays requirements

## Public listings and property identity

The live active-property collection is authoritative. Public property pages use `/property/:slug`, with a stable public slug rather than a numeric database ID. Hidden or removed properties must keep the existing public-access restrictions. Existing photos, pricing, reviews and booking controls must remain intact.

## Share this listing

Deferred from the current release at the owner's explicit request on December 14, 2026. Publish the lodging-tax update without the sharing controls or sharing implementation; preserve the requirements below for a future reintroduction. The existing public listing navigation remains unchanged.

Every public property card and individual property page must provide a clearly labeled **Share this listing** action for that specific home. The control must work independently from the card's navigation link, with accessible keyboard operation and a mobile-friendly layout.

Use the device's native share sheet when supported. Otherwise copy the property's direct link and confirm only when copying succeeds. Dismissing native sharing must not unexpectedly copy anything. When automatic copying is blocked or unavailable, show the public link so it can be selected and copied manually.

Shared links must always use `https://www.rosecitystays.com/property/:slug`, not the Preview host, homepage, Hostaway URL, current query string, reservation/payment token, or private admin page. Current and future public listings use the same shared control without per-property hardcoding.

## Existing reservation safeguards

Sharing is public navigation only. It must not create or change a booking, cancellation, payment, deposit, guest message, or stored guest data. The existing checkout acknowledgments, live pricing/availability, cancellation policy and explicit owner-approval safeguards remain unchanged. Earlier product outcomes remain recorded in `todo.md` and the owner guides.

## Lodging tax and reporting

The owner confirmed on December 13, 2026 that all properties are physically inside Tyler city limits. New ordinary taxable website stays use separate Texas state hotel occupancy tax at 6%, Tyler city hotel occupancy tax at 7%, and Tyler additional hotel occupancy tax at 2%. The combined rate is 15%; the existing 9% local rate already includes the additional 2%.

Use a shared, cent-accurate calculation across estimates, direct checkout and owner-created bookings. The taxable lodging amount includes room rent after a genuine nightly discount, cleaning, extra guests and lodging-related fees. The discount remains a nightly-subtotal-only discount; payment credits must not silently become additional nightly discounts. Security-deposit holds are outside stay tax calculations. Unrelated optional items need explicit treatment rather than a blanket extra sales tax.

Persist the component labels, rates, taxable base, amounts and calculation provenance with new bookings and payment-link quotes. Display those recorded components on guest checkout/confirmation/saved bookings, owner booking details, manual-link views and reporting. Preserve custom owner tax amounts and a clearly identified override reason. A custom or legacy aggregate must never be presented as a verified 6%/7%/2% allocation.

Do not reprice existing bookings, issued payment links or historical charges. Existing aggregate tax must remain identifiable as an unallocated recorded amount. Hostaway-authoritative stay-change quotes must not receive a second tax calculation; invalidate obsolete component snapshots if the quote does not provide components. Do not collect tax again on imported platform bookings. Long-stay and documented exemptions require owner review rather than a blanket automatic 30-night exemption.

Prepare and test the feature without real test bookings, guest emails, charges, refunds or deposit actions. The shared live tax-rate setting must remain unchanged while the old live application is running. The known Manus-managed hosting publication block must be reported accurately; a saved code checkpoint is not a live release.
