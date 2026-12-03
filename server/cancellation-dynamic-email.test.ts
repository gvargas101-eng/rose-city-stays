import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FUTURE_DIRECT_CANCELLATION_POLICY_TEXT } from "../shared/cancellationPolicy";

// This suite exercises formatting only. Fail closed if formatting ever reaches IO.
const io = vi.hoisted(() => ({
  prohibited: vi.fn(() => {
    throw new Error(
      "Network, DB, and provider access prohibited in formatter tests"
    );
  }),
}));
vi.mock("./db", () => ({ getDb: io.prohibited }));
vi.mock("./cancellation-google-email", () => ({
  getGoogleCancellationAccessToken: io.prohibited,
  getGoogleCancellationEmailStatus: io.prohibited,
  GOOGLE_MAILBOX: "synthetic-owner@example.test",
  isGoogleCancellationEmailSelected: io.prohibited,
}));
vi.mock("./cancellation-google-api", () => ({
  sendGoogleCancellationMessage: io.prohibited,
}));
import {
  formatCancellationEmails,
  type CancellationEmailInput,
} from "./cancellation-email";

// The intersection also lets these tests land before the optional fields do.
type DynamicInput = CancellationEmailInput & {
  propertyName?: string | null;
  requestedAt?: number | null;
  refundPercent?: number | null;
};
const legacyInput: CancellationEmailInput = {
  guestName: "Synthetic Guest",
  propertyId: "synthetic-cottage",
  bookingId: 42042,
  checkIn: Date.parse("2027-01-15T00:00:00Z"),
  checkOut: Date.parse("2027-01-18T00:00:00Z"),
  policyText: FUTURE_DIRECT_CANCELLATION_POLICY_TEXT,
  refundCents: 80000,
  refundStatus: "verified",
  collectionsStatus: "verified",
  depositStatus: "not_required",
  reservationStatus: "verified",
};
function input(overrides: Partial<DynamicInput> = {}): DynamicInput {
  return {
    ...legacyInput,
    propertyName: "Synthetic Cottage",
    requestedAt: Date.parse("2027-01-01T18:00:00Z"),
    refundPercent: 100,
    ...overrides,
  };
}
function narratives(value: DynamicInput) {
  // Quoting the original booked policy is not itself an eligibility claim.
  return Object.values(formatCancellationEmails(value)).map(message =>
    message.text.replace(value.policyText?.trim() || "", "")
  );
}
function expectNoSentClaim(text: string) {
  expect(text).not.toMatch(
    /(?:a|your|the) (?:rental )?refund[^.\n]*(?:has been confirmed by|was sent|has been sent|was completed|has been completed)/i
  );
}
function expectNoTokens(text: string) {
  expect(text).not.toMatch(
    /\{\{[^}]+\}\}|\[(?:[^\]\n]*(?:property|guest|date|refund|amount|percent|days|booking|placeholder)[^\]\n]*)\]|\bundefined\b|\bNaN\b|Invalid Date/i
  );
}

