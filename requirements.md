# Rose City Stays requirements

## Public listings and property identity

The live active-property collection is authoritative. Public property pages use `/property/:slug`, with a stable public slug rather than a numeric database ID. Hidden or removed properties must keep the existing public-access restrictions. Existing photos, pricing, reviews and booking controls must remain intact.

## Share this listing

Every public property card and individual property page must provide a clearly labeled **Share this listing** action for that specific home. The control must work independently from the card's navigation link, with accessible keyboard operation and a mobile-friendly layout.

Use the device's native share sheet when supported. Otherwise copy the property's direct link and confirm only when copying succeeds. Dismissing native sharing must not unexpectedly copy anything. When automatic copying is blocked or unavailable, show the public link so it can be selected and copied manually.

Shared links must always use `https://www.rosecitystays.com/property/:slug`, not the Preview host, homepage, Hostaway URL, current query string, reservation/payment token, or private admin page. Current and future public listings use the same shared control without per-property hardcoding.

## Existing reservation safeguards

Sharing is public navigation only. It must not create or change a booking, cancellation, payment, deposit, guest message, or stored guest data. The existing checkout acknowledgments, live pricing/availability, cancellation policy and explicit owner-approval safeguards remain unchanged. Earlier product outcomes remain recorded in `todo.md` and the owner guides.
