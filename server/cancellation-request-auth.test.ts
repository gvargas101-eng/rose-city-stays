import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { getTableName } from "drizzle-orm";
const mocks = vi.hoisted(() => ({
  getDb: vi.fn(),
  env: { cookieSecret: "test-secret" },
}));
vi.mock("./db", () => ({ getDb: mocks.getDb }));
vi.mock("./_core/env", () => ({ ENV: mocks.env }));
import { cancellationsRouter } from "./routers/cancellations";
import {
  CANCELLATION_REQUEST_RECEIPT,
  EMAIL_LOOKUP_REFERENCE,
  RATE_WINDOW_MS,
  cancellationLookupDateFloor,
} from "./cancellation-requests";
const ctx = (role?: "user" | "admin", ip = "127.0.0.1") =>
  ({
    user: role ? { id: 1, openId: "owner-test", role } : null,
    req: { headers: {}, ip, socket: {} },
    res: {},
  }) as any;
const review = {
  id: 1,
  status: "reviewed" as const,
  notes: "Original reservation contact needs verification",
  administrativeOnlyAcknowledged: true as const,
};
const dialect = new MySqlDialect();
const NOW = 1800000000000;
const booking = (overrides: Record<string, unknown> = {}) => ({
  id: 42,
  propertyId: "the-briar",
  checkIn: NOW + 86400000,
  checkOut: NOW + 3 * 86400000,
  guestEmail: " GUEST@Example.com ",
  bookingSource: "website",
  status: "confirmed",
  hostawayReservationId: "HA-private-id",
  guestName: "Private Guest",
  guestPhone: "private-phone",
  guestCount: 4,
  totalAmount: "1000.00",
  paidAmount: "1000.00",
  stripePaymentIntentId: "pi_private",
  stripeCheckoutSessionId: "cs_private",
  stripeCustomerId: "cus_private",
  guestIdUrl: "https://private-id.example",
  depositHoldIntentId: "pi_hold",
  depositHoldStatus: "authorized",
  token: "private-token",
  ...overrides,
});

/** In-memory DB only. SQL assertions below bind fixture filtering to the actual query predicates. */
function lookupDb(rows = [booking()]) {
  const counts = new Map<string, number>();
  const writes: Array<{ table: string; values: any }> = [];
  const locks: string[] = [];
  const projections: Record<string, any>[] = [];
  const conditions: Array<{ sql: string; params: unknown[] }> = [];
  const orders: string[][] = [];
  const limits: number[] = [];
  let counterError: unknown;
  let counterOverride: number | undefined;
  let missingCounter = false;
  let bookingError: unknown;
  const tx = {
    insert: vi.fn((table: any) => ({
      values: (values: any) => ({
        onDuplicateKeyUpdate: async () => {
          if (counterError) throw counterError;
          expect(getTableName(table)).toBe("cancellation_request_limits");
          writes.push({ table: getTableName(table), values });
          counts.set(values.bucketKey, (counts.get(values.bucketKey) ?? 0) + 1);
        },
      }),
    })),
    select: vi.fn(() => ({
      from: (table: any) => ({
        where: (condition: any) => ({
          for: async (mode: string) => {
            expect(getTableName(table)).toBe("cancellation_request_limits");
            expect(mode).toBe("update");
            const key = dialect.sqlToQuery(condition).params[0] as string;
            locks.push(key);
            return missingCounter
              ? []
              : [{ attempts: counterOverride ?? counts.get(key) }];
          },
        }),
      }),
    })),
  };
  const db = {
    transaction: vi.fn(
      async (fn: (transaction: typeof tx) => Promise<unknown>) => fn(tx)
    ),
    select: vi.fn((projection: Record<string, any>) => {
      projections.push(projection);
      return {
        from: (table: any) => {
          expect(getTableName(table)).toBe("bookings");
          return {
            where: (condition: any) => {
              const query = dialect.sqlToQuery(condition);
              conditions.push(query);
              return {
                orderBy: (...order: any[]) => {
                  orders.push(order.map(item => dialect.sqlToQuery(item).sql));
                  return {
                    limit: async (limit: number) => {
                      limits.push(limit);
                      if (bookingError) throw bookingError;
                      // Each clause is asserted against the actual emitted SQL, not merely source strings.
                      expect(query.sql).toContain(
                        "lower(trim(`bookings`.`guestEmail`)) = ?"
                      );
                      expect(query.sql).toContain(
                        "`bookings`.`bookingSource` in (?, ?)"
                      );
                      expect(query.sql).toContain(
                        "`bookings`.`status` in (?, ?)"
                      );
                      expect(query.sql).toContain(
                        "`bookings`.`hostawayReservationId` is not null"
                      );
                      expect(query.sql).toContain(
                        "trim(`bookings`.`hostawayReservationId`) <> ''"
                      );
                      expect(query.sql).toContain("`bookings`.`checkOut` >= ?");
                      expect(query.params).toEqual([
                        "guest@example.com",
                        "website",
                        "owner",
                        "paid",
                        "confirmed",
                        cancellationLookupDateFloor(Date.now()),
                      ]);
                      const [email, source, owner, paid, confirmed, now] =
                        query.params;
                      // Return full rows deliberately: the public response must project again even if a driver returns extra fields.
                      return rows
                        .filter(
                          row =>
                            row.guestEmail.trim().toLowerCase() === email &&
                            [source, owner].includes(row.bookingSource) &&
                            [paid, confirmed].includes(row.status) &&
                            row.hostawayReservationId != null &&
                            String(row.hostawayReservationId).trim() !== "" &&
                            row.checkOut >= Number(now)
                        )
                        .sort((a, b) => a.checkIn - b.checkIn || b.id - a.id)
                        .slice(0, limit);
                    },
                  };
                },
              };
            },
          };
        },
      };
    }),
    update: vi.fn(),
    insert: vi.fn(),
    delete: vi.fn(),
  };
  return {
    db,
    counts,
    writes,
    locks,
    projections,
    conditions,
    orders,
    limits,
    failCounters: (error: unknown) => {
      counterError = error;
    },
    overrideCounter: (attempts: number) => {
      counterOverride = attempts;
    },
    omitCounter: () => {
      missingCounter = true;
    },
    failBookings: (error: unknown) => {
      bookingError = error;
    },
  };
}

