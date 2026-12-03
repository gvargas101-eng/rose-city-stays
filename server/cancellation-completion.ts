import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import Stripe from "stripe";
import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { getDb } from "./db";
import {
  bookings,
  bookingChanges,
  bookingExtensions,
  manualBookingLinks,
  properties,
  siteSettings,
  type Booking,
} from "../drizzle/schema";
import {
  bookingCancellationPolicies,
  cancellationCompletions,
  cancellationRequests,
} from "../drizzle/cancellation-schema";
import {
  cancellationDaysBeforeArrival,
  cancellationRefundCents,
  cancellationRefundPercent,
  type CancellationCompletionResult,
  type CancellationPreview,
} from "../shared/cancellationCompletion";
import {
  hostawayCancellationKey,
  isHostawayReservationCancelled,
} from "../shared/bookingCancellation";
import {
  getCancellationEmailConfig,
  formatCancellationEmails,
  sendCancellationEmail,
} from "./cancellation-email";
import {
  cancelRequestedReservation,
  readCancellationCharges,
  readCancellationReservation,
  outstandingCancellationCharges,
} from "./cancellation-provider";
import {
  cancellationMoneyCents,
  verifyCancellationRefund,
} from "./cancellation-finance";
import { resolveCancellationReviewPolicy } from "./cancellation-policy-review";
import { ENV } from "./_core/env";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type Operation = typeof cancellationCompletions.$inferSelect;
export interface ManualCancellationFinance {
  policyText: string;
  refundCents: number;
  evidence: string;
}
type SavedQuote = CancellationPreview & {
  manualFinance?: ManualCancellationFinance;
  useWebsitePolicy?: boolean;
  refundOverrideCents?: number;
  paymentIntentId: string | null;
  depositIntentId: string | null;
  fingerprint: string;
};
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, {
  apiVersion: "2026-04-22.dahlia",
  timeout: 15000,
  maxNetworkRetries: 1,
});
const fail = (message: string) =>
  new TRPCError({ code: "BAD_REQUEST", message });
const email = (value: unknown) =>
  String(value ?? "")
    .trim()
    .toLowerCase();
const date = (value: number) => new Date(value).toISOString().slice(0, 10);
const signature = (quote: Omit<SavedQuote, "token"> | SavedQuote) =>
  createHmac("sha256", ENV.cookieSecret)
    .update(JSON.stringify({ ...quote, token: "", existing: null }))
    .digest("hex");
const quoteOf = (row: Operation): SavedQuote => JSON.parse(row.quoteJson);

async function database(): Promise<Db> {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  return db;
}
function result(row: Operation): CancellationCompletionResult {
  const quote = quoteOf(row);
  return {
    id: row.id,
    requestId: row.requestId,
    bookingId: row.bookingId,
    state: row.state as CancellationCompletionResult["state"],
    reservation: row.reservation as any,
    refund: row.refund as any,
    refundCents: quote.finance.refundCents,
    refundId: row.refundId,
    collections: row.collections as any,
    deposit: row.deposit as any,
    guestEmail: row.guestEmail as any,
    ownerEmail: row.ownerEmail as any,
    error: row.error,
  };
}

export async function cancellationCandidates(requestId: number) {
  const db = await database();
  const [request] = await db
    .select()
    .from(cancellationRequests)
    .where(eq(cancellationRequests.id, requestId))
    .limit(1);
  if (!request) throw fail("Cancellation request not found.");
  const rows = await db
    .select({
      id: bookings.id,
      propertyId: bookings.propertyId,
      guestName: bookings.guestName,
      guestEmail: bookings.guestEmail,
      checkIn: bookings.checkIn,
      checkOut: bookings.checkOut,
      status: bookings.status,
    })
    .from(bookings)
    .where(
      and(
        sql`lower(trim(${bookings.guestEmail})) = ${email(request.bookingEmail)}`,
        inArray(bookings.bookingSource, ["website", "owner"]),
        sql`${bookings.hostawayReservationId} is not null`
      )
    )
    .orderBy(desc(bookings.checkIn))
    .limit(100);
  const active = rows.filter(row => ["paid", "confirmed"].includes(row.status));
  const reference = request.reservationReference.trim();
  const exact = active.filter(
    row =>
      reference === String(row.id) ||
      reference === `#${row.id}` ||
      reference === `RCS-${row.id}`
  );
  return {
    bookings: rows,
    suggestedBookingId:
      exact.length === 1
        ? exact[0].id
        : active.length === 1
          ? active[0].id
          : null,
  };
}

