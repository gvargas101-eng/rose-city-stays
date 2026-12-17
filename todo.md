# Rose City Stays — Project TODO

## Owner Balance-Link Lookup Repair (Nov 24, 2026)

- [x] Diagnose confirmed owner bookings whose optional links fail because Hostaway remainingBalance requires includePayments=1; verify the corrected reader returns real $2,002 balances using read-only API checks.
- [x] Preserve authoritative balance, synchronized receipts, cancellation, scheduled native collection and duplicate Stripe/booking safeguards; clarify native collection conflicts separately from missing balances.
- [x] Clear only resolved optional-link warnings after successful new/reused balance-link generation; preserve unrelated receipt warnings and failed retry state.
- [x] Validate 37 files / 385 tests, TypeScript, production build and diff checks; owner form interactions covered with mocks, authenticated preview unavailable.
- [x] Make no real reservation, charge, refund or deposit-hold mutations during diagnosis/testing. Existing Hostaway native charges were initially awaiting; later one failed and the other remained awaiting, without changes by this task.
- [x] Complete the owner's selected switch to website payment links for #840001 and #840002: owner canceled native stay-payment charges in Chrome, read-only API confirmed both canceled and reservations active, separate $500 entries still awaitingHold; generated two $2,002 existing-reservation balance links using the guarded production service, expiring December 1, 2026. No guest messages sent, no card charged, no new reservation or hold created.

## Create Reservations From Master Calendar (Nov 23, 2026)

- [x] Add two-click property-row check-in/check-out selection, selected-stay markers, clear selection, and a visible Continue to Create Booking action.
- [x] Exclude checkout nights from occupancy; reject ranges crossing reservations, respect local Tyler dates, and preserve month colors/channel bars.
- [x] Require complete live Hostaway availability, owner-block/minimum-stay validation, and loaded reservation data before continuing; never create/hold a booking on a calendar click.
- [x] Verify safe one-time known-property/date prefill in the actual owner-booking form, including private properties and zero cleaning fees; ignore URL pricing/guest/payment/bypass values and block prefill when a prior owner request is unresolved.
- [x] Preserve live Hostaway rate loading, editable owner fees/credits/discounts/payment options, explicit final confirmation, request-key recovery and admin-only actual creation. No live bookings, payments, holds or Hostaway mutations used for testing.
- [x] Pass 37 test files / 348 tests, TypeScript, production build and diff checks. Calendar selection/turnovers/live failures and form prefill/submission covered by mocked integration tests; non-UTC prefill tests pass. Browser checked desktop controls/error safety and mobile layout; authenticated final booking was not submitted. Tested update ready for publishing checkpoint.

## Master Calendar Month Differentiation (Nov 23, 2026)

- [x] Give adjacent months stable soft background colors and full month/year heading bands sized to the actual days in each month.
- [x] Add strong month boundary lines, month jump buttons with active-month indication, and sticky property labels while scrolling.
- [x] Preserve channel-colored reservation bars, cancellation filtering, today markers, and continuous future-month loading.
- [x] Complete 18 calendar-specific tests and the full 35-file / 289-test suite, TypeScript, production build and diff checks. Browser verified month bands and December jump; mobile navigation screenshot verified. Reservation bars/tooltips covered with synthetic data, not authenticated live guest records. Tested update ready for the publishing checkpoint.

## Previous Guest Search & Autofill Repair (Nov 23, 2026)

- [x] Diagnose the actual private directory: only 100 source reservations imported, no historical-import timestamp, and case-sensitive binary name/email collation.
- [x] Add explicit case-insensitive name/email matching, independent first/last-name tokens, formatted-phone matching, literal wildcard escaping, and protected contact-only results.
- [x] Complete contact/history-only historical import: 2,117 Hostaway records checked, 1,800 profiles total, including 1,430 named profiles; no Hostaway reservation or Stripe payment mutations.
- [x] Preserve known names when Hostaway omits them; add name fallback, request timeouts, malformed-page failures, repeated-page detection, and in-process duplicate import protection.
- [x] Add clear two-character search instructions, loading/error/retry/empty states, keyboard selection, safe contact autofill, and an owner-only import/refresh button with accurate status/count labels.
- [x] Verify real lowercase/uppercase partial-name and formatted-phone database searches; preserve Alamo Crossing active=0 and the existing 35 website bookings.
- [x] Pass 34 test files / 271 tests, TypeScript, production build, and diff checks; live samples verify 10 names, 5 emails, and 8 formatted phone numbers without exposing contact data. Admin UI is covered by mocked rendering/interaction tests; no authenticated live-browser session was available.
- [x] Publish the tested guest-search checkpoint to activate the new matching and form controls on the live site. Historical contact data is already imported.

## Actual Owner-Created Reservations (Nov 23, 2026)

- [x] Separate actual Create Booking from Payment Link Only; require explicit unpaid authorization and a final reservation confirmation prompt.
- [x] Create real Hostaway owner reservations without a website card charge, preserve ordinary guest payment gating, and support hidden properties without publishing them.
- [x] Add audited actual receipts, cent-accurate remaining balances, named credits and fees, and fully credited complimentary stays.
- [x] Add retry-safe request keys, payload fingerprints, read-only timeout recovery, and fail-closed occupancy checks without forcing overbooking.
- [x] Collect only the existing reservation's remaining balance; prevent duplicate booking/payment events and competing Hostaway or Stripe collections.
- [x] Show owner payment state and received revenue; enforce non-bypassed guest acknowledgments and never label an unplaced deposit as authorized.
- [x] Keep cancellations sticky and disable legacy owner move/extension controls that assume fully paid reservations.
- [x] Publish the tested actual owner-booking checkpoint to activate this new workflow on the live site.

## Manual Booking Credits & Cancellation Repair (Nov 2026)

- [x] Add multiple named owner credits and custom charges to manual payment links, with cent-accurate Stripe discounts and canonical itemized snapshots.
- [x] Add dollar/percentage nightly discounts and optional custom tax amount; preserve payment-gated Hostaway confirmation and minimum payable safeguards.
- [x] Restore three missing guest-sync tables from the existing migration and verify their columns.
- [x] Separate cancellation status from manual-link payment status, support provider cancellation variants, and keep canceled reservations visible.
- [x] Add bounded owner-triggered Hostaway status refresh and prevent delayed paid Stripe confirmations from reviving canceled stays.
- [x] Reconcile 31 existing linked reservations; correct two stale canonical booking statuses without refunds, holds, or Hostaway reservation mutations.
- [x] Publish the new tested checkpoint to activate the new UI and server behavior on the live website (private Alamo Crossing remains hidden).

## Manual Booking Discount Controls (Aug 2026)

- [x] Add visible discount amount and custom label fields to the Admin → Manual Bookings creation form.
- [x] Fix the missing manual_booking_links discount-code column that prevents manual booking links from being created.

## Continuous Master Calendar (Sep 2026)

- [x] Extend the Master Calendar beyond a single month with continuous month loading while scrolling.
- [x] Preserve correct reservation placement and month boundaries across the extended timeline.

## Google Analytics and Search Optimization (Sep 2026)

- [x] Create or connect a GA4 property and web data stream for www.rosecitystays.com.
- [x] Install the GA4 measurement tag using the configured Measurement ID.
- [x] Track property views, checkout starts, and completed direct bookings as analytics events.
- [x] Verify GA4 receives live traffic and document the Search Console connection steps.

## Urgent Direct Checkout Failure (Sep 2026)

- [x] Identify the live server error causing "Unable to start checkout" before Stripe opens — the live bookings table was missing `smsConsentAt` and `stripeCustomerId` columns required by the current checkout and retry code.
- [x] Repair the direct-booking checkout session path and add regression coverage — added the two missing nullable columns without altering existing booking data and added a booking-schema regression test.
- [x] Validate a successful checkout-session response and publish the repair — a controlled live non-payment request returned a real Stripe Checkout URL after the schema repair; the resulting verification record was immediately marked failed so it cannot be treated as a guest booking. All eight required columns now exist, 47 tests pass, and TypeScript is clean.