beforeEach(() => {
  mocks.getDb.mockReset();
  mocks.env.cookieSecret = "test-secret";
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("cancellation review authorization", () => {
  it.each([undefined, "user"] as const)(
    "blocks request listing without admin rights: %s",
    async role => {
      await expect(
        cancellationsRouter.createCaller(ctx(role)).list({ status: "all" })
      ).rejects.toThrow();
      expect(mocks.getDb).not.toHaveBeenCalled();
    }
  );
  it.each([undefined, "user"] as const)(
    "blocks review mutations without admin rights: %s",
    async role => {
      await expect(
        cancellationsRouter.createCaller(ctx(role)).review(review)
      ).rejects.toThrow();
      expect(mocks.getDb).not.toHaveBeenCalled();
    }
  );
  it.each([
    "candidates",
    "preview",
    "approve",
    "resume",
    "recordExternalRefund",
    "reconcileEmail",
    "emailStatus",
    "verifyEmailConnection",
  ] as const)(
    "blocks new cancellation control %s without owner authorization",
    async name => {
      const input = {
        requestId: 1,
        bookingId: 42,
        token: "a".repeat(64),
        expiresAt: NOW,
        contactVerified: true,
        partialCompletionApproved: false,
        notes: "Verified owner evidence",
        confirmed: true,
        reference: "external-reference",
        recipient: "guest",
        outcome: "accepted",
        providerChecked: true,
      };
      for (const role of [undefined, "user"] as const)
        await expect(
          (cancellationsRouter.createCaller(ctx(role))[name] as any)(input)
        ).rejects.toThrow();
      expect(mocks.getDb).not.toHaveBeenCalled();
    }
  );
  it("requires explicit administrative-only acknowledgment", async () => {
    await expect(
      cancellationsRouter
        .createCaller(ctx("admin"))
        .review({ ...review, administrativeOnlyAcknowledged: false } as any)
    ).rejects.toThrow();
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it("saves only request status/notes for an administrator", async () => {
    const set = vi
      .fn()
      .mockReturnValue({ where: vi.fn().mockResolvedValue(undefined) });
    const update = vi.fn().mockReturnValue({ set });
    const tx = {
      select: () => ({
        from: (table: any) => ({
          where: () => ({
            limit: () => {
              const rows =
                getTableName(table) === "cancellation_requests"
                  ? [{ id: 1 }]
                  : [];
              return Object.assign(Promise.resolve(rows), {
                for: async () => rows,
              });
            },
          }),
        }),
      }),
      update,
    };
    mocks.getDb.mockResolvedValue({ transaction: async (fn: any) => fn(tx) });
    expect(
      await cancellationsRouter.createCaller(ctx("admin")).review(review)
    ).toEqual({ saved: true, administrativeOnly: true });
    expect(update).toHaveBeenCalledTimes(1);
    expect(set).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "reviewed",
        reviewNotes: review.notes,
        reviewedBy: "owner-test",
      })
    );
    expect(set.mock.calls[0][0]).not.toHaveProperty("depositHoldStatus");
    expect(set.mock.calls[0][0]).not.toHaveProperty("paidAmount");
  });
  it("does not let a record-only review override an approved cancellation", async () => {
    const update = vi.fn();
    const tx = {
      select: () => ({
        from: () => ({
          where: () => ({
            limit: () =>
              Object.assign(Promise.resolve([{ id: 1 }]), {
                for: async () => [{ id: 1 }],
              }),
          }),
        }),
      }),
      update,
    };
    mocks.getDb.mockResolvedValue({ transaction: async (fn: any) => fn(tx) });
    await expect(
      cancellationsRouter
        .createCaller(ctx("admin"))
        .review({ ...review, status: "resolved" })
    ).rejects.toThrow("approved cancellation");
    expect(update).not.toHaveBeenCalled();
  });
  it("returns a sanitized temporary failure rather than database/PII details", async () => {
    mocks.getDb.mockRejectedValue(
      new Error("SQL included private@example.com")
    );
    await expect(
      cancellationsRouter
        .createCaller(ctx())
        .submit({
          requestKey: "d60e1c75-113e-4331-9f6e-ff6c9956ef58",
          reservationReference: "12345",
          bookingEmail: "guest@example.com",
          reason: "Plans changed",
          acknowledged: true,
        })
    ).rejects.toThrow("Requests are temporarily unavailable");
  });
  it("accepts public email-only intake without a private booking lookup", async () => {
    const values: any[] = [];
    const tx = {
      insert: (table: any) => ({
        values: (value: any) => ({
          onDuplicateKeyUpdate: async () => {
            if (getTableName(table) === "cancellation_requests")
              values.push(value);
          },
        }),
      }),
      select: () => ({
        from: (table: any) => {
          expect(getTableName(table)).not.toBe("bookings");
          return {
            where: () => ({
              for: async () => [{ attempts: 1 }],
              limit: async () => [],
            }),
          };
        },
      }),
    };
    mocks.getDb.mockResolvedValue({
      transaction: async (fn: any) => fn(tx),
      delete: () => ({ where: () => ({ limit: async () => undefined }) }),
    });
    const receipt = await cancellationsRouter
      .createCaller(ctx())
      .submit({
        requestKey: "d60e1c75-113e-4331-9f6e-ff6c9956ef58",
        bookingEmail: " GUEST@Example.com ",
        reason: "Plans changed",
        acknowledged: true,
      });
    expect(receipt).toEqual(CANCELLATION_REQUEST_RECEIPT);
    expect(values).toHaveLength(1);
    expect(values[0]).toMatchObject({
      reservationReference: EMAIL_LOOKUP_REFERENCE,
      bookingEmail: "guest@example.com",
    });
  });
});

describe("public local cancellation reservation lookup", () => {
  beforeEach(() => {
    vi.spyOn(Date, "now").mockReturnValue(NOW);
  });
  it("normalizes trimmed/cased input and stored email, returns only safe local identifiers/property/dates, and writes only limiter counters", async () => {
    const mock = lookupDb();
    mocks.getDb.mockResolvedValue(mock.db);
    const result = await cancellationsRouter
      .createCaller(ctx())
      .lookup({ bookingEmail: " GUEST@Example.com " });
    expect(result).toEqual({
      reservations: [
        {
          id: 42,
          propertyId: "the-briar",
          checkIn: NOW + 86400000,
          checkOut: NOW + 3 * 86400000,
        },
      ],
      hasMore: false,
    });
    expect(Object.keys(mock.projections[0])).toEqual([
      "id",
      "propertyId",
      "checkIn",
      "checkOut",
    ]);
    expect(
      Object.values(mock.projections[0]).map(column => column.name)
    ).toEqual(["id", "propertyId", "checkIn", "checkOut"]);
    expect(JSON.stringify(result)).not.toMatch(
      /private|guestEmail|guestPhone|payment|stripe|hold|token|hostaway/i
    );
    expect(mock.writes).toHaveLength(2);
    expect(
      mock.writes.every(write => write.table === "cancellation_request_limits")
    ).toBe(true);
    expect(JSON.stringify(mock.writes)).not.toContain("guest@example.com");
    expect(JSON.stringify(mock.writes)).not.toContain("127.0.0.1");
    expect(mock.locks).toEqual([...mock.locks].sort());
    expect(mock.limits).toEqual([21]);
    expect(mock.orders).toEqual([
      ["`bookings`.`checkIn` asc", "`bookings`.`id` desc"],
    ]);
    expect(mock.db.update).not.toHaveBeenCalled();
    expect(mock.db.insert).not.toHaveBeenCalled();
    expect(mock.db.delete).not.toHaveBeenCalled();
  });
  it("excludes cancelled/pending/failed, unlinked/blank-linked, ended, third-party and nonmatching rows; includes current paid and owner-created confirmed direct stays", async () => {
    const rows = [
      booking({
        id: 1,
        checkIn: NOW - 86400000,
        checkOut: NOW + 1,
        status: "paid",
      }),
      booking({ id: 2 }),
      ...["cancelled", "pending", "failed"].map((status, index) =>
        booking({ id: 10 + index, status })
      ),
      ...[null, "", "   "].map((hostawayReservationId, index) =>
        booking({ id: 20 + index, hostawayReservationId })
      ),
      booking({
        id: 30,
        checkOut: cancellationLookupDateFloor(NOW) - 86400000,
      }),
      booking({ id: 31, checkOut: cancellationLookupDateFloor(NOW) - 1 }),
      booking({ id: 40, bookingSource: "owner" }),
      booking({ id: 41, guestEmail: "other@example.com" }),
      booking({ id: 50, bookingSource: "airbnb" }),
      booking({ id: 51, bookingSource: "vrbo" }),
    ];
    const mock = lookupDb(rows);
    mocks.getDb.mockResolvedValue(mock.db);
    const result = await cancellationsRouter
      .createCaller(ctx())
      .lookup({ bookingEmail: "guest@example.com" });
    expect(result.reservations.map(row => row.id)).toEqual([1, 40, 2]);
    expect(result.hasMore).toBe(false);
  });
  it.each(["2026-12-24T01:00:00Z", "2026-12-24T16:00:00Z"])(
    "keeps an overnight or checkout-day stay visible at %s in Tyler",
    async instant => {
      vi.mocked(Date.now).mockReturnValue(Date.parse(instant));
      const mock = lookupDb([
        booking({
          checkIn: Date.UTC(2026, 11, 20),
          checkOut: Date.UTC(2026, 11, 24),
        }),
      ]);
      mocks.getDb.mockResolvedValue(mock.db);
      const result = await cancellationsRouter
        .createCaller(ctx())
        .lookup({ bookingEmail: "guest@example.com" });
      expect(result.reservations.map(row => row.id)).toEqual([42]);
    }
  );
  it("excludes the stay after its local checkout date has ended", async () => {
    vi.mocked(Date.now).mockReturnValue(Date.parse("2026-12-25T06:01:00Z"));
    const mock = lookupDb([booking({ checkOut: Date.UTC(2026, 11, 24) })]);
    mocks.getDb.mockResolvedValue(mock.db);
    expect(
      (
        await cancellationsRouter
          .createCaller(ctx())
          .lookup({ bookingEmail: "guest@example.com" })
      ).reservations
    ).toEqual([]);
  });
  it.each([0, 1, 20, 21, 25])(
    "reports truthful hasMore for %s matching rows with a 20-row cap and deterministic upcoming/newest tie order",
    async count => {
      const rows = Array.from({ length: count }, (_, index) =>
        booking({ id: index + 1, checkIn: NOW + Math.floor(index / 2) * 1000 })
      );
      const mock = lookupDb(rows.reverse());
      mocks.getDb.mockResolvedValue(mock.db);
      const result = await cancellationsRouter
        .createCaller(ctx())
        .lookup({ bookingEmail: "guest@example.com" });
      expect(result.reservations).toHaveLength(Math.min(count, 20));
      expect(result.hasMore).toBe(count > 20);
      expect(result.reservations.map(row => row.id)).toEqual(
        rows
          .sort((a, b) => a.checkIn - b.checkIn || b.id - a.id)
          .slice(0, 20)
          .map(row => row.id)
      );
      expect(mock.limits).toEqual([21]);
    }
  );
  it("rejects invalid email before database access", async () => {
    await expect(
      cancellationsRouter
        .createCaller(ctx())
        .lookup({ bookingEmail: "not-an-email" })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it.each([
    null,
    undefined,
    new Error("connection included private@example.com"),
  ])("fails closed and sanitizes unavailable DB: %s", async failure => {
    if (failure instanceof Error) mocks.getDb.mockRejectedValue(failure);
    else mocks.getDb.mockResolvedValue(failure);
    await expect(
      cancellationsRouter
        .createCaller(ctx())
        .lookup({ bookingEmail: "guest@example.com" })
    ).rejects.toMatchObject({
      code: "INTERNAL_SERVER_ERROR",
      message: expect.stringContaining("Requests are temporarily unavailable"),
    });
  });
  it.each([
    "counter-table",
    "counter-row",
    "counter-value",
    "secret",
    "booking-table",
  ])(
    "fails closed with generic errors when %s is unavailable, without revealing identifying details",
    async failure => {
      const mock = lookupDb();
      if (failure === "counter-table")
        mock.failCounters(
          new Error("private@example.com cancellation_request_limits missing")
        );
      if (failure === "counter-row") mock.omitCounter();
      if (failure === "counter-value") mock.overrideCounter(NaN);
      if (failure === "secret") mocks.env.cookieSecret = "";
      if (failure === "booking-table")
        mock.failBookings(new Error("bookings guestEmail private@example.com"));
      mocks.getDb.mockResolvedValue(mock.db);
      await expect(
        cancellationsRouter
          .createCaller(ctx())
          .lookup({ bookingEmail: "guest@example.com" })
      ).rejects.toMatchObject({
        code: "INTERNAL_SERVER_ERROR",
        message: expect.stringContaining(
          "Requests are temporarily unavailable"
        ),
      });
      if (failure !== "booking-table")
        expect(mock.db.select).not.toHaveBeenCalled();
    }
  );
  it("persists 10/email/hour counters before lookup, blocks the 11th across IPs, and resets at the next fixed window", async () => {
    const mock = lookupDb([]);
    mocks.getDb.mockResolvedValue(mock.db);
    for (let n = 0; n < 10; n++)
      expect(
        await cancellationsRouter
          .createCaller(ctx(undefined, `ip-${n}`))
          .lookup({ bookingEmail: " GUEST@Example.com " })
      ).toEqual({ reservations: [], hasMore: false });
    await expect(
      cancellationsRouter
        .createCaller(ctx(undefined, "ip-new"))
        .lookup({ bookingEmail: "guest@example.com" })
    ).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
    expect(mock.db.select).toHaveBeenCalledTimes(10);
    expect([...mock.counts.values()]).toContain(11);
    vi.mocked(Date.now).mockReturnValue(NOW + RATE_WINDOW_MS);
    // Empty result avoids fixture SQL assertions tied to NOW by supplying a new successful query stub.
    mock.db.select.mockReturnValue({
      from: () => ({
        where: () => ({ orderBy: () => ({ limit: async () => [] }) }),
      }),
    } as any);
    expect(
      await cancellationsRouter
        .createCaller(ctx())
        .lookup({ bookingEmail: "guest@example.com" })
    ).toEqual({ reservations: [], hasMore: false });
  });
  it("persists 60/IP/hour counters across emails and ignores user-supplied forwarded headers", async () => {
    const mock = lookupDb([]);
    // Rate-limit test does not need booking fixtures; use a read-only empty result stub for varied emails.
    mock.db.select.mockReturnValue({
      from: () => ({
        where: () => ({ orderBy: () => ({ limit: async () => [] }) }),
      }),
    } as any);
    mocks.getDb.mockResolvedValue(mock.db);
    for (let n = 0; n < 60; n++) {
      const context = ctx(undefined, "same-ip");
      context.req.headers["x-forwarded-for"] = `spoof-${n}`;
      expect(
        await cancellationsRouter
          .createCaller(context)
          .lookup({ bookingEmail: `guest${n}@example.com` })
      ).toEqual({ reservations: [], hasMore: false });
    }
    await expect(
      cancellationsRouter
        .createCaller(ctx(undefined, "same-ip"))
        .lookup({ bookingEmail: "another@example.com" })
    ).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
    expect(mock.db.select).toHaveBeenCalledTimes(60);
    expect([...mock.counts.values()]).toContain(61);
  });
});
