import type Stripe from "stripe";
import type { Booking } from "../drizzle/schema";
import { cancellationRefundCents } from "../shared/cancellationCompletion";

export function cancellationMoneyCents(value: string | number | null): number {
  const n = Number(value);
  if (
    value == null ||
    !Number.isFinite(n) ||
    n < 0 ||
    !Number.isSafeInteger(Math.round(n * 100))
  )
    throw new Error("Invalid stored monetary amount");
  return Math.round(n * 100);
}

/** No booking-total assumption: verify the actual original captured receipt and lodging line. */
export async function verifyCancellationRefund(
  stripe: Stripe,
  booking: Booking,
  refundPercent: number
) {
  if (!booking.stripeCheckoutSessionId || !booking.stripePaymentIntentId)
    throw new Error("The original Stripe receipt is not linked.");
  const session = await stripe.checkout.sessions.retrieve(
    booking.stripeCheckoutSessionId
  );
  const intent = await stripe.paymentIntents.retrieve(
    booking.stripePaymentIntentId,
    { expand: ["latest_charge"] }
  );
  const sessionIntent =
    typeof session.payment_intent === "string"
      ? session.payment_intent
      : session.payment_intent?.id;
  const total = cancellationMoneyCents(booking.totalAmount);
  if (
    session.id !== booking.stripeCheckoutSessionId ||
    sessionIntent !== intent.id ||
    intent.id !== booking.stripePaymentIntentId ||
    session.metadata?.bookingId !== String(booking.id) ||
    session.client_reference_id !== String(booking.id) ||
    session.payment_status !== "paid" ||
    session.status !== "complete" ||
    intent.status !== "succeeded" ||
    session.currency !== "usd" ||
    intent.currency !== "usd" ||
    session.amount_total !== total ||
    intent.amount_received !== total
  ) {
    throw new Error(
      "The original paid Stripe receipt does not reconcile with this booking."
    );
  }
  const charge = intent.latest_charge;
  if (
    !charge ||
    typeof charge === "string" ||
    charge.disputed ||
    !charge.paid ||
    !charge.captured ||
    charge.amount_captured !== total ||
    charge.amount_refunded !== 0
  )
    throw new Error(
      "The captured receipt, dispute state or earlier refund requires finance review."
    );
  const refunds = await stripe.refunds.list({
    payment_intent: intent.id,
    limit: 100,
  });
  if (refunds.has_more || refunds.data.length)
    throw new Error(
      "An earlier or pending refund requires component-allocation review."
    );
  const lines = await stripe.checkout.sessions.listLineItems(session.id, {
    limit: 100,
  });
  const lodging = lines.data.filter(line =>
    / — Lodging(?:\s|$)/.test(line.description ?? "")
  );
  const nightly =
    cancellationMoneyCents(booking.subtotal) -
    cancellationMoneyCents(booking.discountCodeAmount ?? "0");
  if (
    nightly < 0 ||
    lines.has_more ||
    lodging.length !== 1 ||
    lodging[0].currency !== "usd" ||
    lodging[0].amount_total !== nightly ||
    lines.data.reduce((sum, line) => sum + line.amount_total, 0) !== total ||
    session.total_details?.amount_discount
  ) {
    throw new Error(
      "The discounted nightly charge cannot be independently verified."
    );
  }
  const refundCents = cancellationRefundCents(nightly, refundPercent);
  if (refundCents > total)
    throw new Error("The refund exceeds verified funds received.");
  return {
    refundCents,
    nightlyCents: nightly,
    paidCents: total,
    paymentIntentId: intent.id,
  };
}
