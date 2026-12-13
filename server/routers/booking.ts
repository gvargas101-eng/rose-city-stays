/**
 * Booking router — handles direct reservations with Stripe Checkout.
 * New flow: createCheckoutSession → redirect to Stripe hosted checkout →
 * checkout.session.completed webhook (or confirmation-page fallback) → Hostaway reservation
 */

import Stripe from "stripe";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { and, asc, eq, isNull, ne } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { publicProcedure, router } from "../_core/trpc";
import { getDb } from "../db";
import {
  bookings,
  customFees,
  properties,
  siteSettings,
  manualBookingLinks,
  upsellAddons,
  discountCodeClaims,
} from "../../drizzle/schema";
import { PROPERTY_TO_HOSTAWAY_ID, getPropertyCalendar } from "../hostaway";
import { createHostawayReservation, recordHostawayStripePayment } from "../hostaway-booking";
import { notifyOwner } from "../_core/notification";
import { validateManualBookingAmounts, type ManualAdjustmentItem } from "../../shared/manualBookingAmounts";
import { getManualBookingStatus, hostawayCancellationKey } from "../../shared/bookingCancellation";
import { createOwnerBalanceCheckout, getOwnerBookingBalance, settleOwnerBookingCheckout, validateOwnerBalanceLink } from "../owner-booking-payments";
import { attachDiscountBooking, issueDiscountCheckout, normalizeDiscountEmail, reconcileDiscountClaims, recordLegacyDiscountSuccess, releaseDiscountClaim, reserveDiscount, settleDiscountClaim } from "../discount-claims";
import { attachManualCancellationPolicy, captureNewCancellationPolicy, getStoredCancellationPolicy, markStoredCancellationPolicyAccepted } from "../booking-cancellation-policy";
import { FUTURE_DIRECT_CANCELLATION_POLICY_TEXT } from "../../shared/cancellationPolicy";
import { withActiveBookingLock } from "../cancellation-guard";
import { calculateLodgingTax, getLodgingTaxLines, parseLodgingTaxSnapshot, TYLER_TAX_RATE } from "../../shared/lodgingTax";
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, {
  apiVersion: "2026-04-22.dahlia",
});

// Legacy fallback cleaning fees (used if DB value is unavailable)
const CLEANING_FEES: Record<string, number> = {
  "the-briar": 150,
  "hospital-district": 125,
  "hollytree-golf-dining": 150,
  "alamo-house": 175,
  "green-acres": 150,
  "legacy-house": 150,
  "azalea-spring-cottage": 125,
  "noir-hollytree": 125,
  "hollytree-king-bed": 125,
  "hollytree-townhouse": 125,
  "cozy-3-bedrooms-walk-to-hospitals-downtown-stanleys": 125,
};

function dollarsToCents(amount: number): number {
  return Math.round(amount * 100);
}

function roundCurrency(amount: number): number {
  return Math.round(amount * 100) / 100;
}

/** Pricing evidence only; never add payment credentials, ID uploads or internal notes. */
function recordedBookingItemization(booking: typeof bookings.$inferSelect) {
  return {
    subtotal: booking.subtotal,
    taxAmount: booking.taxAmount,
    taxSnapshot: booking.taxSnapshot ?? null,
    discountAmount: booking.discountCodeAmount ?? "0",
    discountLabel: booking.discountCodeLabel ?? null,
    addonsSnapshot: booking.addonsSnapshot ?? null,
  };
}

function normalizePaymentIntentId(
  paymentIntent: string | Stripe.PaymentIntent | null
): string | null {
  if (!paymentIntent) return null;
  return typeof paymentIntent === "string" ? paymentIntent : paymentIntent.id;
}

function getBaseUrl(req: { headers: Record<string, unknown> | any }): string {
  const origin = req?.headers?.origin;
  if (typeof origin === "string" && origin.length > 0) return origin;

  const forwardedProto = req?.headers?.["x-forwarded-proto"];
  const forwardedHost = req?.headers?.["x-forwarded-host"];
  const host = forwardedHost || req?.headers?.host;
  const proto = typeof forwardedProto === "string" && forwardedProto.length > 0 ? forwardedProto : "https";

  if (typeof host === "string" && host.length > 0) {
    return `${proto}://${host}`;
  }

  return "https://www.rosecitystays.com";
}

async function getCleaningFee(propertyId: string): Promise<number> {
  const db = await getDb();
  if (!db) return CLEANING_FEES[propertyId] ?? 125;

  const [property] = await db
    .select({ cleaningFee: properties.cleaningFee })
    .from(properties)
    .where(eq(properties.slug, propertyId))
    .limit(1);

  return property ? parseFloat(String(property.cleaningFee)) : (CLEANING_FEES[propertyId] ?? 125);
}

async function getActiveCustomFeeLines(subtotal: number): Promise<Array<{ id: number; name: string; description: string | null; amount: number }>> {
  const db = await getDb();
  if (!db) return [];

  const rows = await db
    .select()
    .from(customFees)
    .where(eq(customFees.active, 1))
    .orderBy(asc(customFees.sortOrder));

  // Extra-guest fees are calculated below from the actual guest count. A legacy
  // flat custom fee with this name would charge every reservation, including
  // reservations with four or fewer guests, so it must never be a custom line.
  return rows
    .filter((fee) => fee.name.trim().toLowerCase() !== "extra guest fee")
    .map((fee) => {
    const rawAmount = parseFloat(String(fee.amount));
    const computed = fee.type === "flat" ? rawAmount : (subtotal * rawAmount) / 100;
    return {
      id: fee.id,
      name: fee.name,
      description: fee.description,
      amount: roundCurrency(computed),
    };
  });
}

async function getActiveUpsellAddonLines(addonIds: number[]): Promise<Array<{ id: number; name: string; price: number }>> {
  if (!addonIds || addonIds.length === 0) return [];
  const db = await getDb();
  if (!db) return [];

  const rows = await db
    .select()
    .from(upsellAddons)
    .where(eq(upsellAddons.active, 1));

  return rows
    .filter(r => addonIds.includes(r.id))
    .map(r => ({
      id: r.id,
      name: r.name,
      price: roundCurrency(parseFloat(String(r.price))),
    }));
}

async function getSecurityDepositAmount(override?: number | null): Promise<number> {
  if (override !== undefined && override !== null) {
    return Math.max(0, roundCurrency(override));
  }

  const db = await getDb();
  if (!db) return 500;
  const [setting] = await db
    .select()
    .from(siteSettings)
    .where(eq(siteSettings.key, "securityDepositAmount"))
    .limit(1);

  const configuredAmount = setting ? Number(setting.value) : 500;
  return Number.isFinite(configuredAmount) && configuredAmount >= 0
    ? roundCurrency(configuredAmount)
    : 500;
}

/**
 * Authorize a manual-capture Stripe PaymentIntent using the payment method saved
 * by Checkout. The parent rental payment has already succeeded at this point.
 */
async function createSecurityDepositHold(params: {
  bookingId: number;
  session: Stripe.Checkout.Session;
  amount: number;
}) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return withActiveBookingLock(db, params.bookingId, async tx => {
    const [booking] = await tx
      .select()
      .from(bookings)
      .where(eq(bookings.id, params.bookingId))
      .limit(1);
    if (!booking) throw new Error("Booking not found for deposit hold");

    const amount = roundCurrency(params.amount);
    if (booking.bookingSource === "owner" && (booking.status !== "confirmed" || getOwnerBookingBalance(booking).balanceDue > 0)) {
      throw new Error("Owner reservation must be fully paid and not canceled before authorizing a deposit hold");
    }
    if (amount <= 0) {
      return { amount, status: "waived" as const, intentId: null };
    }
    if (booking.depositHoldIntentId) {
      return {
        amount: booking.depositHoldAmount === null ? amount : Number(booking.depositHoldAmount),
        status: (booking.depositHoldStatus ?? "pending") as "pending" | "authorized" | "captured" | "released" | "failed",
        intentId: booking.depositHoldIntentId,
      };
    }

    const expandedSession = await stripe.checkout.sessions.retrieve(params.session.id, {
      expand: ["payment_intent.payment_method", "customer"],
    });
    const paymentIntent = expandedSession.payment_intent as Stripe.PaymentIntent | null;
    const paymentMethod = paymentIntent?.payment_method as Stripe.PaymentMethod | null;
    const customerId =
      (typeof paymentIntent?.customer === "string" ? paymentIntent.customer : (paymentIntent?.customer as Stripe.Customer | null)?.id) ??
      (typeof expandedSession.customer === "string" ? expandedSession.customer : (expandedSession.customer as Stripe.Customer | null)?.id);

    if (!paymentMethod?.id) {
      throw new Error("No reusable payment method was saved by Stripe Checkout");
    }
    if (!customerId) {
      throw new Error("Stripe Checkout did not create a customer for the saved payment method");
    }

    const depositIntent = await stripe.paymentIntents.create(
      {
        amount: dollarsToCents(amount),
        currency: "usd",
        capture_method: "manual",
        confirm: true,
        payment_method: paymentMethod.id,
        customer: customerId,
        description: `Security deposit hold — Booking #${params.bookingId} — ${booking.propertyId}`,
        metadata: {
          bookingId: String(params.bookingId),
          propertyId: booking.propertyId,
          guestName: booking.guestName,
          guestEmail: booking.guestEmail,
          type: "security_deposit_hold",
        },
        receipt_email: booking.guestEmail,
        off_session: true,
      },
      { idempotencyKey: `security-deposit-hold-booking-${params.bookingId}` }
    );
    const holdStatus: "pending" | "authorized" | "captured" | "released" =
      depositIntent.status === "requires_capture" ? "authorized" :
      depositIntent.status === "succeeded" ? "captured" :
      depositIntent.status === "canceled" ? "released" : "pending";

    await tx
      .update(bookings)
      .set({
        depositHoldIntentId: depositIntent.id,
        depositHoldStatus: holdStatus,
        depositHoldAmount: String(amount),
        stripeCustomerId: customerId,
      })
      .where(eq(bookings.id, params.bookingId));

    console.log(`[deposit hold] $${amount} hold created: ${depositIntent.id} (${holdStatus})`);
    return { amount, status: holdStatus, intentId: depositIntent.id };
  });
}

