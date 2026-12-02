# Direct cancellation integration notes

Verified December 2, 2026, from official Hostaway public documentation and read-only code audit. No live mutations were used.

The dedicated cancellation API is `PUT /v1/reservations/{reservationId}/statuses/cancelled` with `cancelledBy: "guest"` for a guest-requested cancellation approved by the owner. The returned reservation and a fresh GET must be verified; HTTP success alone is not sufficient. https://api.hostaway.com/documentation#cancel-a-reservation

Hostaway does not document that reservation cancellation cancels scheduled stay charges, stops failed-payment retries, releases active preauthorizations or refunds money. Read and reconcile guest charges separately. The published offline-charge update explicitly excludes credit_card_online charges. Do not invent an online-charge-cancel endpoint. https://api.hostaway.com/documentation#get-guest-charges-list and https://api.hostaway.com/documentation#update-offline-charge

The website may expire its own open Stripe checkouts and cancel verified uncaptured website deposit PaymentIntents. Paid/captured deposits are a different refund decision, not an authorization release. Stripe refunds require stable operation idempotency keys, reconciliation after uncertain responses, and actual provider status checks.

Automatic 14/7 refunds are initially justified only for unchanged standard website bookings with the recognized immutable policy, real acceptance evidence, a matched paid original Checkout/PaymentIntent/charge, USD, no preexisting refund/dispute, and a reconciled original lodging line equal to canonical subtotal less nightly-only discount. Manual/owner credits, moves, extensions, external receipts and unknown historical policies need explicit owner finance review. Money received is not booking total. Security deposits are not rental refund basis.

The effective policy date is the preserved guest request submission date in America/Chicago, compared as calendar dates against the UTC-midnight encoded arrival date; review delays must not reduce the calculated refund. Owner must verify the requester through the original reservation contact.

Hostaway API conversation messages cannot specify arbitrary recipient/CC and do not prove delivery. A separately configured Hostaway cancellation automation can copy an owner, but triggers at cancellation before website finance completion and is not a substitute for the requested precise outcome emails. Use the owner-selected website runtime email sender and separate guest/owner sending state. https://api.hostaway.com/documentation#send-conversation-message and https://support.hostaway.com/hc/en-us/articles/50066767703195-Inbox-Set-Up-Message-Automations

Preserve Hostaway IDs as opaque strings: https://support.hostaway.com/hc/en-us/articles/58226558541083-Hostaway-Public-API-IDs-can-be-returned-as-text-from-November-23-2026

Completion must distinguish reservation canceled, refund state, collection cleanup, deposit state, guest email acceptance and owner email acceptance. A created/accepted email is not proof of inbox delivery. An unfinished provider step must remain visible and retryable; never label a partial result fully completed.
