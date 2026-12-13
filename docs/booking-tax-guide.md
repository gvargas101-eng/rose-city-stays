# Rose City Stays booking taxes

Ordinary taxable stays at your Tyler properties require **15% combined hotel occupancy tax**. Texas adds a state tax to the city's existing local tax. You confirmed that all current properties are physically inside Tyler city limits. [1] [2]

*Checked December 13, 2026. Prepared by Manus AI.*

| Separate booking line | Rate | Report and pay to |
|---|---:|---|
| Texas state hotel occupancy tax | 6% | Texas Comptroller |
| Tyler city hotel occupancy tax | 7% | City of Tyler through its HdL processing center |
| Tyler additional hotel occupancy tax | 2% | City of Tyler through its HdL processing center |
| Combined lodging taxes | 15% | State and city filed separately |

The local 9% already includes Tyler's additional tax. It must not receive another 2% surcharge. Tyler's return combines both local components into one city tax payment. [2] [7]

## What belongs in the taxable amount

Room rent, cleaning and charges tied to occupying the home belong in the lodging-tax base. Extra-guest charges and occupancy-related fees therefore need the same treatment. Texas law expressly includes cleaning and readying the room in its room-price definition. Tyler's administrator also lists cleaning and other room-related charges. [2] [3]

A genuine nightly discount reduces the nightly rent charged. The discount does not apply to cleaning or other fee lines. The tax is then calculated on the remaining taxable lodging charges. An owner payment credit is kept separate from that nightly discount. A refundable security-deposit hold remains outside the stay-tax calculation. [3]

There is no blanket extra sales-tax line in this update. Separately sold unrelated goods or services can have their own tax treatment. The standard calculator covers lodging-related charges; use the documented custom-tax option when an unusual manual item needs different treatment. [4]

For example, a reservation with $600 room rent and a $60 nightly discount has $540 net room rent. Add $100 cleaning, $40 extra guests and a $20 lodging-related fee. The taxable lodging amount is $700.

| Tax line in that example | Amount |
|---|---:|
| Texas state tax | $42.00 |
| Tyler city tax | $49.00 |
| Tyler additional tax | $14.00 |
| Tax total | $105.00 |
| Reservation total, excluding deposit hold | $805.00 |

Each component rounds to cents independently. The booking tax total is the sum of those recorded components.

## Booking lines and the tax CSV

The prepared website update records the tax labels, rates, taxable bases and dollar amounts when a new reservation or payment link is priced. Guest and owner views use those saved values. Later setting changes do not reprice an issued link or a paid booking.

In **Admin → Bookings**, **Download tax CSV** exports the booking records loaded in the list. It separates the three calculated components and includes the recorded tax total. Owner-entered tax overrides remain labeled as overrides and require a reason. A documented exemption can use that override instead of pretending the standard rates produced the adjusted amount.

**The CSV reports reservation-priced tax, not tax remitted or a refund-adjusted filing return.** Reconcile payment receipts, canceled stays, refunds, exemptions and the proper reporting period before filing. A confirmed owner-created reservation can still be unpaid. Its reserved tax amount is not proof that you collected that tax.

Existing bookings and previously issued links retain their original charges. Their old aggregate tax is marked **unallocated**. The website does not invent a state/local split or charge guests again. Ask your tax preparer to review earlier direct bookings for any state-tax or taxable-fee shortfall; this update does not settle prior-period liability.

Hostaway-priced moves and extensions keep the provider's quoted total. The website does not add another lodging tax to that quote. If Hostaway supplies only aggregate tax, the changed reservation shows a provider/unallocated amount and retains its prior tax evidence in the change ledger. Versioned reservations need explicit provider tax detail before these operations proceed.

An owner balance-payment link collects only the remaining balance. Original reservation taxes appear as a reference; they are not charged a second time. Imported Airbnb/Vrbo reservations also must not receive another website tax charge when the platform already collected it. [5]

## Reporting deadlines and exemptions

Texas monthly reports are due on the twentieth day after the month ends. Qualified accounts may file quarterly. Tyler's monthly return and payment are also due on the twentieth day after the monthly period. File the state and city returns separately. [1] [2]

Long stays need a documented exemption review. Texas permanent-resident rules use at least 30 consecutive days, with uninterrupted payment. Advance notice and the actual qualifying stay affect when the exemption begins. Tyler's ordinance and exemption instructions use “more than 30” in places; confirm an exactly 30-night local exemption with HdL before applying it. The website does not automatically exempt every 30-night reservation. [5] [6] [8]

Government and nonprofit exemptions also need the correct evidence. Ordinary Texas state, city and county employees are not automatically exempt. Some organizations qualify for state relief but still owe local tax. [5] [6]

Tyler's official processing center is **TylertxHOT@hdlgov.com**, **430-205-1118**. It handles local registration, returns and exemption questions. [2]

## Release status

This is a prepared website update, not a confirmation that the live site has changed. The live public tax endpoint was checked during this work and still returned **9%**. The shared legacy setting was deliberately left unchanged so the older production code would not start charging a new aggregate rate before the complete update is deployed.

Six nullable tax-evidence columns were added without rewriting booking prices or issued links. Testing uses synthetic records and mocked providers. No real test reservation, payment, refund, deposit action or guest email is needed.

Final validation passed all 1,258 tests across 68 files, TypeScript and the production build. A staged property-page date selection displayed the three tax lines in both estimates, with no horizontal overflow. Payment submission and actual guest messages were not used for validation.

The existing Manus-managed hosting deployment restriction remains unresolved. Code validation and a saved checkpoint do not remove that restriction. Use [Manus support](https://help.manus.im) to resolve the hosting error, then publish and verify the new tax lines before relying on them for live collection.

## References

[1]: https://comptroller.texas.gov/taxes/hotel/ "Texas Comptroller: hotel occupancy tax rates, filing and payment"
[2]: https://tylertx.hdlgov.com/Home/Home/HOT "City of Tyler hotel occupancy tax processing center"
[3]: https://statutes.capitol.texas.gov/Docs/TX/htm/TX.156.htm "Texas Tax Code Chapter 156: hotel occupancy tax"
[4]: https://www.law.cornell.edu/regulations/texas/34-Tex-Admin-Code-SS-3-162 "Texas Administrative Code 3.162: hotel tax base and collection"
[5]: https://comptroller.texas.gov/taxes/hotel/faq.php "Texas Comptroller: hotel occupancy tax frequently asked questions"
[6]: https://comptroller.texas.gov/taxes/publications/96-224.php "Texas Comptroller: hotel occupancy tax exemptions"
[7]: https://tylertx.hdlgov.com/base64files/HOT_FORM_1.pdf "City of Tyler monthly hotel occupancy tax return"
[8]: https://tylertx.hdlgov.com/base64files/HOT_FORM_3.pdf "City of Tyler long-term hotel occupancy tax exemption form"
