import { beforeEach, describe, expect, it, vi } from "vitest";
import { getTableName } from "drizzle-orm";

const { mockGetDb, mockGetPropertyCalendar, mockQuoteHostawayStay, providers } = vi.hoisted(() => ({
  mockGetDb: vi.fn(),
  mockGetPropertyCalendar: vi.fn(),
  mockQuoteHostawayStay: vi.fn(),
  providers: {
    checkout: vi.fn(), updateStay: vi.fn(), updateExtension: vi.fn(), quoteExtension: vi.fn(),
    createIntent: vi.fn(), recordPayment: vi.fn(), notify: vi.fn(),
  },
}));

vi.mock("./db", () => ({ getDb: mockGetDb }));
vi.mock("stripe", () => ({ default: vi.fn().mockImplementation(() => ({
  checkout: { sessions: { create: providers.checkout } },
  paymentIntents: { create: providers.createIntent },
})) }));
vi.mock("./_core/notification", () => ({ notifyOwner: providers.notify }));
vi.mock("./hostaway", () => ({
  PROPERTY_TO_HOSTAWAY_ID: { "the-briar": 329641, "alamo-house": 329644 },
  getPropertyCalendar: mockGetPropertyCalendar,
}));
vi.mock("./hostaway-booking", () => ({
  cancelHostawayReservation: vi.fn(),
  createHostawayReservation: vi.fn(),
  quoteHostawayStay: mockQuoteHostawayStay,
  quoteHostawayExtension: providers.quoteExtension,
  updateHostawayReservationForExtension: providers.updateExtension,
  recordHostawayStripePayment: providers.recordPayment,
  updateHostawayReservationForStayChange: providers.updateStay,
}));

import { confirmBookingChangeCheckoutSession, createBookingChange, quoteBookingChange } from "./booking-changes";
import { createAndCollectExtension } from "./booking-extensions";
import { calculateLodgingTax } from "../shared/lodgingTax";

const booking = {
  id: 19,
  propertyId: "the-briar",
  hostawayListingId: 329641,
  hostawayReservationId: "64756333",
  guestName: "Example Guest",
  guestEmail: "guest@example.com",
  guestPhone: "5551112222",
  guestCount: 2,
  checkIn: Date.parse("2026-11-01T00:00:00Z"),
  checkOut: Date.parse("2026-11-04T00:00:00Z"),
  totalAmount: "650.00",
  status: "confirmed",
};

function readDb(row = booking) {
  return {
    select: () => ({
      from: () => ({
        where: () => ({ limit: async () => [row] }),
      }),
    }),
  };
}

describe("reservation change quote", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetDb.mockResolvedValue(readDb());
    mockGetPropertyCalendar.mockResolvedValue([
      { date: "2026-11-04", isAvailable: true, status: "available", price: 200, minimumStay: 1 },
      { date: "2026-11-05", isAvailable: true, status: "available", price: 200, minimumStay: 1 },
      { date: "2026-11-06", isAvailable: true, status: "available", price: 200, minimumStay: 1 },
    ]);
    mockQuoteHostawayStay.mockResolvedValue({
      totalPrice: 725,
      components: [{ name: "baseRate", type: "accommodation", total: 550, isIncludedInTotalPrice: 1 }],
    });
  });

  it("uses live Hostaway pricing and applies the original payment as credit", async () => {
    const quote = await quoteBookingChange({
      bookingId: 19,
      propertyId: "alamo-house",
      newCheckIn: Date.parse("2026-11-04T00:00:00Z"),
      newCheckOut: Date.parse("2026-11-07T00:00:00Z"),
    });

    expect(mockQuoteHostawayStay).toHaveBeenCalledWith({
      hostawayListingId: 329644,
      checkIn: "2026-11-04",
      checkOut: "2026-11-07",
      guestCount: 2,
    });
    expect(quote).toMatchObject({
      newNights: 3,
      originalTotal: 650,
      revisedTotal: 725,
      creditApplied: 650,
      balanceDue: 75,
      refundAmount: 0,
    });
  });

  it("applies an owner price adjustment after preserving the live Hostaway quote", async () => {
    const quote = await quoteBookingChange({
      bookingId: 19,
      propertyId: "alamo-house",
      newCheckIn: Date.parse("2026-11-04T00:00:00Z"),
      newCheckOut: Date.parse("2026-11-07T00:00:00Z"),
      priceAdjustment: -50,
    });

    expect(quote).toMatchObject({
      hostawayQuotedTotal: 725,
      priceAdjustment: -50,
      revisedTotal: 675,
      creditApplied: 650,
      balanceDue: 25,
      refundAmount: 0,
    });
  });

  it("does not quote a destination stay when Hostaway says a required night is unavailable", async () => {
    mockGetPropertyCalendar.mockResolvedValue([
      { date: "2026-11-04", isAvailable: true, status: "available", price: 200, minimumStay: 1 },
      { date: "2026-11-05", isAvailable: false, status: "reserved", price: 200, minimumStay: 1 },
    ]);

    await expect(quoteBookingChange({
      bookingId: 19,
      propertyId: "alamo-house",
      newCheckIn: Date.parse("2026-11-04T00:00:00Z"),
      newCheckOut: Date.parse("2026-11-06T00:00:00Z"),
    })).rejects.toThrow("unavailable on 2026-11-05");
    expect(mockQuoteHostawayStay).not.toHaveBeenCalled();
  });
});