function verifyMatch(booking: Booking, reservation: Record<string, any>) {
  if (
    String(reservation.id) !== booking.hostawayReservationId ||
    Number(reservation.listingMapId) !== booking.hostawayListingId ||
    String(reservation.arrivalDate).slice(0, 10) !== date(booking.checkIn) ||
    String(reservation.departureDate).slice(0, 10) !== date(booking.checkOut) ||
    !email(booking.guestEmail) ||
    email(reservation.guestEmail) !== email(booking.guestEmail)
  ) {
    throw fail(
      "The current Hostaway reservation, stay dates or original guest email does not match this website booking. Review the booking before approving."
    );
  }
  if (
    /airbnb|vrbo|booking\.com|expedia/i.test(
      String(reservation.channelName ?? reservation.channel ?? "")
    )
  ) {
    throw fail(
      "This reservation belongs to another booking platform. Cancel through its original platform."
    );
  }
}

export async function previewCancellation(input: {
  requestId: number;
  bookingId: number;
  manualFinance?: ManualCancellationFinance;
  useWebsitePolicy?: boolean;
  refundOverrideCents?: number;
  expiresAt?: number;
}): Promise<SavedQuote> {
  if (input.manualFinance && input.refundOverrideCents !== undefined)
    throw fail(
      "Choose either a dollar-only override or advanced documented terms, not both."
    );
  const db = await database();
  const [request] = await db
    .select()
    .from(cancellationRequests)
    .where(eq(cancellationRequests.id, input.requestId))
    .limit(1);
  const [booking] = await db
    .select()
    .from(bookings)
    .where(eq(bookings.id, input.bookingId))
    .limit(1);
  if (
    !request ||
    !booking ||
    !["website", "owner"].includes(booking.bookingSource) ||
    !booking.hostawayReservationId
  )
    throw fail("Select a linked direct website reservation.");
  if (email(request.bookingEmail) !== email(booking.guestEmail))
    throw fail(
      "The request email does not match the original website booking email."
    );
  const [existing] = await db
    .select()
    .from(cancellationCompletions)
    .where(eq(cancellationCompletions.bookingId, booking.id))
    .limit(1);
  if (existing) {
    if (existing.requestId !== request.id)
      throw fail(
        "This reservation already has a cancellation operation under another request. Open its original request to resume it."
      );
    return { ...quoteOf(existing), existing: result(existing) };
  }
  if (!["paid", "confirmed"].includes(booking.status))
    throw fail(
      "Only active confirmed direct reservations can enter this approval workflow."
    );
  if (["declined", "resolved"].includes(request.status))
    throw fail("This request is already closed.");
  const [
    reservation,
    charges,
    policies,
    links,
    changes,
    extensions,
    propertyRows,
  ] = await Promise.all([
    readCancellationReservation(booking.hostawayReservationId),
    readCancellationCharges(booking.hostawayReservationId),
    db
      .select()
      .from(bookingCancellationPolicies)
      .where(eq(bookingCancellationPolicies.bookingId, booking.id))
      .limit(1),
    db
      .select()
      .from(manualBookingLinks)
      .where(eq(manualBookingLinks.bookingId, booking.id)),
    db
      .select()
      .from(bookingChanges)
      .where(eq(bookingChanges.bookingId, booking.id)),
    db
      .select()
      .from(bookingExtensions)
      .where(eq(bookingExtensions.bookingId, booking.id)),
    db
      .select({ name: properties.name })
      .from(properties)
      .where(
        and(
          eq(properties.slug, booking.propertyId),
          eq(properties.hostawayListingId, booking.hostawayListingId)
        )
      )
      .limit(1),
  ]);
  verifyMatch(booking, reservation);
  const blockers: string[] = [];
  if (isHostawayReservationCancelled(reservation))
    blockers.push(
      "Hostaway is already canceled without a website approval record. Reconcile its existing cancellation and money before creating a new operation."
    );
  if (
    changes.some(row => ["quoted", "payment_link_sent"].includes(row.status)) ||
    extensions.some(row =>
      ["pending", "payment_link_sent"].includes(row.status)
    )
  )
    blockers.push(
      "A stay change or extension is still open. Finish or close that operation before canceling."
    );
  // A manual-link snapshot may predate the final booking attachment. Resolve it read-only.
  const linkPolicies = links.length
    ? await db
        .select()
        .from(bookingCancellationPolicies)
        .where(
          inArray(
            bookingCancellationPolicies.manualLinkId,
            links.map(link => link.id)
          )
        )
    : [];
  const policy = resolveCancellationReviewPolicy({
    snapshots: [
      ...policies,
      ...linkPolicies.filter(
        row => !policies.some(existing => existing.id === row.id)
      ),
    ],
    requestedAt: request.requestedAt,
    useWebsitePolicy: input.useWebsitePolicy,
    manual: input.manualFinance,
  });
  if (policy.blocker) blockers.push(policy.blocker);
  const days = cancellationDaysBeforeArrival(
    booking.checkIn,
    request.requestedAt
  );
  const recognized = policy.recognized;
  const percent = recognized ? cancellationRefundPercent(days) : null;
  let finance: CancellationPreview["finance"] = {
    automatic: false,
    refundCents: null,
    nightlyCents: null,
    paidCents: null,
    suggestedRefundCents: null,
    calculationSource: "booking",
    explanation:
      "The original policy or actual received nightly allocation requires documented owner review.",
  };
  let paymentIntentId: string | null = null;
  const standardPricing =
    booking.bookingSource === "website" &&
    !links.length &&
    !changes.length &&
    !extensions.length;
  if (recognized && standardPricing) {
    try {
      const nightly =
        cancellationMoneyCents(booking.subtotal) -
        cancellationMoneyCents(booking.discountCodeAmount ?? "0");
      if (nightly < 0) throw new Error("Invalid nightly basis");
      const calculated = cancellationRefundCents(nightly, percent!);
      finance = {
        ...finance,
        nightlyCents: nightly,
        refundCents: calculated,
        suggestedRefundCents: calculated,
        explanation:
          "Calculated from the booking's nightly subtotal after discounts and the original request date. Cleaning, tax, other fees and the separate deposit are excluded. This calculation alone does not verify funds received or authorize an automatic refund.",
      };
    } catch {
      finance.explanation =
        "The stored nightly allocation needs owner review. Enter the dollar amount without retyping the displayed policy.";
    }
  }
  if (recognized && percent === 0) {
    finance = {
      ...finance,
      automatic: true,
      refundCents: 0,
      suggestedRefundCents: 0,
      explanation:
        "The displayed approved policy provides no nightly refund for this request date. This does not claim the reservation was fully paid or waive outstanding collection checks.",
    };
  } else if (recognized && standardPricing) {
    try {
      const verified = await verifyCancellationRefund(
        stripe,
        booking,
        percent!
      );
      finance = {
        automatic: true,
        refundCents: verified.refundCents,
        nightlyCents: verified.nightlyCents,
        paidCents: verified.paidCents,
        suggestedRefundCents: verified.refundCents,
        calculationSource: "verified_receipt",
        explanation:
          "Verified original captured USD Stripe receipt and discounted lodging line. Cleaning, tax, other fees and the separate deposit are excluded.",
      };
      paymentIntentId = verified.paymentIntentId;
    } catch {
      finance.explanation +=
        " The original captured payment could not be independently verified for automatic refunding. The displayed amount is a policy calculation only; complete any positive refund through the original payment channel and record its confirmation.";
    }
  }
  if (input.manualFinance) {
    finance = {
      ...finance,
      automatic: input.manualFinance.refundCents === 0,
      refundCents: input.manualFinance.refundCents,
      calculationSource: "manual",
      explanation: `Owner-reviewed historical policy and exact refund outcome: ${input.manualFinance.evidence}. ${input.manualFinance.refundCents > 0 ? "Refund must be completed through its original collection channel and recorded separately; this approval does not automatically move that amount." : "Owner explicitly confirmed no refund is due."}`,
    };
    paymentIntentId = null;
  } else if (input.refundOverrideCents !== undefined) {
    if (!policy.text || policy.blocker)
      throw fail(
        "Resolve the displayed cancellation policy before approving a dollar override."
      );
    if (
      !Number.isSafeInteger(input.refundOverrideCents) ||
      input.refundOverrideCents < 0 ||
      input.refundOverrideCents > 100000000
    )
      throw fail("Enter a valid non-negative refund amount.");
    finance = {
      ...finance,
      automatic: input.refundOverrideCents === 0,
      refundCents: input.refundOverrideCents,
      calculationSource: "manual",
      explanation: `Owner-entered refund amount using the displayed policy. ${input.refundOverrideCents > 0 ? "Complete this amount through the original payment channel and record its confirmation; no automatic refund is authorized by this override." : "Owner explicitly confirmed no refund is due."}`,
    };
    paymentIntentId = null;
  }
  if (finance.refundCents === null) {
    blockers.push(
      "The nightly allocation needs owner review for this manual/changed booking. Enter the refund dollar amount; the resolved policy does not need to be retyped."
    );
  }
  const details = outstandingCancellationCharges(charges);
  let depositStatus = "No website deposit intent recorded";
  let depositFollowUp = false;
  if (booking.depositHoldIntentId) {
    const deposit = await stripe.paymentIntents.retrieve(
      booking.depositHoldIntentId
    );
    depositStatus = deposit.status;
    depositFollowUp = ![
      "canceled",
      "requires_capture",
      "requires_payment_method",
      "requires_confirmation",
      "requires_action",
    ].includes(deposit.status);
    if (
      deposit.currency !== "usd" ||
      deposit.id !== booking.depositHoldIntentId
    )
      throw fail("The separate deposit could not be verified.");
  }
  const sender = await getCancellationEmailConfig();
  if (!sender.configured)
    blockers.push(
      "Automated email sender is not configured. Finish secure email setup before approving a live cancellation."
    );
  const quote: SavedQuote = {
    requestId: request.id,
    requestedAt: request.requestedAt,
    booking: {
      id: booking.id,
      propertyId: booking.propertyId,
      propertyName: propertyRows[0]?.name?.trim() || booking.propertyId,
      guestName: booking.guestName,
      guestEmail: email(booking.guestEmail),
      checkIn: booking.checkIn,
      checkOut: booking.checkOut,
      hostawayReservationId: booking.hostawayReservationId,
    },
    policy: {
      text: policy.text,
      source: policy.source,
      daysBeforeArrival: days,
      refundPercent:
        input.manualFinance ||
        (input.refundOverrideCents !== undefined &&
          input.refundOverrideCents !== finance.suggestedRefundCents)
          ? null
          : percent,
      evidence: policy.evidence,
    },
    finance,
    collections: { requiresFollowUp: details.length > 0, details },
    deposit: { status: depositStatus, requiresFollowUp: depositFollowUp },
    email: sender,
    blockers,
    token: "",
    expiresAt: input.expiresAt ?? Date.now() + 15 * 60000,
    existing: null,
    ...(input.manualFinance ? { manualFinance: input.manualFinance } : {}),
    ...(input.useWebsitePolicy ? { useWebsitePolicy: true } : {}),
    ...(input.refundOverrideCents !== undefined
      ? { refundOverrideCents: input.refundOverrideCents }
      : {}),
    paymentIntentId,
    depositIntentId: booking.depositHoldIntentId,
    fingerprint: JSON.stringify({
      updatedAt: booking.updatedAt.getTime(),
      requestStatus: request.status,
      requestedAt: request.requestedAt,
      checkout: booking.stripeCheckoutSessionId,
      intent: booking.stripePaymentIntentId,
      links: links.map(row => [
        row.id,
        row.status,
        row.stripeCheckoutSessionId,
      ]),
      changes: changes.map(row => [row.id, row.status]),
      extensions: extensions.map(row => [row.id, row.status]),
    }),
  };
  quote.token = signature(quote);
  return quote;
}

