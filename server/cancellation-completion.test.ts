import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getTableName } from "drizzle-orm";
import {
  FUTURE_DIRECT_CANCELLATION_POLICY_ID,
  FUTURE_DIRECT_CANCELLATION_POLICY_TEXT,
} from "../shared/cancellationPolicy";

const mocks = vi.hoisted(() => ({
  getDb: vi.fn(),
  verifyRefund: vi.fn(),
  readReservation: vi.fn(),
  readCharges: vi.fn(),
  cancelReservation: vi.fn(),
  emailConfig: vi.fn(),
  sendEmail: vi.fn(),
  stripe: {
    checkout: { sessions: { retrieve: vi.fn(), expire: vi.fn() } },
    paymentIntents: { retrieve: vi.fn(), cancel: vi.fn() },
    refunds: { list: vi.fn(), create: vi.fn() },
  },
}));
vi.mock("drizzle-orm", async importOriginal => ({
  ...(await importOriginal<typeof import("drizzle-orm")>()),
  // Retain the actual schema/table API; only predicates are tagged for evaluation against synthetic rows.
  eq: (column: any, value: unknown) => ({ kind: "eq", column, value }),
  and: (...items: unknown[]) => ({ kind: "and", items }),
  or: (...items: unknown[]) => ({ kind: "or", items }),
  inArray: (column: any, values: unknown[]) => ({ kind: "in", column, values }),
}));
vi.mock("./db", () => ({ getDb: mocks.getDb }));
vi.mock("./_core/env", () => ({
  ENV: { cookieSecret: "synthetic-cancellation-test-secret" },
}));
vi.mock("stripe", () => ({
  default: vi.fn(function () {
    return mocks.stripe;
  }),
}));
vi.mock("./cancellation-finance", async importOriginal => ({
  ...(await importOriginal<typeof import("./cancellation-finance")>()),
  verifyCancellationRefund: mocks.verifyRefund,
}));
vi.mock("./cancellation-provider", async importOriginal => ({
  ...(await importOriginal<typeof import("./cancellation-provider")>()),
  readCancellationReservation: mocks.readReservation,
  readCancellationCharges: mocks.readCharges,
  cancelRequestedReservation: mocks.cancelReservation,
}));
vi.mock("./hostaway-auth", () => ({
  getAccessToken: vi.fn(() => {
    throw new Error("Live Hostaway auth prohibited");
  }),
}));
vi.mock("./cancellation-email", async importOriginal => ({
  ...(await importOriginal<typeof import("./cancellation-email")>()),
  getCancellationEmailConfig: mocks.emailConfig,
  sendCancellationEmail: mocks.sendEmail,
}));
import {
  approveCancellation,
  previewCancellation,
  recordExternalCancellationRefund,
  resumeCancellation,
} from "./cancellation-completion";

const NOW = Date.UTC(2026, 11, 2, 18);
const ARRIVAL = Date.UTC(2027, 0, 2);
type Row = Record<string, any>;
const clone = <T>(value: T): T => structuredClone(value);
const defaultOperation = (): Row => ({
  id: 73,
  state: "in_progress",
  reservation: "pending",
  refund: "pending",
  refundId: null,
  collections: "pending",
  deposit: "pending",
  guestEmail: "pending",
  ownerEmail: "pending",
  guestMessageId: null,
  ownerMessageId: null,
  leaseUntil: null,
  leaseToken: null,
  error: null,
});