async function confirmStoredBooking(params: {
  bookingId: number;
  stripePaymentIntentId?: string | null;
  stripeCheckoutSessionId?: string | null;
}) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const [booking] = await db
    .select()
    .from(bookings)
    .where(eq(bookings.id, params.bookingId))
    .limit(1);

  if (!booking) {
    throw new Error("Booking record not found");
  }

  if (booking.bookingSource === "owner") {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Owner reservation payments must use their existing-reservation balance payment link." });
  }

  if (booking.status === "cancelled") {
    throw new TRPCError({ code: "BAD_REQUEST", message: "This reservation has been canceled. Contact the host before making a new booking." });
  }

  // This helper is called only after provider-paid verification. A campaign lock
  // and booking uniqueness preserve history across webhook/return-page races.
  if (booking.discountCodeId && booking.discountCodeAmount) {
    const [claim] = await db.select().from(discountCodeClaims).where(eq(discountCodeClaims.bookingId, booking.id)).limit(1);
    if (claim) await settleDiscountClaim({ claimId: claim.id, sessionId: params.stripeCheckoutSessionId || claim.stripeCheckoutSessionId || params.stripePaymentIntentId!, bookingId: booking.id, guestEmail: booking.guestEmail });
    else await recordLegacyDiscountSuccess({ codeId: booking.discountCodeId, bookingId: booking.id, guestEmail: booking.guestEmail, discountAmount: booking.discountCodeAmount });
  }

  if (booking.status === "confirmed") {
    return {
      success: true,
      hostawayReservationId: booking.hostawayReservationId,
      booking,
    };
  }

  let hostawayReservationId: string | null = booking.hostawayReservationId;
  const externalBookingId = params.stripePaymentIntentId || params.stripeCheckoutSessionId || `booking-${booking.id}`;

  try {
    const checkInDate = new Date(booking.checkIn).toISOString().split("T")[0];
    const checkOutDate = new Date(booking.checkOut).toISOString().split("T")[0];

    const reservation = await createHostawayReservation({
      hostawayListingId: booking.hostawayListingId,
      guestName: booking.guestName,
      guestEmail: booking.guestEmail,
      guestPhone: booking.guestPhone || undefined,
      checkIn: checkInDate,
      checkOut: checkOutDate,
      adults: booking.guestCount,
      totalPrice: Number(booking.totalAmount),
      message: booking.message || undefined,
      stripePaymentIntentId: externalBookingId,
    });

    hostawayReservationId = reservation.id;
    try {
      await recordHostawayStripePayment({
        reservationId: reservation.id,
        amount: Number(booking.totalAmount),
        stripePaymentIntentId: externalBookingId,
      });
    } catch (paymentSyncErr) {
      console.error("[Booking] Hostaway payment reconciliation failed:", paymentSyncErr);
      await notifyOwner({
        title: `⚠️ Hostaway Payment Sync Failed — ${booking.guestName}`,
        content: `Stripe payment succeeded and Hostaway reservation #${reservation.id} was created, but Hostaway still needs a paid charge recorded.\n\nGuest: ${booking.guestName} <${booking.guestEmail}>\nProperty: ${booking.propertyId}\nAmount: $${booking.totalAmount}\nStripe reference: ${externalBookingId}\n\nError: ${String(paymentSyncErr)}`,
      });
    }
  } catch (err) {
    console.error("[Booking] Hostaway reservation creation failed:", err);
    await notifyOwner({
      title: `⚠️ Hostaway Sync Failed — ${booking.guestName}`,
      content: `Payment succeeded (${externalBookingId}) but Hostaway reservation creation failed.\n\nGuest: ${booking.guestName} <${booking.guestEmail}>\nProperty: ${booking.propertyId}\nDates: ${new Date(booking.checkIn).toLocaleDateString()} – ${new Date(booking.checkOut).toLocaleDateString()}\n\nPlease create the reservation manually in Hostaway.\n\nError: ${String(err)}`,
    });
  }

  await db
    .update(bookings)
    .set({
      status: "confirmed",
      hostawayReservationId,
      stripePaymentIntentId: params.stripePaymentIntentId || booking.stripePaymentIntentId,
      stripeCheckoutSessionId: params.stripeCheckoutSessionId || booking.stripeCheckoutSessionId,
    })
    .where(and(eq(bookings.id, params.bookingId), ne(bookings.status, "cancelled")));

  const [currentBooking] = await db.select().from(bookings).where(eq(bookings.id, params.bookingId)).limit(1);
  if (currentBooking?.status === "cancelled") {
    throw new TRPCError({ code: "BAD_REQUEST", message: "This reservation has been canceled. Contact the host before making a new booking." });
  }

  await notifyOwner({
    title: `🎉 New Direct Booking — ${booking.guestName}`,
    content: [
      `**Guest:** ${booking.guestName} <${booking.guestEmail}>`,
      booking.guestPhone ? `**Phone:** ${booking.guestPhone}` : null,
      `**Property:** ${booking.propertyId}`,
      `**Check-in:** ${new Date(booking.checkIn).toLocaleDateString()}`,
      `**Check-out:** ${new Date(booking.checkOut).toLocaleDateString()}`,
      `**Nights:** ${booking.nights}`,
      `**Guests:** ${booking.guestCount}`,
      `**Total:** $${booking.totalAmount}`,
      booking.discountCodeLabel ? `**Discount Applied:** ${booking.discountCodeLabel} (-$${booking.discountCodeAmount})` : null,
      params.stripePaymentIntentId ? `**Stripe PaymentIntent:** ${params.stripePaymentIntentId}` : null,
      params.stripeCheckoutSessionId ? `**Stripe Checkout Session:** ${params.stripeCheckoutSessionId}` : null,
      hostawayReservationId ? `**Hostaway Reservation:** ${hostawayReservationId}` : "⚠️ Hostaway sync failed — create manually",
      booking.message ? `**Message:** ${booking.message}` : null,
    ]
      .filter(Boolean)
      .join("\n"),
  });

  return {
    success: true,
    hostawayReservationId,
    booking: {
      id: booking.id,
      propertyId: booking.propertyId,
      guestName: booking.guestName,
      guestEmail: booking.guestEmail,
      checkIn: booking.checkIn,
      checkOut: booking.checkOut,
      nights: booking.nights,
      guestCount: booking.guestCount,
      totalAmount: booking.totalAmount,
      cleaningFee: booking.cleaningFee,
      nightlyRate: booking.nightlyRate,
      ...recordedBookingItemization(booking),
      stripePaymentIntentId: params.stripePaymentIntentId || booking.stripePaymentIntentId,
    },
  };
}