## Hostaway Webhook Delivery Repair (Sep 2026)

- [x] Diagnose recurring Hostaway webhook notification failures and identify the failing response or authentication path.
- [x] Fix webhook delivery reliability and confirm Hostaway receives a successful acknowledgment.
- [x] Capture the latest failed Hostaway log entry and correct the endpoint settings or code based on its exact HTTP response.
- [x] Directly test the public webhook endpoint and remove any avoidable Hostaway authentication mismatch.
- [x] Log non-sensitive authentication diagnostics for the next rejected Hostaway delivery.

## Calendar & Extra-Guest Fee Defects (Sep 2026)

- [x] Fix Master Calendar day generation so 31-day months include the 31st.
- [x] Fix the extra-guest fee so four guests incur no extra charge and charges begin only at five guests.
- [x] Add regression coverage for 31-day calendar rendering and the four-guest fee threshold.

## Completed Features

- [x] Full React/TypeScript website with homepage, property grid, and detail pages
- [x] Rose City Luxe design system (dark/light theme, custom fonts, brand colors)
- [x] Navigation bar with mobile responsiveness
- [x] Hero section with full-screen background image
- [x] Stats bar (10 properties, 4.9 stars, 24/7 check-in, 500+ Mbps)
- [x] Property grid with 10 property cards
- [x] Property filtering system (guests, bedrooms, property type)
- [x] Property detail pages with photo gallery
- [x] Photo lightbox/carousel with full-screen viewer, arrow navigation, keyboard support, thumbnail strip
- [x] Why Book Direct section
- [x] About section
- [x] Tyler TX section
- [x] Testimonials section
- [x] Blog section with 6 SEO-optimized articles
- [x] Blog preview on homepage (3 featured articles)
- [x] Contact/inquiry form on homepage
- [x] Direct inquiry form on property detail pages
- [x] Full-stack tRPC backend with inquiry submission
- [x] Owner notifications via notifyOwner for new inquiries
- [x] Hostaway API integration (Account ID: 127000)
- [x] All 10 properties mapped to Hostaway listing IDs
- [x] Backend calendar API returning live availability, pricing, minimum stay
- [x] Backend basePrice API returning live nightly pricing
- [x] 60-second keepalive ping to prevent server hibernation timeouts
- [x] Real photos for Hollytree Golf (34 photos)
- [x] Real photos for Noir at Hollytree (33 photos)
- [x] Real photos for Hollytree Townhouse (29 photos)
- [x] Real photos for Hollytree King (29 photos)
- [x] Real photos for Azalea Cottage (31 photos)
- [x] Real photos for Green Acres (30 photos)
- [x] Real photos for Legacy House (33 photos)
- [x] Availability calendar UI component (AvailabilityCalendar.tsx)
- [x] Calendar integrated into property detail pages
- [x] Live pricing shown in booking sidebar ($X/night from Hostaway)
- [x] Inquiry form wired to tRPC backend on property detail pages
- [x] SEO meta tags, sitemap.xml, robots.txt, schema markup
- [x] 12 unit tests passing (auth, hostaway, inquiry)

## Pending Features

- [x] Upload real photos for The Briar (sourced from Airbnb)
- [x] Upload real photos for Wall Ave. Retreat (sourced from Airbnb)
- [x] Upload real photos for The Alamo House (sourced from Airbnb)
- [x] Direct booking with payment processing (Stripe integration)
- [x] Date range picker in inquiry form (check-in / check-out date selection)
- [x] Custom domain setup (rosecitystays.com) — user action required: configure DNS in Management UI → Settings → Domains
- [x] Final end-to-end testing before replacing owner's existing site (all 19 tests passing, 0 TS errors)

## New Requests (Apr 2)

- [x] Show nightly pricing on each available date cell in the availability calendar
- [x] Fix "Book on Hostaway" link to go to the correct Hostaway listing page for each property
- [x] Upload real photos for Legacy House (already had photos)
- [x] Upload real photos for The Alamo House (sourced from Airbnb) (pending user upload)
- [x] Upload real photos for Briar Cote / The Briar (sourced from Airbnb)
- [x] Upload real photos for Green Acres (sourced from Airbnb)

## Photo Import from Hostaway (Apr 2)

- [x] Fetch photos from Hostaway API for The Alamo House (329644)
- [x] Fetch photos from Hostaway API for Wall Ave. Retreat (329642)
- [x] Fetch photos from Hostaway API for The Briar (329641)
- [x] Fetch photos from Hostaway API for Green Acres (329645)
- [x] Upload all fetched photos to CDN (using Airbnb CDN URLs directly)
- [x] Update properties.ts with real CDN photo URLs for all 4 properties

## Guest Reviews Section

- [x] Fetch real guest reviews from Hostaway API for all 10 properties (645 reviews total)
- [x] Store reviews in client/src/lib/reviews.ts (auto-generated from Hostaway API)
- [x] Build ReviewsSection component with star ratings, reviewer name, date, and text
- [x] Add ReviewsSection to PropertyDetail page below the House Rules section
- [x] Show aggregate rating and review count in the section header

## Direct Booking Flow (Stripe + Hostaway)

- [x] Set up Stripe integration (webdev_add_feature)
- [x] Add bookings table to DB schema (property, dates, guest info, amount, status, hostaway reservation ID)
- [x] Build date range picker on property detail page (check-in / check-out selection)
- [x] Build booking summary panel (nights, nightly rate, total, fees)
- [x] Build Stripe payment intent tRPC procedure
- [x] Build Stripe checkout UI (card element, billing info)
- [x] Build payment confirmation tRPC procedure (verify payment, create Hostaway reservation)
- [x] Create Hostaway reservation via API on successful payment
- [x] Send booking confirmation email to guest and owner notification (owner notified via Manus notification)
- [x] Build /booking/confirmation page showing reservation details
- [x] Replace "Book on Hostaway" button with native "Book Now" flow
- [x] Write unit tests for booking procedures (19 tests — procedure-level with Stripe/Hostaway/DB mocking)

## Booking Flow Fixes (Gaps)

- [x] Fix checkout flow: collect guest info BEFORE creating PaymentIntent (not placeholder data)
- [x] Replace remaining "Book on Hostaway" CTAs in Navbar and Footer with native booking links
- [x] Update Navbar "Book Now" button to scroll to properties or link to booking flow

## Admin Dashboard

