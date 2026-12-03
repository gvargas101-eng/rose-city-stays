import { TRPCError } from "@trpc/server";
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  lt,
  or,
  sql,
} from "drizzle-orm";
import { z } from "zod";
import {
  cancellationCompletions,
  cancellationRequestLimits,
  cancellationRequests,
} from "../../drizzle/cancellation-schema";
import { bookings } from "../../drizzle/schema";
import { getDb } from "../db";
import { adminProcedure, publicProcedure, router } from "../_core/trpc";
import { ENV } from "../_core/env";
import { getGoogleCancellationEmailStatus } from "../cancellation-google-email";
import {
  approveCancellation,
  cancellationCandidates,
  previewCancellation,
  recordExternalCancellationRefund,
  reconcileCancellationEmail,
  resumeCancellation,
} from "../cancellation-completion";
import {
  CANCELLATION_LOOKUP_LIMIT,
  cancellationLookupDateFloor,
  cancellationLookupInput,
  cancellationRequestInput,
  consumeRateLimits,
  prepareLookup,
  prepareRequest,
  receiveRequest,
} from "../cancellation-requests";

const unavailable = () =>
  new TRPCError({
    code: "INTERNAL_SERVER_ERROR",
    message:
      "Requests are temporarily unavailable. Please contact Rose City Stays at (903) 714-4305.",
  });

const manualFinance = z.object({
  policyText: z.string().trim().min(20).max(4000),
  refundCents: z.number().int().min(0).max(100000000),
  evidence: z.string().trim().min(10).max(2000),
});