export async function confirmStripeCheckoutSession(session: Stripe.Checkout.Session) {
  if (session.payment_status !== "paid") {
    throw new Error(`Checkout session not paid. Status: ${session.payment_status}`);
  }

  if (session.metadata?.owner_booking_id) {
    await confirmManualCheckoutSession(session);
    return { success: true };
  }

  const bookingId = Number(session.client_reference_id);
  if (!bookingId || Number.isNaN(bookingId)) {
    throw new Error("Checkout session missing client_reference_id booking ID");
  }

  const paymentIntentId = normalizePaymentIntentId(session.payment_intent);

  // A late/replayed Stripe event is not permission to recreate a canceled stay
  // or place a new deposit hold. Acknowledge it without financial side effects.
  const db = await getDb();
  const [existing] = db ? await db.select().from(bookings).where(eq(bookings.id, bookingId)).limit(1) : [];
  if (session.metadata?.discount_claim_id) {
    if (!existing || session.amount_total !== dollarsToCents(Number(existing.totalAmount)) || session.currency !== "usd") throw new Error("Paid Checkout amount does not match discounted booking");
    await settleDiscountClaim({ claimId: session.metadata.discount_claim_id, sessionId: session.id, bookingId, guestEmail: existing.guestEmail });
  }
  if (existing?.bookingSource === "owner") {
    if (session.metadata?.owner_booking_id === String(bookingId) && session.metadata?.manual_booking_token) {
      await confirmManualCheckoutSession(session);
      return { success: true };
    }
    throw new Error("Owner reservation cannot be fulfilled by legacy client reference; use its balance payment link");
  }
  if (existing?.status === "cancelled") return { success: true, cancelled: true };

  // First confirm the booking (Hostaway + status update)
  const confirmResult = await confirmStoredBooking({
    bookingId,
    stripePaymentIntentId: paymentIntentId,
    stripeCheckoutSessionId: session.id,
  });

  // ── Payment-status safeguard notification ──────────────────────────────────
  // Verify the Stripe payment intent status directly and notify the owner with
  // full payment details so any discrepancy (incomplete, requires_action, etc.)
  // is caught immediately.
  try {
    let piStatus = "unknown";
    let piAmount = 0;
    let piCurrency = "usd";
    let piReceiptUrl = "";
    if (paymentIntentId) {
      const pi = await stripe.paymentIntents.retrieve(paymentIntentId, {
        expand: ["latest_charge"],
      });
      piStatus = pi.status;
      piAmount = pi.amount;
      piCurrency = pi.currency;
      const charge = pi.latest_charge as Stripe.Charge | null;
      piReceiptUrl = charge?.receipt_url ?? "";
    }
    const amountFormatted = `$${(piAmount / 100).toFixed(2)} ${piCurrency.toUpperCase()}`;
    const statusEmoji = piStatus === "succeeded" ? "✅" : "⚠️";
    const b = confirmResult.booking;
    await notifyOwner({
      title: `${statusEmoji} Payment Verified — Booking #${bookingId} (${piStatus.toUpperCase()})`,
      content: [
        `**Stripe Payment Status:** ${piStatus.toUpperCase()} ${statusEmoji}`,
        `**Amount Charged:** ${amountFormatted}`,
        `**Guest:** ${b.guestName} <${b.guestEmail}>`,
        `**Property:** ${b.propertyId}`,
        `**Dates:** ${new Date(b.checkIn).toLocaleDateString("en-US", { timeZone: "UTC" })} – ${new Date(b.checkOut).toLocaleDateString("en-US", { timeZone: "UTC" })}`,
        `**Hostaway Reservation:** ${confirmResult.hostawayReservationId ?? "⚠️ Not created"}`,
        paymentIntentId ? `**Stripe Dashboard:** https://dashboard.stripe.com/payments/${paymentIntentId}` : null,
        piReceiptUrl ? `**Receipt:** ${piReceiptUrl}` : null,
        piStatus !== "succeeded"
          ? `\n🚨 ACTION REQUIRED: Payment status is NOT succeeded. Verify in Stripe and collect payment manually if needed.`
          : null,
      ].filter(Boolean).join("\n"),
    });
  } catch (notifyErr) {
    console.error("[Booking] Payment verification notification failed:", notifyErr);
  }

  // ── Security Deposit Hold (post-checkout) ──────────────────────────────────
  // A separate manual-capture PaymentIntent creates a true authorization hold
  // using the payment method Checkout saved for the paid reservation.
  let depositAmountDollars = 500;
  try {
    depositAmountDollars = await getSecurityDepositAmount();
    await createSecurityDepositHold({
      bookingId,
      session,
      amount: depositAmountDollars,
    });
  } catch (depositErr: any) {
    // Non-fatal: log and notify owner but don't fail the booking confirmation
    console.error("[deposit hold] Failed to create post-checkout deposit hold:", depositErr?.message);
    try {
      const db = await getDb();
      await db?.update(bookings)
        .set({ depositHoldStatus: "failed", depositHoldAmount: String(depositAmountDollars) })
        .where(and(eq(bookings.id, bookingId), ne(bookings.status, "cancelled"), isNull(bookings.depositHoldIntentId)));
    } catch (_) { /* preserve the original deposit error */ }
    try {
      await notifyOwner({
        title: `⚠️ Deposit Hold Failed — Booking #${bookingId}`,
        content: `The $${depositAmountDollars} security deposit hold could not be placed after checkout.\n\nError: ${depositErr?.message}\n\nReview the current reservation and cancellation operation before taking action. Do not authorize a new hold for a canceled stay or an approved cancellation.`,
      });
    } catch (_) { /* ignore notification failure */ }
  }

  return { success: true };
}

/** Existing owner reservations settle money only; reservation confirmation already occurred. */
async function confirmOwnerBalanceSession(session: Stripe.Checkout.Session) {
  const result = await settleOwnerBookingCheckout(session);
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const [booking] = await db.select().from(bookings).where(eq(bookings.id, result.booking.id)).limit(1);
  if (!booking) throw new Error("Owner reservation not found after settlement");
  // The owner-requested amount belongs to the reservation. Never replace it with the current global setting.
  const depositAmount = booking.depositHoldAmount === null ? 0 : Number(booking.depositHoldAmount);
  let depositStatus: "authorized" | "captured" | "released" | "pending" | "failed" | "waived" = booking.depositHoldStatus ?? (depositAmount > 0 ? "pending" : "waived");
  if (booking.status === "confirmed" && getOwnerBookingBalance(booking).balanceDue === 0 && !booking.depositHoldIntentId) {
    try {
      const deposit = await createSecurityDepositHold({ bookingId: booking.id, session, amount: depositAmount });
      depositStatus = deposit.status;
    } catch (error) {
      depositStatus = "failed";
      await db.update(bookings).set({ depositHoldStatus: "failed" })
        .where(and(eq(bookings.id, booking.id), ne(bookings.status, "cancelled"), isNull(bookings.depositHoldIntentId)));
      try {
        await notifyOwner({ title: `Deposit hold failed — Owner reservation #${booking.id}`, content: `Reservation payment is recorded. The requested $${depositAmount} deposit hold could not be authorized; no hold is recorded as successful.\n\nError: ${String(error)}` });
      } catch { /* Money received remains settled. */ }
    }
  }
  return { alreadyConfirmed: result.alreadyConfirmed, bookingId: booking.id, hostawayReservationId: booking.hostawayReservationId, depositAmount, depositStatus };
}

