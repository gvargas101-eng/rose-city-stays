import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type Stripe from "stripe";
import type { Booking } from "../drizzle/schema";

const auth = vi.hoisted(() => ({ getAccessToken: vi.fn() }));
vi.mock("./hostaway-auth", () => ({ getAccessToken: auth.getAccessToken }));
vi.mock("./db", () => ({
  getDb: vi.fn(() => {
    throw new Error(
      "Live database access prohibited in cancellation unit tests"
    );
  }),
}));
import {
  cancellationMoneyCents,
  verifyCancellationRefund,
} from "./cancellation-finance";
import {
  cancelRequestedReservation,
  outstandingCancellationCharges,
  readCancellationCharges,
  readCancellationReservation,
} from "./cancellation-provider";

function receipt() {
  const booking = {
    id: 42,
    stripeCheckoutSessionId: "cs_original",
    stripePaymentIntentId: "pi_original",
    subtotal: "1000.00",
    discountCodeAmount: "200.00",
    totalAmount: "1030.00",
    paidAmount: "1030.00",
  } as Booking;
  const session: any = {
    id: "cs_original",
    payment_intent: "pi_original",
    metadata: { bookingId: "42" },
    client_reference_id: "42",
    payment_status: "paid",
    status: "complete",
    currency: "usd",
    amount_total: 103000,
    total_details: { amount_discount: 0 },
  };
  const intent: any = {
    id: "pi_original",
    status: "succeeded",
    currency: "usd",
    amount_received: 103000,
    latest_charge: {
      id: "ch_original",
      payment_intent: "pi_original",
      disputed: false,
      paid: true,
      captured: true,
      amount_captured: 103000,
      amount_refunded: 0,
    },
  };
  const refunds: any = { data: [], has_more: false };
  const lines: any = {
    data: [
      {
        description: "The Briar — Lodging (3 nights)",
        amount_total: 80000,
        currency: "usd",
      },
      { description: "Cleaning", amount_total: 12500, currency: "usd" },
      { description: "Tax", amount_total: 8000, currency: "usd" },
      { description: "Other fee", amount_total: 2500, currency: "usd" },
    ],
    has_more: false,
  };
  const stripe = {
    checkout: {
      sessions: {
        retrieve: vi.fn().mockResolvedValue(session),
        listLineItems: vi.fn().mockResolvedValue(lines),
      },
    },
    paymentIntents: { retrieve: vi.fn().mockResolvedValue(intent) },
    refunds: { list: vi.fn().mockResolvedValue(refunds), create: vi.fn() },
  };
  return {
    booking,
    session,
    intent,
    refunds,
    lines,
    stripe,
    verify: (percent = 100) =>
      verifyCancellationRefund(stripe as unknown as Stripe, booking, percent),
  };
}