/** No connection strings or drivers. Predicates, transaction row reads, and conditional writes are evaluated locally. */
function memoryDb() {
  const tables: Record<string, Row[]> = {
    properties: [
      {
        id: 1,
        slug: "the-briar",
        name: "The Briar House",
        hostawayListingId: 987,
      },
    ],
    bookings: [
      {
        id: 42,
        propertyId: "the-briar",
        bookingSource: "website",
        status: "confirmed",
        guestName: "Original Guest",
        guestEmail: " ORIGINAL@Example.com ",
        hostawayReservationId: "HA-42",
        hostawayListingId: 987,
        checkIn: ARRIVAL,
        checkOut: ARRIVAL + 3 * 86400000,
        updatedAt: new Date(NOW - 60000),
        subtotal: "1000.00",
        discountCodeAmount: "200.00",
        totalAmount: "1030.00",
        paidAmount: "1030.00",
        stripeCheckoutSessionId: "cs_original",
        stripePaymentIntentId: "pi_original",
        depositHoldIntentId: null,
      },
    ],
    cancellation_requests: [
      {
        id: 9,
        status: "pending",
        bookingEmail: "original@example.com",
        requestedAt: NOW,
        activeRequestKey: "original-active-key",
        reason: "Plans changed",
        phone: "unverified-contact",
      },
    ],
    cancellation_completions: [],
    booking_cancellation_policies: [
      {
        id: 1,
        bookingId: 42,
        policyId: FUTURE_DIRECT_CANCELLATION_POLICY_ID,
        policyText: FUTURE_DIRECT_CANCELLATION_POLICY_TEXT,
        acceptedAt: NOW - 86400000,
      },
    ],
    manual_booking_links: [],
    booking_changes: [],
    booking_extensions: [],
    site_settings: [],
  };
  const writes: Array<{ table: string; values: Row }> = [];
  const locks: string[] = [];
  const matches = (row: Row, predicate: any): boolean => {
    if (!predicate) return true;
    if (predicate.kind === "eq")
      return row[predicate.column.name] === predicate.value;
    if (predicate.kind === "in")
      return predicate.values.includes(row[predicate.column.name]);
    if (predicate.kind === "and")
      return predicate.items.filter(Boolean).every((p: any) => matches(row, p));
    if (predicate.kind === "or")
      return predicate.items.filter(Boolean).some((p: any) => matches(row, p));
    throw new Error(
      "Unmodeled SQL predicate: extend the fake rather than bypassing query filtering"
    );
  };
  const rowsFor = (table: any) => {
    const name = getTableName(table);
    if (!tables[name]) throw new Error(`Unmodeled table ${name}`);
    return { name, rows: tables[name] };
  };
  let transactionTail: Promise<unknown> = Promise.resolve();
  const db: any = {
    select: vi.fn((projection?: Row) => ({
      from: (table: any) => {
        const { name, rows } = rowsFor(table);
        let predicate: any;
        let limit = Infinity;
        const execute = () =>
          rows
            .filter(row => matches(row, predicate))
            .slice(0, limit)
            .map(row =>
              clone(
                projection
                  ? Object.fromEntries(
                      Object.entries(projection).map(
                        ([key, col]: [string, any]) => [key, row[col.name]]
                      )
                    )
                  : row
              )
            );
        const chain: any = {
          where: (value: any) => {
            predicate = value;
            return chain;
          },
          limit: (value: number) => {
            limit = value;
            return chain;
          },
          orderBy: () => chain,
          for: (mode: string) => {
            expect(mode).toBe("update");
            locks.push(name);
            return chain;
          },
          then: (resolve: any, reject: any) =>
            Promise.resolve().then(execute).then(resolve, reject),
        };
        return chain;
      },
    })),
    update: vi.fn((table: any) => ({
      set: (values: Row) => ({
        where: async (predicate: any) => {
          const { name, rows } = rowsFor(table);
          const matched = rows.filter(row => matches(row, predicate));
          for (const row of matched) {
            Object.assign(row, clone(values));
            writes.push({ table: name, values: clone(values) });
          }
          return [{ affectedRows: matched.length }];
        },
      }),
    })),
    insert: vi.fn((table: any) => ({
      values: (values: Row) => {
        const execute = () => {
          const { name, rows } = rowsFor(table);
          if (
            name === "cancellation_completions" &&
            rows.some(
              row =>
                row.requestId === values.requestId ||
                row.bookingId === values.bookingId
            )
          )
            return;
          if (name === "site_settings") {
            const existing = rows.find(row => row.key === values.key);
            if (existing) {
              Object.assign(existing, values);
              return;
            }
          }
          rows.push(
            clone(
              name === "cancellation_completions"
                ? { ...defaultOperation(), ...values }
                : values
            )
          );
          writes.push({ table: name, values: clone(values) });
        };
        return {
          onDuplicateKeyUpdate: async () => execute(),
          then: (resolve: any, reject: any) =>
            Promise.resolve().then(execute).then(resolve, reject),
        };
      },
    })),
    transaction: vi.fn((fn: (tx: any) => Promise<unknown>) => {
      // Serialize row-lock transactions, including overlapping resume calls.
      const run = transactionTail.then(async () => {
        const snapshot = clone(tables);
        try {
          return await fn(db);
        } catch (error) {
          for (const key of Object.keys(tables)) tables[key] = snapshot[key];
          throw error;
        }
      });
      transactionTail = run.catch(() => undefined);
      return run;
    }),
  };
  return {
    db,
    tables,
    writes,
    locks,
    booking: tables.bookings[0],
    request: tables.cancellation_requests[0],
  };
}
let mem: ReturnType<typeof memoryDb>;
let reservation: Row;
const approval = (
  quote: Awaited<ReturnType<typeof previewCancellation>>,
  overrides: Row = {}
) => ({
  requestId: 9,
  bookingId: 42,
  token: quote.token,
  expiresAt: quote.expiresAt,
  contactVerified: true as const,
  partialCompletionApproved: false,
  notes: "Verified original booking contact",
  ...overrides,
});
async function seedOperation(overrides: Row = {}, quoteOverrides: Row = {}) {
  const quote = {
    ...(await previewCancellation({ requestId: 9, bookingId: 42 })),
    ...quoteOverrides,
  };
  const row = {
    ...defaultOperation(),
    requestId: 9,
    bookingId: 42,
    hostawayReservationId: "HA-42",
    quoteJson: JSON.stringify(quote),
    approvedBy: "owner-test",
    approvedAt: NOW,
    notes: "Approved",
    partialCompletionApproved: 1,
    ...overrides,
  };
  mem.tables.cancellation_completions.push(row);
  return row;
}
const expectNoSideEffects = () => {
  expect(mocks.cancelReservation).not.toHaveBeenCalled();
  expect(mocks.stripe.refunds.create).not.toHaveBeenCalled();
  expect(mocks.stripe.checkout.sessions.expire).not.toHaveBeenCalled();
  expect(mocks.stripe.paymentIntents.cancel).not.toHaveBeenCalled();
  expect(mocks.sendEmail).not.toHaveBeenCalled();
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(Date, "now").mockReturnValue(NOW);
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error(
        "Live network prohibited in cancellation completion tests"
      );
    })
  );
  mem = memoryDb();
  mocks.getDb.mockResolvedValue(mem.db);
  reservation = {
    id: "HA-42",
    listingMapId: 987,
    arrivalDate: "2027-01-02",
    departureDate: "2027-01-05",
    guestEmail: "original@example.com",
    channelName: "Direct",
    status: "confirmed",
  };
  mocks.readReservation.mockImplementation(async () => clone(reservation));
  mocks.cancelReservation.mockImplementation(async () => {
    reservation.status = "cancelled";
    return clone(reservation);
  });
  mocks.readCharges.mockResolvedValue([]);
  mocks.verifyRefund.mockResolvedValue({
    refundCents: 80000,
    nightlyCents: 80000,
    paidCents: 103000,
    paymentIntentId: "pi_original",
  });
  mocks.stripe.checkout.sessions.retrieve.mockResolvedValue({
    id: "cs_original",
    status: "complete",
    payment_status: "paid",
  });
  mocks.stripe.refunds.list.mockResolvedValue({ data: [], has_more: false });
  mocks.stripe.refunds.create.mockResolvedValue({
    id: "re_original",
    amount: 80000,
    currency: "usd",
    status: "succeeded",
    metadata: { cancellationOperationId: "73" },
  });
  mocks.emailConfig.mockReturnValue({
    configured: true,
    from: "stay@example.com",
    owner: "owner@example.com",
  });
  mocks.sendEmail.mockImplementation(async ({ messageKey }: Row) => ({
    messageId: `<${messageKey}@example.com>`,
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("cancellation preview and explicit approval", () => {
  it("previews without external mutations and approves the signed original-net-nightly refund exactly once", async () => {
    const quote = await previewCancellation({ requestId: 9, bookingId: 42 });
    expect(quote.finance).toMatchObject({
      automatic: true,
      refundCents: 80000,
      nightlyCents: 80000,
      paidCents: 103000,
    });
    expectNoSideEffects();
    const first = await approveCancellation(approval(quote), "owner-test");
    expect(first).toMatchObject({
      state: "completed",
      reservation: "verified",
      refund: "verified",
      refundCents: 80000,
      refundId: "re_original",
      guestEmail: "accepted",
      ownerEmail: "accepted",
    });
    expect(mocks.stripe.refunds.create).toHaveBeenCalledWith(
      expect.objectContaining({
        payment_intent: "pi_original",
        amount: 80000,
        metadata: { cancellationOperationId: "73", bookingId: "42" },
      }),
      { idempotencyKey: "rcs-cancellation-73-refund-v1" }
    );
    expect(mocks.sendEmail.mock.calls.map(([input]) => input.to)).toEqual([
      "original@example.com",
      "owner@example.com",
    ]);
    expect(mocks.sendEmail.mock.calls[0][0].text).toContain("$800.00");
    expect(mocks.sendEmail.mock.calls[0][0].subject).toContain(
      "The Briar House"
    );
    expect(mocks.sendEmail.mock.calls[0][0].text).toContain("December 2, 2026");
    expect(mocks.sendEmail.mock.calls[0][0].text).toContain("100%");
    expect(quote.requestedAt).toBe(NOW);
    expect(quote.booking.propertyName).toBe("The Briar House");
    expect(mem.booking.status).toBe("cancelled");
    expect(mem.request).toMatchObject({
      status: "resolved",
      activeRequestKey: null,
    });
    expect(mem.tables.site_settings).toContainEqual({
      key: "hostaway-reservation-cancelled:HA-42",
      value: "cancelled",
    });
    expect(await approveCancellation(approval(quote), "owner-test")).toEqual(
      first
    );
    expect(mocks.cancelReservation).toHaveBeenCalledTimes(1);
    expect(mocks.stripe.refunds.create).toHaveBeenCalledTimes(1);
    expect(mocks.sendEmail).toHaveBeenCalledTimes(2);
    expect(mem.locks).toContain("cancellation_completions");
  });
  it.each([13, 7])(
    "sends the saved 50%% nightly refund for a request %i days before arrival",
    async days => {
      mem.request.requestedAt = ARRIVAL - days * 86400000 + 18 * 3600000;
      mocks.verifyRefund.mockResolvedValue({
        refundCents: 40000,
        nightlyCents: 80000,
        paidCents: 103000,
        paymentIntentId: "pi_original",
      });
      mocks.stripe.refunds.create.mockResolvedValue({
        id: "re_half",
        amount: 40000,
        currency: "usd",
        status: "succeeded",
      });
      const quote = await previewCancellation({ requestId: 9, bookingId: 42 });
      expect(quote.policy.refundPercent).toBe(50);
      await approveCancellation(approval(quote), "owner-test");
      const message = mocks.sendEmail.mock.calls[0][0];
      expect(message.text).toContain(`${days} days before check-in`);
      expect(message.text).toContain(
        "50% refund of your nightly accommodation charges, after any discounts, totaling $400.00"
      );
      expect(message.text).not.toContain(
        "100% refund of your nightly accommodation charges"
      );
    }
  );
  it("never substitutes another Hostaway property's display name for the booking", async () => {
    mem.tables.properties[0].hostawayListingId = 12345;
    const quote = await previewCancellation({ requestId: 9, bookingId: 42 });
    expect(quote.booking.propertyName).toBe("the-briar");
    expectNoSideEffects();
  });
  it.each(["manual link", "moved stay", "extension", "owner collection"])(
    "requires documented finance for %s rather than applying automatic receipt allocation",
    async kind => {
      if (kind === "manual link")
        mem.tables.manual_booking_links.push({
          id: 1,
          bookingId: 42,
          status: "paid",
        });
      if (kind === "moved stay")
        mem.tables.booking_changes.push({
          id: 1,
          bookingId: 42,
          status: "completed",
        });
      if (kind === "extension")
        mem.tables.booking_extensions.push({
          id: 1,
          bookingId: 42,
          status: "completed",
        });
      if (kind === "owner collection") mem.booking.bookingSource = "owner";
      const quote = await previewCancellation({ requestId: 9, bookingId: 42 });
      expect(quote.finance.automatic).toBe(false);
      expect(quote.blockers.join(" ")).toMatch(/manual finance|owner.review/i);
      expect(mocks.verifyRefund).not.toHaveBeenCalled();
      await expect(
        approveCancellation(approval(quote), "owner-test")
      ).rejects.toThrow();
      expectNoSideEffects();
    }
  );
  it("never applies current policy to an older booking with no accepted snapshot", async () => {
    mem.tables.booking_cancellation_policies.length = 0;
    const quote = await previewCancellation({ requestId: 9, bookingId: 42 });
    expect(quote.policy.refundPercent).toBeNull();
    expect(quote.finance).toMatchObject({
      automatic: false,
      refundCents: null,
    });
    expect(mocks.verifyRefund).not.toHaveBeenCalled();
    expectNoSideEffects();
  });
  it("blocks approval before any mutation when automatic email is not configured", async () => {
    mocks.emailConfig.mockReturnValue({
      configured: false,
      from: null,
      owner: null,
    });
    const quote = await previewCancellation({ requestId: 9, bookingId: 42 });
    expect(quote.blockers.join(" ")).toMatch(/email sender/i);
    await expect(
      approveCancellation(approval(quote), "owner-test")
    ).rejects.toThrow(/email sender/i);
    expect(mem.tables.cancellation_completions).toHaveLength(0);
    expectNoSideEffects();
  });
  it("retains a calculated refund after receipt verification fails, but requires explicit follow-up consent before any effects", async () => {
    mocks.verifyRefund.mockRejectedValue(
      new Error(
        "The original paid Stripe receipt does not reconcile with this booking."
      )
    );
    const quote = await previewCancellation({ requestId: 9, bookingId: 42 });
    expect(quote.finance).toMatchObject({
      automatic: false,
      refundCents: 80000,
      nightlyCents: 80000,
      calculationSource: "booking",
    });
    expect(quote.finance.explanation).toMatch(
      /could not be independently verified/
    );
    await expect(
      approveCancellation(approval(quote), "owner-test")
    ).rejects.toThrow();
    expectNoSideEffects();
  });
  it("prefills the owner-authorized website policy for a legacy booking without creating historical acceptance", async () => {
    mem.tables.booking_cancellation_policies.length = 0;
    const quote = await previewCancellation({
      requestId: 9,
      bookingId: 42,
      useWebsitePolicy: true,
    });
    expect(quote.policy).toMatchObject({
      source: "owner_website",
      text: FUTURE_DIRECT_CANCELLATION_POLICY_TEXT,
      refundPercent: 100,
    });
    expect(quote.policy.evidence).toContain(
      "not evidence of historical guest acceptance"
    );
    expect(quote.finance.refundCents).toBe(80000);
    expect(quote.blockers).toEqual([]);
    expect(mem.tables.booking_cancellation_policies).toHaveLength(0);
    expectNoSideEffects();
    await approveCancellation(
      approval(quote, { useWebsitePolicy: true, notes: "" }),
      "owner-test"
    );
    expect(mem.tables.booking_cancellation_policies).toHaveLength(0);
    expect(mem.tables.cancellation_completions[0].notes).toContain(
      "Policy basis: owner_website"
    );
    expect(mocks.sendEmail.mock.calls[0][0].text).toContain(
      "Owner-approved website policy applied to this cancellation"
    );
    expect(mocks.sendEmail.mock.calls[0][0].text).not.toContain(
      "Booked policy used for this cancellation review:"
    );
  });
  it("autofills a saved owner-assigned policy without fabricating guest acceptance", async () => {
    mem.tables.booking_cancellation_policies[0].acceptedAt = null;
    mem.tables.booking_cancellation_policies[0].recordedAt = NOW - 60000;
    const quote = await previewCancellation({
      requestId: 9,
      bookingId: 42,
      useWebsitePolicy: true,
    });
    expect(quote.policy).toMatchObject({
      source: "booking_snapshot",
      refundPercent: 100,
    });
    expect(quote.policy.evidence).toContain("guest acceptance is not recorded");
    expect(quote.finance.automatic).toBe(true);
    expect(mem.tables.booking_cancellation_policies[0].acceptedAt).toBeNull();
    expectNoSideEffects();
  });
  it("accepts a dollar-only owner override with the resolved policy and never automatically sends that refund", async () => {
    const quote = await previewCancellation({
      requestId: 9,
      bookingId: 42,
      refundOverrideCents: 25000,
    });
    expect(quote.policy.text).toBe(FUTURE_DIRECT_CANCELLATION_POLICY_TEXT);
    expect(quote.policy.refundPercent).toBeNull();
    expect(quote.finance).toMatchObject({
      automatic: false,
      refundCents: 25000,
      suggestedRefundCents: 80000,
      calculationSource: "manual",
    });
    expect(quote.blockers).toEqual([]);
    const completed = await approveCancellation(
      approval(quote, {
        refundOverrideCents: 25000,
        partialCompletionApproved: true,
        notes: "",
      }),
      "owner-test"
    );
    expect(completed.refund).toBe("follow_up");
    expect(mocks.stripe.refunds.create).not.toHaveBeenCalled();
    expect(mocks.sendEmail.mock.calls[0][0].text).toContain(
      "No successful refund is confirmed"
    );
  });
  it("does not replace different preserved terms with the website fallback", async () => {
    mem.tables.booking_cancellation_policies[0].policyId = "historical-custom";
    mem.tables.booking_cancellation_policies[0].policyText =
      "Original custom historical cancellation agreement.";
    const quote = await previewCancellation({
      requestId: 9,
      bookingId: 42,
      useWebsitePolicy: true,
      refundOverrideCents: 20000,
    });
    expect(quote.policy).toMatchObject({
      source: "booking_snapshot",
      text: "Original custom historical cancellation agreement.",
      refundPercent: null,
    });
    expect(quote.finance).toMatchObject({
      automatic: false,
      refundCents: 20000,
    });
    expect(mocks.verifyRefund).not.toHaveBeenCalled();
    expectNoSideEffects();
  });
  it("discovers a saved manual-link policy without attaching or altering it", async () => {
    mem.tables.manual_booking_links.push({
      id: 5,
      bookingId: 42,
      status: "paid",
    });
    mem.tables.booking_cancellation_policies[0].bookingId = null;
    mem.tables.booking_cancellation_policies[0].manualLinkId = 5;
    const quote = await previewCancellation({
      requestId: 9,
      bookingId: 42,
      useWebsitePolicy: true,
      refundOverrideCents: 20000,
    });
    expect(quote.policy.source).toBe("booking_snapshot");
    expect(quote.policy.text).toBe(FUTURE_DIRECT_CANCELLATION_POLICY_TEXT);
    expect(mem.tables.booking_cancellation_policies[0].bookingId).toBeNull();
    expectNoSideEffects();
  });
  it("binds the fallback choice and dollar override to the signed approval preview", async () => {
    mem.tables.booking_cancellation_policies.length = 0;
    const quote = await previewCancellation({
      requestId: 9,
      bookingId: 42,
      useWebsitePolicy: true,
      refundOverrideCents: 25000,
    });
    await expect(
      approveCancellation(
        approval(quote, {
          useWebsitePolicy: true,
          refundOverrideCents: 26000,
          partialCompletionApproved: true,
        }),
        "owner-test"
      )
    ).rejects.toThrow(/changed|refresh/i);
    expectNoSideEffects();
  });
  it.each(["guestEmail", "arrivalDate", "listingMapId", "id"])(
    "blocks original Hostaway %s mismatch before side effects",
    async field => {
      reservation[field] = field === "listingMapId" ? 999 : "different";
      await expect(
        previewCancellation({ requestId: 9, bookingId: 42 })
      ).rejects.toThrow(/does not match/i);
      expectNoSideEffects();
    }
  );
  it("rejects stale approval if the receipt result changed after preview", async () => {
    const quote = await previewCancellation({ requestId: 9, bookingId: 42 });
    mocks.verifyRefund.mockResolvedValue({
      refundCents: 79000,
      nightlyCents: 79000,
      paidCents: 103000,
      paymentIntentId: "pi_original",
    });
    await expect(
      approveCancellation(approval(quote), "owner-test")
    ).rejects.toThrow(/changed|refresh/i);
    expectNoSideEffects();
  });
  it("requires explicit partial approval for scheduled future collections", async () => {
    mocks.readCharges.mockResolvedValue([
      {
        id: "future",
        reservationId: "HA-42",
        type: "charge",
        status: "scheduled",
      },
    ]);
    const quote = await previewCancellation({ requestId: 9, bookingId: 42 });
    expect(quote.collections.requiresFollowUp).toBe(true);
    await expect(
      approveCancellation(approval(quote), "owner-test")
    ).rejects.toThrow(/follow.up/i);
    expectNoSideEffects();
    const result = await approveCancellation(
      approval(quote, { partialCompletionApproved: true }),
      "owner-test"
    );
    expect(result).toMatchObject({
      state: "follow_up",
      collections: "follow_up",
      refund: "verified",
    });
    expect(mem.request.status).toBe("reviewed");
    expect(mem.request.activeRequestKey).not.toBeNull();
    expect(mocks.sendEmail.mock.calls[0][0].text).toMatch(
      /collection cleanup requires follow.up; it is not confirmed complete/i
    );
  });
  it("handles an explicit booked-policy no-refund outcome without claiming the booking was fully paid", async () => {
    mem.request.requestedAt = ARRIVAL - 2 * 86400000;
    mem.booking.paidAmount = "0.00";
    mem.booking.stripePaymentIntentId = null;
    const quote = await previewCancellation({ requestId: 9, bookingId: 42 });
    expect(quote.finance).toMatchObject({
      automatic: true,
      refundCents: 0,
      paidCents: null,
    });
    expect(mocks.verifyRefund).not.toHaveBeenCalled();
    const result = await approveCancellation(approval(quote), "owner-test");
    expect(result).toMatchObject({
      state: "completed",
      refund: "not_required",
      refundCents: 0,
    });
    expect(mocks.stripe.refunds.create).not.toHaveBeenCalled();
    expect(mocks.sendEmail.mock.calls[0][0].text).toMatch(
      /no rental refund is due/i
    );
  });
});

describe("durable cancellation resume and truthful step states", () => {
  it("does not claim guest agreement when a saved assigned policy has no recorded acceptance", async () => {
    mem.tables.booking_cancellation_policies[0].acceptedAt = null;
    mem.tables.booking_cancellation_policies[0].recordedAt = NOW - 60000;
    mem.request.requestedAt = ARRIVAL - 2 * 86400000;
    const quote = await previewCancellation({
      requestId: 9,
      bookingId: 42,
      useWebsitePolicy: true,
    });
    await approveCancellation(
      approval(quote, { useWebsitePolicy: true, notes: "" }),
      "owner-test"
    );
    for (const [message] of mocks.sendEmail.mock.calls) {
      expect(message.text).toContain("no rental refund is due");
      expect(message.text).not.toContain(
        "policy agreed to when your reservation was booked"
      );
    }
    expect(mem.tables.booking_cancellation_policies[0].acceptedAt).toBeNull();
  });
  it("fills email fields from the approved snapshot, not later edits or the send date", async () => {
    await seedOperation();
    mem.tables.properties[0].name = "Renamed After Approval";
    mem.request.requestedAt = ARRIVAL - 2 * 86400000;
    vi.mocked(Date.now).mockReturnValue(NOW + 3 * 86400000);
    await resumeCancellation(9);
    const message = mocks.sendEmail.mock.calls[0][0];
    expect(message.subject).toContain("The Briar House");
    expect(message.subject).not.toContain("Renamed After Approval");
    expect(message.text).toContain("December 2, 2026");
    expect(message.text).toContain(
      "100% refund of your nightly accommodation charges"
    );
  });
  it("recovers request-date context from the fingerprint of a legacy saved operation", async () => {
    const row = await seedOperation();
    const saved = JSON.parse(row.quoteJson);
    delete saved.requestedAt;
    delete saved.booking.propertyName;
    row.quoteJson = JSON.stringify(saved);
    await resumeCancellation(9);
    const message = mocks.sendEmail.mock.calls[0][0];
    expect(message.text).toContain("December 2, 2026");
    expect(message.text).toContain("the-briar");
    expect(message.text).toContain(
      "100% refund of your nightly accommodation charges"
    );
    expect(message.text).not.toMatch(
      /undefined|\[Property Name\]|\[Request Date\]/
    );
  });
  it("reuses the operation-owned provider refund on retry instead of creating another payment", async () => {
    await seedOperation();
    mocks.stripe.refunds.list.mockResolvedValue({
      has_more: false,
      data: [
        {
          id: "re_recovered",
          amount: 80000,
          currency: "usd",
          status: "succeeded",
          metadata: { cancellationOperationId: "73" },
        },
      ],
    });
    expect(await resumeCancellation(9)).toMatchObject({
      state: "completed",
      refund: "verified",
      refundId: "re_recovered",
    });
    expect(mocks.stripe.refunds.create).not.toHaveBeenCalled();
  });
  it("recovers a refund timeout by listing its operation metadata on a later resume", async () => {
    await seedOperation();
    mocks.stripe.refunds.create.mockRejectedValueOnce(
      new Error("timeout after Stripe accepted refund")
    );
    const first = await resumeCancellation(9);
    expect(first.state).toBe("follow_up");
    expect(first.refund).not.toBe("verified");
    mocks.stripe.refunds.list.mockResolvedValue({
      has_more: false,
      data: [
        {
          id: "re_recovered",
          amount: 80000,
          currency: "usd",
          status: "succeeded",
          metadata: { cancellationOperationId: "73" },
        },
      ],
    });
    expect(await resumeCancellation(9)).toMatchObject({
      state: "completed",
      refundId: "re_recovered",
    });
    expect(mocks.stripe.refunds.create).toHaveBeenCalledTimes(1);
    expect(mocks.cancelReservation).toHaveBeenCalledTimes(1);
  });
  it("never treats a provider-pending refund as succeeded or resolves the request", async () => {
    await seedOperation();
    mocks.stripe.refunds.create.mockResolvedValue({
      id: "re_pending",
      amount: 80000,
      currency: "usd",
      status: "pending",
    });
    const result = await resumeCancellation(9);
    expect(result).toMatchObject({
      state: "follow_up",
      refund: "pending",
      refundId: "re_pending",
    });
    expect(mem.request.status).toBe("reviewed");
    expect(mocks.sendEmail.mock.calls[0][0].text).toMatch(
      /pending, not confirmed as sent/i
    );
    expect(mocks.sendEmail.mock.calls[0][0].text).not.toMatch(
      /refund .* has been confirmed/i
    );
  });
  it("refuses a different refund that appeared after approval", async () => {
    await seedOperation();
    mocks.stripe.refunds.list.mockResolvedValue({
      has_more: false,
      data: [{ id: "re_unrelated", amount: 5000, metadata: {} }],
    });
    const result = await resumeCancellation(9);
    expect(result.state).toBe("follow_up");
    expect(result.refund).not.toBe("verified");
    expect(mocks.stripe.refunds.create).not.toHaveBeenCalled();
  });
  it("holds a committed lease across remote work and rejects a concurrent duplicate resume", async () => {
    await seedOperation();
    let release!: (value: Row) => void;
    mocks.readReservation.mockReturnValueOnce(
      new Promise(resolve => {
        release = resolve;
      })
    );
    const running = resumeCancellation(9);
    await vi.waitFor(() =>
      expect(mocks.readReservation).toHaveBeenCalledTimes(2)
    ); // preview plus the paused resume read
    await expect(resumeCancellation(9)).rejects.toThrow(/already running/i);
    release(clone(reservation));
    expect((await running).state).toBe("completed");
    expect(mocks.cancelReservation).toHaveBeenCalledTimes(1);
    expect(mocks.stripe.refunds.create).toHaveBeenCalledTimes(1);
    expect(mem.tables.cancellation_completions[0]).toMatchObject({
      leaseUntil: null,
      leaseToken: null,
    });
  });
  it("blocks a previously persisted unexpired lease before provider work", async () => {
    await seedOperation({
      leaseToken: "other-worker",
      leaseUntil: NOW + 60000,
    });
    mocks.readReservation.mockClear();
    await expect(resumeCancellation(9)).rejects.toThrow(/already running/i);
    expect(mocks.readReservation).not.toHaveBeenCalled();
    expectNoSideEffects();
  });
  it("fences a worker whose durable ownership changed before a provider mutation", async () => {
    await seedOperation();
    mocks.readReservation.mockImplementation(async () => {
      mem.tables.cancellation_completions[0].leaseToken = "replacement-worker";
      return clone(reservation);
    });
    await expect(resumeCancellation(9)).rejects.toThrow(
      /worker ownership changed/i
    );
    expectNoSideEffects();
  });
  it("does not reuse old verified collection state after the current required check fails", async () => {
    await seedOperation({
      reservation: "verified",
      refund: "verified",
      collections: "verified",
      deposit: "not_required",
      guestEmail: "failed",
      ownerEmail: "accepted",
    });
    reservation.status = "cancelled";
    mocks.readCharges.mockRejectedValue(
      new Error("Current collection state unavailable")
    );
    const outcome = await resumeCancellation(9);
    expect(outcome).toMatchObject({
      state: "follow_up",
      collections: "pending",
      guestEmail: "accepted",
    });
    expect(mem.request.status).toBe("reviewed");
    expect(outcome.error).not.toBeNull();
    expect(mocks.sendEmail.mock.calls[0][0].text).toMatch(
      /collection cleanup is pending/i
    );
    expect(mocks.sendEmail.mock.calls[0][0].text).not.toMatch(
      /No outstanding collection was found/i
    );
  });
  it("blocks original reservation mismatch on resume before cancellation, refund, or email", async () => {
    await seedOperation();
    reservation.guestEmail = "other@example.com";
    const result = await resumeCancellation(9);
    expect(result).toMatchObject({
      state: "follow_up",
      reservation: "pending",
    });
    expectNoSideEffects();
  });
  it("does not refund or send notices if cancellation cannot be authoritatively confirmed", async () => {
    await seedOperation();
    mocks.cancelReservation.mockRejectedValue(
      new Error("Hostaway readback remains active")
    );
    const result = await resumeCancellation(9);
    expect(result).toMatchObject({
      state: "follow_up",
      reservation: "pending",
    });
    expect(mocks.stripe.refunds.create).not.toHaveBeenCalled();
    expect(mocks.sendEmail).not.toHaveBeenCalled();
    expect(mem.booking.status).toBe("confirmed");
  });
  it.each(["sending", "uncertain"])(
    "does not automatically resend a previously %s guest notice or falsely complete",
    async status => {
      await seedOperation({ guestEmail: status, ownerEmail: "accepted" });
      const result = await resumeCancellation(9);
      expect(result).toMatchObject({
        state: "follow_up",
        guestEmail: "uncertain",
        ownerEmail: "accepted",
      });
      expect(
        mocks.sendEmail.mock.calls.some(
          ([message]) => message.to === "original@example.com"
        )
      ).toBe(false);
      expect(mocks.sendEmail).toHaveBeenCalledTimes(1);
      expect(mocks.sendEmail.mock.calls[0][0]).toMatchObject({
        to: "owner@example.com",
        messageKey: "cancellation-73-owner-verified",
      });
      expect(mem.request.status).toBe("reviewed");
    }
  );
  it("sends a new confirmed-refund outcome only after an earlier pending-outcome notice was accepted", async () => {
    await seedOperation({
      reservation: "verified",
      refund: "pending",
      refundId: "re_pending",
      guestEmail: "accepted",
      ownerEmail: "accepted",
    });
    reservation.status = "cancelled";
    mocks.stripe.refunds.list.mockResolvedValue({
      has_more: false,
      data: [
        {
          id: "re_pending",
          amount: 80000,
          currency: "usd",
          status: "succeeded",
          metadata: { cancellationOperationId: "73" },
        },
      ],
    });
    const result = await resumeCancellation(9);
    expect(result).toMatchObject({ state: "completed", refund: "verified" });
    expect(mocks.sendEmail).toHaveBeenCalledTimes(2);
    expect(mocks.sendEmail.mock.calls[0][0]).toMatchObject({
      to: "original@example.com",
      messageKey: "cancellation-73-guest-verified",
    });
    expect(mocks.sendEmail.mock.calls[0][0].text).toMatch(
      /refund of \$800.00 has been confirmed/i
    );
    expect(mocks.stripe.refunds.create).not.toHaveBeenCalled();
  });
  it("still sends truthful follow-up notices after verified cancellation when a later collection lookup fails", async () => {
    await seedOperation();
    mocks.readCharges.mockRejectedValueOnce(
      new Error("provider charge history unavailable")
    );
    const result = await resumeCancellation(9);
    expect(result).toMatchObject({
      state: "follow_up",
      reservation: "verified",
      collections: "pending",
    });
    expect(result.refund).not.toBe("verified");
    expect(mocks.sendEmail).toHaveBeenCalledTimes(2);
    expect(mocks.sendEmail.mock.calls[0][0].text).toMatch(
      /reservation cancellation has been confirmed/i
    );
    expect(mocks.sendEmail.mock.calls[0][0].text).not.toMatch(
      /collection cleanup has been verified/i
    );
    expect(mocks.stripe.refunds.create).not.toHaveBeenCalled();
  });
  it("does not send notices after a previously verified operation's approved original contact changed", async () => {
    await seedOperation({
      reservation: "verified",
      refund: "verified",
      collections: "verified",
      deposit: "not_required",
    });
    reservation.status = "cancelled";
    mem.booking.guestEmail = "replacement@example.com";
    const result = await resumeCancellation(9);
    expect(result.state).toBe("follow_up");
    expectNoSideEffects();
  });
  it("persists sending before SMTP; a failed/uncertain send never completes or automatically resends", async () => {
    await seedOperation();
    mocks.sendEmail.mockImplementation(async ({ to, messageKey }: Row) => {
      const op = mem.tables.cancellation_completions[0];
      expect(
        op[to === "original@example.com" ? "guestEmail" : "ownerEmail"]
      ).toBe("sending");
      if (to === "original@example.com")
        throw new Error("SMTP timeout; acceptance unknown");
      return { messageId: messageKey };
    });
    expect(await resumeCancellation(9)).toMatchObject({
      state: "follow_up",
      guestEmail: "uncertain",
      ownerEmail: "accepted",
    });
    expect(await resumeCancellation(9)).toMatchObject({
      state: "follow_up",
      guestEmail: "uncertain",
      ownerEmail: "accepted",
    });
    expect(mocks.sendEmail).toHaveBeenCalledTimes(2);
    expect(mocks.stripe.refunds.create).toHaveBeenCalledTimes(1);
  });
  it("keeps the original approved guest recipient, not a request phone or later UI contact", async () => {
    await seedOperation();
    mem.request.bookingEmail = "unverified-replacement@example.com";
    await resumeCancellation(9);
    expect(mocks.sendEmail.mock.calls[0][0].to).toBe("original@example.com");
    expect(JSON.stringify(mocks.sendEmail.mock.calls)).not.toContain(
      "unverified-replacement@example.com"
    );
  });
  it("retains the approved owner recipient when live configuration later names a different owner", async () => {
    await seedOperation();
    mocks.emailConfig.mockReturnValue({
      configured: true,
      from: "stay@example.com",
      owner: "replacement-owner@example.com",
    });
    await resumeCancellation(9);
    expect(mocks.sendEmail.mock.calls.map(([input]) => input.to)).toEqual([
      "original@example.com",
      "owner@example.com",
    ]);
  });
  it("uses fresh deposit readback to recover an authorization-cancel timeout", async () => {
    mem.booking.depositHoldIntentId = "pi_deposit";
    mocks.stripe.paymentIntents.retrieve.mockResolvedValue({
      id: "pi_deposit",
      status: "requires_capture",
      currency: "usd",
    });
    await seedOperation();
    mocks.stripe.paymentIntents.retrieve
      .mockResolvedValueOnce({
        id: "pi_deposit",
        status: "requires_capture",
        currency: "usd",
      })
      .mockResolvedValueOnce({
        id: "pi_deposit",
        status: "canceled",
        currency: "usd",
      });
    mocks.stripe.paymentIntents.cancel.mockRejectedValueOnce(
      new Error("timeout after release")
    );
    expect(await resumeCancellation(9)).toMatchObject({
      state: "completed",
      deposit: "verified",
    });
    expect(mocks.stripe.paymentIntents.cancel).toHaveBeenCalledWith(
      "pi_deposit",
      {},
      { idempotencyKey: "rcs-cancellation-73-deposit-v1" }
    );
    expect(mem.booking.depositHoldStatus).toBe("released");
  });
  it("expires open website collection paths and uses readback rather than an expiry success assumption", async () => {
    mem.tables.manual_booking_links.push({
      id: 2,
      bookingId: 42,
      status: "active",
      stripeCheckoutSessionId: "cs_followup",
    });
    await seedOperation(
      {},
      {
        finance: {
          automatic: true,
          refundCents: 0,
          nightlyCents: null,
          paidCents: null,
          explanation: "Owner confirmed no refund",
        },
        paymentIntentId: null,
      }
    );
    mocks.stripe.checkout.sessions.retrieve.mockImplementation(
      async (id: string) =>
        id === "cs_original"
          ? { status: "complete", payment_status: "paid" }
          : { status: "open", payment_status: "unpaid" }
    );
    mocks.stripe.checkout.sessions.expire.mockRejectedValue(
      new Error("timeout")
    );
    const result = await resumeCancellation(9);
    expect(result).toMatchObject({
      state: "follow_up",
      collections: "follow_up",
      refund: "not_required",
    });
    expect(mocks.stripe.checkout.sessions.expire).toHaveBeenCalledWith(
      "cs_followup"
    );
    expect(mem.tables.manual_booking_links[0].status).toBe("revoked");
    expect(mem.request.status).toBe("reviewed");
  });
  it("records captured deposit as separate follow-up, never as a released authorization or rental refund", async () => {
    mem.booking.depositHoldIntentId = "pi_deposit";
    mocks.stripe.paymentIntents.retrieve.mockResolvedValue({
      id: "pi_deposit",
      status: "succeeded",
      currency: "usd",
    });
    await seedOperation();
    const result = await resumeCancellation(9);
    expect(result).toMatchObject({
      state: "follow_up",
      deposit: "follow_up",
      refundCents: 80000,
    });
    expect(mocks.stripe.paymentIntents.cancel).not.toHaveBeenCalled();
    expect(mocks.stripe.refunds.create.mock.calls[0][0].payment_intent).toBe(
      "pi_original"
    );
  });
  it("does not initiate a Stripe refund for owner-reviewed external collection", async () => {
    const manualFinance = {
      policyText: "Original signed historical policy",
      refundCents: 25000,
      evidence: "Original external receipt and component allocation reviewed",
    };
    const quote = await previewCancellation({
      requestId: 9,
      bookingId: 42,
      manualFinance,
    });
    expect(quote.finance).toMatchObject({
      automatic: false,
      refundCents: 25000,
    });
    const result = await approveCancellation(
      approval(quote, { manualFinance, partialCompletionApproved: true }),
      "owner-test"
    );
    expect(result).toMatchObject({
      state: "follow_up",
      refund: "follow_up",
      refundCents: 25000,
    });
    expect(mocks.stripe.refunds.create).not.toHaveBeenCalled();
    expect(mocks.sendEmail.mock.calls[0][0].text).not.toMatch(
      /refund .* has been confirmed/i
    );
    const recorded = await recordExternalCancellationRefund({
      requestId: 9,
      reference: "external-receipt-123",
      notes: "Reconciled original channel",
    });
    expect(recorded).toMatchObject({ state: "completed", refund: "verified" });
    expect(mocks.stripe.refunds.create).not.toHaveBeenCalled();
    expect(mocks.sendEmail.mock.calls.at(-2)![0].text).not.toMatch(
      /confirmed by the payment provider/i
    );
  });
});
