export type CancellationStepStatus =
  | "pending"
  | "verified"
  | "not_required"
  | "follow_up"
  | "failed"
  | "sending"
  | "accepted"
  | "uncertain";

export interface CancellationCompletionResult {
  id: number;
  requestId: number;
  bookingId: number;
  state: "in_progress" | "follow_up" | "completed";
  reservation: CancellationStepStatus;
  refund: CancellationStepStatus;
  refundCents: number | null;
  refundId: string | null;
  collections: CancellationStepStatus;
  deposit: CancellationStepStatus;
  guestEmail: CancellationStepStatus;
  ownerEmail: CancellationStepStatus;
  error: string | null;
}

export interface CancellationPreview {
  requestId: number;
  /** Preserved request timestamp; optional only for operations saved before this field existed. */
  requestedAt?: number;
  booking: {
    id: number;
    propertyId: string;
    propertyName?: string;
    guestName: string;
    guestEmail: string;
    checkIn: number;
    checkOut: number;
    hostawayReservationId: string;
  };
  policy: {
    text: string | null;
    daysBeforeArrival: number;
    refundPercent: number | null;
    evidence: string;
    source?: "booking_snapshot" | "owner_website" | "manual";
  };
  finance: {
    automatic: boolean;
    refundCents: number | null;
    paidCents: number | null;
    nightlyCents: number | null;
    explanation: string;
    suggestedRefundCents?: number | null;
    calculationSource?: "verified_receipt" | "booking" | "manual";
  };
  collections: { requiresFollowUp: boolean; details: string[] };
  deposit: { status: string; requiresFollowUp: boolean };
  email: { configured: boolean; from: string | null; owner: string | null };
  blockers: string[];
  token: string;
  expiresAt: number;
  existing: CancellationCompletionResult | null;
}

export interface CancellationCandidate {
  id: number;
  propertyId: string;
  guestName: string;
  guestEmail: string;
  checkIn: number;
  checkOut: number;
  status: string;
}

/** The submitted instant is converted to a Tyler calendar date, never a rounded elapsed duration. */
export function cancellationDaysBeforeArrival(
  checkIn: number,
  requestedAt: number
): number {
  if (!Number.isFinite(checkIn) || !Number.isFinite(requestedAt))
    throw new Error("Invalid cancellation dates");
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Chicago",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(requestedAt));
  const value = (type: string) =>
    Number(parts.find(part => part.type === type)?.value);
  const requestDate = Date.UTC(value("year"), value("month") - 1, value("day"));
  const arrival = new Date(checkIn);
  const arrivalDate = Date.UTC(
    arrival.getUTCFullYear(),
    arrival.getUTCMonth(),
    arrival.getUTCDate()
  );
  return Math.round((arrivalDate - requestDate) / 86400000);
}

export function cancellationRefundPercent(
  daysBeforeArrival: number
): 0 | 50 | 100 {
  return daysBeforeArrival >= 14 ? 100 : daysBeforeArrival >= 7 ? 50 : 0;
}

export function cancellationRefundCents(
  nightlyCents: number,
  percentage: number
): number {
  if (
    !Number.isSafeInteger(nightlyCents) ||
    nightlyCents < 0 ||
    ![0, 50, 100].includes(percentage)
  )
    throw new Error("Invalid nightly refund basis");
  return Math.round((nightlyCents * percentage) / 100);
}
