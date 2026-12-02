import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cancellationDaysBeforeArrival, cancellationRefundCents, cancellationRefundPercent } from "../shared/cancellationCompletion";
import { FUTURE_DIRECT_CANCELLATION_POLICY_TEXT } from "../shared/cancellationPolicy";
import { formatCancellationEmails, getCancellationEmailConfig, sendCancellationEmail, type CancellationEmailInput } from "./cancellation-email";

const smtp = vi.hoisted(() => ({ sendMail: vi.fn(), close: vi.fn(), createTransport: vi.fn() }));
vi.mock("nodemailer", () => ({ default: { createTransport: smtp.createTransport } }));

const instant = (iso: string) => Date.parse(iso);

describe("cancellation completion booked-policy calculations", () => {
  it.each([
    ["2026-07-02T04:59:59.999Z", 14, 100],
    ["2026-07-02T05:00:00.000Z", 13, 50],
    ["2026-07-09T04:59:59.999Z", 7, 50],
    ["2026-07-09T05:00:00.000Z", 6, 0],
    ["2026-07-15T17:00:00.000Z", 0, 0],
    ["2026-07-16T17:00:00.000Z", -1, 0],
  ])("uses the actual Chicago request date at %s, yielding %i days and %i%%", (requestedAt, expectedDays, expectedPercent) => {
    const days = cancellationDaysBeforeArrival(instant("2026-07-15T00:00:00Z"), instant(requestedAt));
    expect(days).toBe(expectedDays);
    expect(cancellationRefundPercent(days)).toBe(expectedPercent);
  });

  it("does not reduce the refund because the owner reviews the request later", () => {
    const arrival = instant("2026-07-15T00:00:00Z");
    const submittedAt = instant("2026-07-01T17:00:00Z");
    const reviewedAt = instant("2026-07-14T17:00:00Z");
    expect(cancellationRefundPercent(cancellationDaysBeforeArrival(arrival, submittedAt))).toBe(100);
    expect(cancellationRefundPercent(cancellationDaysBeforeArrival(arrival, reviewedAt))).toBe(0);
  });

  it.each([
    ["2026-03-22T00:00:00Z", "2026-03-08T07:59:59Z", 14],
    ["2026-03-22T00:00:00Z", "2026-03-08T08:00:00Z", 14],
    ["2026-03-22T00:00:00Z", "2026-03-09T04:59:59Z", 14],
    ["2026-03-22T00:00:00Z", "2026-03-09T05:00:00Z", 13],
    ["2026-11-15T00:00:00Z", "2026-11-01T06:59:59Z", 14],
    ["2026-11-15T00:00:00Z", "2026-11-01T07:00:00Z", 14],
    ["2026-11-15T00:00:00Z", "2026-11-02T05:59:59Z", 14],
    ["2026-11-15T00:00:00Z", "2026-11-02T06:00:00Z", 13],
    ["2027-01-14T00:00:00Z", "2027-01-01T05:59:59Z", 14],
    ["2027-01-14T00:00:00Z", "2027-01-01T06:00:00Z", 13],
    ["2024-03-07T00:00:00Z", "2024-02-29T18:00:00Z", 7],
  ])("compares calendar dates across DST, year, and leap-day boundaries (%s / %s)", (arrival, requestedAt, expected) => {
    expect(cancellationDaysBeforeArrival(instant(arrival), instant(requestedAt))).toBe(expected);
  });

  it.each([[-1, 0], [0, 0], [6, 0], [7, 50], [13, 50], [14, 100], [365, 100]])("applies the inclusive 14/7 thresholds for %i days", (days, percentage) => {
    expect(cancellationRefundPercent(days)).toBe(percentage);
  });

  it("calculates from net discounted nightly cents, not gross rent, fees, tax, or deposit", () => {
    const grossNightlyCents = 200005;
    const nightlyDiscountCents = 12346;
    const netNightlyCents = grossNightlyCents - nightlyDiscountCents;
    expect(cancellationRefundCents(netNightlyCents, 100)).toBe(187659);
    expect(cancellationRefundCents(netNightlyCents, 50)).toBe(93830);
    expect(cancellationRefundCents(netNightlyCents, 0)).toBe(0);
  });

  it.each([[1, 50, 1], [3, 50, 2], [101, 50, 51], [102, 50, 51], [0, 100, 0]])("rounds %i cents at %i%% to integer cents", (cents, percent, expected) => {
    expect(cancellationRefundCents(cents, percent)).toBe(expected);
  });

  it.each([[-1, 50], [1.5, 50], [NaN, 50], [Infinity, 50], [Number.MAX_SAFE_INTEGER + 1, 50], [100, -1], [100, 25], [100, 101], [100, NaN]])("rejects invalid cents or unsupported percentages (%s / %s)", (cents, percent) => {
    expect(() => cancellationRefundCents(cents, percent)).toThrow("Invalid nightly refund basis");
  });

  it.each([[NaN, 0], [0, NaN], [Infinity, 0], [0, -Infinity]])("rejects invalid request or arrival timestamps", (arrival, requestedAt) => {
    expect(() => cancellationDaysBeforeArrival(arrival, requestedAt)).toThrow();
  });
});