beforeEach(() => {
  io.prohibited.mockClear();
  vi.stubGlobal("fetch", io.prohibited);
});
afterEach(() => {
  expect(io.prohibited).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("dynamic cancellation dates and booked-policy tiers (synthetic only)", () => {
  it.each([
    { day: "01", days: 14, percent: 100, cents: 80000, amount: "$800.00" },
    { day: "02", days: 13, percent: 50, cents: 40000, amount: "$400.00" },
    { day: "08", days: 7, percent: 50, cents: 40000, amount: "$400.00" },
    { day: "09", days: 6, percent: 0, cents: 0, amount: null },
  ])("uses the recorded request at the $days-day boundary", row => {
    const value = input({
      requestedAt: Date.parse(`2027-01-${row.day}T18:00:00Z`),
      refundPercent: row.percent,
      refundCents: row.cents,
      refundStatus: row.percent === 0 ? "not_required" : "verified",
    });
    for (const text of narratives(value)) {
      expect(text).toContain(`January ${Number(row.day)}, 2027`);
      expect(text).toMatch(
        new RegExp(
          `\\b${row.days} (?:calendar )?days? before (?:check[- ]in|arrival)`,
          "i"
        )
      );
      if (row.percent > 0) {
        expect(text).toContain(`${row.percent}%`);
        expect(text).toMatch(
          /nightly accommodation charges, after any discounts/i
        );
        expect(text).toContain(row.amount!);
      } else {
        expect(text).toMatch(
          /no (?:rental )?refund (?:is )?due|not eligible for (?:a )?(?:rental )?refund/i
        );
        expectNoSentClaim(text);
      }
      expect(text).toMatch(/cleaning/i);
      expect(text).toMatch(/taxes|tax\b/i);
      expect(text).toMatch(/non[- ]refundable|not refundable|excluded/i);
    }
  });

  it.each([
    {
      instant: "2027-01-01T05:59:59.999Z",
      date: "December 31, 2026",
      days: 14,
      percent: 100,
      cents: 80000,
    },
    {
      instant: "2027-01-01T06:00:00.000Z",
      date: "January 1, 2027",
      days: 13,
      percent: 50,
      cents: 40000,
    },
  ])("uses Chicago's calendar at $instant, including year rollover", row => {
    for (const text of narratives(
      input({
        checkIn: Date.parse("2027-01-14T00:00:00Z"),
        checkOut: Date.parse("2027-01-17T00:00:00Z"),
        requestedAt: Date.parse(row.instant),
        refundPercent: row.percent,
        refundCents: row.cents,
      })
    )) {
      expect(text).toContain(row.date);
      expect(text).toMatch(
        new RegExp(`\\b${row.days} (?:calendar )?days? before`, "i")
      );
      expect(text).toContain(`${row.percent}%`);
    }
  });

  it("does not substitute approval or sending time for the recorded request", () => {
    const clock = vi.spyOn(Date, "now");
    clock.mockReturnValue(Date.parse("2027-01-14T23:00:00Z"));
    const before = formatCancellationEmails(input());
    clock.mockReturnValue(Date.parse("2028-02-20T18:00:00Z"));
    const after = formatCancellationEmails(input());
    expect(after).toEqual(before);
    expect(after.guest.text).toContain("January 1, 2027");
    expect(after.guest.text).not.toContain("February 20, 2028");
  });

  it.each([
    { label: "missing booked evidence", policyText: null },
    {
      label: "manual historical policy",
      policyText: "Original historical terms require individual host review.",
    },
  ])("does not invent a standard tier or exclusions for $label", row => {
    for (const text of narratives(
      input({
        policyText: row.policyText,
        refundPercent: null,
        refundCents: null,
        refundStatus: "follow_up",
      })
    )) {
      expect(text).not.toMatch(/\b\d+\s*%/);
      expect(text).not.toMatch(/cleaning|taxes|non[- ]refundable/i);
      expect(text).not.toContain("$800.00");
      expect(text).toMatch(/follow[- ]up|manual review/i);
      expectNoSentClaim(text);
    }
  });

  it.each([
    { label: "missing saved percentage", refundPercent: null },
    { label: "percentage inconsistent with request date", refundPercent: 50 },
    { label: "unsupported percentage", refundPercent: 75 },
    { label: "unknown amount", refundCents: null },
    { label: "missing request instant", requestedAt: null },
    {
      label: "unrecognized policy evidence",
      policyText: "Synthetic individually negotiated historical terms.",
    },
  ])("does not claim a standard percentage with $label", row => {
    for (const text of narratives(input(row))) {
      expect(text).not.toMatch(/\b\d+\s*%/);
      expect(text).not.toMatch(
        /nightly accommodation charges, after any discounts/i
      );
    }
  });
});

describe("refund and reservation truthfulness", () => {
  it("labels the owner's current-policy decision without inventing booked acceptance", () => {
    const messages = formatCancellationEmails(
      input({
        policySource: "owner_website",
        requestedAt: Date.parse("2027-01-09T18:00:00Z"),
        refundPercent: 0,
        refundCents: 0,
        refundStatus: "not_required",
      })
    );
    for (const message of Object.values(messages)) {
      expect(message.text).toContain(
        "Owner-approved website policy applied to this cancellation"
      );
      expect(message.text).toContain("website policy approved by your host");
      expect(message.text).not.toContain(
        "Under the applicable policy agreed to when your reservation was booked"
      );
    }
  });
  it.each(["pending", "sending", "accepted"])(
    "never calls a %s refund sent",
    refundStatus => {
      for (const text of narratives(input({ refundStatus }))) {
        expect(text).toMatch(/pending/i);
        expect(text).toMatch(
          /not confirmed as sent|not yet (?:sent|confirmed)|not confirmed/i
        );
        expectNoSentClaim(text);
      }
    }
  );

  it("distinguishes a provider-confirmed successful refund from pending", () => {
    for (const text of narratives(input({ refundStatus: "verified" }))) {
      expect(text).toContain("$800.00");
      expect(text).toMatch(
        /confirmed by (?:the )?payment provider|payment provider[^.\n]*confirmed/i
      );
    }
  });

  it.each(["failed", "uncertain", "follow_up", "manual"])(
    "requires follow-up for a %s refund",
    refundStatus => {
      for (const text of narratives(input({ refundStatus }))) {
        expect(text).toMatch(/follow[- ]up|manual review/i);
        expectNoSentClaim(text);
      }
    }
  );

  it("attributes external completion to host attestation through the original channel", () => {
    for (const text of narratives(
      input({ refundStatus: "external_confirmed" })
    )) {
      expect(text).toMatch(/host[^.\n]*(?:confirmed|attest)/i);
      expect(text).toMatch(/original payment channel|original channel/i);
      expect(text).not.toMatch(/confirmed by (?:the )?payment provider/i);
      expect(text).toContain("$800.00");
    }
  });

  it.each(["verified", "not_required"])(
    "does not describe a zero/%s outcome as a sent refund",
    refundStatus => {
      for (const text of narratives(
        input({
          requestedAt: Date.parse("2027-01-09T18:00:00Z"),
          refundPercent: 0,
          refundCents: 0,
          refundStatus,
        })
      )) {
        expect(text).toMatch(
          /no (?:rental )?refund (?:is )?due|not eligible for (?:a )?(?:rental )?refund/i
        );
        expectNoSentClaim(text);
        expect(text).not.toMatch(/confirmed by (?:the )?payment provider/i);
      }
    }
  );

  it.each(["pending", "failed", "uncertain"])(
    "does not confirm a %s reservation cancellation",
    reservationStatus => {
      for (const message of Object.values(
        formatCancellationEmails(input({ reservationStatus }))
      )) {
        expect(message.subject).not.toMatch(/cancellation confirmed/i);
        expect(message.text).toMatch(
          /not (?:been )?verified|being reviewed|not confirmed/i
        );
        expect(message.text).not.toMatch(
          /reservation cancellation has been confirmed/i
        );
      }
    }
  );

  it("does not convert pending collection/deposit work into completed financial steps", () => {
    for (const text of narratives(
      input({ collectionsStatus: "pending", depositStatus: "pending" })
    )) {
      expect(text).toMatch(/collection[^.\n]*pending/i);
      expect(text).toMatch(/deposit[^.\n]*pending/i);
      expect(text).not.toMatch(
        /No outstanding collection was found|authorization release has been verified/i
      );
    }
  });
});

describe("safe property names and legacy formatting", () => {
  it("uses the property display name in both messages and keeps subjects single-line", () => {
    const messages = formatCancellationEmails(
      input({
        propertyName:
          "  Synthetic Cottage\r\nBcc: nobody@example.test\u2028Suite\u0000  ",
      })
    );
    for (const message of Object.values(messages)) {
      expect(message.subject).toContain("Synthetic Cottage");
      expect(message.text).toContain("Synthetic Cottage");
      expect(message.subject).not.toMatch(
        /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/
      );
      expectNoTokens(`${message.subject}\n${message.text}`);
    }
  });

  it.each([undefined, null, "   \r\n"])(
    "retains a generic booking reference without a display name (%s)",
    propertyName => {
      for (const message of Object.values(
        formatCancellationEmails(input({ propertyName }))
      )) {
        expect(message.subject).toContain("Booking #42042");
        expect(message.text).toContain("Booking #42042");
        expect(message.subject).not.toMatch(/[\r\n\u2028\u2029]/);
        expectNoTokens(`${message.subject}\n${message.text}`);
      }
    }
  );

  it("formats a legacy operation with omitted optional fields without fake request facts or tokens", () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2028-02-20T18:00:00Z"));
    const messages = formatCancellationEmails(legacyInput);
    for (const message of Object.values(messages)) {
      const text = message.text.replace(
        FUTURE_DIRECT_CANCELLATION_POLICY_TEXT,
        ""
      );
      expect(message.subject).toContain("Booking #42042");
      expectNoTokens(`${message.subject}\n${message.text}`);
      expect(text).not.toContain("February 20, 2028");
      expect(text).not.toMatch(
        /\b\d+\s+(?:calendar\s+)?days?\s+before\s+(?:check[- ]in|arrival)/i
      );
      expect(text).not.toMatch(/\b\d+\s*%/);
    }
  });
});