beforeEach(() => {
  auth.getAccessToken.mockReset().mockResolvedValue("synthetic-provider-token");
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("Unconfigured network call prohibited");
    })
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("cancellation finance: original discounted nightly receipt", () => {
  it.each([
    [100, 80000],
    [50, 40000],
    [0, 0],
  ])(
    "refunds %s%% of net lodging only, excluding cleaning/tax/fees and deposit",
    async (percent, refundCents) => {
      const f = receipt();
      expect(await f.verify(percent)).toEqual({
        refundCents,
        nightlyCents: 80000,
        paidCents: 103000,
        paymentIntentId: "pi_original",
      });
      expect(f.stripe.paymentIntents.retrieve).toHaveBeenCalledWith(
        "pi_original",
        { expand: ["latest_charge"] }
      );
      expect(f.stripe.refunds.list).toHaveBeenCalledWith({
        payment_intent: "pi_original",
        limit: 100,
      });
      expect(f.stripe.refunds.create).not.toHaveBeenCalled();
    }
  );
  it("handles an expanded original session payment intent without trusting unrelated payment identifiers", async () => {
    const f = receipt();
    f.session.payment_intent = { id: "pi_original" };
    expect((await f.verify()).refundCents).toBe(80000);
  });
  it.each([
    [
      "missing original checkout",
      (f: ReturnType<typeof receipt>) => {
        f.booking.stripeCheckoutSessionId = null;
      },
    ],
    [
      "missing original intent",
      (f: ReturnType<typeof receipt>) => {
        f.booking.stripePaymentIntentId = null;
      },
    ],
    [
      "different session",
      (f: ReturnType<typeof receipt>) => {
        f.session.id = "cs_other";
      },
    ],
    [
      "different session intent",
      (f: ReturnType<typeof receipt>) => {
        f.session.payment_intent = "pi_other";
      },
    ],
    [
      "different returned intent",
      (f: ReturnType<typeof receipt>) => {
        f.intent.id = "pi_other";
      },
    ],
    [
      "different booking metadata",
      (f: ReturnType<typeof receipt>) => {
        f.session.metadata.bookingId = "43";
      },
    ],
    [
      "different reference",
      (f: ReturnType<typeof receipt>) => {
        f.session.client_reference_id = "43";
      },
    ],
    [
      "unpaid checkout",
      (f: ReturnType<typeof receipt>) => {
        f.session.payment_status = "unpaid";
      },
    ],
    [
      "open checkout",
      (f: ReturnType<typeof receipt>) => {
        f.session.status = "open";
      },
    ],
    [
      "uncaptured intent",
      (f: ReturnType<typeof receipt>) => {
        f.intent.status = "requires_capture";
      },
    ],
    [
      "non-USD checkout",
      (f: ReturnType<typeof receipt>) => {
        f.session.currency = "cad";
      },
    ],
    [
      "non-USD intent",
      (f: ReturnType<typeof receipt>) => {
        f.intent.currency = "cad";
      },
    ],
    [
      "checkout total mismatch",
      (f: ReturnType<typeof receipt>) => {
        f.session.amount_total = 103001;
      },
    ],
    [
      "partial funds received",
      (f: ReturnType<typeof receipt>) => {
        f.intent.amount_received = 50000;
      },
    ],
  ])("fails closed for %s", async (_name, mutate) => {
    const f = receipt();
    mutate(f);
    await expect(f.verify()).rejects.toThrow();
    expect(f.stripe.checkout.sessions.listLineItems).not.toHaveBeenCalled();
    expect(f.stripe.refunds.create).not.toHaveBeenCalled();
  });
  it.each([
    ["missing charge", null],
    ["unexpanded charge", "ch_original"],
    ["disputed", { disputed: true }],
    ["unpaid", { paid: false }],
    ["uncaptured", { captured: false }],
    ["partial capture", { amount_captured: 100000 }],
    ["earlier refund", { amount_refunded: 1 }],
  ])("rejects %s before allocating a refund", async (_name, patch) => {
    const f = receipt();
    f.intent.latest_charge =
      patch && typeof patch === "object"
        ? { ...f.intent.latest_charge, ...patch }
        : patch;
    await expect(f.verify()).rejects.toThrow(
      /captured receipt|dispute|refund/i
    );
    expect(f.stripe.refunds.create).not.toHaveBeenCalled();
  });
  it.each(["pending", "succeeded", "failed", "canceled"])(
    "rejects any earlier %s refund rather than allocating the same components twice",
    async status => {
      const f = receipt();
      f.refunds.data = [{ id: "re_prior", status, amount: 1000 }];
      await expect(f.verify()).rejects.toThrow(/earlier or pending refund/i);
    }
  );
  it.each(["refunds", "lines"] as const)(
    "rejects incomplete %s pagination",
    async key => {
      const f = receipt();
      f[key].has_more = true;
      await expect(f.verify()).rejects.toThrow();
    }
  );
  it.each([
    [
      "wrong net lodging",
      (f: ReturnType<typeof receipt>) => {
        f.lines.data[0].amount_total = 100000;
      },
    ],
    [
      "ambiguous duplicate lodging",
      (f: ReturnType<typeof receipt>) => {
        f.lines.data.push({ ...f.lines.data[0], amount_total: 0 });
      },
    ],
    [
      "missing original lodging",
      (f: ReturnType<typeof receipt>) => {
        f.lines.data[0].description = "Custom collection";
      },
    ],
    [
      "non-USD lodging",
      (f: ReturnType<typeof receipt>) => {
        f.lines.data[0].currency = "eur";
      },
    ],
    [
      "receipt line sum mismatch",
      (f: ReturnType<typeof receipt>) => {
        f.lines.data[1].amount_total += 1;
      },
    ],
    [
      "unallocated provider discount",
      (f: ReturnType<typeof receipt>) => {
        f.session.total_details.amount_discount = 100;
      },
    ],
    [
      "negative net lodging",
      (f: ReturnType<typeof receipt>) => {
        f.booking.discountCodeAmount = "1000.01";
      },
    ],
  ])("requires manual allocation for %s", async (_name, mutate) => {
    const f = receipt();
    mutate(f);
    await expect(f.verify()).rejects.toThrow(/discounted nightly/i);
  });
  it("rounds the half-nightly refund once in cents", async () => {
    const f = receipt();
    f.booking.subtotal = "1000.01";
    f.booking.totalAmount = "1030.01";
    f.session.amount_total =
      f.intent.amount_received =
      f.intent.latest_charge.amount_captured =
        103001;
    f.lines.data[0].amount_total = 80001;
    expect((await f.verify(50)).refundCents).toBe(40001);
  });
  it.each([null, "NaN", "Infinity", -1, Number.MAX_SAFE_INTEGER])(
    "rejects invalid monetary values: %s",
    value => {
      expect(() => cancellationMoneyCents(value)).toThrow();
    }
  );
});