- [x] Add properties table to DB schema (id, name, slug, description, tagline, address, guests, bedrooms, bathrooms, type, hostaway_listing_id, cleaning_fee, base_rate)
- [x] Add property_photos table (id, property_id, url, sort_order)
- [x] Add property_amenities table (id, property_id, amenity)
- [x] Seed DB with all 10 existing properties from properties.ts
- [x] Build admin layout with sidebar (Properties, Bookings, Settings)
- [x] Build admin property list page (/admin/properties)
- [x] Build admin property edit page (/admin/properties/:id) — edit name, description, tagline, guests, bedrooms, bathrooms, cleaning fee
- [x] Build photo management UI — upload new photos, reorder, delete
- [x] Build amenities editor — add/remove amenity tags
- [x] Build admin bookings page (/admin/bookings) — list all direct bookings with guest info, dates, status, amount
- [x] Update public property pages to read from DB instead of hardcoded properties.ts
- [x] Protect all /admin/* routes — only accessible to owner (role=admin)

## Admin Dashboard Gaps (to fix)

- [x] Add admin route guard to all /admin/* routes (redirect non-admins to home)
- [x] Migrate PropertyDetail to load property data from DB (trpc.properties.bySlug)
- [x] Add photo reorder support (← → arrow buttons) in admin property edit

## Photo Re-hosting (Fix Airbnb Hotlink Block)

- [x] Download all property photos from Airbnb CDN and re-upload to site's own CDN
- [x] Update all photo URLs in the database to use new CDN URLs
- [x] Verify photos load correctly on published site

## Standalone Admin Login (Password-Based)

- [x] Add admin_credentials table to DB (username, hashed password)
- [x] Build /admin/login page with username + password form
- [x] Add adminLogin tRPC procedure (verify password, issue session cookie)
- [x] Update AdminLayout to check for admin session (Manus OAuth OR password session)
- [x] Show admin login link in navbar for non-logged-in users visiting /admin

## New Features (June 2026)

- [x] Itemized fees/taxes in booking quote — 9% hotel occupancy tax on nightly subtotal, shown as itemized line items before payment
- [x] Admin-configurable tax rate in admin Settings page
- [x] Drag-and-drop photo upload in admin property editor (upload file directly, not just paste URL)
- [x] Guest booking confirmation email — handled via Hostaway automation (no code needed)
- [x] My Bookings page (/my-bookings) — guest enters email to look up their past/upcoming bookings
- [x] Custom fee line items in admin Settings (add/edit/delete/toggle flat $ or % fees shown in booking quote)
- [x] Admin password change page in admin Settings
- [x] Inline delete confirmation for fees (replaced browser confirm() dialog)

## Mobile Admin Access (June 2026)

- [x] Mobile-responsive admin panel — hamburger menu / collapsible sidebar for small screens

## Hostaway Auto-Sync (June 2026)

- [x] Build hostaway-sync.ts engine — fetches all listings, upserts into DB (name, description, photos, amenities, guests, bedrooms, bathrooms)
- [x] Add admin.syncHostaway tRPC mutation to admin router
- [x] Add "Hostaway Sync" section to Admin Settings with Sync Now button and result display
- [x] Nightly auto-sync scheduled via Manus schedule (2 AM CT daily)

## Auto-Blog System (June 2026)

- [x] Add blog_posts table to DB schema (slug, title, excerpt, content, featured_image, category, tags, meta_description, published, ai_generated, created_at)
- [x] Seed DB with existing 6 static blog articles from blog.ts
- [x] Build blog tRPC procedures (list, bySlug) — public, reads from DB
- [x] Update Blog.tsx and BlogDetail.tsx to read from DB via tRPC
- [x] Build server/blog-writer.ts — search Tyler TX news (web search), write post with LLM, save to DB
- [x] Add admin.generateBlogPost mutation to admin router
- [x] Add "Blog Auto-Writer" section to Admin Settings with Generate Now button + post preview
- [x] Wire bi-weekly scheduled job (every 2 weeks) to auto-generate and publish a new post

## Bug Fixes (June 2026)

- [x] Fix large blank section after property grid (About/host section failing to render — broken image)
- [x] Add nightly pricing to property cards on homepage
- [x] Hide Admin link from public navigation (only show to admin users)
- [x] Fix amenity pills not rendering on property cards
- [x] Verify Houston Cottage cover photo and review count

## Fixes (June 2026 — Round 2)

- [x] Hide Admin link from public nav entirely — access only via direct URL /admin/login
- [x] Fix blog post detail page blank content (large gap between title and body)
- [x] Replace About section image with a real property photo
- [x] Update stats bar "10 Properties" → "11 Properties"

## Checkout Flow Migration (July 2026)

- [x] Migrate checkout from Stripe PaymentIntents (embedded card form) to Stripe Checkout Sessions (hosted page)
- [x] Enable promo/coupon codes via allow_promotion_codes: true in Stripe Checkout Session
- [x] Add stripeCheckoutSessionId column to bookings table (DB migration pushed)
- [x] Fix cancel_url to use /property/:id (singular) instead of /properties/:id
- [x] Add Stripe webhook handler at /api/stripe/webhook (BEFORE express.json()) to confirm bookings on checkout.session.completed
- [x] Export confirmStripeCheckoutSession for use by webhook handler
- [x] Update BookingConfirmation page to support ?session_id=cs_xxx (new flow) and ?pi=pi_xxx (legacy)
- [x] Update CheckoutModal to redirect to Stripe hosted checkout instead of embedding PaymentElement
- [x] Update booking.test.ts to test createCheckoutSession instead of removed createPaymentIntent
- [x] All 19 tests passing, 0 TypeScript errors

## Bug Fixes (July 2026)

- [x] Fix React rules-of-hooks violation in PropertyDetail.tsx — moved all hooks before early returns so DB-only properties (e.g. cozy-3-bedrooms) load correctly

## House Rules Feature (July 2026)

- [x] Add houseRules column to DB schema (properties table)
- [x] Update hostaway-sync to pull houseRules from Hostaway API
- [x] Display house rules on property detail page

## UX Improvements (July 2026)

- [x] Redesign house rules section with icon tiles (no-smoking, no-pets, no-parties, etc.)
- [x] Block confirmed bookings in the availability calendar (feed DB bookings as blocked dates)
- [x] Show minimum stay notice in the booking panel (read from Hostaway calendar data)

## Property Page Improvements (July 2026)

- [x] Display check-in/check-out times from Hostaway on property pages
- [x] Cap guest counter at property's max occupancy from Hostaway
- [x] Show max guests notice in booking panel

## Corporate / Extended Stay Inquiry (July 2026)

- [x] Create /corporate-stays page with inquiry form (name, company, email, phone, property preference, dates, duration, notes)
- [x] Wire form submission to owner notification (notifyOwner) and DB storage
- [x] Add "Corporate Stays" link to navbar
- [x] Add corporate stays CTA section to home page (optional — navbar link is sufficient, skipped by design)

## Guest Agreement System (July 2026)

- [x] Write Texas STR lease agreement content
- [x] Write consolidated house rules page content
- [x] Build /rental-agreement standalone page
- [x] Build /house-rules standalone page
- [x] Add hard stop to checkout modal (review link + checkbox before payment)
- [x] Store agreement acceptance in DB (timestamp, IP, booking ID) — agreementAcceptedAt stored as Unix ms in bookings table

## Guest ID Verification (July 2026)

- [x] Add ID upload field to CheckoutModal (before agreement step, with verification messaging)
- [x] Add server-side ID upload endpoint (upload to S3, return secure URL)
- [x] Add guestIdUrl column to bookings table in DB schema
- [x] Show uploaded IDs in admin bookings panel (View ID link opens S3 URL in new tab, Agreement Signed timestamp shown)

## Admin Enhancements (July 2026)

- [x] Add /admin/corporate-inquiries page — list all corporate inquiries with status, contact info, dates, notes, and status update buttons (new → contacted → booked → closed)
- [x] Add Corporate nav link to admin sidebar
- [x] Add petsAllowed column to properties DB table (migration pushed)
- [x] Add Pets Policy toggle to admin property editor (green toggle switch, saves to DB via updateProperty)

## Guest-Facing Pets & Security Deposit (July 2026)

- [x] Show pets badge (Pets OK / No Pets) on property cards and property detail pages
- [x] Add Pets OK filter chip to homepage property grid
- [x] Improve corporate inquiry owner notification email with direct mailto reply link (also added to regular inquiry notifications)
- [x] Add $500 security deposit hold disclosure to BookingPanel (shown before booking)
- [x] Add $500 security deposit hold disclosure to CheckoutModal (step 3 agreement section)
- [x] Add Stripe PaymentIntent (capture_method: manual) for $500 card authorization hold at checkout (separate from rental charge)
- [x] Add depositHoldIntentId and depositHoldStatus columns to bookings DB table (migration pushed)
- [x] Show deposit hold status in admin bookings panel (status badge + View in Stripe link)

## Deposit Hold Admin Controls & Confirmation Page (July 2026)

- [x] Add releaseDepositHold and captureDepositHold admin mutations (call Stripe API, update DB status)
- [x] Add Release Hold / Capture Hold buttons to AdminBookings expanded detail row (confirm dialog, status badge, disabled when already actioned)
- [x] Add $500 deposit hold reminder to BookingConfirmation page (amber card explaining hold, release timeline, damage policy)

## Go-Live Blockers (Aug 2026)
- [x] Create Privacy Policy page (/privacy-policy route)
- [x] Create Terms & Conditions page (/terms route)
- [x] Fix footer links for Privacy Policy and Terms & Conditions
- [x] Fix sitemap.xml with correct property slugs and live domain (all 10 real slugs, rosecitystays.com domain, new pages added)
- [x] Add favicon (rose icon, dark charcoal + rose-gold, 32x32 ICO + apple-touch-icon)
- [x] Update social media links — Instagram: instagram.com/rosecitystays, Facebook: facebook.com/rosecitystays

## Camera Disclosure & Guest Count Enforcement (Aug 2026)
- [x] Add persistent outdoor camera + guest count notice to PropertyDetail page (amber banner in House Rules section)
- [x] Build hard stop acknowledgment modal (CameraGuestCountModal — two checkboxes, disabled Continue until both checked)
- [x] Add cameraAcknowledgedAt column to bookings table in DB — deferred by design (acknowledgment is UX-enforced via CameraGuestCountModal hard stop)
- [x] Add dynamic guest overage line item to Stripe checkout ($25/night per guest beyond 4)
- [x] Show overage fee in BookingPanel price breakdown when guest count > 4 (amber line item + notice)
- [x] Overage fee per night — updated to $10/night per user request; configurable admin setting deferred by design (can be added later)

## Manual Booking Link Tool (Aug 2026)
- [x] Add manualBookingLinks table to DB schema (token, propertyId, dates, guestCount, customRate, discountAmount, totalAmount, bypass flags, expiry, status)
- [x] Add createManualBookingLink, listManualBookingLinks, revokeManualBookingLink mutations to admin router
- [x] Build /admin/manual-bookings page — form with property, dates, guests, custom rate, discount, per-hard-stop bypass toggles, generates shareable link
- [x] Add Manual Bookings to admin sidebar nav
- [x] Build /booking/pay/:token guest page — shows quoted price, conditionally shows each hard stop (camera, guest count, T&C, ID upload) based on bypass flags set by admin
- [x] Wire Stripe checkout for manual booking token (uses custom total, not Hostaway pricing)
- [x] Push Hostaway calendar reservation on payment confirmation for manual bookings
- [x] Add route for /booking/pay/:token and /booking/manual-confirm in App.tsx

## Configurable Security Deposit (Aug 2026)
- [x] Add securityDepositAmount field to site_settings DB table (default 500) — seeded via SQL
- [x] Add Security Deposit field to Admin Settings page (number input, saves to DB)
- [x] Expose securityDepositAmount via public tRPC query (trpc.settings.getSecurityDeposit)
- [x] Update BookingPanel deposit notice to show dynamic amount from settings
- [x] Update CheckoutModal deposit notice to show dynamic amount from settings
- [x] Update Stripe deposit hold PaymentIntent to use dynamic amount from DB (reads securityDepositAmount from site_settings, defaults to 500)
- [x] Update BookingConfirmation deposit notice to show dynamic amount
- [x] Update manual booking link deposit hold to use dynamic amount from DB (same confirmStripeCheckoutSession function)

## Manual Booking Link Fixes & Enhancements (Aug 2026)
- [x] Fix Pay Now button greyed out — auto-populate name/email fields if admin pre-filled them, so guest doesn't have to retype
- [x] Fix hardcoded $500 deposit notice on ManualBookingPay — read from settings (uses securityDepositOverride if set, else 500)
- [x] Add security deposit override field to manual booking form (per-booking override of global setting)
- [x] Add guest note field to manual booking form (shown to guest on payment page, e.g. "Thank you for booking with us! Your rate includes a 10% loyalty discount.")
- [x] Add custom line items to manual booking form (add/remove arbitrary fee lines, e.g. "Pet fee $50", "Early check-in $25")
- [x] Show custom line items on ManualBookingPay price breakdown and in Stripe checkout
- [x] Add security deposit override to ManualBookingPay deposit notice and Stripe hold
- [x] Add guest note display to ManualBookingPay page (amber info box)
- [x] Auto-fill the Manual Bookings nightly rate from Hostaway after selecting a property and stay dates.
- [x] Keep the auto-filled nightly rate editable and provide a clear reset-to-live-price action for owner overrides.

## Availability Enforcement & Share Link (Aug 2026)
- [x] Add Hostaway calendar availability check to createCheckoutSession — block checkout if any date in range is reserved/blocked in Hostaway
- [x] Add Hostaway calendar availability check to createManualBookingCheckout — same guard for manual booking token payment
- [x] Add availability check to createManualBookingLink (admin form) — warn admin if dates are unavailable in Hostaway when generating the link
- [x] Add Email/SMS share section to AdminManualBookings after link creation (mailto: link for email, sms: link for SMS on mobile)

## Damage Deposit Dashboard (Aug 2026)
- [x] Add AdminDeposits page at /admin/deposits listing all bookings with deposit holds (status, amount, guest, property, dates)
- [x] Add Release Deposit button (cancels Stripe PaymentIntent hold)
- [x] Add Capture Deposit button (captures Stripe PaymentIntent hold — charges guest)
- [x] Add deposit hold status filter (all / authorized / captured / released / failed)
- [x] Register /admin/deposits route in App.tsx and add to admin sidebar nav

## Upsell Add-Ons at Checkout (Aug 2026)
- [x] Add upsell_addons table to schema (id, name, description, price, active, sort_order)
- [x] Seed default add-ons: Early Check-In ($50), Late Checkout ($50)
- [x] Add admin UI to manage add-ons at /admin/upsell-addons (create/edit/delete/toggle active)
- [x] Add add-on selection step to standard booking checkout (CheckoutModal)
- [x] Pass selected add-ons as extra Stripe line items in createCheckoutSession
- [x] Show selected add-ons in price breakdown in CheckoutModal

## SEO Local Area Guide Pages (Aug 2026)
- [x] Create /tyler-guide comprehensive page (attractions, dining, neighborhoods, events, medical/corporate, final CTA)
- [x] Add SEO meta title and description via useSeoMeta hook
- [x] Add Tyler Guide link to Navbar navLinks
- [x] Register /tyler-guide route in App.tsx

## Availability & Admin Fixes (Aug 2026)
- [x] Fix availability check in createCheckoutSession — hardened to check status !== 'available' in addition to isAvailable === false (covers owner-blocked dates)
- [x] Add manual booking links list to admin bookings page — added as second tab 'Manual Links' in AdminBookings.tsx
- [x] Fix date display timezone bug — all booking dates stored as UTC midnight ms shift back 1 day in CDT; fixed by adding timeZone: 'UTC' to all toLocaleDateString calls across AdminBookings, AdminManualBookings, AdminDeposits, ManualBookingPay, ManualBookingConfirm, MyBookings, BookingConfirmation
- [x] Harden availability check in createManualBookingCheckout — same status !== 'available' fix applied to manual booking token checkout path
- [x] Add real-time availability warning on admin manual booking form — when property + checkIn + checkOut are all filled, query Hostaway calendar and show a red warning banner listing blocked nights, before the admin even generates the link
- [x] Update sitemap.xml — added /tyler-guide, 11th property (cozy-3-bedrooms), updated all lastmod dates to 2026-08-04
- [x] Fix ID upload bug in ManualBookingPay.tsx — form field was named "file" but server multer expected "idFile"; also added credentials: "include" to the fetch call

## ID Upload & Admin Improvements (Aug 2026)
- [x] Add accept="image/*,application/pdf" and capture="environment" to file inputs in ManualBookingPay.tsx and CheckoutModal.tsx for better mobile camera experience
- [x] Add "View ID" button to admin bookings expanded row — opens the guestIdUrl in a new tab (or a lightbox if it is an image)
- [x] Add "View ID" link to admin manual booking links expanded row
- [x] Add "Bypass availability check" toggle to manual booking form — when checked, skips the hard block at payment time for that specific link
- [x] Add camera capture hint to ID upload inputs (accept="image/*,application/pdf" capture="environment") in ManualBookingPay.tsx and CheckoutModal.tsx
- [x] Add inline Guest ID image preview to admin bookings expanded row and manual links expanded row
- [x] Add guestIdUrl column to manual_booking_links table (DB migration pushed) and save on payment confirmation
- [x] Add bypassAvailabilityCheck toggle to manual booking form — skips Hostaway availability block at payment time for owner-overridden dates

## SEO Blog Posts (Aug 2026)
- [x] Publish "Discover Tyler, TX: Your Guide to Exceptional Short-Term Rentals" — targets "short-term rentals Tyler TX", slug: discover-tyler-tx-your-guide-to-exceptional-short-term-rentals
- [x] Publish "Your Guide to Furnished Housing & Travel Nurse Housing in Tyler, TX" — targets "furnished housing Tyler TX medical" and "travel nurse housing Tyler TX", slug: your-guide-to-furnished-housing-travel-nurse-housing-in-tyler-tx

## Review System (Aug 2026)
- [x] Add `reviews` table to drizzle/schema.ts (id, propertySlug, guestName, guestEmail, rating, title, body, hostResponse, isVisible, createdAt)
- [x] Run pnpm db:push to create table
- [x] Add public tRPC procedures: getReviewsByProperty, getAllReviews, submitReview
- [x] Add admin tRPC procedures: adminListReviews, adminDeleteReview, adminRespondToReview, adminToggleReviewVisibility
- [x] Create AdminReviews.tsx page at /admin/reviews
- [x] Add Reviews nav item to AdminLayout.tsx sidebar
- [x] Register /admin/reviews route in App.tsx
- [x] Create public /reviews page showing all reviews across properties
- [x] Embed reviews section on PropertyDetail.tsx
- [x] Show aggregate star rating on PropertyCard and PropertyDetail
- [x] Add review submission form at /leave-a-review
- [x] Add Reviews link in Navbar

## Payment & Review Improvements (Aug 2026)
- [x] Fix direct-booking: only create Hostaway reservation after Stripe payment succeeds
- [x] Add owner notification (notifyOwner) when a new review is submitted
- [x] Embed top 3 recent 5-star reviews in homepage testimonials section

## Critical Payment Bug Fix (Aug 2026)
- [x] Fix: booking confirmation shown and Hostaway reservation created even when Stripe payment is rejected
- [x] Gate getByCheckoutSession — only confirm if payment_status === "paid", return failed state otherwise
- [x] Update BookingConfirmation page to show payment-failed error state (not success) when payment rejected
- [x] Add owner alert when a payment fails but confirmation page is visited (so manual cleanup can happen)

## SEO / AEO / GEO Optimization (Aug 2026)
- [x] Add useSEO with per-property dynamic meta tags to PropertyDetail page
- [x] Add useSEO to Home, CorporateStays, TylerGuide, ReviewsPage, LeaveReview pages
- [x] Fix Organization schema: use www.rosecitystays.com, add real phone/social profiles
- [x] Add FAQPage JSON-LD schema to Home page
- [x] Add LodgingBusiness JSON-LD schema to PropertyDetail pages
- [x] Add BreadcrumbList JSON-LD to PropertyDetail and BlogDetail pages
- [x] Add og:site_name, og:locale, og:url to seo.ts helper
- [x] Create /public/llms.txt for LLM crawler discovery (GEO)
- [x] Add speakable schema to Home page for voice/AI assistants
- [x] Add twitter:site meta tag to index.html

## Per-Property SEO (Aug 2026)
- [x] Create client/src/lib/propertySEO.ts with hand-crafted SEO copy for all 11 properties (slug-keyed override map)
- [x] Wire per-property SEO override map into PropertyDetail useSEO call (falls back to dynamic generation)

## Site Audit Fixes (Aug 2026)
- [x] Fix stale "10 properties" → "11 properties" in Footer.tsx
- [x] Fix stale "10 Properties Available" → "11 Properties Available" in CorporateStays.tsx
- [x] Fix stale comment "All 10 properties" → "All 11 properties" in properties.ts
- [x] Replace Mio Nonno (Flower Mound/Dallas chain, not in Tyler) with Villaggio Del Vino (real Tyler Italian restaurant) in TylerGuide.tsx
- [x] Rewrite llms.txt with accurate 11-property list, correct bed/bath/guest counts, and updated neighborhoods

## Tyler Guide & Hero Copy Updates (Aug 2026)
- [x] Add Prime 102 (downtown steakhouse) and Don Juan's on the Square (downtown Tex-Mex) to TylerGuide.tsx restaurant list
- [x] Update Rick's on the Square description to reflect live music / Southern food focus
- [x] Update hero copy "200+ stays" → "1,000+ stays" in Home.tsx

## Accuracy Fixes (Aug 2026)
- [x] Fix Kiepersol location: "Tyler outskirts" → "Bullard, TX (~20 min from Tyler)" in TylerGuide.tsx
- [x] Update all "500+ Mbps" WiFi references → "1 Gig" across properties.ts, Home.tsx, CorporateStays.tsx, PropertyDetail.tsx, TylerGuide.tsx, seo.ts, llms.txt, blog.ts, AdminPropertyEdit.tsx, publish-seo-posts.ts

## Payment Safeguard (Aug 2026)

## Admin Itemized Charges (Aug 2026)

## Phone Number to Hostaway (Aug 2026)

## Named Add-ons in Admin Breakdown (Aug 2026)
- [x] Add addonsSnapshot JSON column to bookings schema and migrate DB
- [x] Save addon names/prices to addonsSnapshot at booking creation
- [x] Display named add-on line items in admin charge breakdown
- [x] Make phone number required in CheckoutModal (needed for door code generation)
- [x] Pass guestPhone in manual booking confirmManualBooking Hostaway call
- [x] Add itemized charge breakdown (nights × rate, cleaning fee, add-ons, total) to AdminBookings expanded detail view
- [x] Add Stripe payment-status verification notification every time a Hostaway reservation is created (confirmStripeCheckoutSession)

## Webhook Retry Job (Aug 2026)
- [x] Build /api/scheduled/retry-pending-bookings endpoint that finds pending bookings with paid Stripe sessions and confirms them
- [x] Register endpoint in server/_core/index.ts
- [x] Schedule as project-level Heartbeat cron every 15 minutes via manus-heartbeat CLI (task_uid: TXUZMB9fpEinFeeEjr9N6T)

## Admin SMS & Phone Improvements (Aug 2026)
- [x] Add SMS quick-action button next to phone link in AdminBookings rows
- [x] Show guest phone number in AdminManualLinks panel (+ phone field in create form)

## Admin Phone UX (Aug 2026)
- [x] Fix SMS pre-fill in AdminBookings to use property display name instead of slug
- [x] Add copy-to-clipboard button for phone number in AdminBookings and AdminManualBookings

## Admin Bookings UX (Aug 2026)
- [x] Add "View in Stripe" link on each booking row using stripePaymentIntentId
- [x] Add search/filter by guest name, phone, email, or property in AdminBookings

## Admin Bookings UX Round 2 (Aug 2026)
- [x] Add check-in date range filter to AdminBookings
- [x] Add live pending bookings count badge on admin nav Bookings item

## Admin Nav Badges (Aug 2026)
- [x] Add active manual booking links count badge on Manual Bookings nav item

## Loyalty Discount Code System (Aug 2026)
- [x] Add discount_codes and discount_code_uses tables to DB schema
- [x] Server: validateDiscountCode (mutation), admin CRUD procedures (list/create/update/toggle/delete/setGuestLimit)
- [x] CheckoutModal: discount code field with live validation and named line item in price breakdown
- [x] AdminDiscountCodes page: create/edit/toggle/per-guest reset + usage stats
- [x] Add Discount Codes to admin nav (Percent icon)

## Discount Code System — Follow-up (Aug 2026)
- [x] Record discount_code_uses in confirmStoredBooking after payment confirmed
- [x] Show discountCodeLabel and discountCodeAmount in AdminBookings charge breakdown
- [x] Add a managed loyalty-code field to manual booking link creation and show the applied code by name on ManualBookingPay

## Master Property Calendar (Aug 2026)
- [x] Add getReservationsForCalendar admin tRPC procedure — fetches all Hostaway reservations for all 11 properties for a given month range
- [x] Build AdminCalendar.tsx page — horizontal timeline grid, properties as rows, days as columns, color-coded by channel (Airbnb/VRBO/Direct/Manual)
- [x] Register /admin/calendar route in App.tsx and add Calendar nav item to admin sidebar

## Hostaway Guest Directory & Sync (Aug 2026)
- [x] Verify the Hostaway reservation/guest API fields and select the safe synchronization approach — Option A: webhook-driven sync with scheduled reconciliation
- [x] Add a guest directory schema with deduplication, source reservation tracking, and sync timestamps
- [x] Import historical Hostaway guests and upsert newly synchronized guest data
- [x] Add guest search and one-click autofill to the admin manual booking form
- [x] Add authenticated Hostaway reservation webhook handling and a scheduled reconciliation with a manual "Sync Now" control and last-sync status (Heartbeat task: ECFPwVM5wSgP9eSuPsA8Ku)

## Paid Booking Hostaway Failure (Aug 2026)
- [x] Inspect the affected successful Stripe payment and Hostaway API failure details
- [x] Repair the affected paid booking and prevent the confirmed-payment sync failure from recurring
- [x] Record the already-collected Stripe payment as a paid Hostaway offline charge for reservation 64756333 (Hostaway charge #32189934, status Paid)
- [x] Automatically record a paid Hostaway charge after every successful Stripe-created reservation

## Hostaway Webhook Incident & Admin Reliability Audit (Aug 2026)
- [x] Identify and repair the Hostaway webhook 500 delivery failure (event ID 35640)
- [x] Test webhook authentication, malformed payload, and valid reservation-event behavior
- [x] Audit direct and manual payment confirmation, Hostaway paid-status reconciliation, deposit holds, and retries
- [x] Audit active scheduled jobs and report any failed or missed runs — identified the retry job's prior 401 failures and guest-sync timeout; updated scheduler authentication and bounded reconciliation to 100 recent reservations (verified in 9.7 seconds locally)

## Direct Channel Integration Assessment (Aug 2026)
- [x] Verify Airbnb and VRBO direct API integration eligibility and current requirements
- [x] Compare direct channel synchronization with the Hostaway-centered architecture

## Monthly Tyler Events Blog Workflow (Aug 2026)
- [x] Select the monthly research-and-publication workflow and review level — create a draft for approval on the 14th at 9:00 AM Central
- [x] Research and create the initial August–October Tyler-area events blog post — draft #60001, “Tyler Events: August–October 2026 Guide”
- [x] Schedule the recurring monthly 14th events-blog task through the website scheduler, covering the prior, current, and upcoming months (Heartbeat task: Y3mcikfAJURh29gMW8G4J4)

## Extra Guest Fee Defect (Aug 2026)
- [x] Diagnose why checkout charges the $25 per-guest-per-night fee at four guests — an unconditional active $25 custom fee was applied despite its “more than 4 guests” description
- [x] Fix the fee to apply only to guests above four and add regression tests — deactivated the incompatible custom fee; four guests have no extra-guest Stripe line item; added clear $10/night conditional checkout receipt line

## Per-Property Cleaning Fee Defect (Aug 2026)
- [x] Diagnose why checkout uses a $150 cleaning fee instead of the saved property setting — PropertyDetail used a stale hardcoded client map while the server correctly read the database
- [x] Use each property’s saved cleaning fee in the quote and Stripe checkout, with regression coverage — checkout now reads the DB property setting and the server test verifies a saved $125 fee reaches Stripe

## Direct-Booking Deposit Card Retention (Aug 2026)
- [x] Diagnose why completed direct-booking cards are not available for the security-deposit hold — Checkout did not force a Stripe Customer, leaving reusable-method availability inconsistent; existing live PaymentIntent data is unavailable in the sandbox test context
- [x] Correct the Stripe customer/payment-method retention and deposit authorization flow — force customer creation, save for off-session use, persist session IDs, and flag hold failures in Admin Deposits
- [x] Verify the live deployment and a completed direct-booking deposit hold — Gustavo Vargas booking #390001 has an Authorized $500 hold (payment intent pi_3U6djbIhMg117I1w2LzTk3ra)

## Required Guest Phone (Aug 2026)
- [x] Require a valid phone number for every direct booking before Stripe checkout starts
- [x] Verify the required phone is saved and passed to Hostaway with the reservation — server-side regression test asserts the Hostaway payload includes the required guest phone

## Optional SMS Consent (Aug 2026)
- [x] Add optional SMS consent wording and capture control to direct checkout
- [x] Store SMS consent timestamp with the booking and display it in admin booking details
- [x] Add regression coverage and publish the consent update — TypeScript clean; 34 tests pass

## SMS Consent Filter (Aug 2026)
- [x] Add an Admin Bookings filter for all guests, SMS opted-in guests, and guests without SMS consent
- [x] Verify the filter works with search, status, and date-range filters — isolated filter unit tests pass; it composes with existing booking filter predicates

## Hostaway Cancellation Synchronization (Aug 2026)
- [x] Inspect and repair Gustavo Vargas’s cancelled Hostaway reservation on the website — Hostaway reservation 65038339 was cancelled; website booking #390001 now correctly shows cancelled
- [x] Synchronize Hostaway cancellation status to matching website bookings through webhook and reconciliation
- [x] Add cancellation sync regression coverage and publish the fix — cancellation status classification coverage passes

## Reservation Extensions & Authorized Follow-On Charges (Aug 2026)
- [x] Audit whether Hostaway reservation edits currently synchronize back to the website booking record — Hostaway edits update the live calendar and guest history only; they do not currently update the website booking record or payment total
- [x] Verify saved-card availability and define controls for authorized extension or incidental charges — new direct checkouts create a Stripe Customer and save the payment method for off-session use; the website never stores card data, and a guest-authorized fallback payment link is required if SCA blocks an off-session charge
- [x] Add booking extension fields and an idempotent Hostaway-first extension service
- [x] Add authorized saved-card charging with guest payment-link fallback for extension balances
- [x] Build the Admin Bookings extension interface and synchronize the website booking record
- [x] Test and publish the full extension workflow — TypeScript clean; 33 regression tests pass

## Reservation Controls — Nov 24, 2026
- [x] Open full original reservation details from Master Calendar clicks/taps/keyboard without changing booking selection.
- [x] Align future direct property policy with owner-selected Terms14/7nightly refund policy; preserve immutable new-booking/manual checkout snapshots and leave legacy agreements unchanged.
- [x] Add guest request-only cancellation form and admin-only review queue with original-contact verification guidance, duplicate protection and durable rate limits; no automatic provider cancellation/refund/deposit release.
- [x] Repair genuine per-email lifetime discount caps/overrides without deleting usage; enforce server checkout amounts, campaign restrictions, pending capacity and paid replay-safe usage across direct/manual/owner paths.
- [x] Apply reviewed additive migrations0030/0031; verify all5 historical uses retained and new workflow tables empty; keep Alamo Crossing hidden.
- [x] Validate499tests/45files,TypeScript,productionbuild,diffchecks and syntheticdesktop/mobile UI. Publishing is required to activate the new code on the live domain.

## Publish Alamo Crossing Retreat — Nov 28, 2026
- [x] Verify Hostaway listing 630308: 3 bedrooms, 2 baths, sleeps 8 including 2 on sleeper sofa, $125 cleaning fee, 15 real photos and current calendar rates.
- [x] Stage only the existing hidden property 90001 with verified content, 15 photos and 76 amenities; preserve its stable slug, cancellation policy, owner pet setting, and all other listings/reservations.
- [x] Add public fallback content, truthful New listing badges, correct canonical slug/SEO/sitemap, dynamic active property counts and corporate inquiry option.
- [x] Validate desktop/mobile layouts and no real reservation/payment submissions in visual testing.
- [x] Publish the tested checkpoint, then activate Alamo Crossing and verify it is publicly listed with 12 active properties.

Release verified November 28, 2026: published checkpoint 9bd6c957 confirmed in production assets. Alamo Crossing property90001/Hostaway630308 activated only after publication; live public API shows12activeproperties,15correctphotos,3BR/2BA/sleeps8,$125cleaning and preserved14/7policy. Real desktop1280/mobile390 checks pass for photos,canonicalslug,Newlistingbadge,collectioncount and corporate inquiry option, with0pageerrors/0mutations. Final test suite524tests/48files,TypeScript/build/diffchecks pass. Earlier publishing checklist entries are complete because this deployed checkpoint includes their code. Earlier hidden-property status was intentional until the owner approved this launch.

## Email-first cancellation requests — Dec 2, 2026
- [x] Guests enter only their booking email to find current/upcoming direct website and owner-created reservations, choose a property/date range, and have the reference filled automatically; no required reference input. Keep current stays visible through Tyler's local checkout date.
- [x] Keep results limited to property and stay dates, normalize email, bound and rate-limit lookup, and allow an email-only owner-review request when no stay is found or lookup fails. Email is not proof of identity.
- [x] Preserve guest acknowledgment, original booked cancellation terms, admin-only original-contact verification, duplicate/abuse protection, and request-only behavior: no automatic cancellation, refund, or deposit release.
- [x] Validate the changed flow with synthetic desktop/mobile data and interactions; 564 tests/50 files pass, plus TypeScript, production build and diff checks. No real cancellation requests, bookings or financial actions were created. Read-only checks confirm existing database columns, limiter table and12 active properties.
- [x] Save and confirm publication of the changed flow; publication status is separate from the passing Preview/tests. Included in deployed cancellation completion release 1d48d2780546584b43b7cdd8aeeeebe9408b7ddf.

Migration preparation: preserve the original repository and prior todo edits, run the existing pnpm dev command under managed runtime on3000, add the existing route manifest and logo metadata. Add a missing Dockerfile (Node22/pnpm10.4.1, unchanged build/start) and explicit required build-script policy. Preserve browser login settings using a public-only runtime config endpoint; private credentials remain runtime-only. These changes do not alter listing, reservation, Stripe or Hostaway configuration.

## Complete Direct-Booking Cancellations During Review (Dec 2, 2026)

- [x] In Admin → Cancellation Requests, match an exact website/owner direct reservation, verify its original guest contact, review original booked policy, and display the request-time refund/no-refund outcome before explicit owner approval. Missing historical policy must require documented owner review, not today's policy silently applied.
- [x] Complete the actual linked Hostaway reservation cancellation on the website, verify provider canceled state, retain canceled website/calendar status, and prevent retrying the same approval from duplicating refunds or messages.
- [x] Safely handle verified original Stripe nightly refunds, separate uncaptured deposit release, issued website checkout expiration and outstanding Hostaway collection checks. Ambiguous/manual finances require explicit partial-completion approval and a truthful follow-up status, never a false fully completed label.
- [x] Enable email to the original verified guest with the approved cancellation and exact refund/no-refund or pending outcome, and to the owner separately. Configure the owner-selected runtime email sender securely; track accepted/failed/uncertain sending independently. Google authorization verified in production; actual sending/inbox delivery was not tested with real guest mail.
- [x] Validate with synthetic/mocked provider integrations only, preserve existing guest request-only intake and authorization, update owner instructions, and save/publish the tested completion workflow. No real cancellation, refund, deposit release or guest email is authorized merely to test this feature. Release 1d48d2780546584b43b7cdd8aeeeebe9408b7ddf successfully deployed.

Implementation validation December 2, 2026: 839 tests across 54 files, TypeScript, production build and diff checks passed. Additive cancellation ledger verified with 22 columns, unique booking/request constraints and zero operation records. Durable lease fencing, independent guest/owner outcome updates, uncertain-send reconciliation, original-contact revalidation, partial financial outcomes, and competing booking/deposit guards are covered synthetically. No live cancellation, refund, deposit release or guest/owner email was executed. SMTP adapter/templates were implemented in the deployed release. Owner subsequently chose Google OAuth because app passwords are unavailable; protected Google credentials and owner consent were completed and production authorization verified below. Live approval still fails closed if sender authorization later becomes unavailable.

## Google Send-Only Authorization for Cancellation Email (Dec 2, 2026)

- [x] Implement replacement of the blocked Google app-password setup with owner-approved Google authorization for gustavo@rosecitystays.com, keeping this mailbox as sender and owner-alert destination without changing account security protections or existing website admin login. Real activation is tracked separately below.
- [x] Provide owner-only connection/readiness controls and fixed, browser-bound, single-use authorization with verified mailbox identity; request sending and email identity only, never inbox-reading or deletion permissions. Keep authorization encrypted privately and inaccessible to general settings APIs.
- [x] Preserve independent guest/owner outcomes and no automatic retry of uncertain sending. Keep cancellation approval blocked before real email authorization and preserve all booking/refund/deposit safeguards.
- [x] Configure protected Google client credentials, complete owner consent and verify runtime authorization without any real cancellation, refund, deposit action or guest email. Implemented support and successful activation are separate outcomes. Protected values saved, owner authorized the Internal Google app, and production refresh/identity/send-only scope verification returned connected=true and ready=true on December 2, 2026.

Read-only implementation audit completed; its sole concrete finding (failed live verification being replaced by stale saved readiness) was fixed with a resolved-ready=false UI regression. Synthetic settings-boundary, endpoint authorization, verified-email representations and no-fallback dispatch regressions added. Final validation: 1,032 tests across 59 files, TypeScript, production build and diff checks passed. Development HTTP checks confirm unauthenticated setup/status denied. Official client retries are disabled and verified with intercepted synthetic exchange/refresh/token-info failures. OAuth support e7b18c018c4dd036b0fd184f97f459ac288ad5b2 deployed successfully, then explicitly republished with the saved credentials. Owner completed real Google consent and encrypted production authorization was verified without sending mail. No real email, cancellation or financial mutation was executed; inbox delivery remains untested.

## Booking-populated cancellation email wording — Dec 2, 2026

- [x] Use the owner-approved guest cancellation draft and fill property name, guest name, booking reference and stay dates from the exact selected website booking before sending, with no manual placeholders.
- [x] Include the preserved original request date in America/Chicago and days before check-in; use the original booked policy and saved reviewed refund decision for the 100% / 50% / no-refund wording, not today's policy or approval/send date. Keep discounted nightly charges separate from cleaning/tax and deposits; never label a pending/unverified refund as completed.
- [x] Preserve explicit owner approval, original-contact verification, separate owner notification, durable sending outcomes and legacy/manual-policy fallbacks. Validate with synthetic data only and save the update without canceling a real stay, moving money, releasing a deposit or sending another test/guest email.

Owner-only sender test: exactly one clearly labeled message was accepted by Gmail on December 2, 2026 at 20:58:38 UTC, sent only to gustavo@rosecitystays.com. The owner subsequently confirmed receipt. All 421 focused cancellation/email regression checks passed with synthetic configuration isolation; no reservation or financial mutation occurred.

Dynamic-template validation: 1,072 tests across 60 files passed, along with TypeScript, production build and diff checks. Synthetic integration cases verify exact property matching, immutable booking/request snapshots, 50% outcomes and legacy saved-operation recovery; 35 independent formatter regressions cover cutoff dates, Chicago rollover, manual-policy fallbacks, pending/verified finance and no unfilled tokens. Legacy SMTP tests now explicitly exclude runtime Google credentials. No additional emails or real provider/financial actions were used to test this update. Publication status remains separate from validation.

## Smoother cancellation policy and refund review — Dec 2, 2026

- [x] Automatically load the matched booking's preserved cancellation policy and request-date refund calculation; remove mandatory policy/evidence retyping and misleading optional-field blocking. Where an older booking has no policy snapshot, clearly distinguish the owner-approved website 14/7 policy from a proven historical guest agreement and prefill it for owner review without altering old snapshots or fabricating acceptance.
- [x] Show the discounted-nightly basis, excluded cleaning/tax/deposit amounts and exact calculated refund; retain a simple owner dollar override where genuinely needed. Separate calculation from verified automatic payment execution and make any manual/external refund follow-up explicit.
- [x] Reduce routine approval work using automatic read-only preview, sensible unique-booking matching and automatic audit notes, while retaining deliberate final owner confirmation, original-contact verification, exact provider checks and durable no-duplicate processing. Test synthetically; do not cancel a real reservation or send guest email, refunds or deposit actions during diagnosis.

## Cancellation Google reconnect loop — Dec 2, 2026

- [x] Prevent overlapping valid Google connection checks from reporting a false reconnect requirement, while continuing to fail closed for real reconnection, secret rotation, revocation, missing scopes or changed mailbox identity. Keep single-attempt sending and no-blind-resend behavior unchanged.
- [x] Make connection status and cancellation preview refresh usable without repeated Google sign-in; clarify that approval performs and verifies the linked Hostaway cancellation rather than requiring an earlier manual cancellation. Validate with synthetic concurrency regressions and non-sending authorization checks only; do not perform a real cancellation, refund, deposit action or email test.

## Direct cancellation button on each request — Dec 2, 2026

- [x] Show a prominent Cancel this reservation action directly on the specific cancellation request, opening its matched reservation, policy and refund review on the same page with no Hostaway navigation. Clearly label the actual cancellation confirmation action and retain original-contact verification, signed preview, final owner confirmation, partial-follow-up consent and duplicate prevention. Closed requests must offer details rather than a fresh cancellation. Validate synthetically without canceling a real reservation, issuing a refund or sending mail.

Validation: 31 focused request-action interaction tests passed, including destructive-button labeling, request-scoped preview, closed-request details, no side effects on opening, original-contact confirmation and final approval gating. TypeScript, production build and diff checks passed. No server, database, credential, Hostaway, payment or sending behavior was changed, and no real cancellation/refund/email was performed.

## Make the actual cancellation confirmation easy to find — Dec 2, 2026

- [x] Clearly state that opening Cancel this reservation has not canceled anything; put the approval checkboxes and final-confirmation step above optional refund controls and lengthy details, explain missing prerequisites instead of a silent disabled control, and label the actual submitting button Confirm cancellation now. Preserve explicit final owner approval and all existing signed preview/contact/finance/duplicate checks. No real cancellation, refund or mail may be used for testing.

Validation: 83 focused tests across two files passed, including 34 UI tests covering review-only entry, prominent approval ordering, failed-preview guidance, original-contact and partial-consent gating, explicit final action, stale/duplicate approval protection and independently scrolling confirmation details. TypeScript, production build and diff checks passed. The final dialog header/footer do not scroll with its long details. No backend/provider/database/credential changes or real cancellation, refund, deposit action or email submission were performed. No authenticated live-admin browser validation was performed.


## Share each property listing — Dec 13, 2026

- [x] Add a Share this listing action to every public property card and individual property page. Share the exact public property permalink using the live website domain, never the homepage, preview domain or private booking/payment data. Support the phone's native sharing, confirmed copy-link fallback and a selectable link when clipboard access is unavailable. Keep sharing separate from card navigation and preserve all listing, booking, pricing, cancellation and hidden-property behavior.

Validation: 73 targeted tests across three files passed (52 sharing utility cases, 17 public listing presentation checks, 4 existing SEO checks), along with TypeScript, production build and diff checks. Mock-only Chromium interactions at 1280px desktop and 390px mobile verified correct canonical copying, native sharing payload, canceled-share behavior, blocked-clipboard fallback, independent card actions and unchanged View Details navigation with no horizontal overflow. All API responses were synthetic and external requests blocked; no live booking, database, provider, payment or messaging mutation occurred. Actual device-native OS share sheets were represented by the browser API stub, not operated on the owner's phone. No dependencies, schema or deployment configuration changed.

## Tax-only release — Dec 14, 2026

- [x] Owner explicitly requested bypassing the sharing portion and publishing the lodging-tax update. Remove sharing controls/utilities and restore pre-sharing card navigation without removing the tax implementation or repricing historical bookings. The earlier sharing checkpoint is retained in Git history; this feature is deferred, not claimed live.
- [ ] Validate the separated release and attempt publication. Record the actual publication result; removing sharing cannot be assumed to resolve the prior managed-hosting service-creation restriction. Do not change hosting credentials, shared legacy tax settings, or real financial records.

Tax-only validation: all 67 regression suites / 1,203 tests passed, TypeScript passed, production build passed, and diff checks passed. Independent read-only review confirmed that the saved tax implementation is unchanged and pre-sharing property-card navigation is restored. No real booking, database write/migration, Hostaway mutation, charge, refund, hold or guest message was used for this separation. Publication is pending the canonical checkpoint submission and its actual result.

## Retry property sharing after successful tax release — Dec 14, 2026

The owner requested restoring and publishing sharing after the tax-only deployment. Verified public metadata shows the tax-only checkpoint live, and the public settings endpoint returns 15% with Texas 6%, Tyler 7% and Tyler additional 2%. Restore the previously tested sharing controls/utilities and integration tests from the saved combined release without changing the tax implementation, booking records, issued payment links, provider integration, credentials or hosting configuration. Retain native sharing, confirmed clipboard feedback and selectable-link fallback. The new sharing publication result must be reported separately from the successful tax-only release.

Sharing retry validation: 5 targeted suites / 119 tests passed, TypeScript passed, production build passed, and diff checks passed. Independent read-only review confirmed restored client/server/shared/drizzle source and tests match the previously validated combined release exactly, including all three restored sharing files; the live tax implementation is unchanged. Publication remains pending the new canonical checkpoint submission and actual serving-version verification. No real booking, provider, database, payment, refund, deposit or messaging mutation was used.

## SEO and AI-search marketing foundation (Dec 17, 2026)

- [x] Complete official Google/OpenAI/Bing research plus verified Tyler medical, university/sports and competitor/distribution research; create `docs/seo-ai-search-marketing-plan.md` with a sourced 90-day plan, editorial dates and unsent sharing/outreach drafts.
- [x] Audit current live raw HTML, catalog and discovery documents: empty initial content, soft404s, nonexistent sitemap routes and stale 11-home AI summary; actual public catalog has 12 homes and 10 published articles.
- [x] Add public initial HTML, route-specific metadata/social tags/JSON-LD, dynamic sitemap/llms, real404s and bounded503catalog failures; preserve React interactivity, private-flow isolation and all API/financial behavior.
- [x] Align client metadata; remove invented organization rating/coordinates/postal code and unsupported corporate discount/deposit/arrival and universal percentage-savings claims; keep confirmed property facts and real review displays.
- [x] Add anonymous successful homepage/property/corporate inquiry and sharing events; sanitize custom public page views and skip private flows. Full analytics/privacy review remains separate.
- [x] Validate full 70-file / 1,338-test suite, followed by final 6-file / 168-test affected pass, TypeScript, production builds and diff checks. Browser confirms interactive property page, loaded calendar, correct canonical, 12-home footer and no overflow. Normal/Googlebot/OAI-SearchBot raw-content smoke checks match; missing page404, private routes noindex, discovery documents200.
- [x] Use read-only real catalog/calendar checks and mocked financial tests only; no live reservations, payments, refunds, holds, guest messages, campaigns, ads or database migrations.
- [ ] Verify the checkpoint-triggered publication on the live domain. Saving and publication remain distinct.
- [ ] Confirm current GSC/GA4/Bing access and baselines; proposed audience pages, IndexNow, directory applications, outreach and campaigns are not completed in this update.
