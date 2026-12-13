# Rose City Stays architecture

The existing website uses React 19, TypeScript, Tailwind and Wouter in `client/`, with Express/tRPC and Drizzle/MySQL in `server/` and `drizzle/`. The managed server listens on port 3000. Hostaway and Stripe integrations, database schemas, authentication, and production configuration are unchanged by listing sharing.

Public property identity is the slug used by `/property/:id`; page loading maps database records back to that public identity. The active database collection remains authoritative. Existing property-specific SEO and social metadata are reused without modifying them.

## Listing sharing

`client/src/lib/propertySharing.ts` owns canonical public link generation and native-share/clipboard fallback behavior. `client/src/components/ShareListingButton.tsx` owns accessible button state, accurate success feedback and a selectable-link fallback dialog. `PropertyCard.tsx` renders the action outside its navigation link, and `PropertyDetail.tsx` presents the same control above the gallery beside the back navigation.

Reuse the current Rose City Luxe colors, typography, outlined buttons, Lucide icons and shared dialog primitives. No new visual assets or dependencies are required. Browser APIs are called only from explicit user interaction; server rendering must remain safe. Public sharing has no server or database write path.

Targeted tests cover native sharing, cancellation/fallback behavior, public URL identity and listing integration. Existing build and TypeScript checks remain the delivery gates. The canonical main push saves the checkpoint and uses the already-authorized automatic publication setting; the connected GitHub repository remains a mirror.

## Lodging tax snapshots

`shared/lodgingTax.ts` calculates the owner-confirmed Tyler lodging profile: Texas 6%, Tyler 7% and Tyler additional 2%. Each component rounds independently to cents, and their sum is the authoritative tax amount. Genuine nightly discounts reduce only room rent before tax; cleaning, extra guests and occupancy-related fees remain in the base. Deposit holds and separate owner payment credits are not tax-base inputs. Client estimates and server creation paths share this calculator; the server validates manual standard-tax requests independently.

Nullable `taxSnapshot` text columns on `bookings` and `manual_booking_links` preserve version, provenance, jurisdiction, component bases/rates/amounts and quote-time inputs. Manual-link payment copies issued evidence instead of repricing it. Owner custom amounts use a single explicitly unallocated override component and recorded reason. No migration backfills historical allocations or changes the legacy tax-rate setting. `TaxLineItems` renders saved evidence or a truthful recorded-total fallback rather than inferring state tax from old aggregate values.

`server/provider-tax-snapshot.ts` handles Hostaway-authoritative quote provenance without adding website tax to provider totals. Move and extension ledgers retain before/after tax evidence. Versioned bookings require explicit provider tax detail before provider/payment side effects. Provider aggregates remain unallocated; extension processing uses the quoted tax delta and keeps original website prices outside that delta intact.

`shared/bookingTaxReport.ts` exports admin-loaded reservation-priced tax rows with component columns, unallocated totals, source/status and known receipt amounts. It escapes CSV formulas and never labels priced tax as collected, refunded or remitted. Nullable snapshots and new ledger fields are introduced by additive migration `0033_lodging_tax_snapshots.sql`; its guarded apply script verifies only these additions rather than replaying legacy migrations. Development and production share the database, so all test financial activity remains mocked. The existing hosting deployment restriction is independent from build success and checkpoint storage.