const response = (result: unknown, ok = true) =>
  ({ ok, json: async () => ({ status: "success", result }) }) as Response;

describe("Hostaway cancellation provider: authoritative readback, never a successful PUT assumption", () => {
  it("recovers a timed-out PUT via fresh canceled readback without a second PUT", async () => {
    const fetch = vi.mocked(globalThis.fetch);
    fetch
      .mockResolvedValueOnce(response({ id: "HA-42", status: "confirmed" }))
      .mockRejectedValueOnce(
        new Error("synthetic timeout after provider accepted PUT")
      )
      .mockResolvedValueOnce(response({ id: "HA-42", status: "cancelled" }));
    expect(await cancelRequestedReservation("HA-42")).toMatchObject({
      id: "HA-42",
      status: "cancelled",
    });
    expect(
      fetch.mock.calls.filter(([, options]) => options?.method === "PUT")
    ).toHaveLength(1);
    expect(fetch.mock.calls[1][1]).toMatchObject({
      method: "PUT",
      body: JSON.stringify({ cancelledBy: "guest" }),
    });
    expect(fetch.mock.calls[2][1]).toMatchObject({
      headers: { "Cache-Control": "no-cache" },
    });
  });
  it("does not repeat cancellation when a previous uncertain attempt is already canceled", async () => {
    const fetch = vi
      .mocked(globalThis.fetch)
      .mockResolvedValue(
        response({ id: "HA-42", reservationStatus: "canceled" })
      );
    await cancelRequestedReservation("HA-42");
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][1]?.method).toBeUndefined();
  });
  it.each(["PUT success", "PUT error", "PUT timeout"])(
    "does not confirm cancellation after %s while GET remains active",
    async mode => {
      const fetch = vi.mocked(globalThis.fetch);
      fetch.mockResolvedValueOnce(
        response({ id: "HA-42", status: "confirmed" })
      );
      if (mode === "PUT timeout")
        fetch.mockRejectedValueOnce(new Error("timeout"));
      else fetch.mockResolvedValueOnce(response({}, mode === "PUT success"));
      fetch.mockResolvedValueOnce(
        response({ id: "HA-42", status: "confirmed" })
      );
      await expect(cancelRequestedReservation("HA-42")).rejects.toThrow(
        /not confirmed cancellation/i
      );
    }
  );
  it("rejects a different original reservation before issuing cancellation", async () => {
    const fetch = vi
      .mocked(globalThis.fetch)
      .mockResolvedValue(response({ id: "HA-other", status: "confirmed" }));
    await expect(cancelRequestedReservation("HA-42")).rejects.toThrow(
      /unverified reservation/i
    );
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("rejects unsafe provider identifiers without making any HTTP request", async () => {
    await expect(readCancellationReservation("../other?foo=1")).rejects.toThrow(
      /identifier/i
    );
    expect(fetch).not.toHaveBeenCalled();
  });
  it("paginates and validates every charge against the selected original reservation", async () => {
    const fetch = vi.mocked(globalThis.fetch);
    fetch
      .mockResolvedValueOnce(
        response(
          Array.from({ length: 500 }, (_, id) => ({
            id,
            reservationId: "HA-42",
            type: "charge",
            status: "paid",
          }))
        )
      )
      .mockResolvedValueOnce(
        response([
          {
            id: 501,
            reservationId: "HA-42",
            type: "charge",
            status: "scheduled",
          },
        ])
      );
    const charges = await readCancellationCharges("HA-42");
    expect(charges).toHaveLength(501);
    expect(String(fetch.mock.calls[1][0])).toContain("offset=500");
    expect(outstandingCancellationCharges(charges)).toEqual([
      "charge #501: scheduled",
    ]);
  });
  it("fails closed when a provider charge belongs to another reservation", async () => {
    vi.mocked(globalThis.fetch).mockResolvedValue(
      response([{ id: 1, reservationId: "HA-other", status: "paid" }])
    );
    await expect(readCancellationCharges("HA-42")).rejects.toThrow(
      /different reservation/i
    );
  });
  it("never treats scheduled, pending refund, unknown, or authorized holds as completed collections", () => {
    const charges = [
      { id: 1, type: "charge", status: "paid" },
      { id: 2, type: "charge", status: "scheduled" },
      { id: 3, type: "refund", status: "pending" },
      { id: 4, type: "preAuth", status: "authorized" },
      { id: 5, type: "mystery", status: "paid" },
      { id: 6, type: "preAuth", status: "holdReleased" },
      { id: 7, type: "charge", status: "canceled" },
      { id: 8, type: "refund", status: "refunded" },
    ];
    expect(outstandingCancellationCharges(charges)).toEqual([
      "charge #2: scheduled",
      "refund #3: pending",
      "preAuth #4: authorized",
      "mystery #5: paid",
    ]);
  });
});
