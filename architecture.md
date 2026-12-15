# Rose City Stays architecture

The existing website uses React 19, TypeScript, Tailwind and Wouter in `client/`, with Express/tRPC and Drizzle/MySQL in `server/` and `drizzle/`. The managed server listens on port 3000. Hostaway and Stripe integrations, authentication, and production configuration are unchanged by this release separation.

Public property identity is the slug used by `/property/:id`; page loading maps database records back to that public identity. The active database collection remains authoritative. Existing property-specific SEO and social metadata are reused without modifying them.

## Deferred listing sharing

At the owner's explicit request on December 14, 2026, the current release excludes the listing-sharing implementation. Property cards retain their prior public navigation, and the property-detail back navigation does not include a sharing action. The original implementation remains recoverable from Git history for a future release. No tax implementation or existing booking safeguards are removed. The canonical main push saves the checkpoint and uses the already-authorized automatic publication setting; the connected GitHub repository remains a mirror. Removing sharing does not itself resolve a managed-hosting service-creation restriction.

## Lodging tax snapshots

`shared/lodgingTax.ts` calculates the owner-confirmed Tyler lodging profile: Texas 6%, Tyler 7% and Tyler additional 2%. Each component rounds independently to cents, and their sum is the authoritative tax amount. Genuine nightly discounts reduce only room rent before tax; cleaning, extra guests and occupancy-related fees remain in the base. Deposit holds and separate owner payment credits are not tax-base inputs. Client estimates and server creation paths share this calculator; the server validates manual standard-tax requests independently.

Nullable `taxSnapshot` text columns on `bookings` and `manual_booking_links` preserve version, provenance, jurisdiction, component bases/rates/amounts and quote-time inputs. Manual-link payment copies issued evidence instead of repricing it. Owner custom amounts use a single explicitly unallocated override component and recorded reason. No migration backfills historical allocations or changes the legacy tax-rate setting. `TaxLineItems` renders saved evidence or a truthful recorded-total fallback rather than inferring state tax from old aggregate values.

`server/provider-tax-snapshot.ts` handles Hostaway-authoritative quote provenance without adding website tax to provider totals. Move and extension ledgers retain before/after tax evidence. Versioned bookings require explicit provider tax detail before provider/payment side effects. Provider aggregates remain unallocated; extension processing uses the quoted tax delta and keeps original website prices outside that delta intact.

`shared/bookingTaxReport.ts` exports admin-loaded reservation-priced tax rows with component columns, unallocated totals, source/status and known receipt amounts. It escapes CSV formulas and never labels priced tax as collected, refunded or remitted. Nullable snapshots and new ledger fields are introduced by additive migration `0033_lodging_tax_snapshots.sql`; its guarded apply script verifies only these additions rather than replaying legacy migrations. Development and production share the database, so all test financial activity remains mocked. The existing hosting deployment restriction is independent from build success and checkpoint storage.
