import { describe, expect, it } from "vitest";
import { resolveCancellationReviewPolicy } from "./cancellation-policy-review";
import {
  FUTURE_DIRECT_CANCELLATION_POLICY_ID,
  FUTURE_DIRECT_CANCELLATION_POLICY_TEXT,
} from "../shared/cancellationPolicy";

const requestedAt = 2_000;
const beforeRequest = 1_000;
const afterRequest = 3_000;

const standardSnapshot = (
  overrides: Partial<{
    policyId: string;
    policyText: string;
    acceptedAt: number | null;
    recordedAt?: number;
  }> = {}
) => ({
  policyId: FUTURE_DIRECT_CANCELLATION_POLICY_ID,
  policyText: FUTURE_DIRECT_CANCELLATION_POLICY_TEXT,
  acceptedAt: beforeRequest,
  recordedAt: beforeRequest,
  ...overrides,
});

describe("resolveCancellationReviewPolicy", () => {
  it("accepts a valid standard snapshot with acceptance recorded before the request", () => {
    expect(
      resolveCancellationReviewPolicy({
        snapshots: [standardSnapshot()],
        requestedAt,
      })
    ).toEqual({
      text: FUTURE_DIRECT_CANCELLATION_POLICY_TEXT,
      source: "booking_snapshot",
      recognized: true,
      evidence: "Immutable booked policy and recorded acceptance",
      blocker: null,
    });
  });

  it("recognizes an owner-assigned standard snapshot by its recorded date without mutating it or claiming acceptance", () => {
    const snapshot = standardSnapshot({
      acceptedAt: null,
      recordedAt: beforeRequest,
    });
    const before = structuredClone(snapshot);

    const result = resolveCancellationReviewPolicy({
      snapshots: [snapshot],
      requestedAt,
    });

    expect(result).toMatchObject({
      source: "booking_snapshot",
      recognized: true,
      evidence: expect.stringContaining("guest acceptance is not recorded"),
      blocker: null,
    });
    expect(result.evidence).toContain(
      "Owner approval confirms applying these saved terms"
    );
    expect(snapshot).toEqual(before);
  });

  it("blocks an absent snapshot unless the owner explicitly selects the website policy", () => {
    expect(
      resolveCancellationReviewPolicy({ snapshots: [], requestedAt })
    ).toMatchObject({
      text: null,
      source: undefined,
      recognized: false,
      blocker: expect.stringContaining("No saved booking policy was found"),
    });

    expect(
      resolveCancellationReviewPolicy({
        snapshots: [],
        requestedAt,
        useWebsitePolicy: true,
      })
    ).toEqual({
      text: FUTURE_DIRECT_CANCELLATION_POLICY_TEXT,
      source: "owner_website",
      recognized: true,
      evidence: expect.stringContaining(
        "No booking-time policy snapshot exists"
      ),
      blocker: null,
    });
    expect(
      resolveCancellationReviewPolicy({
        snapshots: [],
        requestedAt,
        useWebsitePolicy: true,
      }).evidence
    ).toContain("not evidence of historical guest acceptance");
  });

  it("uses a different existing original policy instead of the current website fallback", () => {
    const original = {
      policyId: "original-booking-policy-v1",
      policyText:
        "Original policy agreed at booking: refunds require manual review.",
      acceptedAt: beforeRequest,
      recordedAt: beforeRequest,
    };

    expect(
      resolveCancellationReviewPolicy({
        snapshots: [original],
        requestedAt,
        useWebsitePolicy: true,
      })
    ).toEqual({
      text: original.policyText,
      source: "booking_snapshot",
      recognized: false,
      evidence: "Immutable booked policy and recorded acceptance",
      blocker: null,
    });
  });

  it("blocks conflicting original and link policy rows", () => {
    const first = {
      policyId: "original-booking-policy-v1",
      policyText: "Original policy from the booking.",
      acceptedAt: beforeRequest,
      recordedAt: beforeRequest,
    };
    const linked = {
      policyId: "linked-policy-v2",
      policyText: "Different policy from a linked row.",
      acceptedAt: beforeRequest,
      recordedAt: beforeRequest,
    };

    expect(
      resolveCancellationReviewPolicy({
        snapshots: [first, linked],
        requestedAt,
      })
    ).toMatchObject({
      text: first.policyText,
      source: "booking_snapshot",
      recognized: false,
      evidence:
        "Conflicting saved booking/link policies require original-terms review.",
      blocker:
        "Saved booking/link policies conflict. Review the original terms under advanced policy review.",
    });
  });

  it.each([
    [
      "future recorded policy",
      standardSnapshot({ recordedAt: afterRequest }),
      "does not establish terms before this request",
    ],
    [
      "unrecorded policy",
      standardSnapshot({ recordedAt: undefined, acceptedAt: null }),
      "does not establish terms before this request",
    ],
  ])("blocks a %s", (_label, snapshot, blockerText) => {
    expect(
      resolveCancellationReviewPolicy({ snapshots: [snapshot], requestedAt })
    ).toMatchObject({
      source: "booking_snapshot",
      recognized: false,
      blocker: expect.stringContaining(blockerText),
    });
  });

  it("returns documented owner-reviewed original terms as manual and does not fabricate a percentage", () => {
    const originalText =
      "Documented original terms require owner review; no refund percentage is established.";

    expect(
      resolveCancellationReviewPolicy({
        snapshots: [],
        requestedAt,
        manual: {
          policyText: originalText,
          evidence: "Signed original booking record reviewed by owner",
        },
      })
    ).toEqual({
      text: originalText,
      source: "manual",
      recognized: false,
      evidence:
        "Owner-reviewed evidence: Signed original booking record reviewed by owner",
      blocker: null,
    });
    expect(originalText).not.toMatch(/\b(?:14|7|50|100)%?/);
  });
});
