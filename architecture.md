# Rose City Stays architecture

The existing website uses React 19, TypeScript, Tailwind and Wouter in `client/`, with Express/tRPC and Drizzle/MySQL in `server/` and `drizzle/`. The managed server listens on port 3000. Hostaway and Stripe integrations, database schemas and authentication are unchanged by this search-visibility work.

Public property identity is the slug used by `/property/:id`; page loading maps database records back to that public identity. The active database collection remains authoritative. Initial HTML and client navigation use consistent property-specific SEO and social metadata.

## Listing sharing

`client/src/lib/propertySharing.ts` owns canonical public link generation and native-share/clipboard fallback behavior. `client/src/components/ShareListingButton.tsx` owns accessible button state, accurate success feedback and a selectable-link fallback dialog. `PropertyCard.tsx` renders the action outside its navigation link, and `PropertyDetail.tsx` presents the same control above the gallery beside the back navigation.

Reuse the current Rose City Luxe colors, typography, outlined buttons, Lucide icons and shared dialog primitives. No new visual assets or dependencies are required. Browser APIs are called only from explicit user interaction; server rendering must remain safe. Public sharing has no server or database write path.

Targeted tests cover native sharing, cancellation/fallback behavior, public URL identity and listing integration. Existing build and TypeScript checks remain the delivery gates. The canonical main push saves the checkpoint and uses the already-authorized automatic publication setting; the connected GitHub repository remains a mirror.

## Lodging tax snapshots

`shared/lodgingTax.ts` calculates the owner-confirmed Tyler lodging profile: Texas 6%, Tyler 7% and Tyler additional 2%. Each component rounds independently to cents, and their sum is the authoritative tax amount. Genuine nightly discounts reduce only room rent before tax; cleaning, extra guests and occupancy-related fees remain in the base. Deposit holds and separate owner payment credits are not tax-base inputs. Client estimates and server creation paths share this calculator; the server validates manual standard-tax requests independently.

Nullable `taxSnapshot` text columns on `bookings` and `manual_booking_links` preserve version, provenance, jurisdiction, component bases/rates/amounts and quote-time inputs. Manual-link payment copies issued evidence instead of repricing it. Owner custom amounts use a single explicitly unallocated override component and recorded reason. No migration backfills historical allocations or changes the legacy tax-rate setting. `TaxLineItems` renders saved evidence or a truthful recorded-total fallback rather than inferring state tax from old aggregate values.

`server/provider-tax-snapshot.ts` handles Hostaway-authoritative quote provenance without adding website tax to provider totals. Move and extension ledgers retain before/after tax evidence. Versioned bookings require explicit provider tax detail before provider/payment side effects. Provider aggregates remain unallocated; extension processing uses the quoted tax delta and keeps original website prices outside that delta intact.

`shared/bookingTaxReport.ts` exports admin-loaded reservation-priced tax rows with component columns, unallocated totals, source/status and known receipt amounts. It escapes CSV formulas and never labels priced tax as collected, refunded or remitted. Nullable snapshots and new ledger fields were introduced by additive migration `0033_lodging_tax_snapshots.sql`. Development and production share the database, so all test financial activity remains mocked.

## Public search rendering and discovery

`server/public-seo.ts` reads explicit public projections from active properties, their photos and published blog articles. It builds meaningful initial page content, escaped route metadata/social tags, truthful JSON-LD, a canonical dynamic sitemap and an optional current-catalog llms.txt reference. It never reads reservations, guest IDs, payment links, credentials or internal article context.

Existing React createRoot replaces the initial public view on startup. This is public-only server rendering, not personalized SSR, bot-only prerendering or a new frontend framework. `server/public-seo-http.ts` applies private-flow noindex without data loading, public alias redirects, true 404 responses for missing pages and bounded 503 handling for catalog failures. Existing API/webhook registration order remains intact. Discovery routes register before static/Vite serving. Static automatic index serving is disabled so the prepared HTML handler serves the homepage; no static catalog documents override the dynamic sources.

Frontend metadata stays consistent on client navigation. Organization schema has no fabricated aggregate rating, city-center business coordinates or postal code. Published blog metadata carries its actual canonical route and article dates. Corporate promises reflect quoted rates, booking terms and deposit requirements rather than unsupported fixed discounts/no-deposit claims.

Anonymous successful homepage, property and corporate inquiry/share events complement existing view_item, begin_checkout and purchase tracking. Sanitized public page views omit query tokens and private paths. These changes are not a full analytics/privacy audit. All financial/provider/database mutations remain outside SEO testing.
