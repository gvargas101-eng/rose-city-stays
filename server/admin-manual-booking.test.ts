import { beforeEach, describe, expect, it, vi } from "vitest";
import { getTableName } from "drizzle-orm";

const { insert, values, getDb, capture, cancel } = vi.hoisted(() => ({
  insert: vi.fn(), values: vi.fn().mockResolvedValue([{ insertId: 1 }]),
  getDb: vi.fn(), capture: vi.fn(), cancel: vi.fn(),
}));
vi.mock("./db", () => ({ getDb }));
vi.mock("stripe", () => ({ default: vi.fn().mockImplementation(() => ({ paymentIntents: { capture, cancel } })) }));
const { adminRouter } = await import("./routers/admin");
const caller = adminRouter.createCaller({ user: { role: "admin" }, req: { headers: {} }, res: {} } as any);
const base = { propertySlug: "the-briar", propertyName: "The Briar", checkIn: Date.parse("2027-01-10T00:00:00Z"), checkOut: Date.parse("2027-01-13T00:00:00Z"), nights: 3, guestCount: 2, nightlyRate: 150, cleaningFee: 125, taxAmount: 40.5, totalAmount: 615.5 };

beforeEach(() => { vi.clearAllMocks(); insert.mockReturnValue({ values }); getDb.mockResolvedValue({ insert }); });

describe("admin manual booking creation", () => {
  it("creates a link with named credits and saves a recomputed itemized net total", async () => {
    const result = await caller.createManualBookingLink({ ...base, discountAmount: 45, discountLabel: "10% nights", totalAmount: 545.5,
      customLineItems: [{ label: "Courtesy credit", amount: -75 }, { label: "Pet fee", amount: 50 }] });
    expect(result.token).toMatch(/^[a-f0-9]{48}$/);
    const saved = values.mock.calls[0][0];
    expect(saved.totalAmount).toBe("545.50");
    expect(saved.status).toBe("active");
    expect(JSON.parse(saved.customLineItems)).toEqual([{ label: "Courtesy credit", amount: -75 }, { label: "Pet fee", amount: 50 }]);
  });
  it("rejects totals that would charge differently in Stripe", async () => {
    await expect(caller.createManualBookingLink({ ...base, totalAmount: 100 })).rejects.toThrow("total does not match");
    expect(insert).not.toHaveBeenCalled();
  });
  it("rejects excessive credits, over-lodging discounts and unnamed adjustments", async () => {
    await expect(caller.createManualBookingLink({ ...base, customLineItems: [{ label: "Credit", amount: -616 }] , totalAmount: 0.1 })).rejects.toThrow("at least $0.50");
    await expect(caller.createManualBookingLink({ ...base, discountAmount: 500 })).rejects.toThrow("nightly subtotal");
    await expect(caller.createManualBookingLink({ ...base, customLineItems: [{ label: "   ", amount: -10 }] })).rejects.toThrow();
    expect(insert).not.toHaveBeenCalled();
  });
  it("requires an authenticated administrator", async () => {
    const guest = adminRouter.createCaller({ user: null, req: { headers: {} }, res: {} } as any);
    await expect(guest.createManualBookingLink(base)).rejects.toThrow("permission");
    expect(insert).not.toHaveBeenCalled();
  });
});

function guardedAdminDb(status = "confirmed", approved = false) {
  const booking = { id: 42, status, depositHoldIntentId: "pi_synthetic_hold", depositHoldStatus: "authorized" };
  const updates: any[] = [];
  let locked = false;
  let activeTransaction = false;
  const db: any = {
    select: () => ({ from: (table: any) => ({ where: () => ({ limit: () => {
      const name = getTableName(table);
      const rows = () => name === "bookings" ? [{ ...booking }] : approved ? [{ id: 1, bookingId: 42 }] : [];
      return Object.assign(Promise.resolve().then(rows), { for: async () => {
        expect(activeTransaction).toBe(true);
        expect(name).toBe("bookings");
        locked = true;
        return rows();
      } });
    } }) }) }),
    update: () => ({ set: (values: any) => ({ where: async () => {
      expect(activeTransaction && locked).toBe(true);
      updates.push(values);
      Object.assign(booking, values);
    } }) }),
    transaction: async (work: any) => {
      activeTransaction = true;
      try { return await work(db); }
      finally { locked = false; activeTransaction = false; }
    },
  };
  getDb.mockResolvedValue(db);
  return { booking, updates, lockHeld: () => activeTransaction && locked };
}

describe("admin cancellation and deposit serialization", () => {
  it("blocks status-dropdown cancellation and preserves the confirmed reservation", async () => {
    const { booking, updates } = guardedAdminDb();
    await expect(caller.updateBookingStatus({ id: 42, status: "cancelled" })).rejects.toThrow("cancellation review");
    expect(booking.status).toBe("confirmed");
    expect(updates).toEqual([]);
  });
  it.each(["pending", "paid", "confirmed", "failed"] as const)("cannot revive a canceled reservation as %s", async status => {
    const { updates } = guardedAdminDb("cancelled");
    await expect(caller.updateBookingStatus({ id: 42, status })).rejects.toThrow("cannot be reopened");
    expect(updates).toEqual([]);
  });
  it("blocks every raw status update while a cancellation operation exists", async () => {
    const { updates } = guardedAdminDb("confirmed", true);
    await expect(caller.updateBookingStatus({ id: 42, status: "pending" })).rejects.toThrow("cancellation has been approved");
    expect(updates).toEqual([]);
  });
  it("retains unrelated administrative status updates under the canonical lock", async () => {
    const { booking } = guardedAdminDb("pending");
    await expect(caller.updateBookingStatus({ id: 42, status: "failed" })).resolves.toEqual({ success: true });
    expect(booking.status).toBe("failed");
  });
  it.each([["confirmed", true], ["cancelled", false]] as const)("blocks deposit capture for %s / approved=%s", async (status, approved) => {
    const { updates } = guardedAdminDb(status, approved);
    await expect(caller.captureDepositHold({ bookingId: 42 })).rejects.toThrow();
    expect(capture).not.toHaveBeenCalled();
    expect(updates).toEqual([]);
  });
  it("holds the canonical lock across Stripe capture and the durable captured state", async () => {
    const { booking, lockHeld } = guardedAdminDb();
    capture.mockImplementationOnce(async () => {
      expect(lockHeld()).toBe(true);
      await Promise.resolve();
      expect(lockHeld()).toBe(true);
    });
    await expect(caller.captureDepositHold({ bookingId: 42 })).resolves.toEqual({ success: true });
    expect(booking.depositHoldStatus).toBe("captured");
    expect(lockHeld()).toBe(false);
  });
  it("allows safe release on a canceled booking with an approved operation, under the same lock", async () => {
    const { booking, lockHeld } = guardedAdminDb("cancelled", true);
    cancel.mockImplementationOnce(async () => { expect(lockHeld()).toBe(true); });
    await expect(caller.releaseDepositHold({ bookingId: 42 })).resolves.toEqual({ success: true });
    expect(booking.depositHoldStatus).toBe("released");
    expect(booking.status).toBe("cancelled");
    expect(capture).not.toHaveBeenCalled();
  });
});