export async function approveCancellation(
  input: {
    requestId: number;
    bookingId: number;
    token: string;
    expiresAt: number;
    contactVerified: true;
    partialCompletionApproved: boolean;
    notes: string;
    manualFinance?: ManualCancellationFinance;
    useWebsitePolicy?: boolean;
    refundOverrideCents?: number;
  },
  actor: string
) {
  const db = await database();
  const [previous] = await db
    .select()
    .from(cancellationCompletions)
    .where(eq(cancellationCompletions.requestId, input.requestId))
    .limit(1);
  if (previous) {
    if (previous.bookingId !== input.bookingId)
      throw fail("This request is already linked to another reservation.");
    return resumeCancellation(input.requestId);
  }
  if (input.expiresAt < Date.now() || input.expiresAt > Date.now() + 16 * 60000)
    throw fail("This review expired. Refresh the preview before approving.");
  const quote = await previewCancellation(input);
  if (quote.existing) return resumeCancellation(input.requestId);
  const expected = Buffer.from(quote.token, "hex"),
    supplied = Buffer.from(input.token, "hex");
  if (
    expected.length !== supplied.length ||
    !timingSafeEqual(expected, supplied)
  )
    throw fail(
      "Reservation, payment, deposit or review details changed. Refresh the preview before approving."
    );
  if (quote.blockers.length) throw fail(quote.blockers.join(" "));
  const partial =
    !quote.finance.automatic ||
    quote.collections.requiresFollowUp ||
    quote.deposit.requiresFollowUp;
  if (partial && !input.partialCompletionApproved)
    throw fail(
      "Explicitly approve the listed follow-up items before canceling the reservation."
    );
  const approvalNotes = [
    `Owner verified the original booking contact and confirmed the exact reservation. Policy basis: ${quote.policy.source ?? "saved review"}. Request date: ${new Date(quote.requestedAt ?? JSON.parse(quote.fingerprint).requestedAt).toISOString()}. Days before arrival: ${quote.policy.daysBeforeArrival}. Approved refund (USD cents): ${quote.finance.refundCents ?? "unknown"}.`,
    input.notes.trim(),
  ]
    .filter(Boolean)
    .join("\n");
  await db.transaction(async tx => {
    const [booking] = await tx
      .select()
      .from(bookings)
      .where(eq(bookings.id, input.bookingId))
      .limit(1)
      .for("update");
    const [request] = await tx
      .select()
      .from(cancellationRequests)
      .where(eq(cancellationRequests.id, input.requestId))
      .limit(1)
      .for("update");
    if (
      !booking ||
      !request ||
      !["paid", "confirmed"].includes(booking.status) ||
      ["declined", "resolved"].includes(request.status) ||
      booking.hostawayReservationId !== quote.booking.hostawayReservationId ||
      booking.updatedAt.getTime() !== JSON.parse(quote.fingerprint).updatedAt
    )
      throw fail("The booking changed during approval. Refresh the review.");
    const frozen = JSON.parse(quote.fingerprint);
    const currentChanges = await tx
      .select()
      .from(bookingChanges)
      .where(eq(bookingChanges.bookingId, input.bookingId));
    const currentExtensions = await tx
      .select()
      .from(bookingExtensions)
      .where(eq(bookingExtensions.bookingId, input.bookingId));
    const currentLinks = await tx
      .select()
      .from(manualBookingLinks)
      .where(eq(manualBookingLinks.bookingId, input.bookingId));
    if (
      JSON.stringify(currentChanges.map(row => [row.id, row.status])) !==
        JSON.stringify(frozen.changes) ||
      JSON.stringify(currentExtensions.map(row => [row.id, row.status])) !==
        JSON.stringify(frozen.extensions) ||
      JSON.stringify(
        currentLinks.map(row => [
          row.id,
          row.status,
          row.stripeCheckoutSessionId,
        ])
      ) !== JSON.stringify(frozen.links)
    )
      throw fail(
        "A stay change, extension or payment link changed during approval. Refresh the preview."
      );
    await tx
      .insert(cancellationCompletions)
      .values({
        requestId: input.requestId,
        bookingId: input.bookingId,
        hostawayReservationId: quote.booking.hostawayReservationId,
        quoteJson: JSON.stringify(quote),
        approvedBy: actor.slice(0, 128),
        approvedAt: Date.now(),
        notes: approvalNotes,
        partialCompletionApproved: input.partialCompletionApproved ? 1 : 0,
      })
      .onDuplicateKeyUpdate({
        set: { id: sql`${cancellationCompletions.id}` },
      });
    const [saved] = await tx
      .select()
      .from(cancellationCompletions)
      .where(eq(cancellationCompletions.bookingId, input.bookingId))
      .limit(1);
    if (saved.requestId !== input.requestId)
      throw fail(
        "Another cancellation request already owns this reservation. Open that request to resume safely."
      );
    await tx
      .update(cancellationRequests)
      .set({
        status: "reviewed",
        reviewNotes: approvalNotes,
        reviewedBy: actor.slice(0, 128),
        reviewedAt: Date.now(),
      })
      .where(eq(cancellationRequests.id, input.requestId));
  });
  return resumeCancellation(input.requestId);
}

