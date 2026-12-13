import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Router, Route } from "wouter";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { calculateLodgingTax, createCustomTaxSnapshot } from "@shared/lodgingTax";

const rpc = vi.hoisted(() => ({ link: null as any, confirmation: null as any, booking: null as any, bookings: [] as any[] }));
// Only external RPC hooks are replaced. React, router, layout, UI and tax math render for real.
vi.mock("@/lib/trpc", () => {
  const query = (data: () => unknown) => ({ useQuery: () => ({ data: data(), isLoading: false, isFetching: false, error: null, refetch: vi.fn() }) });
  const mutation = { useMutation: () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false }) };
  const noOp = new Proxy(() => {}, { get: () => noOp });
  return { trpc: {
    useUtils: () => noOp,
    booking: {
      getManualBookingLink: query(() => rpc.link), createManualBookingCheckout: mutation, createCheckoutSession: mutation,
      getByCheckoutSession: query(() => rpc.booking), getByPaymentIntent: query(() => null), getByEmail: query(() => rpc.bookings),
      confirmManualBooking: { useMutation: () => ({ mutate: vi.fn(), data: rpc.confirmation, isPending: false, isError: false }) },
    },
    settings: { getSecurityDeposit: query(() => ({ amount: 500 })), getActiveUpsellAddons: query(() => [{ id: 1, name: "Late checkout", price: 25 }]) },
    adminAuth: { me: query(() => ({ authenticated: true, username: "Synthetic owner" })), logout: mutation },
    properties: { list: query(() => []) },
    hostaway: { calendar: query(() => ({ days: [] })) },
    discountCodes: { validate: mutation },
    ownerBookings: { create: mutation, createPaymentLink: mutation },
    extensions: { quote: mutation, createAndCollect: mutation },
    changes: { quote: mutation, create: mutation, refund: mutation },
    admin: {
      listBookings: query(() => rpc.bookings), listManualBookingLinks: query(() => []), listProperties: query(() => []),
      searchGuestProfiles: query(() => []), getGuestSyncStatus: query(() => null), syncHostawayGuests: mutation,
      createManualBookingLink: mutation, revokeManualBookingLink: mutation, refreshBookingStatuses: mutation,
      updateBookingStatus: mutation, releaseDepositHold: mutation, captureDepositHold: mutation,
      getSettings: query(() => ({ taxRate: "0.09", securityDepositAmount: "500" })), listCustomFees: query(() => []),
      listBlogPosts: query(() => []), syncHostaway: mutation, generateBlogPost: mutation, toggleBlogPost: mutation,
      deleteBlogPost: mutation, updateSetting: mutation, createCustomFee: mutation, updateCustomFee: mutation, deleteCustomFee: mutation,
    },
  } };
});

import TaxLineItems, { ReservationTaxReference } from "@/components/TaxLineItems";
import RecordedBookingCharges from "@/components/RecordedBookingCharges";
import CheckoutModal from "@/components/CheckoutModal";
import BookingPanel from "@/components/BookingPanel";
import BookingConfirmation from "@/pages/BookingConfirmation";
import ManualBookingPay from "@/pages/ManualBookingPay";
import ManualBookingConfirm from "@/pages/ManualBookingConfirm";
import MyBookings from "@/pages/MyBookings";
import AdminBookings from "@/pages/admin/AdminBookings";
import AdminManualBookings from "@/pages/admin/AdminManualBookings";
import { calculateManualBookingTax } from "./manualBookingTax";
import { validateManualBookingAmounts } from "@shared/manualBookingAmounts";