/** Confirm a paid manual-booking Checkout session independently of the guest return page. */
export async function confirmManualCheckoutSession(session: Stripe.Checkout.Session): Promise<{
  alreadyConfirmed: boolean;
  bookingId: number | null;
  hostawayReservationId: string | null;
  depositAmount?: number;
  depositStatus?: "authorized" | "captured" | "released" | "pending" | "failed" | "waived";
}> {
  if (session.payment_status !== "paid") {
    throw new Error(`Manual Checkout session not paid. Status: ${session.payment_status}`);
  }

  const token = session.metadata?.manual_booking_token;
  if (!token) throw new Error("Manual Checkout session missing booking token");

  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const [link] = await db
    .select()
    .from(manualBookingLinks)
    .where(eq(manualBookingLinks.token, token))
    .limit(1);

  if (!link) throw new Error("Manual booking link not found");
  const [linkedBooking] = link.bookingId
    ? await db.select().from(bookings).where(eq(bookings.id, link.bookingId)).limit(1)
    : [];
  if (linkedBooking?.bookingSource === "owner") return confirmOwnerBalanceSession(session);
  if (session.metadata?.owner_booking_id) throw new Error("Owner payment does not match an existing owner reservation");
  if (link.status !== "paid" && link.bookingId && link.hostawayReservationId) {
    throw new Error("Existing-reservation payment link does not match an owner booking; no new reservation will be created");
  }
  if (link.discountCodeId) {
    if (!session.metadata?.discount_claim_id) throw new Error("Coupon payment link is missing its discount reservation; owner reconciliation required");
    if (session.amount_total !== dollarsToCents(Number(link.totalAmount)) || session.currency !== "usd") throw new Error("Paid Checkout amount does not match discounted payment link");
    await settleDiscountClaim({ claimId: session.metadata.discount_claim_id, sessionId: session.id, guestEmail: session.metadata?.guest_email || link.guestEmail || "" });
  }
  if (link.status === "paid") {
    return {
      alreadyConfirmed: true,
      bookingId: link.bookingId,
      hostawayReservationId: link.hostawayReservationId,
    };
  }

  const guestName = session.metadata?.guest_name ?? link.guestName ?? "Guest";
  const guestEmail = session.metadata?.guest_email ?? link.guestEmail ?? "";
  const guestPhone = session.metadata?.guest_phone || link.guestPhone || null;
  const guestIdUrl = session.metadata?.guest_id_url || null;
  const hostawayListingId = link.hostawayListingId ?? PROPERTY_TO_HOSTAWAY_ID[link.propertySlug];
  if (!hostawayListingId) throw new Error(`No Hostaway listing is configured for ${link.propertySlug}`);
  const subtotal = roundCurrency(Number(link.nightlyRate) * link.nights);
  const paymentIntentId = normalizePaymentIntentId(session.payment_intent) ?? session.id;

  // Claim the link before creating any external reservation. A returning guest
  // page and the Stripe webhook may arrive at nearly the same moment; the paid
  // status is the durable idempotency guard that prevents a second reservation.
  await db.update(manualBookingLinks)
    .set({ status: "paid", stripeCheckoutSessionId: session.id, guestIdUrl })
    .where(eq(manualBookingLinks.id, link.id));

  // Create the canonical booking record before external side effects. The manual
  // link then retains the booking ID for Stripe/Hostaway/deposit administration.
  const [inserted] = await db
    .insert(bookings)
    .values({
      propertyId: link.propertySlug,
      hostawayListingId,
      guestName,
      guestEmail: normalizeDiscountEmail(guestEmail),
      guestPhone,
      guestCount: link.guestCount,
      checkIn: link.checkIn,
      checkOut: link.checkOut,
      nights: link.nights,
      nightlyRate: String(link.nightlyRate),
      subtotal: String(subtotal),
      cleaningFee: String(link.cleaningFee),
      taxAmount: String(link.taxAmount),
      taxSnapshot: link.taxSnapshot ?? null,
      taxRate: parseLodgingTaxSnapshot(link.taxSnapshot, link.taxAmount)?.source === "calculated" ? String(TYLER_TAX_RATE) : "0",
      totalAmount: String(link.totalAmount),
      stripePaymentIntentId: paymentIntentId,
      stripeCheckoutSessionId: session.id,
      status: "paid",
      guestIdUrl,
      agreementAcceptedAt: link.bypassTermsAcceptance ? null : Date.now(),
      discountCodeId: link.discountCodeId ?? null,
      discountCodeLabel: link.discountLabel ?? (Number(link.discountAmount) > 0 ? "Owner nightly discount" : null),
      discountCodeAmount: Number(link.discountAmount) > 0 ? String(link.discountAmount) : null,
      addonsSnapshot: JSON.stringify([
        ...(Number(link.extraGuestFee) > 0 ? [{ name: "Extra guest fee", price: Number(link.extraGuestFee) }] : []),
        ...(link.customLineItems ? (JSON.parse(link.customLineItems) as ManualAdjustmentItem[]).map(item => ({ name: item.label, price: item.amount })) : []),
      ]),
    })
    .$returningId();
  const bookingId = inserted.id;
  if (session.metadata?.discount_claim_id) await attachDiscountBooking(session.metadata.discount_claim_id, bookingId);
  // Only attach the snapshot captured before checkout; legacy paid links remain unknown.
  await attachManualCancellationPolicy(db, link.id, bookingId);

  await db.update(manualBookingLinks)
    .set({ bookingId })
    .where(eq(manualBookingLinks.id, link.id));

  const confirmed = await confirmStoredBooking({
    bookingId,
    stripePaymentIntentId: paymentIntentId,
    stripeCheckoutSessionId: session.id,
  });
  const hostawayReservationId = confirmed.hostawayReservationId;
  await db.update(manualBookingLinks)
    .set({ hostawayReservationId: hostawayReservationId ?? null })
    .where(eq(manualBookingLinks.id, link.id));

  const depositAmount = await getSecurityDepositAmount(
    link.securityDepositOverride === null ? null : Number(link.securityDepositOverride)
  );
  let depositStatus: "authorized" | "captured" | "released" | "pending" | "failed" | "waived" = "waived";
  try {
    const deposit = await createSecurityDepositHold({ bookingId, session, amount: depositAmount });
    depositStatus = deposit.status;
  } catch (depositErr: any) {
    depositStatus = "failed";
    console.error("[ManualBooking] Deposit hold failed:", depositErr?.message);
    await db.update(bookings)
      .set({ depositHoldStatus: "failed", depositHoldAmount: String(depositAmount) })
      .where(and(eq(bookings.id, bookingId), ne(bookings.status, "cancelled"), isNull(bookings.depositHoldIntentId)));
    try {
      await notifyOwner({
        title: `⚠️ Deposit Hold Failed — Manual Booking #${bookingId}`,
        content: `The $${depositAmount} security deposit hold could not be placed after the manual booking payment.\n\nGuest: ${guestName} (${guestEmail})\nProperty: ${link.propertyName}\n\nError: ${depositErr?.message ?? "Unknown error"}`,
      });
    } catch (_) { /* keep the paid booking confirmed even if notification fails */ }
  }

  await notifyOwner({
    title: `New Manual Booking — ${link.propertyName}`,
    content: `Guest: ${guestName}\nEmail: ${guestEmail}\nDates: ${new Date(link.checkIn).toLocaleDateString("en-US", { timeZone: "UTC" })} – ${new Date(link.checkOut).toLocaleDateString("en-US", { timeZone: "UTC" })}\nGuests: ${link.guestCount}\nTotal: $${link.totalAmount}\nSecurity deposit: $${depositAmount} (${depositStatus})${hostawayReservationId ? `\nHostaway #${hostawayReservationId}` : "\nHostaway: not created"}\n\nReply: mailto:${guestEmail}`,
  });

  return { alreadyConfirmed: false, bookingId, hostawayReservationId, depositAmount, depositStatus };
}