/** Durable lease is committed before remote work; network effects are never presumed transactional. */
export async function resumeCancellation(
  requestId: number
): Promise<CancellationCompletionResult> {
  const db = await database();
  const lease = randomUUID();
  const op = await db.transaction(async tx => {
    const [row] = await tx
      .select()
      .from(cancellationCompletions)
      .where(eq(cancellationCompletions.requestId, requestId))
      .limit(1)
      .for("update");
    if (!row) throw fail("Approve this cancellation before resuming it.");
    if (row.leaseUntil && row.leaseUntil > Date.now())
      throw fail(
        "Cancellation processing is already running. Refresh the preview shortly; do not approve again."
      );
    if (row.state === "completed") return row;
    await tx
      .update(cancellationCompletions)
      .set({
        leaseToken: lease,
        leaseUntil: Date.now() + 10 * 60000,
        error: null,
      })
      .where(eq(cancellationCompletions.id, row.id));
    return { ...row, error: null, leaseToken: lease };
  });
  if (op.state === "completed") return result(op);
  const quote = quoteOf(op);
  const save = async (values: Partial<Operation>) => {
    const next = { leaseUntil: Date.now() + 10 * 60000, ...values };
    const updated = await db
      .update(cancellationCompletions)
      .set(next)
      .where(
        and(
          eq(cancellationCompletions.id, op.id),
          eq(cancellationCompletions.leaseToken, lease)
        )
      );
    if (Number((updated as any)[0]?.affectedRows) !== 1)
      throw new TRPCError({
        code: "CONFLICT",
        message:
          "Cancellation worker ownership changed. This worker stopped without starting further actions; refresh the saved operation.",
      });
    Object.assign(op, next);
  };
  let safeToNotify = false;
  let requiredCheckFailed = false;
  try {
    const [booking] = await db
      .select()
      .from(bookings)
      .where(eq(bookings.id, op.bookingId))
      .limit(1);
    if (!booking || booking.hostawayReservationId !== op.hostawayReservationId)
      throw fail(
        "The canonical reservation changed. Review it before continuing."
      );
    if (
      booking.propertyId !== quote.booking.propertyId ||
      booking.checkIn !== quote.booking.checkIn ||
      booking.checkOut !== quote.booking.checkOut ||
      email(booking.guestEmail) !== quote.booking.guestEmail
    )
      throw fail(
        "The original stay or guest contact changed after approval. No further provider or email action was started."
      );
    const current = await readCancellationReservation(op.hostawayReservationId);
    verifyMatch(booking, current);
    if (op.reservation !== "verified") {
      await save({});
      await cancelRequestedReservation(op.hostawayReservationId);
      await db.transaction(async tx => {
        await tx
          .update(bookings)
          .set({ status: "cancelled" })
          .where(
            and(
              eq(bookings.id, op.bookingId),
              eq(bookings.hostawayReservationId, op.hostawayReservationId)
            )
          );
        await tx
          .insert(siteSettings)
          .values({
            key: hostawayCancellationKey(op.hostawayReservationId),
            value: "cancelled",
          })
          .onDuplicateKeyUpdate({ set: { value: "cancelled" } });
        await tx
          .update(manualBookingLinks)
          .set({ status: "revoked" })
          .where(
            and(
              eq(manualBookingLinks.bookingId, op.bookingId),
              eq(manualBookingLinks.status, "active")
            )
          );
      });
      await save({ reservation: "verified" });
      safeToNotify = true;
    } else if (!isHostawayReservationCancelled(current))
      throw fail(
        "Hostaway is no longer canceled. Review provider state before any further action."
      );
    else safeToNotify = true;

    // Expire every issued website collection path that is still open. Never infer unpaid from missing ledger receipts.
    await save({ collections: "pending" });
    const links = await db
      .select()
      .from(manualBookingLinks)
      .where(eq(manualBookingLinks.bookingId, op.bookingId));
    const sessions = new Set(
      [
        booking.stripeCheckoutSessionId,
        ...links.map(link => link.stripeCheckoutSessionId),
      ].filter((id): id is string => Boolean(id))
    );
    let websiteFollowUp = false;
    for (const id of Array.from(sessions)) {
      let session = await stripe.checkout.sessions.retrieve(id);
      if (session.status === "open") {
        await save({});
        try {
          await stripe.checkout.sessions.expire(id);
        } catch {
          /* Read the resulting terminal state even after a timeout. */
        }
        session = await stripe.checkout.sessions.retrieve(id);
        if (session.status !== "expired") websiteFollowUp = true;
      }
      if (session.payment_status === "unpaid" && session.status !== "expired")
        websiteFollowUp = true;
      if (
        session.payment_status === "paid" &&
        id !== booking.stripeCheckoutSessionId &&
        !quote.finance.automatic
      )
        websiteFollowUp = true;
    }
    const outstanding = outstandingCancellationCharges(
      await readCancellationCharges(op.hostawayReservationId)
    );
    await save({
      collections:
        websiteFollowUp || outstanding.length ? "follow_up" : "verified",
    });

    if (!["verified", "not_required"].includes(op.refund)) {
      if (quote.finance.refundCents === 0)
        await save({ refund: "not_required" });
      else if (
        !quote.finance.automatic ||
        !quote.paymentIntentId ||
        quote.finance.refundCents == null
      )
        await save({ refund: "follow_up" });
      else {
        let refund: Stripe.Refund | undefined;
        const refunds = await stripe.refunds.list({
          payment_intent: quote.paymentIntentId,
          limit: 100,
        });
        if (refunds.has_more)
          throw fail("Refund history cannot be fully reconciled.");
        refund = refunds.data.find(
          item => item.metadata?.cancellationOperationId === String(op.id)
        );
        if (!refund) {
          if (refunds.data.length)
            throw fail(
              "A different refund appeared after approval. Finance review is required before sending another refund."
            );
          await save({});
          refund = await stripe.refunds.create(
            {
              payment_intent: quote.paymentIntentId,
              amount: quote.finance.refundCents,
              reason: "requested_by_customer",
              metadata: {
                cancellationOperationId: String(op.id),
                bookingId: String(op.bookingId),
              },
            },
            { idempotencyKey: `rcs-cancellation-${op.id}-refund-v1` }
          );
        }
        if (
          refund.amount !== quote.finance.refundCents ||
          refund.currency !== "usd"
        )
          throw fail("The provider refund does not match the approved amount.");
        const nextRefund =
          refund.status === "succeeded"
            ? "verified"
            : refund.status === "failed" || refund.status === "canceled"
              ? "failed"
              : "pending";
        const changedOutcome = op.refund !== nextRefund;
        await save({
          refundId: refund.id,
          refund: nextRefund,
          ...(changedOutcome && op.guestEmail === "accepted"
            ? { guestEmail: "pending", guestMessageId: null }
            : {}),
          ...(changedOutcome && op.ownerEmail === "accepted"
            ? { ownerEmail: "pending", ownerMessageId: null }
            : {}),
        });
      }
    }
    if (quote.depositIntentId) {
      await save({ deposit: "pending" });
      let deposit = await stripe.paymentIntents.retrieve(quote.depositIntentId);
      if (
        [
          "requires_capture",
          "requires_payment_method",
          "requires_confirmation",
          "requires_action",
        ].includes(deposit.status)
      ) {
        await save({});
        try {
          await stripe.paymentIntents.cancel(
            deposit.id,
            {},
            { idempotencyKey: `rcs-cancellation-${op.id}-deposit-v1` }
          );
        } catch {
          /* Fresh provider read decides release status. */
        }
        deposit = await stripe.paymentIntents.retrieve(deposit.id);
      }
      await save({
        deposit: deposit.status === "canceled" ? "verified" : "follow_up",
      });
      if (deposit.status === "canceled")
        await db
          .update(bookings)
          .set({ depositHoldStatus: "released" })
          .where(eq(bookings.id, op.bookingId));
    } else await save({ deposit: "not_required" });
  } catch (error) {
    requiredCheckFailed = true;
    await save({
      state: "follow_up",
      error:
        error instanceof TRPCError
          ? error.message
          : "A provider step could not be confirmed. Completed steps are saved; use Resume to reconcile safely.",
    });
  }
  try {
    if (safeToNotify && op.reservation === "verified") {
      // Persist sending BEFORE SMTP. A crash/ambiguous send is not automatically resent.
      const messages = formatCancellationEmails({
        ...quote.booking,
        bookingId: op.bookingId,
        // Older saved quotes already preserve this timestamp inside their signed fingerprint.
        requestedAt:
          quote.requestedAt ?? JSON.parse(quote.fingerprint).requestedAt,
        refundPercent: quote.policy.refundPercent,
        policySource: quote.policy.source,
        policyText: quote.policy.text,
        refundCents: quote.finance.refundCents,
        refundStatus:
          !quote.finance.automatic && op.refund === "verified"
            ? "external_confirmed"
            : op.refund,
        collectionsStatus: op.collections,
        depositStatus: op.deposit,
        reservationStatus: op.reservation,
      });
      const sender = await getCancellationEmailConfig();
      for (const recipient of ["guest", "owner"] as const) {
        const field = recipient === "guest" ? "guestEmail" : "ownerEmail";
        const idField =
          recipient === "guest" ? "guestMessageId" : "ownerMessageId";
        if (op[field] === "accepted") continue;
        if (["sending", "uncertain"].includes(op[field])) {
          await save({ [field]: "uncertain" });
          continue;
        }
        if (
          !sender.configured ||
          !quote.email.owner ||
          sender.from !== quote.email.from
        )
          throw fail(
            "The approved email sender is unavailable or changed; reservation and financial outcomes remain saved. Restore email setup and resume."
          );
        await save({
          [field]: "sending",
          [idField]: `<cancellation-${op.id}-${recipient}-${op.refund}@rosecitystays.com>`,
        });
        try {
          const sent = await sendCancellationEmail({
            to:
              recipient === "guest"
                ? quote.booking.guestEmail
                : quote.email.owner,
            ...messages[recipient],
            messageKey: `cancellation-${op.id}-${recipient}-${op.refund}`,
          });
          await save({ [field]: "accepted", [idField]: sent.messageId });
        } catch (error) {
          const uncertain = ![
            "CANCELLATION_EMAIL_NOT_CONFIGURED",
            "CANCELLATION_EMAIL_INVALID_INPUT",
            "CANCELLATION_EMAIL_SETUP_FAILED",
            "CANCELLATION_EMAIL_NOT_ACCEPTED",
          ].includes((error as { code?: string })?.code ?? "");
          await save({
            [field]: uncertain ? "uncertain" : "failed",
            error: uncertain
              ? "An email attempt could not be confirmed. Check the sending mailbox before manually resending; cancellation and financial steps remain saved."
              : "The email provider did not accept this message. Correct email setup and resume; completed cancellation and financial steps remain saved.",
          });
        }
      }
    }
    const complete =
      !requiredCheckFailed &&
      safeToNotify &&
      op.reservation === "verified" &&
      ["verified", "not_required"].includes(op.refund) &&
      op.collections === "verified" &&
      ["verified", "not_required"].includes(op.deposit) &&
      op.guestEmail === "accepted" &&
      op.ownerEmail === "accepted";
    await save({
      state: complete ? "completed" : "follow_up",
      ...(complete ? { error: null } : {}),
    });
    await db
      .update(cancellationRequests)
      .set({
        status: complete ? "resolved" : "reviewed",
        reviewedAt: Date.now(),
        ...(complete ? { activeRequestKey: null } : {}),
      })
      .where(eq(cancellationRequests.id, requestId));
  } catch (error) {
    await save({
      state: "follow_up",
      error:
        error instanceof TRPCError
          ? error.message
          : "The cancellation is saved, but notification or request synchronization needs follow-up. Resume after correcting setup.",
    });
  } finally {
    await save({ leaseUntil: null, leaseToken: null });
  }
  return result(op);
}