const ENV = {
  CANCELLATION_SMTP_HOST: "smtp.example.com",
  CANCELLATION_SMTP_PORT: "465",
  CANCELLATION_SMTP_USER: "test-smtp-user",
  CANCELLATION_SMTP_PASSWORD: "test-password-not-a-real-secret",
  CANCELLATION_EMAIL_FROM: "stays@example.com",
  CANCELLATION_OWNER_EMAIL: "owner@example.com",
};
const mail = { to: "guest@example.com", subject: "Cancellation update", text: "Outcome requires follow-up.", messageKey: "cancellation-123.guest-v1" };

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("CANCELLATION_GOOGLE_CLIENT_ID", undefined);
  vi.stubEnv("CANCELLATION_GOOGLE_CLIENT_SECRET", undefined);
  for (const [key, value] of Object.entries(ENV)) vi.stubEnv(key, value);
  smtp.createTransport.mockReset().mockReturnValue({ sendMail: smtp.sendMail, close: smtp.close });
  smtp.sendMail.mockReset().mockImplementation(async (options: { to: string }) => ({ accepted: [options.to], rejected: [], messageId: "provider-id" }));
  smtp.close.mockReset();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("cancellation SMTP configuration and acceptance (mocked; no network)", () => {
  it("reports readiness without creating a transport or exposing credentials", async () => {
    expect(await getCancellationEmailConfig()).toEqual({ configured: true, from: "stays@example.com", owner: "owner@example.com" });
    expect(smtp.createTransport).not.toHaveBeenCalled();
  });

  it.each(Object.keys(ENV).filter(key => key !== "CANCELLATION_SMTP_PORT"))("fails closed when %s is missing", async key => {
    vi.stubEnv(key, undefined);
    expect((await getCancellationEmailConfig()).configured).toBe(false);
  });

  it.each(["Guest <a@example.com>", "a@example.com,b@example.com", "a@example.com\r\nBcc: hidden@example.com", " a@example.com", "a@example.com ", "a..b@example.com", ".a@example.com", "a@-example.com", "a@example..com", "a@localhost", "a@example.com;", "a@éxample.com", "a@example.com\u2028Bcc: x", "a".repeat(65) + "@example.com"])("rejects non-plain sender and owner addresses: %s", async value => {
    vi.stubEnv("CANCELLATION_EMAIL_FROM", value);
    expect(await getCancellationEmailConfig()).toMatchObject({ configured: false, from: null });
    vi.stubEnv("CANCELLATION_EMAIL_FROM", ENV.CANCELLATION_EMAIL_FROM);
    vi.stubEnv("CANCELLATION_OWNER_EMAIL", value);
    expect(await getCancellationEmailConfig()).toMatchObject({ configured: false, owner: null });
  });

  it.each(["", "0", "-1", "65536", "587junk", "587.0", " 587", "465\r\n"])("rejects invalid SMTP ports: %s", async value => {
    vi.stubEnv("CANCELLATION_SMTP_PORT", value);
    expect((await getCancellationEmailConfig()).configured).toBe(false);
  });

  it.each(["https://smtp.example.com", "smtp.example.com:465", "smtp.example.com\n", "smtp example.com", "smtp@example.com", ""])("rejects malformed SMTP hosts: %s", async value => {
    vi.stubEnv("CANCELLATION_SMTP_HOST", value);
    expect((await getCancellationEmailConfig()).configured).toBe(false);
  });

  it.each(["CANCELLATION_SMTP_USER", "CANCELLATION_SMTP_PASSWORD"])("rejects blank or control-containing %s", async key => {
    for (const value of ["", "  ", "bad\r\nvalue"]) {
      vi.stubEnv(key, value);
      expect((await getCancellationEmailConfig()).configured).toBe(false);
    }
  });

  it("defaults to implicit TLS on port 465 with safe transport and message options", async () => {
    vi.stubEnv("CANCELLATION_SMTP_PORT", undefined);
    await expect(sendCancellationEmail(mail)).resolves.toEqual({ messageId: "<cancellation-123.guest-v1@rosecitystays.com>" });
    expect(smtp.createTransport).toHaveBeenCalledWith(expect.objectContaining({
      port: 465, secure: true, requireTLS: false, logger: false, debug: false, pool: false,
      tls: { minVersion: "TLSv1.2", rejectUnauthorized: true },
    }));
    expect(smtp.sendMail).toHaveBeenCalledWith(expect.objectContaining({
      from: ENV.CANCELLATION_EMAIL_FROM, to: mail.to, subject: mail.subject, text: mail.text,
      envelope: { from: ENV.CANCELLATION_EMAIL_FROM, to: [mail.to] },
      messageId: "<cancellation-123.guest-v1@rosecitystays.com>", disableFileAccess: true, disableUrlAccess: true,
    }));
    expect(smtp.close).toHaveBeenCalledOnce();
  });

  it("requires STARTTLS on port 587", async () => {
    vi.stubEnv("CANCELLATION_SMTP_PORT", "587");
    await sendCancellationEmail(mail);
    expect(smtp.createTransport).toHaveBeenCalledWith(expect.objectContaining({ port: 587, secure: false, requireTLS: true }));
  });

  it("does not attempt sending when configuration is incomplete", async () => {
    vi.stubEnv("CANCELLATION_SMTP_PASSWORD", undefined);
    await expect(sendCancellationEmail(mail)).rejects.toMatchObject({ code: "CANCELLATION_EMAIL_NOT_CONFIGURED" });
    expect(smtp.createTransport).not.toHaveBeenCalled();
  });

  it.each([
    { to: "Guest <guest@example.com>" }, { to: "guest@example.com\r\nBcc: x@example.com" },
    { subject: "Update\r\nBcc: x@example.com" }, { subject: "Update\u0000" }, { subject: "" }, { text: "" },
    { messageKey: "" }, { messageKey: "a@evil.example" }, { messageKey: "<already-wrapped>" },
    { messageKey: "key\r\nBcc: x@example.com" }, { messageKey: "a..b" }, { messageKey: "a".repeat(181) },
  ])("rejects header injection or invalid input before transport creation: %j", override => {
    return expect(sendCancellationEmail({ ...mail, ...override })).rejects.toMatchObject({ code: "CANCELLATION_EMAIL_INVALID_INPUT" }).then(() => {
      expect(smtp.createTransport).not.toHaveBeenCalled();
    });
  });

  it.each([
    { accepted: [], rejected: [mail.to] }, { accepted: ["other@example.com"], rejected: [] },
    { accepted: [mail.to], rejected: [mail.to] }, { messageId: "not-acceptance" },
  ])("does not treat SMTP result %j as intended-recipient acceptance", async result => {
    smtp.sendMail.mockResolvedValue(result);
    await expect(sendCancellationEmail(mail)).rejects.toMatchObject({ code: "CANCELLATION_EMAIL_NOT_ACCEPTED" });
    expect(smtp.sendMail).toHaveBeenCalledOnce();
    expect(smtp.close).toHaveBeenCalledOnce();
  });

  it("accepts an explicit recipient Address result while retaining the stable Message-ID", async () => {
    smtp.sendMail.mockResolvedValue({ accepted: [{ address: "GUEST@example.com", name: "Guest" }], rejected: [] });
    await expect(sendCancellationEmail(mail)).resolves.toEqual({ messageId: "<cancellation-123.guest-v1@rosecitystays.com>" });
  });

  it("does not retry or leak provider errors when SMTP acceptance is ambiguous", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    smtp.sendMail.mockRejectedValue(new Error(`ECONNRESET ${ENV.CANCELLATION_SMTP_PASSWORD} ${mail.to}`));
    const failure = await sendCancellationEmail(mail).catch(cause => cause as Error & { code: string });
    expect(failure).toMatchObject({ code: "CANCELLATION_EMAIL_UNCERTAIN" });
    expect(String(failure)).not.toContain(ENV.CANCELLATION_SMTP_PASSWORD);
    expect(String(failure)).not.toContain(mail.to);
    expect(smtp.sendMail).toHaveBeenCalledOnce();
    expect(smtp.close).toHaveBeenCalledOnce();
    expect(log).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it("sanitizes transport initialization failures", async () => {
    smtp.createTransport.mockImplementation(() => { throw new Error(`${ENV.CANCELLATION_SMTP_PASSWORD} ${mail.to}`); });
    await expect(sendCancellationEmail(mail)).rejects.toMatchObject({ code: "CANCELLATION_EMAIL_SETUP_FAILED", message: "Cancellation email transport could not be initialized." });
    expect(smtp.sendMail).not.toHaveBeenCalled();
  });

  it("does not turn accepted mail into a failure when transport cleanup throws", async () => {
    smtp.close.mockImplementation(() => { throw new Error("cleanup failed"); });
    await expect(sendCancellationEmail(mail)).resolves.toEqual({ messageId: "<cancellation-123.guest-v1@rosecitystays.com>" });
    expect(smtp.sendMail).toHaveBeenCalledOnce();
  });
});

const outcome: CancellationEmailInput = {
  guestName: "Test Guest", propertyId: "the-briar", bookingId: 123,
  checkIn: instant("2026-07-15T00:00:00Z"), checkOut: instant("2026-07-18T00:00:00Z"),
  policyText: FUTURE_DIRECT_CANCELLATION_POLICY_TEXT,
  refundCents: 93830, refundStatus: "verified", collectionsStatus: "verified", depositStatus: "verified", reservationStatus: "verified",
};

describe("truthful cancellation outcome email templates", () => {
  it("confirms only verified reservation cancellation, with exact amount and UTC stay dates", () => {
    const result = formatCancellationEmails(outcome);
    expect(result.guest.subject).toBe("Cancellation confirmed — Booking #123");
    expect(result.guest.text).toContain("Your reservation cancellation has been confirmed.");
    expect(result.guest.text).toContain("$938.30");
    expect(result.guest.text).toContain("July 15, 2026 – July 18, 2026");
    expect(result.guest.text).toContain(FUTURE_DIRECT_CANCELLATION_POLICY_TEXT);
  });

  it.each(["pending", "accepted", "sending", "failed", "follow_up", "uncertain", "not_required", "unknown"])("never confirms an unverified reservation (%s)", reservationStatus => {
    const result = formatCancellationEmails({ ...outcome, reservationStatus });
    for (const email of [result.guest, result.owner]) {
      expect(email.subject).not.toContain("Cancellation confirmed");
      expect(email.text).not.toContain("Your reservation cancellation has been confirmed.");
      expect(email.text).toContain("do not assume the reservation is canceled");
    }
  });

  it.each(["pending", "sending", "accepted"])("describes a %s refund as pending, not sent", refundStatus => {
    const { guest, owner } = formatCancellationEmails({ ...outcome, refundStatus });
    for (const email of [guest, owner]) {
      expect(email.text).toContain("$938.30 is pending, not confirmed as sent");
      expect(email.text).not.toContain("has been confirmed by the payment provider");
    }
  });

  it.each(["failed", "follow_up", "uncertain", "unknown"])("requires follow-up rather than claiming a successful %s refund", refundStatus => {
    const { guest } = formatCancellationEmails({ ...outcome, refundStatus });
    expect(guest.text).toContain("No successful refund is confirmed");
    expect(guest.text).not.toContain("has been confirmed by the payment provider");
  });

  it("explains no refund according to the applicable booked policy", () => {
    const { guest } = formatCancellationEmails({ ...outcome, refundCents: 0, refundStatus: "not_required" });
    expect(guest.text).toContain("applicable policy agreed to when your reservation was booked, no rental refund is due");
    expect(guest.text).toContain("This cancellation approval has not issued a rental refund");
    expect(guest.text).not.toContain("No rental refund has been issued");
  });

  it("does not infer a no-refund decision from an unverified zero calculation", () => {
    const { guest } = formatCancellationEmails({ ...outcome, refundCents: 0, refundStatus: "follow_up" });
    expect(guest.text).toContain("outcome requires follow-up");
    expect(guest.text).not.toContain("no rental refund is due");
  });

  it.each(["verified", "not_required", "follow_up"])("keeps null/manual refund outcomes unknown even with status %s", refundStatus => {
    const result = formatCancellationEmails({ ...outcome, refundCents: null, refundStatus, policyText: null });
    expect(result.guest.text).toContain("rental refund outcome requires follow-up and manual review");
    expect(result.guest.text).toContain("current policies are not applied retroactively");
    expect(result.guest.text).not.toContain("no rental refund is due");
    expect(result.owner.text).toContain("unknown — manual follow-up required");
  });

  it("does not apply current policy when zero refund has no booked-policy evidence", () => {
    expect(formatCancellationEmails({ ...outcome, policyText: null, refundCents: 0, refundStatus: "not_required" }).guest.text).not.toContain("no rental refund is due");
  });

  it("distinguishes authorization release from captured-deposit refunds", () => {
    const released = formatCancellationEmails(outcome).guest.text;
    expect(released).toContain("uncaptured security-deposit authorization release has been verified");
    expect(released).toContain("not a refund of a captured deposit");
    const captured = formatCancellationEmails({ ...outcome, depositStatus: "captured_review", collectionsStatus: "follow_up" }).guest.text;
    expect(captured).toContain("captured deposit requires a separate review, not an authorization release");
    expect(captured).toContain("No deposit refund is confirmed");
    expect(captured).toContain("collection cleanup requires follow-up");
    expect(captured).not.toContain("authorization release has been verified");
  });

  it("keeps pending deposits and collections visibly unfinished", () => {
    const { guest } = formatCancellationEmails({ ...outcome, depositStatus: "pending", collectionsStatus: "pending" });
    expect(guest.text).toContain("collection cleanup is pending; it is not confirmed complete");
    expect(guest.text).toContain("No authorization release or captured-deposit refund is confirmed");
  });

  it("does not imply no deposit exists when authorization release is not required", () => {
    expect(formatCancellationEmails({ ...outcome, depositStatus: "not_required" }).guest.text).toContain("Any captured deposit is a separate review");
  });

  it("gives the owner the detailed statuses and administration URL without calling partial work completed", () => {
    const { owner } = formatCancellationEmails({ ...outcome, refundStatus: "pending", collectionsStatus: "follow_up", depositStatus: "uncertain" });
    expect(owner.text).toContain("Guest: Test Guest");
    expect(owner.text).toContain("Reservation status: verified");
    expect(owner.text).toContain("Rental refund status: pending");
    expect(owner.text).toContain("Rental refund amount (USD cents): 93830");
    expect(owner.text).toContain("Future collections status: follow_up");
    expect(owner.text).toContain("Security deposit status: uncertain");
    expect(owner.text).toContain("https://www.rosecitystays.com/admin/cancellation-requests");
    expect(owner.text).toContain("Email-provider acceptance is not proof of inbox delivery");
    expect(owner.text).not.toContain("workflow is complete");
  });

  it("never uses guest-supplied values in subject headers and keeps summary fields single-line", () => {
    const { guest, owner } = formatCancellationEmails({ ...outcome, guestName: "Guest\r\nBcc: hidden@example.com", propertyId: "house\nInjected", reservationStatus: "pending\nInjected" });
    expect(guest.subject).not.toMatch(/[\r\n]/);
    expect(owner.subject).not.toMatch(/[\r\n]/);
    expect(owner.text).toContain("Guest: Guest Bcc: hidden@example.com");
    expect(owner.text).toContain("house Injected |");
    expect(guest.subject).not.toContain("Bcc");
  });

  it.each([
    { bookingId: -1 }, { bookingId: 1.5 }, { refundCents: -1 }, { refundCents: 1.5 },
    { refundCents: NaN }, { refundCents: Number.MAX_SAFE_INTEGER + 1 },
    { checkIn: NaN }, { checkOut: Infinity }, { checkOut: outcome.checkIn },
  ])("rejects invalid template amounts, identities, or dates: %j", override => {
    expect(() => formatCancellationEmails({ ...outcome, ...override })).toThrow();
  });
});