/** In-memory database only: records whether every ledger insert holds the canonical lock. */
function guardedDatabase(options: { approved?: boolean; cancelled?: boolean } = {}) {
  const current = { ...booking, nights: 3, bookingSource: "website", status: options.cancelled ? "cancelled" : "confirmed" };
  const rows: Record<string, any[]> = {
    bookings: [current],
    cancellation_completions: options.approved ? [{ id: 1, bookingId: current.id }] : [],
    booking_changes: [],
    booking_extensions: [],
  };
  const events: string[] = [];
  let transaction = false;
  let locked = false;
  const db: any = {
    select: () => ({ from: (table: any) => ({ where: () => ({ limit: () => {
      const name = getTableName(table);
      const read = () => rows[name].map(row => ({ ...row }));
      return Object.assign(Promise.resolve().then(read), { for: async () => {
        expect(transaction).toBe(true);
        expect(name).toBe("bookings");
        locked = true;
        events.push("lock");
        return read();
      } });
    } }) }) }),
    insert: (table: any) => ({ values: (values: any) => ({ $returningId: async () => {
      expect(transaction && locked).toBe(true);
      const name = getTableName(table);
      events.push(`insert:${name}`);
      rows[name].push({ id: 1, status: name === "booking_changes" ? "quoted" : "pending", ...values });
      return [{ id: 1 }];
    } }) }),
    update: (table: any) => ({ set: (values: any) => ({ where: async () => {
      Object.assign(rows[getTableName(table)][0], values);
    } }) }),
    transaction: async (work: any) => {
      transaction = true;
      try { return await work(db); }
      finally { transaction = false; locked = false; events.push("commit"); }
    },
  };
  return { db, current, rows, events };
}

const changeInput = {
  bookingId: 19, propertyId: "alamo-house", newCheckIn: Date.parse("2026-11-04T00:00:00Z"),
  newCheckOut: Date.parse("2026-11-07T00:00:00Z"), settlementChoice: "refund" as const, origin: "https://example.com",
};

