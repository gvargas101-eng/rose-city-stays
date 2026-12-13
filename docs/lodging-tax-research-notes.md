# Lodging tax research notes — December 13, 2026

Working research; not a completed filing opinion or a live website change.

## Verified authoritative sources

1. Texas Comptroller hotel tax main page: https://comptroller.texas.gov/taxes/hotel/
   - State HOT is 6% of room cost. Applies to houses/apartments and short-term rentals as well as hotels.
   - State applies at $15+/day; local at $2+/day.
   - Owner/operator responsible on direct bookings; monthly reports due20th following month; quarterly only if qualified.1% timely filing discount is a discount of TAX DUE, not another guest charge.
2. Texas Comptroller FAQ: https://comptroller.texas.gov/taxes/hotel/faq.php
   - Own-website/noncollecting-platform rentals require owner collection/remittance of state HOT; platform-collecting channels must be reconciled to avoid duplicate collection.
   - State permanent residents:30+ consecutive days without payment interruption; written notice beforehand plus actually staying30 days can qualify as of notice date. Without notice first30days taxed, thereafter exempt. Changes can void exemption.
   - Ordinary Texas state employees and local-government employees not automatically exempt; qualifying religious/charitable/educational exemptions often state-only, not local. Maintain documentation.
3. Texas exemption publication: https://comptroller.texas.gov/taxes/publications/96-224.php
   - Permanent-resident rules confirmed; hotel records evidence; other exemption classes require supporting documents. Long page fetched partially; the relevant exemption text was returned in full.
4. Tyler official HOT processing center (linked from City's finance page): https://tylertx.hdlgov.com/Home/Home/HOT
   - City HOT7% plus additional2% (total local9%). Both paid to City viaHdL.
   - Taxable rent includes room rate, cleaning fees and other charges directly associated with room.
   - Monthly report/payment due20th following month.
   - Local site says MORE THAN30consecutive days, unlike state wording30or more; first30taxed absent written agreement over30days. Preserve jurisdiction-specific exemption handling; don't blindly auto-exempt every30-night booking.
   - Official contact TylertxHOT@hdlgov.com,430-205-1118.
5. Tyler current code definitions: https://codelibrary.amlegal.com/codes/tyler/latest/tyler_tx/0-0-0-102267
   - City defined as incorporated territory of Tyler.
   - Tax defined7% underSec2-16 plus2% underSec2-17.
   - Permanent resident has/right to occupancy MORE THAN30continuous days.
   - Rent includes room consideration, cash/credits/property/services; no deductions described in broad ordinance text. Actual bona-fide discounts vs owner/payment credits need careful distinction.
6. Tyler long-term exemption form: https://tylertx.hdlgov.com//base64files/HOT_FORM_3.pdf
   - Occupancies over30days form; first30days taxable unless long-term contract; attach detail to monthly return.
7. State quick reference index: https://comptroller.texas.gov/taxes/hotel/reference-guide.php
8. State room revenue matrix: https://comptroller.texas.gov/taxes/hotel/docs/hotel-rm-rev.pdf
   - Room rent subjectHOT, not generic sales tax. Pet, rollaway, refrigerator/safe occupancy charges subjectHOT. Separately stated unrelated package items can have other taxes.
   - Full room-rate cancellation charge within30days can be taxable; smaller percentage/sliding cancellation fees not. Do not retroactively change cancellation refund logic in this research task without dedicated owner-reviewed policy/legal scope.
9. State other-room-charges matrix: https://comptroller.texas.gov/taxes/hotel/docs/hotel-other-chg.pdf
   - Separately sold laundry, parking, tangible rentals etc can have sales-tax rules. This older matrix contains dated internet-tax language; do NOT rely on that language as current. No need to apply sales tax to all lodging based on this matrix.

## Findings and scope

For an ordinary taxable short stay INSIDE TYLER city limits, identified lodging lines are Texas6%, Tyler7%, Tyleradditional2% (local9%, combined15%). Do not add the City's additional2% again on top of the existing9%. No additional Smith County HOT has been verified; don't assert universal zero or invent a county charge. Postalcity labels alone do not establish municipal boundary. Potential property-specific tax jurisdiction requires confirmation if changing rules for all listings.

Current live public setting read at2026-12-13~22:24UTC: GET https://www.rosecitystays.com/api/trpc/settings.getTaxRate returned taxRate0.09. Source code default9%; direct checkout computes tax only on undiscounted nightly subtotal, before discount; cleaning, extra guests, custom fees, upsells excluded. Existing booking/manual schemas store aggregate tax only. Several displays label tax generically. Do not split historical9% into fictitious state/local amounts, alter paid bookings, reprice issued links, or mutate past financial records.

Current deployment blocker from previous user turn: share release a45b5f0eb2bea743c767f202bab4d086f9899991 failed Railway provider trial expiration. Live system metadata last checked in previous turn still db53a0643e82fd0a1bb10cdc76fdfec6d1406c6a; public homepage200. No current tax edits/DBwrites/ratechanges/provider actions have been performed. Backend changes cannot be called live until hosting restriction resolved; no duplicate publish retries without cause.

A separate read-only agent job_PXl94OgP is auditing tax calculation/itemization/reporting paths. Parent is researching official rules; no overlapping external research delegated.

## Owner confirmation and subsequent verified findings

At 22:26 UTC the owner explicitly confirmed: "Yes, all are inside Tyler city limits." This resolves the current portfolio's municipal jurisdiction question.

Current Texas statute fetched directly: https://statutes.capitol.texas.gov/Docs/TX/htm/TX.156.htm . Section 156.051(b) includes services related to cleaning/readying the room in its price. Section 156.052 imposes 6% on the price paid. Section 156.053 requires collection on the amount paid. A genuine nightly discount reduces room rent; a separate payment credit does not automatically have the same tax effect. Section 156.101 covers a right to at least 30 continuous days with uninterrupted payment.

Regulation text: https://www.law.cornell.edu/regulations/texas/34-Tex-Admin-Code-SS-3-162 . Cleaning and readying a room are not exempt personal services. Occupancy-related items are taxable even when separately stated. Unrelated personal services must be separately stated to receive their own treatment.

Tyler official monthly return: https://tylertx.hdlgov.com//base64files/HOT_FORM_1.pdf . It combines the city's 7% and additional 2% in one 9% return. The form describes the 30-day exemption inconsistently; Tyler's ordinance and processing-center page say over 30 days. Exactly 30-night local exemptions require HdL confirmation. The website will not automatically exempt stays based on night count.

## Implementation and financial safety

The owner confirmed the jurisdiction before implementation. Parent owns the shared calculator, CSV, schema/migration and provider-quote provenance. Separate agents implement backend and frontend paths. Six nullable tax-evidence columns were added and verified using a guarded, additive script at 22:31 UTC. The shared legacy taxRate remains 0.0900. Existing booking amounts and issued links were not rewritten. No reservation, charge, refund, deposit, email or Hostaway mutation was used for testing.

New calculated snapshots preserve the 6%/7%/2% components and their taxable bases. Custom, legacy and provider aggregates are not guessed into components. Provider-priced moves/extensions keep quoted totals; prior tax evidence remains in their ledgers. Missing provider tax detail on versioned bookings requires owner reconciliation before financial actions. The current deployment restriction remains separate from validation and code checkpointing.
