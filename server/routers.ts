import { COOKIE_NAME } from "@shared/const";
import { getSessionCookieOptions } from "./_core/cookies";
import { notifyOwner } from "./_core/notification";
import { systemRouter } from "./_core/systemRouter";
import { publicProcedure, router } from "./_core/trpc";
import { z } from "zod";
import { getPropertyCalendar, getListingBasePrice, getBatchBasePrices, PROPERTY_TO_HOSTAWAY_ID } from "./hostaway";
import { getDb } from "./db";
import { siteSettings, bookings, corporateInquiries } from "../drizzle/schema";
import { TRPCError } from "@trpc/server";
import { eq, and, gte, lte, inArray } from "drizzle-orm";
import { bookingRouter } from "./routers/booking";
import { adminRouter } from "./routers/admin";
import { propertiesRouter } from "./routers/properties";
import { adminAuthRouter } from "./routers/adminAuth";
import { blogRouter } from "./routers/blog";
import { reviewsRouter } from "./routers/reviews";
import { discountCodesRouter } from "./routers/discountCodes";
import { extensionsRouter } from "./routers/extensions";
import { changesRouter } from "./routers/changes";
import { ownerBookingsRouter } from "./routers/ownerBookings";
import { cancellationsRouter } from "./routers/cancellations";
import { calculateLodgingTax, TYLER_TAX_RATE } from "../shared/lodgingTax";

