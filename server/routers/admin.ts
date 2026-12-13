/**
 * Admin router — property management, photo management, amenities, bookings overview.
 * All procedures are protected and require admin role.
 */

import Stripe from "stripe";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { adminProcedure, router } from "../_core/trpc";
import { getDb } from "../db";
import { properties, propertyPhotos, propertyAmenities, bookings, siteSettings, customFees, corporateInquiries, manualBookingLinks, upsellAddons } from "../../drizzle/schema";
import { eq, asc, desc, like } from "drizzle-orm";
import { storagePut } from "../storage";
import { syncHostawayListings } from "../hostaway-sync";
import { generateBlogPost } from "../blog-writer";
import { validateManualBookingAmounts } from "../../shared/manualBookingAmounts";
import { getGuestSyncStatus, refreshLinkedHostawayBookingStatuses, syncAllHostawayGuests } from "../hostaway-guests";
import { getManualBookingStatus, HOSTAWAY_CANCELLATION_KEY_PREFIX } from "../../shared/bookingCancellation";
import { searchGuestProfiles } from "../guest-search";
import { getCalendarReservationDetails } from "../calendar-reservation-details";
import { assertNoCancellationOperation, withActiveBookingLock } from "../cancellation-guard";
import { isPrivateGoogleMailSetting } from "../cancellation-google-email";
import { calculateLodgingTax, createCustomTaxSnapshot } from "../../shared/lodgingTax";
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, {
  apiVersion: "2026-04-22.dahlia",
});

// Helper: random suffix for file keys
function randomSuffix() {
  return Math.random().toString(36).slice(2, 10);
}