const snapshot = calculateLodgingTax({ nightlySubtotal: 300, cleaningFee: 125 });
const select = { checkIn: new Date("2027-01-01T00:00:00Z"), checkOut: new Date("2027-01-03T00:00:00Z"), nights: 2, avgNightlyRate: 150 };
const render = (element: React.ReactElement, path = "/") => {
  return renderToStaticMarkup(React.createElement(Router, { ssrPath: `${path}?session_id=cs_synthetic`, children: element }));
};
const lines = (html: string) => {
  expect(html).toContain("Texas state hotel occupancy tax (6%)");
  expect(html).toContain("Tyler city hotel occupancy tax (7%)");
  expect(html).toContain("Tyler additional hotel occupancy tax (2%)");
};

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("window", { location: { search: "?token=synthetic&session_id=cs_synthetic", origin: "https://example.test", pathname: "/" },
    sessionStorage: { getItem: () => null } });
  rpc.link = { propertyName: "Synthetic home", propertySlug: "synthetic", ...select,
    checkIn: Date.UTC(2027, 0, 1), checkOut: Date.UTC(2027, 0, 3), guestCount: 2,
    nightlyRate: "150", cleaningFee: "125", extraGuestFee: "0", discountAmount: "0", discountLabel: null,
    taxAmount: String(snapshot.total), taxSnapshot: JSON.stringify(snapshot), totalAmount: "488.75",
    securityDepositAmount: 0, customLineItems: [], existingReservation: false };
  rpc.confirmation = { ...rpc.link, bookingStatus: "confirmed", depositAmount: 0 };
  rpc.booking = { ...rpc.link, id: 1, propertyId: "synthetic", subtotal: "300", addonsSnapshot: null,
    status: "confirmed", paymentStatus: "paid", securityDepositAmount: 0 };
  rpc.bookings = [rpc.booking];
});
afterEach(() => vi.unstubAllGlobals());

