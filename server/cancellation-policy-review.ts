import {
  FUTURE_DIRECT_CANCELLATION_POLICY_ID,
  FUTURE_DIRECT_CANCELLATION_POLICY_TEXT,
} from "../shared/cancellationPolicy";

type Snapshot = {
  policyId: string;
  policyText: string;
  acceptedAt: number | null;
  recordedAt?: number;
};

export function resolveCancellationReviewPolicy(input: {
  snapshots: Snapshot[];
  requestedAt: number;
  useWebsitePolicy?: boolean;
  manual?: { policyText: string; evidence: string };
}) {
  if (input.manual) {
    return {
      text: input.manual.policyText,
      source: "manual" as const,
      recognized: false,
      evidence: `Owner-reviewed evidence: ${input.manual.evidence}`,
      blocker: null,
    };
  }
  if (input.snapshots.length) {
    const policy = input.snapshots[0];
    const conflicting = input.snapshots.some(
      row =>
        row.policyId !== policy.policyId ||
        row.policyText.trim() !== policy.policyText.trim()
    );
    const recordedAt = policy.recordedAt ?? policy.acceptedAt;
    const recordedBeforeRequest =
      recordedAt != null && recordedAt > 0 && recordedAt <= input.requestedAt;
    const accepted =
      policy.acceptedAt != null &&
      policy.acceptedAt > 0 &&
      policy.acceptedAt <= input.requestedAt;
    return {
      text: policy.policyText,
      source: "booking_snapshot" as const,
      recognized:
        !conflicting &&
        recordedBeforeRequest &&
        policy.policyId === FUTURE_DIRECT_CANCELLATION_POLICY_ID &&
        policy.policyText.trim() === FUTURE_DIRECT_CANCELLATION_POLICY_TEXT,
      evidence: conflicting
        ? "Conflicting saved booking/link policies require original-terms review."
        : accepted
          ? "Immutable booked policy and recorded acceptance"
          : "Preserved booking policy; guest acceptance is not recorded. Owner approval confirms applying these saved terms, not historical guest acceptance.",
      blocker: conflicting
        ? "Saved booking/link policies conflict. Review the original terms under advanced policy review."
        : !recordedBeforeRequest
          ? "The saved policy date does not establish terms before this request. Review the original terms under advanced policy review."
          : null,
    };
  }
  if (input.useWebsitePolicy) {
    return {
      text: FUTURE_DIRECT_CANCELLATION_POLICY_TEXT,
      source: "owner_website" as const,
      recognized: true,
      evidence:
        "No booking-time policy snapshot exists. The website 14/7 nightly policy is prefilled for the owner's approval on this cancellation only; it is not evidence of historical guest acceptance and does not rewrite the booking's original terms.",
      blocker: null,
    };
  }
  return {
    text: null,
    source: undefined,
    recognized: false,
    evidence: "No machine-verifiable accepted policy snapshot",
    blocker:
      "No saved booking policy was found. Choose the website policy for owner approval or enter documented original terms under advanced policy review.",
  };
}
