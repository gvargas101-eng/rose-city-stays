import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getDb: vi.fn() }));
vi.mock("./db", () => ({ getDb: mocks.getDb }));
vi.mock("stripe", () => ({ default: vi.fn().mockImplementation(() => ({})) }));
vi.mock("./hostaway-sync", () => ({ syncHostawayListings: vi.fn() }));
vi.mock("./blog-writer", () => ({ generateBlogPost: vi.fn() }));

import { adminRouter } from "./routers/admin";

const context = (role?: "admin" | "user") =>
  ({
    user: role ? { id: 1, openId: "synthetic-owner", role } : null,
    req: { headers: {}, socket: {} },
    res: {},
  }) as any;

beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.restoreAllMocks());

describe("Google email private general-settings boundary", () => {
  it("filters live/dev connection and pending ciphertext in every key casing", async () => {
    const privateKeys = [
      "__private_google_mail_live_connection",
      "__private_google_mail_live_pending",
      "__private_google_mail_dev_connection",
      "__PRIVATE_GOOGLE_MAIL_DEV_PENDING",
    ];
    mocks.getDb.mockResolvedValue({
      select: () => ({
        from: async () => [
          { key: "public_phone", value: "synthetic-phone" },
          ...privateKeys.map(key => ({ key, value: "private-ciphertext" })),
        ],
      }),
    });
    const result = await adminRouter
      .createCaller(context("admin"))
      .getSettings();
    expect(result).toEqual({ public_phone: "synthetic-phone" });
    expect(JSON.stringify(result)).not.toContain("private");
  });

  it.each([
    "__private_google_mail_live_connection",
    "__private_google_mail_live_pending",
    "__private_google_mail_dev_connection",
    "__PRIVATE_GOOGLE_MAIL_DEV_PENDING",
    " __private_google_mail_live_connection ",
    "__private_google_mail_future_key",
  ])("blocks generic updates of %s before any storage access", async key => {
    await expect(
      adminRouter
        .createCaller(context("admin"))
        .updateSetting({ key, value: "replacement" })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.getDb).not.toHaveBeenCalled();
  });

  it("preserves normal settings writes", async () => {
    const values = vi
      .fn()
      .mockReturnValue({
        onDuplicateKeyUpdate: vi.fn().mockResolvedValue(undefined),
      });
    mocks.getDb.mockResolvedValue({ insert: () => ({ values }) });
    await expect(
      adminRouter
        .createCaller(context("admin"))
        .updateSetting({ key: "public_phone", value: "synthetic-phone" })
    ).resolves.toEqual({ success: true });
    expect(values).toHaveBeenCalledWith({
      key: "public_phone",
      value: "synthetic-phone",
    });
  });

  it.each([undefined, "user"] as const)(
    "blocks settings reads/writes without admin rights: %s",
    async role => {
      const caller = adminRouter.createCaller(context(role));
      await expect(caller.getSettings()).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
      await expect(
        caller.updateSetting({ key: "public_phone", value: "x" })
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect(mocks.getDb).not.toHaveBeenCalled();
    }
  );
});