export const appRouter = router({
  booking: bookingRouter,
  cancellations: cancellationsRouter,
  ownerBookings: ownerBookingsRouter,
  admin: adminRouter,
  properties: propertiesRouter,
  adminAuth: adminAuthRouter,
  blog: blogRouter,
  reviews: reviewsRouter,
  discountCodes: discountCodesRouter,
  extensions: extensionsRouter,
  changes: changesRouter,
    // if you need to use socket.io, read and register route in server/_core/index.ts, all api should start with '/api/' so that the gateway can route correctly
  system: systemRouter,
  auth: router({
    me: publicProcedure.query(opts => opts.ctx.user),
    logout: publicProcedure.mutation(({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      return {
        success: true,
      } as const;
    }),
  }),

  hostaway: router({
    // Get availability calendar for a property (next N days)
    calendar: publicProcedure
      .input(
        z.object({
          propertyId: z.string(),
          startDate: z.string(), // YYYY-MM-DD
          endDate: z.string(),   // YYYY-MM-DD
        })
      )
      .query(async ({ input }) => {
        const days = await getPropertyCalendar(
          input.propertyId,
          input.startDate,
          input.endDate
        );

        // Overlay DB bookings (paid/confirmed) as blocked dates so they appear
        // unavailable immediately after payment, before Hostaway sync completes.
        try {
          const db0 = await getDb();
          if (db0) {
            const startMs = new Date(input.startDate).getTime();
            const endMs = new Date(input.endDate).getTime() + 86400000; // inclusive
            const dbBookings = await db0
              .select({ checkIn: bookings.checkIn, checkOut: bookings.checkOut })
              .from(bookings)
              .where(
                and(
                  eq(bookings.propertyId, input.propertyId),
                  inArray(bookings.status, ["paid", "confirmed"]),
                  lte(bookings.checkIn, endMs),
                  gte(bookings.checkOut, startMs)
                )
              );

            if (dbBookings.length > 0) {
              // Build a set of blocked date strings from DB bookings
              const blockedDates = new Set<string>();
              for (const b of dbBookings) {
                let cur = new Date(b.checkIn);
                const end = new Date(b.checkOut);
                while (cur < end) {
                  blockedDates.add(cur.toISOString().split("T")[0]);
                  cur = new Date(cur.getTime() + 86400000);
                }
              }
              // Override isAvailable for any date covered by a DB booking
              return {
                days: days.map(d =>
                  blockedDates.has(d.date)
                    ? { ...d, isAvailable: false, status: "reserved" }
                    : d
                ),
              };
            }
          }
        } catch {
          // Non-fatal: fall through to return Hostaway data as-is
        }

        return { days };
      }),

    // Get starting price for a property
    basePrice: publicProcedure
      .input(z.object({ propertyId: z.string() }))
      .query(async ({ input }) => {
        const price = await getListingBasePrice(input.propertyId);
        return { price };
      }),

    // Check if Hostaway is configured for a property
    isSupported: publicProcedure
      .input(z.object({ propertyId: z.string() }))
      .query(({ input }) => {
        return { supported: input.propertyId in PROPERTY_TO_HOSTAWAY_ID };
      }),

    // Get starting prices for multiple properties at once
    batchPrices: publicProcedure
      .input(z.object({ propertyIds: z.array(z.string()) }))
      .query(async ({ input }) => {
        const prices = await getBatchBasePrices(input.propertyIds);
        return { prices };
      }),
  }),

  settings: router({
    // New quotes only. The database's old taxRate key remains untouched for legacy code.
    getTaxRate: publicProcedure.query(async () => {
      const definition = calculateLodgingTax({ nightlySubtotal: 0 });
      return {
        taxRate: TYLER_TAX_RATE,
        components: definition.components.map(({ code, label, rate }) => ({ code, label, rate })),
        jurisdiction: definition.jurisdiction,
        meaning: "New taxable lodging quotes: net nightly rent, cleaning, extra guests and lodging-related fees; excludes security-deposit holds. Existing reservations and issued links keep recorded tax. Exemptions require owner review.",
      };
    }),

    // Public: get the current security deposit amount
    getSecurityDeposit: publicProcedure.query(async () => {
      const db0 = await getDb();
      if (!db0) return { amount: 500 };
      const [row] = await db0.select().from(siteSettings).where(eq(siteSettings.key, "securityDepositAmount")).limit(1);
      const amount = row ? parseFloat(row.value) : 500;
      return { amount };
    }),

    // Public: get all active upsell add-ons for the booking checkout
    getActiveUpsellAddons: publicProcedure.query(async () => {
      const db0 = await getDb();
      if (!db0) return [];
      const { upsellAddons: upsellAddonsTable } = await import("../drizzle/schema");
      const { asc } = await import("drizzle-orm");
      const rows = await db0
        .select()
        .from(upsellAddonsTable)
        .where(eq(upsellAddonsTable.active, 1))
        .orderBy(asc(upsellAddonsTable.sortOrder));
      return rows.map(r => ({
        id: r.id,
        name: r.name,
        description: r.description ?? null,
        price: parseFloat(r.price),
      }));
    }),

    // Public: get all active custom fees for the booking quote
    getActiveFees: publicProcedure.query(async () => {
      const db0 = await getDb();
      if (!db0) return [];
      const { customFees: customFeesTable } = await import("../drizzle/schema");
      const { asc } = await import("drizzle-orm");
      const rows = await db0
        .select()
        .from(customFeesTable)
        .where(eq(customFeesTable.active, 1))
        .orderBy(asc(customFeesTable.sortOrder));
      return rows.map(r => ({
        id: r.id,
        name: r.name,
        description: r.description,
        type: r.type as "flat" | "percent",
        amount: parseFloat(r.amount),
      }));
    }),
  }),

  inquiry: router({
    submit: publicProcedure
      .input(
        z.object({
          name: z.string().trim().min(1),
          email: z.string().trim().email(),
          phone: z.string().trim().optional(),
          dates: z.string().trim().optional(),
          guests: z.string().trim().optional(),
          property: z.string().trim().optional(),
          message: z.string().trim().optional(),
        })
      )
      .mutation(async ({ input }) => {
        const subject = encodeURIComponent(`Re: Inquiry from ${input.name}`);
        const mailtoLink = `mailto:${input.email}?subject=${subject}`;
        const lines = [
          `**Name:** ${input.name}`,
          `**Email:** [${input.email}](${mailtoLink})`,
          input.phone ? `**Phone:** ${input.phone}` : null,
          input.dates ? `**Dates:** ${input.dates}` : null,
          input.guests ? `**Guests:** ${input.guests}` : null,
          input.property ? `**Property:** ${input.property}` : null,
          input.message ? `**Message:** ${input.message}` : null,
          `\n**Reply directly:** [Click to email ${input.name}](${mailtoLink})`,
        ]
          .filter(Boolean)
          .join("\n");

        await notifyOwner({
          title: `New Inquiry from ${input.name}`,
          content: lines,
        });

        return { success: true };
      }),
    submitCorporate: publicProcedure
      .input(
        z.object({
          name: z.string().min(1),
          company: z.string().optional(),
          email: z.string().email(),
          phone: z.string().optional(),
          propertyPreference: z.string().optional(),
          checkIn: z.string().optional(),
          checkOut: z.string().optional(),
          durationMonths: z.number().int().min(1).max(24).optional(),
          guestCount: z.number().int().min(1).max(20).optional(),
          notes: z.string().optional(),
        })
      )
      .mutation(async ({ input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        await db.insert(corporateInquiries).values({
          name: input.name,
          company: input.company ?? null,
          email: input.email,
          phone: input.phone ?? null,
          propertyPreference: input.propertyPreference ?? null,
          checkIn: input.checkIn ?? null,
          checkOut: input.checkOut ?? null,
          durationMonths: input.durationMonths ?? null,
          guestCount: input.guestCount ?? null,
          notes: input.notes ?? null,
          status: "new",
        });
        const subject = encodeURIComponent(`Re: Corporate Stay Inquiry from ${input.name}${input.company ? ` (${input.company})` : ""}`);
        const mailtoLink = `mailto:${input.email}?subject=${subject}`;
        const lines = [
          `**Name:** ${input.name}`,
          input.company ? `**Company:** ${input.company}` : null,
          `**Email:** [${input.email}](${mailtoLink})`,
          input.phone ? `**Phone:** ${input.phone}` : null,
          input.propertyPreference ? `**Property Preference:** ${input.propertyPreference}` : null,
          input.checkIn ? `**Desired Check-in:** ${input.checkIn}` : null,
          input.checkOut ? `**Desired Check-out:** ${input.checkOut}` : null,
          input.durationMonths ? `**Duration:** ${input.durationMonths} month(s)` : null,
          input.guestCount ? `**Guests:** ${input.guestCount}` : null,
          input.notes ? `**Notes:** ${input.notes}` : null,
          `\n**Reply directly:** [Click to email ${input.name}](${mailtoLink})`,
        ]
          .filter(Boolean)
          .join("\n");
        const notified = await notifyOwner({
          title: `New Corporate/Extended Stay Inquiry from ${input.name}${input.company ? ` (${input.company})` : ""}`,
          content: lines,
        });
        if (!notified) {
          console.error("[corporate inquiry] owner notification failed for", input.email);
        }
        return { success: true };
      }),
  }),
});

export type AppRouter = typeof appRouter;