export const cancellationsRouter = router({
  emailStatus: adminProcedure.query(() => getGoogleCancellationEmailStatus()),
  verifyEmailConnection: adminProcedure.mutation(() =>
    getGoogleCancellationEmailStatus(true)
  ),
  candidates: adminProcedure
    .input(z.object({ requestId: z.number().int().positive() }))
    .query(({ input }) => cancellationCandidates(input.requestId)),
  preview: adminProcedure
    .input(
      z.object({
        requestId: z.number().int().positive(),
        bookingId: z.number().int().positive(),
        manualFinance: manualFinance.optional(),
        useWebsitePolicy: z.boolean().optional(),
        refundOverrideCents: z.number().int().min(0).max(100000000).optional(),
      })
    )
    .mutation(({ input }) => previewCancellation(input)),
  approve: adminProcedure
    .input(
      z.object({
        requestId: z.number().int().positive(),
        bookingId: z.number().int().positive(),
        token: z.string().regex(/^[a-f0-9]{64}$/),
        expiresAt: z.number().int().positive(),
        contactVerified: z.literal(true),
        partialCompletionApproved: z.boolean(),
        notes: z.string().trim().max(4000).default(""),
        manualFinance: manualFinance.optional(),
        useWebsitePolicy: z.boolean().optional(),
        refundOverrideCents: z.number().int().min(0).max(100000000).optional(),
      })
    )
    .mutation(({ input, ctx }) =>
      approveCancellation(input, ctx.user?.openId || "standalone-admin")
    ),
  resume: adminProcedure
    .input(z.object({ requestId: z.number().int().positive() }))
    .mutation(({ input }) => resumeCancellation(input.requestId)),
  recordExternalRefund: adminProcedure
    .input(
      z.object({
        requestId: z.number().int().positive(),
        reference: z.string().trim().min(3).max(256),
        notes: z.string().trim().min(10).max(2000),
        confirmed: z.literal(true),
      })
    )
    .mutation(({ input }) => recordExternalCancellationRefund(input)),
  reconcileEmail: adminProcedure
    .input(
      z.object({
        requestId: z.number().int().positive(),
        recipient: z.enum(["guest", "owner"]),
        outcome: z.enum(["accepted", "not_sent"]),
        notes: z.string().trim().min(10).max(2000),
        providerChecked: z.literal(true),
      })
    )
    .mutation(({ input }) => reconcileCancellationEmail(input)),
  lookup: publicProcedure
    .input(cancellationLookupInput)
    .mutation(async ({ input, ctx }) => {
      try {
        const db = await getDb();
        if (!db) throw unavailable();
        // An email match is not identity verification. Never use forwarded headers as an IP authority.
        const ip = ctx.req.ip || ctx.req.socket?.remoteAddress || "unknown";
        const now = Date.now();
        const prepared = prepareLookup(input, ip, ENV.cookieSecret, now);
        const throttled = await db.transaction(async tx =>
          consumeRateLimits(prepared.buckets, {
            incrementBucket: async bucket => {
              await tx
                .insert(cancellationRequestLimits)
                .values({
                  bucketKey: bucket.key,
                  attempts: 1,
                  expiresAt: bucket.expiresAt,
                })
                .onDuplicateKeyUpdate({
                  set: {
                    attempts: sql`${cancellationRequestLimits.attempts} + 1`,
                  },
                });
              const [row] = await tx
                .select({ attempts: cancellationRequestLimits.attempts })
                .from(cancellationRequestLimits)
                .where(eq(cancellationRequestLimits.bucketKey, bucket.key))
                .for("update");
              return row.attempts;
            },
          })
        );
        // Throw only after commit so throttled lookup attempts remain durably counted.
        if (throttled)
          throw new TRPCError({
            code: "TOO_MANY_REQUESTS",
            message:
              "Too many requests. Please try again later or call (903) 714-4305.",
          });
        const rows = await db
          .select({
            id: bookings.id,
            propertyId: bookings.propertyId,
            checkIn: bookings.checkIn,
            checkOut: bookings.checkOut,
          })
          .from(bookings)
          .where(
            and(
              sql`lower(trim(${bookings.guestEmail})) = ${prepared.bookingEmail}`,
              inArray(bookings.bookingSource, ["website", "owner"]),
              inArray(bookings.status, ["paid", "confirmed"]),
              isNotNull(bookings.hostawayReservationId),
              sql`trim(${bookings.hostawayReservationId}) <> ''`,
              gte(bookings.checkOut, cancellationLookupDateFloor(now))
            )
          )
          .orderBy(asc(bookings.checkIn), desc(bookings.id))
          .limit(CANCELLATION_LOOKUP_LIMIT + 1);
        return {
          reservations: rows.slice(0, CANCELLATION_LOOKUP_LIMIT).map(row => ({
            id: row.id,
            propertyId: row.propertyId,
            checkIn: row.checkIn,
            checkOut: row.checkOut,
          })),
          hasMore: rows.length > CANCELLATION_LOOKUP_LIMIT,
        };
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        throw unavailable();
      }
    }),
  submit: publicProcedure
    .input(cancellationRequestInput)
    .mutation(async ({ input, ctx }) => {
      try {
        const db = await getDb();
        if (!db) throw unavailable();
        // Do not trust user-supplied forwarded headers. req.ip follows server trust-proxy configuration.
        const ip = ctx.req.ip || ctx.req.socket?.remoteAddress || "unknown";
        const now = Date.now();
        const prepared = prepareRequest(input, ip, ENV.cookieSecret, now);
        const result = await db.transaction(async tx =>
          receiveRequest(prepared, {
            incrementBucket: async bucket => {
              await tx
                .insert(cancellationRequestLimits)
                .values({
                  bucketKey: bucket.key,
                  attempts: 1,
                  expiresAt: bucket.expiresAt,
                })
                .onDuplicateKeyUpdate({
                  set: {
                    attempts: sql`${cancellationRequestLimits.attempts} + 1`,
                  },
                });
              const [row] = await tx
                .select({ attempts: cancellationRequestLimits.attempts })
                .from(cancellationRequestLimits)
                .where(eq(cancellationRequestLimits.bucketKey, bucket.key))
                .for("update");
              return row.attempts;
            },
            exists: async (key, activeKey) => {
              const rows = await tx
                .select({ id: cancellationRequests.id })
                .from(cancellationRequests)
                .where(
                  or(
                    eq(cancellationRequests.requestKey, key),
                    eq(cancellationRequests.activeRequestKey, activeKey)
                  )
                )
                .limit(1);
              return rows.length > 0;
            },
            insert: async values => {
              // Unique request/active keys prevent races even across separate email/IP buckets.
              await tx
                .insert(cancellationRequests)
                .values(values)
                .onDuplicateKeyUpdate({
                  set: { id: sql`${cancellationRequests.id}` },
                });
            },
          })
        );
        // Bounded cleanup is not part of request acceptance; never log identifying intake fields.
        try {
          await db
            .delete(cancellationRequestLimits)
            .where(lt(cancellationRequestLimits.expiresAt, now - 86400000))
            .limit(100);
        } catch {
          /* retry on later intake */
        }
        if (result.throttled)
          throw new TRPCError({
            code: "TOO_MANY_REQUESTS",
            message:
              "Too many requests. Please try again later or call (903) 714-4305.",
          });
        return result.receipt;
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        throw unavailable();
      }
    }),
  list: adminProcedure
    .input(
      z
        .object({
          status: z
            .enum(["all", "pending", "reviewed", "declined", "resolved"])
            .default("pending"),
          beforeId: z.number().int().positive().optional(),
        })
        .default({ status: "pending" })
    )
    .query(async ({ input }) => {
      try {
        const db = await getDb();
        if (!db) throw unavailable();
        const rows = await db
          .select({
            id: cancellationRequests.id,
            reservationReference: cancellationRequests.reservationReference,
            bookingEmail: cancellationRequests.bookingEmail,
            phone: cancellationRequests.phone,
            reason: cancellationRequests.reason,
            requestedAt: cancellationRequests.requestedAt,
            status: cancellationRequests.status,
            reviewNotes: cancellationRequests.reviewNotes,
            reviewedAt: cancellationRequests.reviewedAt,
          })
          .from(cancellationRequests)
          .where(
            and(
              input.status === "all"
                ? undefined
                : eq(cancellationRequests.status, input.status),
              input.beforeId
                ? lt(cancellationRequests.id, input.beforeId)
                : undefined
            )
          )
          .orderBy(desc(cancellationRequests.id))
          .limit(51);
        return {
          requests: rows.slice(0, 50),
          nextCursor: rows.length > 50 ? rows[49].id : null,
        };
      } catch {
        throw unavailable();
      }
    }),
  review: adminProcedure
    .input(
      z.object({
        id: z.number().int().positive(),
        status: z.enum(["reviewed", "declined", "resolved"]),
        notes: z.string().trim().min(1).max(4000),
        administrativeOnlyAcknowledged: z.literal(true),
      })
    )
    .mutation(async ({ input, ctx }) => {
      try {
        const db = await getDb();
        if (!db) throw unavailable();
        await db.transaction(async tx => {
          const [row] = await tx
            .select({ id: cancellationRequests.id })
            .from(cancellationRequests)
            .where(eq(cancellationRequests.id, input.id))
            .limit(1)
            .for("update");
          if (!row)
            throw new TRPCError({
              code: "NOT_FOUND",
              message: "Request not found",
            });
          const [operation] = await tx
            .select({ id: cancellationCompletions.id })
            .from(cancellationCompletions)
            .where(eq(cancellationCompletions.requestId, input.id))
            .limit(1);
          if (operation)
            throw new TRPCError({
              code: "BAD_REQUEST",
              message:
                "This request has an approved cancellation. Use its operation controls; a record-only update cannot override its actual completion status.",
            });
          await tx
            .update(cancellationRequests)
            .set({
              status: input.status,
              reviewNotes: input.notes,
              reviewedAt: Date.now(),
              reviewedBy: (ctx.user?.openId || "standalone-admin").slice(
                0,
                128
              ),
              ...(input.status !== "reviewed"
                ? { activeRequestKey: null }
                : {}),
            })
            .where(eq(cancellationRequests.id, input.id));
        });
        return { saved: true, administrativeOnly: true } as const;
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        throw unavailable();
      }
    }),
});