describe("real reusable tax rendering", () => {
  it("renders older owner drafts lacking the new optional reason field", () => {
    const quote = calculateManualBookingTax({ subtotal: 300, discountAmount: 0, cleaningFee: 125,
      extraGuestFee: 0, customLineItems: [], taxRate: 9, taxOverride: "" });
    const html = render(React.createElement(TaxLineItems, { snapshot: quote.taxSnapshot, total: quote.taxAmount }));
    expect(html).toContain("owner adjusted");
    expect(html).toContain("$38.25");
    expect(html).not.toContain("(6%)");
  });

  it.each([
    { discountAmount: 999 }, { cleaningFee: -1 }, { extraGuestFee: Number.NaN }, { subtotal: Number.NaN },
  ])("renders an invalid draft preview without weakening submission validation: %j", invalid => {
    const draft = { subtotal: 300, discountAmount: 0, cleaningFee: 125, extraGuestFee: 0,
      customLineItems: [], taxRate: 15, taxOverride: "", ...invalid };
    const quote = calculateManualBookingTax(draft);
    expect(() => render(React.createElement(TaxLineItems, { snapshot: quote.taxSnapshot, total: quote.taxAmount }))).not.toThrow();
    expect(() => validateManualBookingAmounts({ nightlyRate: draft.subtotal / 2, nights: 2,
      cleaningFee: draft.cleaningFee, extraGuestFee: draft.extraGuestFee, taxAmount: quote.taxAmount,
      discountAmount: draft.discountAmount })).toThrow();
  });

  it("renders recorded standard labels, rates, taxable bases and exact cents", () => {
    const html = render(React.createElement(TaxLineItems, { snapshot: JSON.stringify(snapshot), total: "63.75" }));
    lines(html);
    expect(html).toContain("Taxable lodging: $425.00");
    expect(html).toContain("$25.50");
    expect(html).toContain("$29.75");
    expect(html).toContain("$8.50");
  });

  it.each([null, "not json", JSON.stringify({ ...snapshot, total: 999 })])("keeps invalid/legacy records unallocated (%s)", raw => {
    const html = render(React.createElement(TaxLineItems, { snapshot: raw, total: 27 }));
    expect(html).toContain("recorded total; unallocated");
    expect(html).toContain("$27.00");
    expect(html).not.toContain("(0%)");
    expect(html).not.toContain("Texas state");
  });

  it("rejects a stale snapshot that no longer matches the recorded total", () => {
    const html = render(React.createElement(TaxLineItems, { snapshot, total: 50 }));
    expect(html).toContain("$50.00");
    expect(html).not.toContain("(6%)");
  });

  it("keeps custom zero tax truthful with its exemption reason and no bogus percentage", () => {
    const html = render(React.createElement(TaxLineItems, { snapshot: createCustomTaxSnapshot(0, "Owner reviewed documented exemption"), total: 0 }));
    expect(html).toContain("owner adjusted");
    expect(html).toContain("$0.00");
    expect(html).toContain("Owner reviewed documented exemption");
    expect(html).not.toContain("(0%)");
    expect(html).not.toContain("(6%)");
  });

  it("renders provider unallocated taxes without fabricating a state/city allocation", () => {
    const provider = { ...snapshot, source: "provider", total: 50, components: [{ code: "provider_unallocated", label: "Provider-recorded occupancy tax (unallocated)", rate: null, taxableBase: null, amount: 50 }] };
    const html = render(React.createElement(TaxLineItems, { snapshot: provider, total: 50 }));
    expect(html).toContain("Provider-recorded occupancy tax (unallocated)");
    expect(html).not.toContain("(6%)");
  });

  it("uses recorded accommodation subtotal and signed extension rows rather than current nights × old rate", () => {
    const html = render(React.createElement(RecordedBookingCharges, { subtotal: "300", nightlyRate: 150, nights: 4,
      cleaningFee: 125, taxSnapshot: null, taxAmount: 90, discountAmount: 30, discountLabel: "Nightly offer",
      addonsSnapshot: JSON.stringify([{ name: "Extra guests", price: 40 }, { name: "Stay extension (before occupancy tax)", price: 200 }, { name: "Payment credit", price: -50 }]), totalAmount: 675 }));
    expect(html).toContain("Accommodation subtotal");
    expect(html).toContain("$300.00");
    expect(html).toContain("Stay extension (before occupancy tax)");
    expect(html).toContain("−$50.00");
    expect(html).not.toContain("$600.00");
    expect(html).not.toContain("Other recorded charges");
  });

  it("makes reservation tax reference inclusion explicit without adding a payment total", () => {
    const html = render(React.createElement(ReservationTaxReference, { snapshot, total: snapshot.total }));
    expect(html).toContain("reference only");
    expect(html).toContain("not added again");
    lines(html);
  });
});