/** Owner attests to an already executed refund; this never initiates an external payment. */
export async function recordExternalCancellationRefund(input: {
  requestId: number;
  reference: string;
  notes: string;
}) {
  const db = await database();
  await db.transaction(async tx => {
    const [op] = await tx
      .select()
      .from(cancellationCompletions)
      .where(eq(cancellationCompletions.requestId, input.requestId))
      .limit(1)
      .for("update");
    if (
      !op ||
      op.reservation !== "verified" ||
      op.refund !== "follow_up" ||
      quoteOf(op).finance.automatic ||
      !(quoteOf(op).finance.refundCents! > 0)
    )
      throw fail(
        "Only a known owner-reviewed external refund awaiting follow-up can be recorded here."
      );
    if (op.leaseUntil && op.leaseUntil > Date.now())
      throw fail("Cancellation processing is running. Try after it finishes.");
    await tx
      .update(cancellationCompletions)
      .set({
        refund: "verified",
        notes: `${op.notes}\nExternal refund confirmation: ${input.reference}\n${input.notes}`,
        guestEmail: "pending",
        ownerEmail: "pending",
        guestMessageId: null,
        ownerMessageId: null,
      })
      .where(eq(cancellationCompletions.id, op.id));
  });
  return resumeCancellation(input.requestId);
}