describe("cancellation serialization for stay-change ledgers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetPropertyCalendar.mockResolvedValue([]);
    mockQuoteHostawayStay.mockResolvedValue({ totalPrice: 725, components: [] });
    providers.quoteExtension.mockResolvedValue({ extensionAmount: 100, extendedTotal: 750 });
    providers.checkout.mockResolvedValue({ id: "cs_synthetic", url: "https://example.com/synthetic-checkout" });
    providers.updateExtension.mockResolvedValue(undefined);
  });
  it("commits an open change under the canonical lock before issuing any payment link", async () => {
    const { db, rows, events } = guardedDatabase();
    mockGetDb.mockResolvedValue(db);
    providers.checkout.mockImplementationOnce(async () => {
      expect(events).toEqual(["lock", "insert:booking_changes", "commit"]);
      expect(rows.booking_changes[0].status).toBe("quoted");
      return { id: "cs_synthetic", url: "https://example.com/synthetic-checkout" };
    });
    expect(await createBookingChange(changeInput)).toMatchObject({ status: "payment_link_sent" });
  });
  it("commits an open extension under the canonical lock before PMS or card side effects", async () => {
    const { db, rows, events } = guardedDatabase();
    mockGetDb.mockResolvedValue(db);
    providers.updateExtension.mockImplementationOnce(async () => {
      expect(events).toEqual(["lock", "insert:booking_extensions", "commit"]);
      expect(rows.booking_extensions[0].status).toBe("pending");
    });
    expect(await createAndCollectExtension({ bookingId: 19, newCheckOut: changeInput.newCheckOut, origin: changeInput.origin }))
      .toMatchObject({ paymentStatus: "payment_link_sent" });
  });
  it("blocks versioned changes before a payment link if Hostaway omits tax detail", async () => {
    const { db, current, rows } = guardedDatabase();
    Object.assign(current, { taxSnapshot: JSON.stringify(calculateLodgingTax({ nightlySubtotal: 100 })), taxAmount: "15" });
    mockGetDb.mockResolvedValue(db);
    await expect(createBookingChange(changeInput)).rejects.toThrow("explicit tax detail");
    expect(rows.booking_changes).toEqual([]);
    expect(providers.checkout).not.toHaveBeenCalled();
    expect(providers.updateStay).not.toHaveBeenCalled();
  });
  it("blocks versioned extensions before PMS or card actions if either tax quote is missing", async () => {
    const { db, current, rows } = guardedDatabase();
    Object.assign(current, { taxSnapshot: JSON.stringify(calculateLodgingTax({ nightlySubtotal: 100 })), taxAmount: "15" });
    mockGetDb.mockResolvedValue(db);
    await expect(createAndCollectExtension({ bookingId: 19, newCheckOut: changeInput.newCheckOut, origin: changeInput.origin })).rejects.toThrow("explicit tax detail");
    expect(rows.booking_extensions).toEqual([]);
    expect(providers.updateExtension).not.toHaveBeenCalled();
    expect(providers.createIntent).not.toHaveBeenCalled();
    expect(providers.checkout).not.toHaveBeenCalled();
  });
  it("retains the original component evidence and applies only the verified extension tax delta", async () => {
    const { db, current, rows } = guardedDatabase();
    const original = JSON.stringify(calculateLodgingTax({ nightlySubtotal: 100 }));
    Object.assign(current, { taxSnapshot: original, taxAmount: "15", addonsSnapshot: null });
    mockGetDb.mockResolvedValue(db);
    providers.quoteExtension.mockResolvedValue({ extensionAmount: 100, extendedTotal: 750,
      currentComponents: [{ type: "tax", total: 9 }], extendedComponents: [{ type: "tax", total: 18 }] });
    await createAndCollectExtension({ bookingId: 19, newCheckOut: changeInput.newCheckOut, origin: changeInput.origin });
    expect(rows.booking_extensions[0].taxSnapshotBefore).toBe(original);
    expect(JSON.parse(rows.booking_extensions[0].taxSnapshotAfter)).toMatchObject({ source: "provider", total: 24 });
    expect(rows.bookings[0].taxAmount).toBe("24");
    expect(rows.bookings[0].totalAmount).toBe("750");
    expect(JSON.parse(rows.bookings[0].addonsSnapshot)[0]).toMatchObject({ price: 100 - (24 - 15) });
    expect(providers.checkout.mock.calls[0][0].line_items).toHaveLength(1);
  });
  it.each(["change", "extension"])("blocks a %s if cancellation approval wins the lock after quoting", async kind => {
    const { db, rows, events } = guardedDatabase({ approved: true });
    mockGetDb.mockResolvedValue(db);
    await expect(kind === "change" ? createBookingChange(changeInput) : createAndCollectExtension({
      bookingId: 19, newCheckOut: changeInput.newCheckOut, origin: changeInput.origin,
    })).rejects.toThrow("cancellation has been approved");
    expect(events).toEqual(["lock", "commit"]);
    expect(rows.booking_changes).toEqual([]);
    expect(rows.booking_extensions).toEqual([]);
    expect(providers.checkout).not.toHaveBeenCalled();
    expect(providers.updateExtension).not.toHaveBeenCalled();
    expect(providers.createIntent).not.toHaveBeenCalled();
  });
  it("rechecks active state when cancellation completes while the live change quote is in flight", async () => {
    const { db, current, rows } = guardedDatabase();
    mockGetDb.mockResolvedValue(db);
    mockQuoteHostawayStay.mockImplementationOnce(async () => {
      current.status = "cancelled";
      return { totalPrice: 725, components: [] };
    });
    await expect(createBookingChange(changeInput)).rejects.toThrow("Only confirmed bookings");
    expect(rows.booking_changes).toEqual([]);
    expect(providers.checkout).not.toHaveBeenCalled();
  });
  it("refuses late paid change finalization against a canceled or cancellation-approved stay", async () => {
    const { db, rows, current } = guardedDatabase({ approved: true });
    mockGetDb.mockResolvedValue(db);
    rows.booking_changes.push({ id: 1, bookingId: 19, status: "payment_link_sent" });
    const paid = { id: "cs_synthetic", payment_status: "paid", payment_intent: "pi_synthetic", metadata: { changeId: "1" } } as any;
    await expect(confirmBookingChangeCheckoutSession(paid)).rejects.toThrow("cancellation has been approved");
    current.status = "cancelled";
    await expect(confirmBookingChangeCheckoutSession(paid)).rejects.toThrow("no longer available");
    expect(providers.updateStay).not.toHaveBeenCalled();
    expect(providers.recordPayment).not.toHaveBeenCalled();
  });
});