export const adminRouter = router({
  // ── Properties ────────────────────────────────────────────────────────────

  /** List all properties (admin view — includes inactive) */
  listProperties: adminProcedure.query(async () => {
    const db = await getDb();
    if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
    return db.select().from(properties).orderBy(asc(properties.sortOrder));
  }),

  /** Get a single property with photos and amenities */
  getProperty: adminProcedure
    .input(z.object({ id: z.number() }))
    .query(async ({ input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });

      const [prop] = await db.select().from(properties).where(eq(properties.id, input.id)).limit(1);
      if (!prop) throw new TRPCError({ code: "NOT_FOUND" });

      const photos = await db
        .select()
        .from(propertyPhotos)
        .where(eq(propertyPhotos.propertyId, input.id))
        .orderBy(asc(propertyPhotos.sortOrder));

      const amenities = await db
        .select()
        .from(propertyAmenities)
        .where(eq(propertyAmenities.propertyId, input.id))
        .orderBy(asc(propertyAmenities.sortOrder));

      return { ...prop, photos, amenities };
    }),

  /** Update property details */
  updateProperty: adminProcedure
    .input(
      z.object({
        id: z.number(),
        name: z.string().min(1).optional(),
        shortName: z.string().min(1).optional(),
        type: z.string().optional(),
        guests: z.number().int().min(1).optional(),
        bedrooms: z.number().int().min(0).optional(),
        bathrooms: z.string().optional(),
        description: z.string().optional(),
        shortDescription: z.string().optional(),
        neighborhood: z.string().optional(),
        checkInTime: z.string().optional(),
        checkOutTime: z.string().optional(),
        cancellationPolicy: z.string().optional(),
        cleaningFee: z.string().optional(),
        active: z.number().int().min(0).max(1).optional(),
        sortOrder: z.number().int().optional(),
        petsAllowed: z.number().int().min(0).max(1).optional(),
      })
    )
    .mutation(async ({ input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
      const { id, ...updates } = input;
      await db.update(properties).set(updates).where(eq(properties.id, id));
      return { success: true };
    }),

  // ── Photos ────────────────────────────────────────────────────────────────

  /** Add a photo to a property */
  addPhoto: adminProcedure
    .input(z.object({ propertyId: z.number(), url: z.string().url() }))
    .mutation(async ({ input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });

      // Get current max sort order
      const existing = await db
        .select()
        .from(propertyPhotos)
        .where(eq(propertyPhotos.propertyId, input.propertyId))
        .orderBy(desc(propertyPhotos.sortOrder))
        .limit(1);

      const nextOrder = existing.length > 0 ? existing[0].sortOrder + 1 : 0;
      await db.insert(propertyPhotos).values({
        propertyId: input.propertyId,
        url: input.url,
        sortOrder: nextOrder,
      });
      return { success: true };
    }),

  /** Delete a photo */
  deletePhoto: adminProcedure
    .input(z.object({ photoId: z.number() }))
    .mutation(async ({ input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
      await db.delete(propertyPhotos).where(eq(propertyPhotos.id, input.photoId));
      return { success: true };
    }),

  /** Reorder photos */
  reorderPhotos: adminProcedure
    .input(z.object({ photos: z.array(z.object({ id: z.number(), sortOrder: z.number() })) }))
    .mutation(async ({ input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
      for (const photo of input.photos) {
        await db
          .update(propertyPhotos)
          .set({ sortOrder: photo.sortOrder })
          .where(eq(propertyPhotos.id, photo.id));
      }
      return { success: true };
    }),

  // ── Amenities ─────────────────────────────────────────────────────────────

  /** Add an amenity */
  addAmenity: adminProcedure
    .input(z.object({ propertyId: z.number(), amenity: z.string().min(1) }))
    .mutation(async ({ input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
      const existing = await db
        .select()
        .from(propertyAmenities)
        .where(eq(propertyAmenities.propertyId, input.propertyId))
        .orderBy(desc(propertyAmenities.sortOrder))
        .limit(1);
      const nextOrder = existing.length > 0 ? existing[0].sortOrder + 1 : 0;
      await db.insert(propertyAmenities).values({
        propertyId: input.propertyId,
        amenity: input.amenity,
        sortOrder: nextOrder,
      });
      return { success: true };
    }),

  /** Delete an amenity */
  deleteAmenity: adminProcedure
    .input(z.object({ amenityId: z.number() }))
    .mutation(async ({ input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
      await db.delete(propertyAmenities).where(eq(propertyAmenities.id, input.amenityId));
      return { success: true };
    }),

  // ── Bookings ──────────────────────────────────────────────────────────────

  /** List all bookings (most recent first) */
  listBookings: adminProcedure
    .input(z.object({ status: z.string().optional() }).optional())
    .query(async ({ input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
      return db.select().from(bookings).orderBy(desc(bookings.createdAt));
    }),

  /** Owner-triggered read-only Hostaway reconciliation, scoped to existing links. */
  refreshBookingStatuses: adminProcedure
    .input(z.object({ reservationIds: z.array(z.string().trim().regex(/^\d{1,20}$/)).min(1).max(25) }))
    .mutation(async ({ input }) => refreshLinkedHostawayBookingStatuses(input.reservationIds)),

  // ── Settings ──────────────────────────────────────────────────────────────

  /** Get all site settings as a key/value map */
  getSettings: adminProcedure.query(async () => {
    const db = await getDb();
    if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
    const rows = await db.select().from(siteSettings);
    return Object.fromEntries(rows.filter(r => !isPrivateGoogleMailSetting(r.key)).map(r => [r.key, r.value]));
  }),

  /** Update a site setting */
  updateSetting: adminProcedure
    .input(z.object({ key: z.string().min(1), value: z.string() }))
    .mutation(async ({ input }) => {
      if (isPrivateGoogleMailSetting(input.key.trim()))
        throw new TRPCError({ code: "BAD_REQUEST", message: "Private email authorization can only be managed through its connection controls." });
      if (input.key.trim() === "taxRate")
        throw new TRPCError({ code: "BAD_REQUEST", message: "The legacy tax-rate setting is read-only. New taxable lodging quotes use the recorded Texas and Tyler components; use an explicit owner tax override for exceptions." });
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
      await db
        .insert(siteSettings)
        .values({ key: input.key, value: input.value })
        .onDuplicateKeyUpdate({ set: { value: input.value } });
      return { success: true };
    }),

  /** Upload a photo file and return the CDN URL */
  uploadPhoto: adminProcedure
    .input(z.object({
      propertyId: z.number(),
      fileName: z.string(),
      fileBase64: z.string(),   // base64-encoded file content
      mimeType: z.string(),
    }))
    .mutation(async ({ input }) => {
      const buffer = Buffer.from(input.fileBase64, "base64");
      const ext = input.fileName.split(".").pop() ?? "jpg";
      const key = `property-photos/${input.propertyId}/${randomSuffix()}.${ext}`;
      const { url } = await storagePut(key, buffer, input.mimeType);

      // Get current max sort order
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
      const existing = await db
        .select()
        .from(propertyPhotos)
        .where(eq(propertyPhotos.propertyId, input.propertyId))
        .orderBy(desc(propertyPhotos.sortOrder))
        .limit(1);
      const nextOrder = existing.length > 0 ? existing[0].sortOrder + 1 : 0;
      await db.insert(propertyPhotos).values({
        propertyId: input.propertyId,
        url,
        sortOrder: nextOrder,
      });
      return { success: true, url };
    }),

  // ── Custom Fees ───────────────────────────────────────────────────────────

  /** List all custom fees */
  listCustomFees: adminProcedure.query(async () => {
    const db = await getDb();
    if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
    return db.select().from(customFees).orderBy(asc(customFees.sortOrder));
  }),

  /** Create a new custom fee */
  createCustomFee: adminProcedure
    .input(z.object({
      name: z.string().min(1),
      description: z.string().optional(),
      type: z.enum(["flat", "percent"]),
      amount: z.string(),
      active: z.number().int().min(0).max(1).optional(),
    }))
    .mutation(async ({ input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
      const existing = await db.select().from(customFees).orderBy(desc(customFees.sortOrder)).limit(1);
      const nextOrder = existing.length > 0 ? existing[0].sortOrder + 1 : 0;
      const [result] = await db.insert(customFees).values({
        name: input.name,
        description: input.description ?? null,
        type: input.type,
        amount: input.amount,
        active: input.active ?? 1,
        sortOrder: nextOrder,
      });
      return { success: true, id: (result as any).insertId };
    }),

  /** Update a custom fee */
  updateCustomFee: adminProcedure
    .input(z.object({
      id: z.number(),
      name: z.string().min(1).optional(),
      description: z.string().optional(),
      type: z.enum(["flat", "percent"]).optional(),
      amount: z.string().optional(),
      active: z.number().int().min(0).max(1).optional(),
      sortOrder: z.number().int().optional(),
    }))
    .mutation(async ({ input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
      const { id, ...updates } = input;
      await db.update(customFees).set(updates).where(eq(customFees.id, id));
      return { success: true };
    }),

  /** Delete a custom fee */
  deleteCustomFee: adminProcedure
    .input(z.object({ id: z.number() }))
    .mutation(async ({ input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
      await db.delete(customFees).where(eq(customFees.id, input.id));
      return { success: true };
    }),

  // ── Hostaway Sync ──────────────────────────────────────────────────────────

  /** Manually trigger a Hostaway → DB sync and return the result summary */
  syncHostaway: adminProcedure.mutation(async () => {
    const result = await syncHostawayListings();
    return result;
  }),

  // ── Blog Auto-Writer ──────────────────────────────────────────────────────────

  /** Generate a new AI blog post and publish it */
  generateBlogPost: adminProcedure
    .input(z.object({ topic: z.string().optional() }).optional())
    .mutation(async ({ input }) => {
      const result = await generateBlogPost(input?.topic);
      return result;
    }),

  /** List all blog posts (admin view — includes drafts) */
  listBlogPosts: adminProcedure.query(async () => {
    const db = await getDb();
    if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
    const { blogPosts: blogPostsTable } = await import("../../drizzle/schema");
    const { desc: descOrder } = await import("drizzle-orm");
    const rows = await db.select().from(blogPostsTable).orderBy(descOrder(blogPostsTable.publishedAt));
    return rows.map(r => ({ ...r, tags: r.tags ? JSON.parse(r.tags) : [] }));
  }),

  /** Toggle a blog post published/draft */
  toggleBlogPost: adminProcedure
    .input(z.object({ id: z.number(), published: z.number().int().min(0).max(1) }))
    .mutation(async ({ input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
      const { blogPosts: blogPostsTable } = await import("../../drizzle/schema");
      await db.update(blogPostsTable).set({ published: input.published }).where(eq(blogPostsTable.id, input.id));
      return { success: true };
    }),

  /** Delete a blog post */
  deleteBlogPost: adminProcedure
    .input(z.object({ id: z.number() }))
    .mutation(async ({ input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
      const { blogPosts: blogPostsTable } = await import("../../drizzle/schema");
      await db.delete(blogPostsTable).where(eq(blogPostsTable.id, input.id));
      return { success: true };
    }),

  // ── Corporate Inquiries ──────────────────────────────────────────────────

  /** List all corporate / extended-stay inquiries (newest first) */
  listCorporateInquiries: adminProcedure.query(async () => {
    const db = await getDb();
    if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
    return db.select().from(corporateInquiries).orderBy(desc(corporateInquiries.createdAt));
  }),

  /** Update the status of a corporate inquiry */
  updateCorporateInquiryStatus: adminProcedure
    .input(z.object({
      id: z.number(),
      status: z.enum(["new", "contacted", "booked", "closed"]),
    }))
    .mutation(async ({ input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
      await db.update(corporateInquiries).set({ status: input.status }).where(eq(corporateInquiries.id, input.id));
      return { success: true };
    }),

  /** Update booking status */
  updateBookingStatus: adminProcedure
    .input(
      z.object({
        id: z.number(),
        status: z.enum(["pending", "paid", "confirmed", "cancelled", "failed"]),
      })
    )
    .mutation(async ({ input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
      return db.transaction(async tx => {
        const [booking] = await tx.select().from(bookings).where(eq(bookings.id, input.id)).limit(1).for("update");
        if (!booking) throw new TRPCError({ code: "NOT_FOUND", message: "Booking not found" });
        await assertNoCancellationOperation(tx, booking.id);
        if (booking.status === "cancelled") {
          throw new TRPCError({ code: "BAD_REQUEST", message: "A canceled reservation cannot be reopened through a status change." });
        }
        if (input.status === "cancelled") {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Use the cancellation review and approval workflow; a status change cannot cancel the reservation, settle money or release its deposit." });
        }
        await tx.update(bookings).set({ status: input.status }).where(eq(bookings.id, input.id));
        return { success: true };
      });
    }),

  /**
   * Release (cancel) the $500 security deposit hold.
   * Calls stripe.paymentIntents.cancel() on the deposit PaymentIntent.
   */
  releaseDepositHold: adminProcedure
    .input(z.object({ bookingId: z.number() }))
    .mutation(async ({ input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });

      // Safe release remains available during/after cancellation, but shares
      // the booking lock with authorization and capture to avoid racing them.
      return db.transaction(async tx => {
        const [booking] = await tx
          .select()
          .from(bookings)
          .where(eq(bookings.id, input.bookingId))
          .limit(1).for("update");

        if (!booking) throw new TRPCError({ code: "NOT_FOUND", message: "Booking not found" });
        if (!booking.depositHoldIntentId) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "No deposit hold on this booking" });
        }
        if (booking.depositHoldStatus === "released") {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Deposit hold already released" });
        }
        if (booking.depositHoldStatus === "captured") {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Deposit has already been captured (charged)" });
        }

        try {
          await stripe.paymentIntents.cancel(booking.depositHoldIntentId);
        } catch (err: any) {
          throw new TRPCError({
            code: "INTERNAL_SERVER_ERROR",
            message: `Stripe error: ${err?.message ?? "Unknown error"}`,
          });
        }

        await tx
          .update(bookings)
          .set({ depositHoldStatus: "released" })
          .where(eq(bookings.id, input.bookingId));

        return { success: true };
      });
    }),

  /**
   * Capture (charge) the $500 security deposit hold.
   * Calls stripe.paymentIntents.capture() on the deposit PaymentIntent.
   */
  captureDepositHold: adminProcedure
    .input(z.object({ bookingId: z.number() }))
    .mutation(async ({ input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });

      return withActiveBookingLock(db, input.bookingId, async tx => {
        const [booking] = await tx
          .select()
          .from(bookings)
          .where(eq(bookings.id, input.bookingId))
          .limit(1);

        if (!booking) throw new TRPCError({ code: "NOT_FOUND", message: "Booking not found" });
        if (!booking.depositHoldIntentId) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "No deposit hold on this booking" });
        }
        if (booking.depositHoldStatus === "captured") {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Deposit already captured" });
        }
        if (booking.depositHoldStatus === "released") {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Deposit hold was already released" });
        }

        try {
          await stripe.paymentIntents.capture(booking.depositHoldIntentId);
        } catch (err: any) {
          throw new TRPCError({
            code: "INTERNAL_SERVER_ERROR",
            message: `Stripe error: ${err?.message ?? "Unknown error"}`,
          });
        }

        await tx
          .update(bookings)
          .set({ depositHoldStatus: "captured" })
          .where(eq(bookings.id, input.bookingId));
        return { success: true };
      });
    }),

  // ── Manual Booking Links ───────────────────────────────────────────────────

  /** Create a one-time manual booking link with custom pricing and per-step bypass flags */
  createManualBookingLink: adminProcedure
    .input(
      z.object({
        propertySlug: z.string(),
        propertyName: z.string(),
        hostawayListingId: z.number().optional(),
        checkIn: z.number(),   // Unix ms
        checkOut: z.number(),  // Unix ms
        nights: z.number().int().positive(),
        guestCount: z.number().int().positive(),
        nightlyRate: z.number().nonnegative(),
        cleaningFee: z.number().nonnegative().default(0),
        discountAmount: z.number().nonnegative().default(0),
        discountCodeId: z.number().int().positive().optional(),
        discountLabel: z.string().optional(),
        extraGuestFee: z.number().nonnegative().default(0),
        taxAmount: z.number().nonnegative().default(0),
        taxMode: z.enum(["standard", "custom"]).optional(),
        taxNote: z.string().trim().max(1000).optional(),
        totalAmount: z.number().positive(),
        bypassCameraDisclosure: z.boolean().default(false),
        bypassGuestCount: z.boolean().default(false),
        bypassTermsAcceptance: z.boolean().default(false),
        bypassIdUpload: z.boolean().default(false),
        bypassAvailabilityCheck: z.boolean().default(false),
        adminNotes: z.string().optional(),
        guestName: z.string().optional(),
        guestEmail: z.string().email().optional(),
        guestPhone: z.string().optional(),
        expiryDays: z.number().int().positive().default(7),
        securityDepositOverride: z.number().nonnegative().optional(), // null = use global setting
        guestNote: z.string().optional(), // shown to guest on payment page
        customLineItems: z.array(z.object({ label: z.string().trim().min(1).max(128), amount: z.number() })).max(50).optional(), // charges (+) or owner credits (-)
      })
    )
    .mutation(async ({ input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });

      let amounts;
      let taxSnapshot;
      try {
        if (input.taxMode === "custom" && !input.taxNote?.trim()) throw new Error("Add a reason for the custom owner tax amount.");
        amounts = validateManualBookingAmounts(input);
        taxSnapshot = input.taxMode === "standard"
          ? calculateLodgingTax({
              nightlySubtotal: amounts.subtotal, discountAmount: input.discountAmount,
              cleaningFee: input.cleaningFee, extraGuestFee: input.extraGuestFee,
              lodgingFees: (input.customLineItems ?? []).filter(item => item.amount > 0).map(item => item.amount),
            })
          : createCustomTaxSnapshot(input.taxAmount, input.taxNote);
        if (Math.round(taxSnapshot.total * 100) !== Math.round(input.taxAmount * 100)) {
          throw new Error("Standard lodging tax does not match the itemized taxable charges. Refresh the quote before issuing this link.");
        }
      } catch (error) {
        throw new TRPCError({ code: "BAD_REQUEST", message: (error as Error).message });
      }
      if (Math.abs(Math.round(input.totalAmount * 100) - Math.round(amounts.total * 100)) > (input.taxMode === "standard" ? 0 : 1)) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "The total does not match the itemized charges, discounts, and credits. Review your pricing." });
      }

      // Generate a cryptographically random token
      const token = Array.from(crypto.getRandomValues(new Uint8Array(24)))
        .map(b => b.toString(16).padStart(2, "0"))
        .join("");

      const expiresAt = Date.now() + input.expiryDays * 24 * 60 * 60 * 1000;

      await db.insert(manualBookingLinks).values({
        token,
        propertySlug: input.propertySlug,
        propertyName: input.propertyName,
        hostawayListingId: input.hostawayListingId ?? null,
        checkIn: input.checkIn,
        checkOut: input.checkOut,
        nights: input.nights,
        guestCount: input.guestCount,
        nightlyRate: String(input.nightlyRate),
        cleaningFee: String(input.cleaningFee),
        discountAmount: String(input.discountAmount),
        discountCodeId: input.discountCodeId ?? null,
        discountLabel: input.discountLabel ?? null,
        extraGuestFee: String(input.extraGuestFee),
        taxAmount: String(input.taxAmount),
        taxSnapshot: JSON.stringify(taxSnapshot),
        totalAmount: amounts.total.toFixed(2),
        bypassCameraDisclosure: input.bypassCameraDisclosure ? 1 : 0,
        bypassGuestCount: input.bypassGuestCount ? 1 : 0,
        bypassTermsAcceptance: input.bypassTermsAcceptance ? 1 : 0,
        bypassIdUpload: input.bypassIdUpload ? 1 : 0,
        bypassAvailabilityCheck: input.bypassAvailabilityCheck ? 1 : 0,
        securityDepositOverride: input.securityDepositOverride != null ? String(input.securityDepositOverride) : null,
        guestNote: input.guestNote ?? null,
        customLineItems: input.customLineItems ? JSON.stringify(input.customLineItems) : null,
        adminNotes: input.adminNotes ?? null,
        guestName: input.guestName ?? null,
        guestEmail: input.guestEmail ?? null,
        guestPhone: input.guestPhone ?? null,
        expiresAt,
        status: "active",
      });

      return { token, expiresAt };
    }),

  /** List all manual booking links (newest first) */
  listManualBookingLinks: adminProcedure.query(async () => {
    const db = await getDb();
    if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
    const links = await db
      .select()
      .from(manualBookingLinks)
      .orderBy(desc(manualBookingLinks.createdAt));
    const bookingRows = await db.select({
      id: bookings.id,
      hostawayReservationId: bookings.hostawayReservationId,
      status: bookings.status,
    }).from(bookings);
    const cancellationRows = await db.select({ key: siteSettings.key }).from(siteSettings)
      .where(like(siteSettings.key, `${HOSTAWAY_CANCELLATION_KEY_PREFIX}%`));
    const cancelledIds = new Set(cancellationRows.map(row => row.key.slice(HOSTAWAY_CANCELLATION_KEY_PREFIX.length)));
    return links.map(link => ({
      ...link,
      // Preserve paid/active/revoked link lifecycle; reservation state is separate.
      bookingStatus: getManualBookingStatus(link, bookingRows, cancelledIds),
    }));
  }),

  /** Revoke a manual booking link (marks it as revoked so guest can no longer pay) */
  revokeManualBookingLink: adminProcedure
    .input(z.object({ id: z.number() }))
    .mutation(async ({ input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
      await db
        .update(manualBookingLinks)
        .set({ status: "revoked" })
        .where(eq(manualBookingLinks.id, input.id));
      return { success: true };
    }),

  // ── Upsell Add-Ons ──────────────────────────────────────────────────────────────────────

  /** List all upsell add-ons (admin view — includes inactive) */
  listUpsellAddons: adminProcedure.query(async () => {
    const db = await getDb();
    if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
    return db.select().from(upsellAddons).orderBy(asc(upsellAddons.sortOrder));
  }),

  /** Create a new upsell add-on */
  createUpsellAddon: adminProcedure
    .input(z.object({
      name: z.string().min(1).max(128),
      description: z.string().max(512).optional(),
      price: z.number().min(0),
      active: z.boolean().default(true),
      sortOrder: z.number().int().default(0),
    }))
    .mutation(async ({ input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
      const result = await db.insert(upsellAddons).values({
        name: input.name,
        description: input.description,
        price: String(input.price),
        active: input.active ? 1 : 0,
        sortOrder: input.sortOrder,
      }).$returningId();
      return { id: result[0].id };
    }),

  /** Update an existing upsell add-on */
  updateUpsellAddon: adminProcedure
    .input(z.object({
      id: z.number(),
      name: z.string().min(1).max(128).optional(),
      description: z.string().max(512).optional(),
      price: z.number().min(0).optional(),
      active: z.boolean().optional(),
      sortOrder: z.number().int().optional(),
    }))
    .mutation(async ({ input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
      const { id, ...rest } = input;
      const patch: Record<string, unknown> = {};
      if (rest.name !== undefined) patch.name = rest.name;
      if (rest.description !== undefined) patch.description = rest.description;
      if (rest.price !== undefined) patch.price = String(rest.price);
      if (rest.active !== undefined) patch.active = rest.active ? 1 : 0;
      if (rest.sortOrder !== undefined) patch.sortOrder = rest.sortOrder;
      await db.update(upsellAddons).set(patch).where(eq(upsellAddons.id, id));
      return { success: true };
    }),

  /** Delete a upsell add-on */
  deleteUpsellAddon: adminProcedure
    .input(z.object({ id: z.number() }))
    .mutation(async ({ input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
      await db.delete(upsellAddons).where(eq(upsellAddons.id, input.id));
      return { success: true };
    }),

  // ── Master Calendar ───────────────────────────────────────────────────────

  /** Full stay and exact website booking match; read-only and admin-only. */
  getCalendarReservationDetails,

  /** Fetch all Hostaway reservations for all properties in a date range */
  getReservationsForCalendar: adminProcedure
    .input(z.object({
      startDate: z.string(), // YYYY-MM-DD
      endDate: z.string(),   // YYYY-MM-DD
    }))
    .query(async ({ input }) => {
      const { PROPERTY_TO_HOSTAWAY_ID, getListingReservations } = await import("../hostaway");
      const entries = Object.entries(PROPERTY_TO_HOSTAWAY_ID);
      const results = await Promise.allSettled(
        entries.map(async ([propertySlug, hostawayId]) => {
          const reservations = await getListingReservations(
            hostawayId,
            input.startDate,
            input.endDate
          );
          return { propertySlug, reservations };
        })
      );
      return results
        .filter((r): r is PromiseFulfilledResult<{ propertySlug: string; reservations: any[] }> => r.status === "fulfilled")
        .map(r => r.value);
    }),

  // ── Guest Directory ───────────────────────────────────────────────────────

  /** Import existing Hostaway guest/reservation contacts into the private directory. */
  syncHostawayGuests: adminProcedure
    .input(z.object({ mode: z.enum(["historical", "reconcile"]).default("historical") }).optional())
    .mutation(async ({ input }) => {
      return syncAllHostawayGuests(input?.mode ?? "historical");
    }),

  /** Read the current health and timestamps of the Hostaway guest synchronization. */
  getGuestSyncStatus: adminProcedure.query(async () => {
    return getGuestSyncStatus();
  }),

  /** Search the private guest directory for use in manual booking autofill. */
  searchGuestProfiles: adminProcedure
    .input(z.object({ query: z.string().trim().min(1).max(120) }))
    .query(({ input }) => searchGuestProfiles(input.query)),
});