describe("real guest and owner screens with only external RPC mocked", () => {
  it("checkout ignores stale aggregate tax/total props and calculates tax on fees", () => {
    const html = render(React.createElement(CheckoutModal, { propertyId: "synthetic", propertyName: "Synthetic home", ...select,
      guestCount: 6, cleaningFee: 125, subtotal: 300, taxAmount: 27, taxRate: 0.09, totalAmount: 452,
      extraGuestCount: 2, extraGuestFee: 40, customFees: [{ id: 2, name: "Lodging fee", type: "percent", amount: 5 }], onClose: () => {} }));
    lines(html);
    expect(html).toContain("$552.00");
    expect(html).toContain("$500 security deposit hold");
    expect(html).toContain("server");
    expect(html).not.toContain("$452.00");
    expect(html).not.toContain("(9%)");
  });

  it("booking panel preserves zero cleaning and shows all three components", () => {
    const html = render(React.createElement(BookingPanel, { propertyId: "synthetic", propertyName: "Synthetic home", basePrice: 150,
      rating: 0, reviewCount: 0, calendarDays: [], cleaningFee: 0, taxRate: 0.09, selectedStay: select, onBookNow: () => {}, onInquiry: () => {} }));
    lines(html);
    expect(html).toContain("$345");
    expect(html).not.toContain("(9%)");
  });

  it("direct confirmation uses recorded tax and accommodation subtotal after stay revision", () => {
    rpc.booking.nights = 4;
    rpc.booking.taxAmount = "70";
    rpc.booking.taxSnapshot = null;
    rpc.booking.addonsSnapshot = JSON.stringify([{ name: "Stay extension", price: 200 }]);
    rpc.booking.totalAmount = "695";
    const html = render(React.createElement(BookingConfirmation));
    expect(html).toContain("Accommodation subtotal");
    expect(html).toContain("$300.00");
    expect(html).toContain("Stay extension");
    expect(html).toContain("$70.00");
    expect(html).toContain("unallocated");
    expect(html).not.toContain("(6%)");
    expect(html).not.toContain("$600.00");
  });

  it("manual payment page renders an issued quote, not today's profile", () => {
    rpc.link.taxSnapshot = null;
    rpc.link.taxAmount = "27";
    const html = render(React.createElement(Route, { path: "/booking/pay/:token", component: ManualBookingPay }), "/booking/pay/synthetic");
    expect(html).toContain("$27.00");
    expect(html).toContain("recorded total; unallocated");
    expect(html).not.toContain("(6%)");
  });

  it("balance payment references original taxes without adding them to the balance", () => {
    Object.assign(rpc.link, { existingReservation: true, originalReservationTotal: 488.75, originalTaxSnapshot: JSON.stringify(snapshot),
      originalTaxAmount: "63.75", amountPaid: 388.75, balanceDue: 100, totalAmount: "100", taxAmount: "0", taxSnapshot: null });
    const html = render(React.createElement(Route, { path: "/booking/pay/:token", component: ManualBookingPay }), "/booking/pay/synthetic");
    lines(html);
    expect(html).toContain("reference only");
    expect(html).toContain("Balance due now");
    expect(html).toContain("$100.00");
    expect(html).not.toContain("$163.75");
    expect(html).not.toContain("recorded total; unallocated");
  });

  it("manual confirmation shows recorded components", () => {
    const html = render(React.createElement(ManualBookingConfirm));
    lines(html);
    expect(html).toContain("Accommodation subtotal");
    expect(html).toContain("$488.75");
  });

  it("balance confirmation references original taxes rather than the link's zero tax", () => {
    Object.assign(rpc.confirmation, { existingReservation: true, originalReservationTotal: 488.75,
      originalTaxSnapshot: JSON.stringify(snapshot), originalTaxAmount: "63.75", amountPaid: 488.75, balanceDue: 0,
      totalAmount: "100", taxAmount: "0", taxSnapshot: null });
    const html = render(React.createElement(ManualBookingConfirm));
    lines(html);
    expect(html).toContain("not added again");
    expect(html).toContain("Balance Payment Received");
    expect(html).not.toContain("recorded total; unallocated");
  });

  it("MyBookings displays recorded taxes, including legacy zero totals", () => {
    rpc.bookings.push({ ...rpc.booking, id: 2, taxSnapshot: null, taxAmount: "0" });
    const html = render(React.createElement(MyBookings));
    lines(html);
    expect(html).toContain("recorded total; unallocated");
    expect(html).toContain("$0.00");
  });

  it("owner booking page clearly scopes tax CSV to loaded filtered rows", () => {
    const html = render(React.createElement(AdminBookings), "/admin/bookings");
    expect(html).toContain("Download tax CSV — loaded filtered bookings (1)");
    expect(html).toContain("not a complete month");
    expect(html).toContain("not a tax-collected, remitted, or refund-adjusted");
  });

  it("owner form defaults to 15%, explains taxable fees and credits, and keeps custom controls", () => {
    const html = render(React.createElement(AdminManualBookings), "/admin/manual-bookings");
    expect(html).toContain('value="15"');
    expect(html).toContain("Custom Tax Amount");
    expect(html).toContain("positive custom lodging charges");
    expect(html).toContain("credits do not reduce taxable lodging automatically");
    expect(html).toContain("Unrelated/non-lodging items need an explicit custom tax override");
  });

});