/** Reconcile an uncertain SMTP attempt only after the owner checked the sending mailbox/provider. */
export async function reconcileCancellationEmail(input: {
  requestId: number;
  recipient: "guest" | "owner";
  outcome: "accepted" | "not_sent";
  notes: string;
}) {
  const db = await database();
  await db.transaction(async tx => {
    const [op] = await tx
      .select()
      .from(cancellationCompletions)
      .where(eq(cancellationCompletions.requestId, input.requestId))
      .limit(1)
      .for("update");
    if (!op || op.reservation !== "verified")
      throw fail(
        "No verified cancellation is available for email reconciliation."
      );
    if (op.leaseUntil && op.leaseUntil > Date.now())
      throw fail(
        "Cancellation processing is still running. Wait before reconciling email."
      );
    const field = input.recipient === "guest" ? "guestEmail" : "ownerEmail";
    if (!["sending", "uncertain"].includes(op[field]))
      throw fail(
        "Only an uncertain email attempt requires manual reconciliation."
      );
    await tx
      .update(cancellationCompletions)
      .set({
        [field]: input.outcome === "accepted" ? "accepted" : "pending",
        notes: `${op.notes}\nOwner reconciled ${input.recipient} email as ${input.outcome}: ${input.notes}`,
      })
      .where(eq(cancellationCompletions.id, op.id));
  });
  return resumeCancellation(input.requestId);
}
