import { createHmac } from "node:crypto";
import { z } from "zod";

const bookingEmailInput = z.string().trim().email().max(320).transform(value => value.toLowerCase());
export const cancellationLookupInput = z.object({ bookingEmail: bookingEmailInput });
export const EMAIL_LOOKUP_REFERENCE = "Email lookup — host to locate reservation";
export const CANCELLATION_LOOKUP_LIMIT = 20;
/** Booking date columns encode calendar dates at UTC midnight, not checkout instants. */
export function cancellationLookupDateFloor(now: number) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date(now));
  const part = (name: string) => Number(parts.find(value => value.type === name)!.value);
  return Date.UTC(part("year"), part("month") - 1, part("day"));
}
export const cancellationRequestInput = z.object({
  requestKey: z.string().uuid(),
  reservationReference: z.string().trim().max(128).optional().transform(value => value || undefined),
  bookingEmail: bookingEmailInput,
  phone: z.string().trim().max(32).optional(),
  reason: z.string().trim().min(1).max(2000),
  acknowledged: z.literal(true),
});
export type CancellationRequestInput = z.infer<typeof cancellationRequestInput>;
export const CANCELLATION_REQUEST_RECEIPT = Object.freeze({
  received: true,
  message: "Request received for owner review. This receipt does not confirm a matching reservation, verify your identity, cancel a reservation, or guarantee a refund. Your reservation remains active until the host confirms cancellation. If you do not hear back, contact Rose City Stays at (903) 714-4305.",
});
export const RATE_WINDOW_MS = 60 * 60 * 1000;
export function requestHash(secret: string, value: string) {
  if (!secret) throw new Error("Request security configuration is unavailable");
  return createHmac("sha256", secret).update(value).digest("hex");
}
function rateBucket(kind: string, value: string, limit: number, secret: string, now: number) {
  const window = Math.floor(now / RATE_WINDOW_MS);
  return {
    key: requestHash(secret, `limit:${kind}:${window}:${value}`), limit,
    expiresAt: (window + 1) * RATE_WINDOW_MS,
  };
}
export function prepareLookup(input: z.infer<typeof cancellationLookupInput>, ip: string, secret: string, now: number) {
  return {
    bookingEmail: input.bookingEmail,
    buckets: [rateBucket("lookup-email", input.bookingEmail, 10, secret, now), rateBucket("lookup-ip", ip, 60, secret, now)]
      .sort((a, b) => a.key.localeCompare(b.key)),
  };
}
export function prepareRequest(input: CancellationRequestInput, ip: string, secret: string, now: number) {
  const reservationReference = input.reservationReference || EMAIL_LOOKUP_REFERENCE;
  return {
    requestKey: input.requestKey,
    requestHash: requestHash(secret, JSON.stringify([reservationReference, input.bookingEmail, input.phone ?? "", input.reason])),
    activeRequestKey: requestHash(secret, `active:${input.bookingEmail}:${reservationReference}`),
    reservationReference,
    bookingEmail: input.bookingEmail,
    phone: input.phone || null,
    reason: input.reason,
    acknowledgedAt: now,
    requestedAt: now,
    buckets: [rateBucket("email", input.bookingEmail, 5, secret, now), rateBucket("ip", ip, 30, secret, now)]
      .sort((a, b) => a.key.localeCompare(b.key)),
  };
}
export interface RateLimitTransaction {
  incrementBucket(bucket: { key: string; expiresAt: number }): Promise<number>;
}
export interface IntakeTransaction extends RateLimitTransaction {
  exists(requestKey: string, activeRequestKey: string): Promise<boolean>;
  insert(values: Omit<ReturnType<typeof prepareRequest>, "buckets">): Promise<void>;
}
/** Commit all counters, including throttled attempts; callers must not throw until the transaction commits. */
export async function consumeRateLimits(buckets: ReturnType<typeof prepareLookup>["buckets"], tx: RateLimitTransaction) {
  let throttled = false;
  for (const bucket of buckets) {
    const attempts = await tx.incrementBucket(bucket);
    if (!Number.isSafeInteger(attempts) || attempts < 1) throw new Error("Request rate limiting is unavailable");
    if (attempts > bucket.limit) throttled = true;
  }
  return throttled;
}
/** No booking lookup: matching/nonmatching references follow exactly the same path. */
export async function receiveRequest(prepared: ReturnType<typeof prepareRequest>, tx: IntakeTransaction) {
  if (await consumeRateLimits(prepared.buckets, tx)) return { throttled: true as const };
  if (!await tx.exists(prepared.requestKey, prepared.activeRequestKey)) {
    const { buckets: _buckets, ...values } = prepared;
    await tx.insert(values);
  }
  return { throttled: false as const, receipt: CANCELLATION_REQUEST_RECEIPT };
}