export const bookingRouter = router({
  /**
   * Create a Stripe Checkout Session and a pending booking record.
   * Promo / coupon codes are enabled via Stripe Checkout.
   */
  createCheckoutSession: publicProcedure
    .input(
      z.object({
        propertyId: z.string(),
        propertyName: z.string(),
        checkIn: z.string(),
        checkOut: z.string(),
        nights: z.number().int().min(1),
        nightlyRate: z.number().positive(),
        guestCount: z.number().int().min(1),
        guestName: z.string().min(1),
        guestEmail: z.string().trim().email().max(320).transform(normalizeDiscountEmail),
        guestPhone: z.string().trim().regex(/^\+?[0-9().\-\s]{7,25}$/, "Enter a valid phone number"),
        smsConsentAt: z.number().int().positive().optional(),
        message: z.string().optional(),
        guestIdUrl: z.string().url().optional(),
        agreementAcceptedAt: z.number().int().optional(),
        selectedAddonIds: z.array(z.number().int()).optional(),
        discountCode: z.string().trim().min(1).max(64).optional(),
        discountCodeId: z.number().int().optional(),
        discountCodeLabel: z.string().optional(),
        discountCodeAmount: z.number().nonnegative().optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const hostawayListingId = PROPERTY_TO_HOSTAWAY_ID[input.propertyId];
      if (!hostawayListingId) {
        throw new Error(`Property not found: ${input.propertyId}`);
      }

      // Private listings are bookable only through an owner-created manual link.
      const visibilityDb = await getDb();
      if (!visibilityDb) throw new Error("Database not available");
      const [publicProperty] = await visibilityDb.select({ active: properties.active })
        .from(properties).where(eq(properties.slug, input.propertyId)).limit(1);
      if (!publicProperty || Number(publicProperty.active) !== 1) {
        throw new TRPCError({ code: "NOT_FOUND", message: "This property is not available for public booking. Please contact us for a private booking link." });
      }

      // ── Availability guard: check Hostaway calendar before accepting payment ──
      try {
        // Use the input strings directly — they are already yyyy-MM-dd from the frontend
        const checkInDate = input.checkIn.slice(0, 10);
        const checkOutDate = input.checkOut.slice(0, 10);
        console.log(`[Booking] Availability check: property=${input.propertyId} checkIn=${checkInDate} checkOut=${checkOutDate}`);
        const calendarDays = await getPropertyCalendar(input.propertyId, checkInDate, checkOutDate);
        console.log(`[Booking] Calendar returned ${calendarDays.length} days:`, JSON.stringify(calendarDays.map(d => ({ date: d.date, isAvailable: d.isAvailable, status: d.status }))));
        // Build set of stay nights (check-in inclusive, check-out exclusive)
        const stayDates = new Set<string>();
        let cur = checkInDate;
        while (cur < checkOutDate) {
          stayDates.add(cur);
          // Advance by one day using string arithmetic
          const d = new Date(cur + "T12:00:00Z");
          d.setUTCDate(d.getUTCDate() + 1);
          cur = d.toISOString().slice(0, 10);
        }
        console.log(`[Booking] Stay dates:`, Array.from(stayDates));
        // A day is unavailable if isAvailable is false OR if status is not "available"
        // (Hostaway may return isAvailable: 1 for owner-blocked dates in some configurations,
        //  so checking status directly is the more reliable signal)
        const blockedDays = calendarDays.filter(
          d => stayDates.has(d.date) && (!d.isAvailable || d.status !== "available")
        );
        console.log(`[Booking] Blocked days found: ${blockedDays.length}`, blockedDays.map(d => ({ date: d.date, isAvailable: d.isAvailable, status: d.status })));
        if (blockedDays.length > 0) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `Sorry, ${blockedDays.length === 1 ? `${blockedDays[0].date} is` : `${blockedDays.length} dates are`} no longer available for ${input.propertyName}. Please select different dates.`,
          });
        }
      } catch (err) {
        // Re-throw TRPCErrors (availability blocks); swallow Hostaway API errors
        // so a calendar fetch failure never prevents a valid booking
        if (err instanceof TRPCError) throw err;
        console.warn("[Booking] Availability pre-check failed (non-fatal):", err);
      }

      const EXTRA_GUEST_FEE_PER_NIGHT = 10;
      const MAX_INCLUDED_GUESTS = 4;
      const extraGuests = Math.max(0, input.guestCount - MAX_INCLUDED_GUESTS);
      const overageFee = roundCurrency(extraGuests * EXTRA_GUEST_FEE_PER_NIGHT * input.nights);

      const subtotal = roundCurrency(input.nightlyRate * input.nights);
      const cleaningFee = await getCleaningFee(input.propertyId);
      const taxRate = TYLER_TAX_RATE;
      const activeCustomFeeLines = await getActiveCustomFeeLines(subtotal);
      const customFeesTotal = roundCurrency(
        activeCustomFeeLines.reduce((sum, fee) => sum + fee.amount, 0)
      );
      const upsellAddonLines = await getActiveUpsellAddonLines(input.selectedAddonIds ?? []);
      const upsellAddonsTotal = roundCurrency(
        upsellAddonLines.reduce((sum, a) => sum + a.price, 0)
      );
      if (!input.discountCode && (input.discountCodeId !== undefined || input.discountCodeAmount !== undefined || input.discountCodeLabel !== undefined)) throw new TRPCError({ code: "BAD_REQUEST", message: "Enter the actual discount code; ID-only discounts and custom discounts are owner-only." });
      const selection = { code: input.discountCode, codeId: input.discountCodeId, guestEmail: input.guestEmail, propertyId: input.propertyId, nightlySubtotal: subtotal };
      if (input.discountCode) await reconcileDiscountClaims(stripe, selection);
      const discount = input.discountCode ? await reserveDiscount({ ...selection, checkoutKey: `website:${randomUUID()}` }) : null;
      // ID is only a selector. Amount, label, rules and remaining uses are all server-authoritative.
      const discountAmount = discount?.discountAmount ?? 0;
      const taxSnapshot = calculateLodgingTax({
        nightlySubtotal: subtotal, discountAmount, cleaningFee, extraGuestFee: overageFee,
        lodgingFees: [...activeCustomFeeLines.map(fee => fee.amount), ...upsellAddonLines.map(addon => addon.price)],
      });
      const taxAmount = taxSnapshot.total;
      const totalAmount = roundCurrency(subtotal + cleaningFee + taxAmount + customFeesTotal + overageFee + upsellAddonsTotal - discountAmount);

      const db = await getDb();
      if (!db) throw new Error("Database not available");

      let bookingId: number;
      try {
      const [inserted] = await db
        .insert(bookings)
        .values({
          propertyId: input.propertyId,
          hostawayListingId,
          guestName: input.guestName,
          guestEmail: input.guestEmail.toLowerCase().trim(),
          guestPhone: input.guestPhone,
          guestCount: input.guestCount,
          checkIn: new Date(input.checkIn).getTime(),
          checkOut: new Date(input.checkOut).getTime(),
          nights: input.nights,
          nightlyRate: String(roundCurrency(input.nightlyRate)),
          subtotal: String(subtotal),
          cleaningFee: String(cleaningFee),
          taxAmount: String(taxAmount),
          taxRate: String(taxRate),
          taxSnapshot: JSON.stringify(taxSnapshot),
          totalAmount: String(totalAmount),
          status: "pending",
          message: input.message || null,
          guestIdUrl: input.guestIdUrl || null,
          agreementAcceptedAt: input.agreementAcceptedAt || null,
          smsConsentAt: input.smsConsentAt ?? null,
          addonsSnapshot: JSON.stringify([
            ...(overageFee > 0 ? [{ name: "Extra guest fee", price: overageFee }] : []),
            ...activeCustomFeeLines.map(fee => ({ name: fee.name, price: fee.amount })),
            ...upsellAddonLines.map(a => ({ name: a.name, price: a.price })),
          ]),
          discountCodeId: discount?.id ?? null,
          discountCodeLabel: discount?.label ?? null,
          discountCodeAmount: discountAmount > 0 ? String(discountAmount) : null,
        })
        .$returningId();

      bookingId = inserted.id;
      if (discount) await attachDiscountBooking(discount.claim.id, bookingId);
      await captureNewCancellationPolicy(db, {
        bookingId, propertySlug: input.propertyId,
        accepted: Boolean(input.agreementAcceptedAt && input.agreementAcceptedAt > 0),
      });
      } catch (error) {
        if (discount) await releaseDiscountClaim(discount.claim.id);
        throw error;
      }
      const baseUrl = getBaseUrl(ctx.req as any);

      // The $500 security deposit hold is created AFTER the guest completes
      // checkout, inside confirmStripeCheckoutSession, using the payment method
      // from the completed Checkout Session. See that function for details.

      const sessionParams: Stripe.Checkout.SessionCreateParams = {
        mode: "payment",
        payment_method_types: ["card"],
        // A customer record is required to attach and reuse the payment method
        // for the separately authorized security-deposit hold after checkout.
        customer_creation: "always",
        customer_email: input.guestEmail,
        client_reference_id: String(bookingId),
        // Save the payment method so we can reuse it for the deposit hold
        // after checkout completes (off_session authorization).
        payment_intent_data: {
          setup_future_usage: "off_session",
        },
        // Do not enable Stripe-native codes: they bypass guest lifetime caps.
        success_url: `${baseUrl}/booking/confirmation?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${baseUrl}/property/${input.propertyId}`,
        metadata: {
          bookingId: String(bookingId),
          propertyId: input.propertyId,
          propertyName: input.propertyName,
          checkIn: input.checkIn,
          checkOut: input.checkOut,
          nights: String(input.nights),
          guestName: input.guestName,
          guestEmail: input.guestEmail,
          guestPhone: input.guestPhone,
          guestCount: String(input.guestCount),
          message: input.message || "",
        },
        line_items: [
          {
            price_data: {
              currency: "usd",
              product_data: {
                name: `${input.propertyName} — Lodging${discount ? ` (${discount.label})` : ""}`,
                description: `${input.checkIn} to ${input.checkOut} · ${input.nights} night${input.nights === 1 ? "" : "s"}`,
              },
              unit_amount: dollarsToCents(subtotal - discountAmount),
            },
            quantity: 1,
          },
          {
            price_data: {
              currency: "usd",
              product_data: {
                name: "Cleaning fee",
              },
              unit_amount: dollarsToCents(cleaningFee),
            },
            quantity: 1,
          },
          ...taxSnapshot.components.filter(component => component.amount > 0).map(component => ({
            price_data: {
              currency: "usd" as const,
              product_data: { name: `${component.label} (${Math.round(component.rate! * 100)}%)` },
              unit_amount: dollarsToCents(component.amount),
            },
            quantity: 1,
          })),
          ...(overageFee > 0 ? [{
            price_data: {
              currency: "usd" as const,
              product_data: {
                name: `Extra guests (${extraGuests} guest${extraGuests > 1 ? 's' : ''} × $${EXTRA_GUEST_FEE_PER_NIGHT}/night)`,
                description: `Base rate covers up to ${MAX_INCLUDED_GUESTS} guests. $${EXTRA_GUEST_FEE_PER_NIGHT}/night per additional guest.`,
              },
              unit_amount: dollarsToCents(roundCurrency(extraGuests * EXTRA_GUEST_FEE_PER_NIGHT)),
            },
            quantity: input.nights,
          }] : []),
          ...activeCustomFeeLines.map((fee) => ({
            price_data: {
              currency: "usd" as const,
              product_data: {
                name: fee.name,
                description: fee.description || undefined,
              },
              unit_amount: dollarsToCents(fee.amount),
            },
            quantity: 1,
          })),
          ...upsellAddonLines.map((addon) => ({
            price_data: {
              currency: "usd" as const,
              product_data: {
                name: addon.name,
              },
              unit_amount: dollarsToCents(addon.price),
            },
            quantity: 1,
          })),
        ],
      };
      const session = discount ? await issueDiscountCheckout(stripe, discount.claim.id, sessionParams) : await stripe.checkout.sessions.create(sessionParams);
      await db.update(bookings).set({ stripeCheckoutSessionId: session.id }).where(eq(bookings.id, bookingId));

      return {
        checkoutUrl: session.url,
        sessionId: session.id,
        bookingId,
        subtotal,
        cleaningFee,
        taxAmount,
        taxRate,
        taxSnapshot: JSON.stringify(taxSnapshot),
        discountAmount,
        customFeesTotal,
        upsellAddonsTotal,
        totalAmount,
      };
    }),

  /**
   * Legacy confirm endpoint kept for backwards compatibility with old links.
   */
  confirmBooking: publicProcedure
    .input(
      z.object({
        paymentIntentId: z.string(),
      })
    )
    .mutation(async ({ input }) => {
      const paymentIntent = await stripe.paymentIntents.retrieve(input.paymentIntentId);

      if (paymentIntent.status !== "succeeded") {
        throw new Error(`Payment not completed. Status: ${paymentIntent.status}`);
      }

      const db = await getDb();
      if (!db) throw new Error("Database not available");

      const [booking] = await db
        .select()
        .from(bookings)
        .where(eq(bookings.stripePaymentIntentId, input.paymentIntentId))
        .limit(1);

      if (!booking) {
        throw new Error("Booking record not found");
      }

      return confirmStoredBooking({
        bookingId: booking.id,
        stripePaymentIntentId: input.paymentIntentId,
      });
    }),

  /** Get all bookings for a guest by email address */
  getByEmail: publicProcedure
    .input(z.object({ email: z.string().email() }))
    .query(async ({ input }) => {
      const db = await getDb();
      if (!db) return [];

      const results = await db
        .select()
        .from(bookings)
        .where(eq(bookings.guestEmail, input.email.toLowerCase().trim()))
        .orderBy(bookings.createdAt);

      return results.map((b) => ({
        id: b.id,
        propertyId: b.propertyId,
        checkIn: b.checkIn,
        checkOut: b.checkOut,
        nights: b.nights,
        guestCount: b.guestCount,
        totalAmount: b.totalAmount,
        cleaningFee: b.cleaningFee,
        nightlyRate: b.nightlyRate,
        ...recordedBookingItemization(b),
        status: b.status,
        hostawayReservationId: b.hostawayReservationId,
        createdAt: b.createdAt,
      }));
    }),

  /** Get booking details by payment intent ID (legacy support) */
  getByPaymentIntent: publicProcedure
    .input(z.object({ paymentIntentId: z.string() }))
    .query(async ({ input }) => {
      const db = await getDb();
      if (!db) return null;

      const [booking] = await db
        .select()
        .from(bookings)
        .where(eq(bookings.stripePaymentIntentId, input.paymentIntentId))
        .limit(1);

      if (!booking) return null;

      return {
        id: booking.id,
        propertyId: booking.propertyId,
        guestName: booking.guestName,
        guestEmail: booking.guestEmail,
        checkIn: booking.checkIn,
        checkOut: booking.checkOut,
        nights: booking.nights,
        guestCount: booking.guestCount,
        totalAmount: booking.totalAmount,
        cleaningFee: booking.cleaningFee,
        nightlyRate: booking.nightlyRate,
        ...recordedBookingItemization(booking),
        status: booking.status,
        hostawayReservationId: booking.hostawayReservationId,
      };
    }),

  /**
   * Get booking details by Checkout Session ID.
   * If the payment succeeded but the webhook is delayed, this also performs the
   * confirmation step as a fallback so the guest still lands on a completed booking.
   */
  getByCheckoutSession: publicProcedure
    .input(z.object({ sessionId: z.string() }))
    .query(async ({ input }) => {
      const session = await stripe.checkout.sessions.retrieve(input.sessionId, {
        expand: ["payment_intent"],
      });

      const bookingId = Number(session.client_reference_id);
      if (!bookingId || Number.isNaN(bookingId)) return null;

      const db = await getDb();
      if (!db) return null;

      const [bookingBefore] = await db
        .select()
        .from(bookings)
        .where(eq(bookings.id, bookingId))
        .limit(1);

      if (!bookingBefore) return null;

      if (bookingBefore.bookingSource === "owner") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Use the existing reservation's balance payment confirmation link." });
      }

      // ── Payment gate ──────────────────────────────────────────────────────────
      // Only confirm (create Hostaway reservation + mark confirmed) when Stripe
      // reports the session as fully paid. For any other status (unpaid, expired)
      // we mark the booking as failed and return paymentStatus so the frontend
      // can show the correct error screen instead of a success message.
      if (session.payment_status === "paid" && bookingBefore.status !== "confirmed" && bookingBefore.status !== "cancelled") {
        try {
          await confirmStripeCheckoutSession(session);
        } catch (err) {
          console.error("[Booking] Confirmation fallback from confirmation page failed:", err);
        }
      } else if (session.payment_status !== "paid" && bookingBefore.status === "pending") {
        // Payment was not completed — mark the booking as failed so it doesn't
        // linger as pending and cannot be accidentally confirmed later.
        await db
          .update(bookings)
          .set({ status: "failed" })
          .where(eq(bookings.id, bookingId));
        console.warn(`[Booking] Session ${session.id} payment_status=${session.payment_status} — booking #${bookingId} marked failed`);
        // Notify owner so they are aware a guest attempted but did not complete payment
        try {
          await notifyOwner({
            title: `⚠️ Payment Failed — Booking #${bookingId} (${bookingBefore.propertyId})`,
            content: [
              `A guest reached the confirmation page but payment was NOT completed.`,
              `**Guest:** ${bookingBefore.guestName} <${bookingBefore.guestEmail}>`,
              `**Property:** ${bookingBefore.propertyId}`,
              `**Dates:** ${new Date(bookingBefore.checkIn).toLocaleDateString("en-US", { timeZone: "UTC" })} – ${new Date(bookingBefore.checkOut).toLocaleDateString("en-US", { timeZone: "UTC" })}`,
              `**Stripe Session:** ${session.id}`,
              `**Payment Status:** ${session.payment_status}`,
              `The booking record has been marked as failed. No Hostaway reservation was created.`,
            ].join("\n"),
          });
        } catch (_) { /* non-fatal */ }
      }

      const [booking] = await db
        .select()
        .from(bookings)
        .where(eq(bookings.id, bookingId))
        .limit(1);

      if (!booking) return null;

      return {
        id: booking.id,
        propertyId: booking.propertyId,
        guestName: booking.guestName,
        guestEmail: booking.guestEmail,
        checkIn: booking.checkIn,
        checkOut: booking.checkOut,
        nights: booking.nights,
        guestCount: booking.guestCount,
        totalAmount: booking.totalAmount,
        cleaningFee: booking.cleaningFee,
        nightlyRate: booking.nightlyRate,
        ...recordedBookingItemization(booking),
        status: booking.status,
        hostawayReservationId: booking.hostawayReservationId,
        stripePaymentIntentId: booking.stripePaymentIntentId,
        checkoutSessionId: session.id,
        securityDepositAmount: booking.depositHoldAmount === null
          ? await getSecurityDepositAmount()
          : Number(booking.depositHoldAmount),
        depositHoldStatus: booking.depositHoldStatus,
        // Expose the Stripe-level payment status so the frontend can distinguish
        // a confirmed booking from a failed/unpaid one without relying solely on
        // the DB status field.
        paymentStatus: session.payment_status as string,
      };
    }),

  /** Get a manual booking link by token (public — used by guest payment page) */
  getManualBookingLink: publicProcedure
    .input(z.object({ token: z.string() }))
    .query(async ({ input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
      const [link] = await db
        .select()
        .from(manualBookingLinks)
        .where(eq(manualBookingLinks.token, input.token))
        .limit(1);
      if (!link) throw new TRPCError({ code: "NOT_FOUND", message: "Booking link not found" });
      if (link.status === "revoked") throw new TRPCError({ code: "FORBIDDEN", message: "This booking link has been revoked" });
      if (link.status === "paid") throw new TRPCError({ code: "FORBIDDEN", message: "This booking has already been paid" });
      if (Date.now() > link.expiresAt) throw new TRPCError({ code: "FORBIDDEN", message: "This booking link has expired" });
      const [linkedBooking] = link.bookingId
        ? await db.select().from(bookings).where(eq(bookings.id, link.bookingId)).limit(1)
        : [];
      const ownerBalance = linkedBooking?.bookingSource === "owner" ? validateOwnerBalanceLink(linkedBooking, link) : null;
      if (!ownerBalance && link.bookingId && link.hostawayReservationId) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "This existing-reservation payment link needs to be reviewed by the host." });
      }
      const securityDepositAmount = await getSecurityDepositAmount(
        ownerBalance ? Number(linkedBooking!.depositHoldAmount ?? 0) : (link.securityDepositOverride === null ? null : Number(link.securityDepositOverride))
      );
      const storedPolicy = await getStoredCancellationPolicy(db, link.bookingId, link.id);
      const [policyProperty] = !storedPolicy && !ownerBalance
        ? await db.select({ cancellationPolicy: properties.cancellationPolicy }).from(properties).where(eq(properties.slug, link.propertySlug)).limit(1)
        : [];
      // Return safe fields only (no internal IDs)
      return {
        id: link.id,
        propertySlug: link.propertySlug,
        propertyName: link.propertyName,
        checkIn: link.checkIn,
        checkOut: link.checkOut,
        nights: link.nights,
        guestCount: link.guestCount,
        nightlyRate: link.nightlyRate,
        cleaningFee: link.cleaningFee,
        discountAmount: link.discountAmount,
        discountLabel: link.discountLabel,
        extraGuestFee: link.extraGuestFee,
        taxAmount: link.taxAmount,
        taxSnapshot: link.taxSnapshot ?? null,
        totalAmount: link.totalAmount,
        bypassCameraDisclosure: Boolean(link.bypassCameraDisclosure),
        bypassGuestCount: Boolean(link.bypassGuestCount),
        bypassTermsAcceptance: Boolean(link.bypassTermsAcceptance),
        bypassIdUpload: Boolean(link.bypassIdUpload),
        guestName: link.guestName,
        guestEmail: link.guestEmail,
        guestPhone: link.guestPhone,
        expiresAt: link.expiresAt,
        status: link.status,
        securityDepositAmount,
        guestNote: link.guestNote ?? null,
        existingReservation: Boolean(ownerBalance),
        cancellationPolicyText: storedPolicy?.policyText ?? (ownerBalance ? null : (policyProperty?.cancellationPolicy || FUTURE_DIRECT_CANCELLATION_POLICY_TEXT)),
        originalReservationTotal: ownerBalance?.originalReservationTotal,
        originalTaxSnapshot: ownerBalance ? linkedBooking!.taxSnapshot ?? null : undefined,
        originalTaxAmount: ownerBalance ? linkedBooking!.taxAmount : undefined,
        reservationTaxSnapshot: ownerBalance ? linkedBooking!.taxSnapshot ?? null : undefined,
        reservationTaxAmount: ownerBalance ? linkedBooking!.taxAmount : undefined,
        amountPaid: ownerBalance?.amountPaid,
        balanceDue: ownerBalance?.balanceDue,
        customLineItems: link.customLineItems
          ? (JSON.parse(link.customLineItems) as { label: string; amount: number }[])
          : [],
      };
    }),

  /** Create a Stripe Checkout Session for a manual booking link */
  createManualBookingCheckout: publicProcedure
    .input(
      z.object({
        token: z.string(),
        guestName: z.string().min(1),
        guestEmail: z.string().trim().email().max(320).transform(normalizeDiscountEmail),
        guestIdUrl: z.string().url().optional(),
        origin: z.string(),
        guestPhone: z.string().optional(),
        cameraDisclosureAccepted: z.boolean().default(false),
        guestCountConfirmed: z.boolean().default(false),
        termsAccepted: z.boolean().default(false),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });

      const [link] = await db
        .select()
        .from(manualBookingLinks)
        .where(eq(manualBookingLinks.token, input.token))
        .limit(1);
      if (!link) throw new TRPCError({ code: "NOT_FOUND" });
      if (link.status !== "active") throw new TRPCError({ code: "FORBIDDEN", message: "This booking link is no longer active" });
      if (Date.now() > link.expiresAt) throw new TRPCError({ code: "FORBIDDEN", message: "This booking link has expired" });

      const [linkedBooking] = link.bookingId
        ? await db.select().from(bookings).where(eq(bookings.id, link.bookingId)).limit(1)
        : [];
      if (linkedBooking?.bookingSource === "owner") {
        if ((!link.bypassCameraDisclosure && !input.cameraDisclosureAccepted)
          || (!link.bypassGuestCount && !input.guestCountConfirmed)
          || (!link.bypassTermsAcceptance && !input.termsAccepted)
          || (!link.bypassIdUpload && !input.guestIdUrl)) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Complete the required acknowledgments and ID upload before paying this reservation balance." });
        }
        if (input.termsAccepted && !linkedBooking.agreementAcceptedAt) {
          await db.update(bookings).set({ agreementAcceptedAt: Date.now() })
            .where(and(eq(bookings.id, linkedBooking.id), eq(bookings.status, "confirmed")));
        }
        if (input.termsAccepted && !link.bypassTermsAcceptance) {
          await markStoredCancellationPolicyAccepted(db, linkedBooking.id);
        }
        return createOwnerBalanceCheckout({ stripe, link, ...input });
      }
      if (link.bookingId && link.hostawayReservationId) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "This existing-reservation payment link needs to be reviewed by the host." });
      }

      let customItems: ManualAdjustmentItem[];
      let amounts;
      try {
        customItems = link.customLineItems ? JSON.parse(link.customLineItems) : [];
        if (!Array.isArray(customItems)) throw new Error("Custom pricing is invalid. Please contact the host.");
        amounts = validateManualBookingAmounts({
          nightlyRate: Number(link.nightlyRate), nights: link.nights,
          cleaningFee: Number(link.cleaningFee), extraGuestFee: Number(link.extraGuestFee),
          taxAmount: Number(link.taxAmount), discountAmount: Number(link.discountAmount), customLineItems: customItems,
        });
        if (Math.abs(Math.round(Number(link.totalAmount) * 100) - Math.round(amounts.total * 100)) > 1) {
          throw new Error("This booking's itemized pricing needs to be reviewed by the host before payment.");
        }
      } catch (error) {
        throw new TRPCError({ code: "BAD_REQUEST", message: (error as Error).message });
      }

      // ── Availability guard for manual booking checkout ──
      // Skipped if admin explicitly set bypassAvailabilityCheck = 1 (e.g. for owner-blocked dates).
      // Otherwise always run — use DB hostawayListingId if present, otherwise fall back to
      // the hardcoded PROPERTY_TO_HOSTAWAY_ID map so the check never silently skips.
      const hasHostawayId = link.hostawayListingId || PROPERTY_TO_HOSTAWAY_ID[link.propertySlug];
      if (hasHostawayId && !link.bypassAvailabilityCheck) {
        try {
          const checkInDate = new Date(link.checkIn).toISOString().split("T")[0];
          const checkOutDate = new Date(link.checkOut).toISOString().split("T")[0];
          console.log(`[ManualBooking] Availability check: property=${link.propertySlug} checkIn=${checkInDate} checkOut=${checkOutDate}`);
          // getPropertyCalendar uses the hardcoded PROPERTY_TO_HOSTAWAY_ID map internally
          const calendarDays = await getPropertyCalendar(link.propertySlug, checkInDate, checkOutDate);
          console.log(`[ManualBooking] Calendar returned ${calendarDays.length} days:`, JSON.stringify(calendarDays.map(d => ({ date: d.date, isAvailable: d.isAvailable, status: d.status }))));
          // Build stay nights using UTC-safe string arithmetic to avoid timezone shifts
          const stayDates = new Set<string>();
          let cur = checkInDate;
          while (cur < checkOutDate) {
            stayDates.add(cur);
            const d = new Date(cur + "T12:00:00Z");
            d.setUTCDate(d.getUTCDate() + 1);
            cur = d.toISOString().slice(0, 10);
          }
          // Block if isAvailable is false OR status is not "available" (covers owner-blocked dates)
          const blockedDays = calendarDays.filter(d => stayDates.has(d.date) && (!d.isAvailable || d.status !== "available"));
          console.log(`[ManualBooking] Blocked days: ${blockedDays.length}`, blockedDays.map(d => ({ date: d.date, isAvailable: d.isAvailable, status: d.status })));
          if (blockedDays.length > 0) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: `These dates are no longer available for ${link.propertyName}. Please contact us to arrange alternative dates.`,
            });
          }
        } catch (err) {
          if (err instanceof TRPCError) throw err;
          console.warn("[ManualBooking] Availability pre-check failed (non-fatal):", err);
        }
      }

      if (!link.bookingId) await captureNewCancellationPolicy(db, {
        manualLinkId: link.id, propertySlug: link.propertySlug,
        accepted: Boolean(input.termsAccepted && !link.bypassTermsAcceptance),
      });

      // Owner-entered credits/discounts without an ID are explicit concessions.
      // An attached coupon ID must follow the same guest/campaign rules as public checkout.
      const couponSelection = { codeId: link.discountCodeId ?? undefined, guestEmail: input.guestEmail, propertyId: link.propertySlug, nightlySubtotal: amounts.subtotal };
      if (link.discountCodeId) {
        if (!link.guestEmail || normalizeDiscountEmail(link.guestEmail) !== normalizeDiscountEmail(input.guestEmail)) throw new TRPCError({ code: "BAD_REQUEST", message: "This coupon payment link is restricted to the guest email set by the host." });
        await reconcileDiscountClaims(stripe, couponSelection);
      }
      const discount = link.discountCodeId ? await reserveDiscount({ ...couponSelection, checkoutKey: `manual:${link.token}`, expectedAmount: Number(link.discountAmount) }) : null;

      const lineItems: any[] = [
        {
          price_data: {
            currency: "usd",
            product_data: { name: `${link.propertyName} \u2014 ${link.nights} night${link.nights !== 1 ? "s" : ""}${discount ? ` (${discount.label})` : ""}` },
            unit_amount: dollarsToCents(amounts.subtotal - (discount?.discountAmount ?? 0)),
          },
          quantity: 1,
        },
      ];
      if (Number(link.cleaningFee) > 0) {
        lineItems.push({
          price_data: {
            currency: "usd",
            product_data: { name: "Cleaning fee" },
            unit_amount: dollarsToCents(Number(link.cleaningFee)),
          },
          quantity: 1,
        });
      }
      if (Number(link.extraGuestFee) > 0) {
        lineItems.push({
          price_data: {
            currency: "usd",
            product_data: { name: "Extra guest fee" },
            unit_amount: dollarsToCents(Number(link.extraGuestFee)),
          },
          quantity: 1,
        });
      }
      // Recorded components only: issued links are never repriced using today's rates.
      for (const tax of getLodgingTaxLines(link.taxSnapshot, link.taxAmount).filter(tax => tax.amount > 0)) {
        lineItems.push({
          price_data: {
            currency: "usd",
            product_data: { name: tax.label },
            unit_amount: dollarsToCents(tax.amount),
          },
          quantity: 1,
        });
      }
      // Stripe cannot accept negative line items. Named credits remain itemized
      // on the website and are combined with the discount in one fixed coupon.
      for (const item of customItems) {
        if (item.amount > 0) {
          lineItems.push({
            price_data: {
              currency: "usd", product_data: { name: item.label }, unit_amount: dollarsToCents(item.amount),
            },
            quantity: 1,
          });
        }
      }

      const sessionParams: Stripe.Checkout.SessionCreateParams = {
        payment_method_types: ["card"],
        line_items: lineItems,
        mode: "payment",
        // The paid booking's card is reused for a separate manual-capture
        // security deposit authorization after Checkout completes.
        customer_creation: "always",
        customer_email: input.guestEmail,
        payment_intent_data: {
          setup_future_usage: "off_session",
        },
        success_url: `${input.origin}/booking/manual-confirm?token=${input.token}&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${input.origin}/booking/pay/${input.token}`,
        metadata: {
          manual_booking_token: input.token,
          guest_name: input.guestName,
          guest_email: input.guestEmail,
          guest_id_url: input.guestIdUrl ?? "",
          property_slug: link.propertySlug,
          property_name: link.propertyName,
          guest_phone: input.guestPhone ?? "",
        },
        ...((amounts.stripeDiscountAmount - (discount?.discountAmount ?? 0)) > 0 ? {
          discounts: [{
            coupon: await (async () => {
              const label = amounts.credits > 0 ? "Owner credits & discounts" : (link.discountLabel || "Discount");
              const coupon = await stripe.coupons.create({
                amount_off: dollarsToCents(amounts.stripeDiscountAmount - (discount?.discountAmount ?? 0)),
                currency: "usd",
                name: label,
                duration: "once",
              });
              return coupon.id;
            })(),
          }],
        } : {}),
      };
      const session = discount ? await issueDiscountCheckout(stripe, discount.claim.id, sessionParams) : await stripe.checkout.sessions.create(sessionParams);

      // Store the checkout session ID on the link
      await db
        .update(manualBookingLinks)
        .set({ stripeCheckoutSessionId: session.id })
        .where(eq(manualBookingLinks.id, link.id));

      return { checkoutUrl: session.url! };
    }),

  /** Confirm a paid manual booking (called from confirmation page) */
  confirmManualBooking: publicProcedure
    .input(z.object({ token: z.string(), sessionId: z.string() }))
    .mutation(async ({ input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });

      const [link] = await db
        .select()
        .from(manualBookingLinks)
        .where(eq(manualBookingLinks.token, input.token))
        .limit(1);
      if (!link) throw new TRPCError({ code: "NOT_FOUND" });
      const session = await stripe.checkout.sessions.retrieve(input.sessionId);
      if (session.payment_status !== "paid") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Payment not completed" });
      }
      if (session.metadata?.manual_booking_token !== input.token) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "This payment does not belong to this booking link." });
      }
      const result = await confirmManualCheckoutSession(session);
      const [booking] = result.bookingId
        ? await db.select().from(bookings).where(eq(bookings.id, result.bookingId)).limit(1)
        : [];
      const [cancellationMarker] = result.hostawayReservationId
        ? await db.select().from(siteSettings).where(eq(siteSettings.key, hostawayCancellationKey(result.hostawayReservationId))).limit(1)
        : [];
      const bookingStatus = getManualBookingStatus(
        { bookingId: result.bookingId, hostawayReservationId: result.hostawayReservationId },
        booking ? [booking] : [],
        new Set(cancellationMarker?.value === "cancelled" && result.hostawayReservationId ? [result.hostawayReservationId] : []),
      ) ?? "confirmed";
      const depositAmount = result.depositAmount ?? (booking?.depositHoldAmount === null || booking?.depositHoldAmount === undefined
        ? (link.securityDepositOverride === null ? await getSecurityDepositAmount() : Number(link.securityDepositOverride))
        : Number(booking.depositHoldAmount));
      const ownerBalance = booking?.bookingSource === "owner" ? getOwnerBookingBalance(booking) : null;

      return {
        alreadyConfirmed: result.alreadyConfirmed,
        existingReservation: Boolean(ownerBalance),
        originalReservationTotal: ownerBalance?.originalReservationTotal,
        originalTaxSnapshot: ownerBalance ? booking!.taxSnapshot ?? null : undefined,
        originalTaxAmount: ownerBalance ? booking!.taxAmount : undefined,
        reservationTaxSnapshot: ownerBalance ? booking!.taxSnapshot ?? null : undefined,
        reservationTaxAmount: ownerBalance ? booking!.taxAmount : undefined,
        amountPaid: ownerBalance?.amountPaid,
        balanceDue: ownerBalance?.balanceDue,
        bookingStatus,
        propertyName: link.propertyName,
        propertySlug: link.propertySlug,
        guestName: session.metadata?.guest_name ?? link.guestName ?? "Guest",
        checkIn: link.checkIn,
        checkOut: link.checkOut,
        nights: link.nights,
        guestCount: link.guestCount,
        totalAmount: link.totalAmount,
        nightlyRate: link.nightlyRate,
        cleaningFee: link.cleaningFee,
        extraGuestFee: link.extraGuestFee,
        discountAmount: link.discountAmount,
        discountLabel: link.discountLabel,
        taxAmount: link.taxAmount,
        taxSnapshot: link.taxSnapshot ?? null,
        customLineItems: link.customLineItems ? JSON.parse(link.customLineItems) as ManualAdjustmentItem[] : [],
        hostawayReservationId: result.hostawayReservationId,
        depositAmount,
        depositStatus: result.depositStatus ?? booking?.depositHoldStatus ?? (depositAmount > 0 ? "pending" : "waived"),
      };
    }),
});
