import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  selected: vi.fn(),
  status: vi.fn(),
  token: vi.fn(),
  send: vi.fn(),
  smtp: vi.fn(),
}));
vi.mock("./cancellation-google-email", () => ({
  GOOGLE_MAILBOX: "gustavo@rosecitystays.com",
  isGoogleCancellationEmailSelected: mocks.selected,
  getGoogleCancellationEmailStatus: mocks.status,
  getGoogleCancellationAccessToken: mocks.token,
}));
vi.mock("./cancellation-google-api", () => ({
  sendGoogleCancellationMessage: mocks.send,
}));
vi.mock("nodemailer", () => ({ default: { createTransport: mocks.smtp } }));
import {
  getCancellationEmailConfig,
  sendCancellationEmail,
} from "./cancellation-email";

const input = {
  to: "synthetic-guest@example.com",
  subject: "Cancellation update",
  text: "Synthetic cancellation notice",
  messageKey: "cancel-42-guest",
};
beforeEach(() => {
  vi.resetAllMocks();
  mocks.selected.mockReturnValue(true);
  mocks.token.mockResolvedValue("synthetic-access-token");
  mocks.send.mockResolvedValue({
    messageId: "<cancel-42-guest@rosecitystays.com>",
  });
  // A valid legacy sender must never bypass a broken selected Google connection.
  vi.stubEnv("CANCELLATION_SMTP_HOST", "smtp.example.com");
  vi.stubEnv("CANCELLATION_SMTP_USER", "legacy-user");
  vi.stubEnv("CANCELLATION_SMTP_PASSWORD", "synthetic-password");
  vi.stubEnv("CANCELLATION_EMAIL_FROM", "legacy@example.com");
  vi.stubEnv("CANCELLATION_OWNER_EMAIL", "legacy-owner@example.com");
});
afterEach(() => vi.unstubAllEnvs());

describe("Google cancellation email integration", () => {
  it.each([false, true])(
    "awaits live Google readiness=%s and pins both sender and owner",
    async ready => {
      mocks.status.mockResolvedValue({ ready });
      expect(await getCancellationEmailConfig()).toEqual({
        configured: ready,
        from: "gustavo@rosecitystays.com",
        owner: "gustavo@rosecitystays.com",
      });
      expect(mocks.status).toHaveBeenCalledWith(true);
      expect(mocks.send).not.toHaveBeenCalled();
      expect(mocks.smtp).not.toHaveBeenCalled();
    }
  );
  it("dispatches once with the verified token and stable Message-ID", async () => {
    await expect(sendCancellationEmail(input)).resolves.toEqual({
      messageId: "<cancel-42-guest@rosecitystays.com>",
    });
    expect(mocks.send).toHaveBeenCalledOnce();
    expect(mocks.send).toHaveBeenCalledWith({
      ...input,
      from: "gustavo@rosecitystays.com",
      accessToken: "synthetic-access-token",
      messageId: "<cancel-42-guest@rosecitystays.com>",
    });
    expect(mocks.smtp).not.toHaveBeenCalled();
  });
  it("fails before send on revoked authorization, never falling back to SMTP", async () => {
    mocks.token.mockRejectedValue(
      Object.assign(new Error("Safe verification failure"), {
        code: "CANCELLATION_EMAIL_SETUP_FAILED",
      })
    );
    await expect(sendCancellationEmail(input)).rejects.toMatchObject({
      code: "CANCELLATION_EMAIL_SETUP_FAILED",
    });
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.smtp).not.toHaveBeenCalled();
  });
  it.each(["CANCELLATION_EMAIL_UNCERTAIN", "CANCELLATION_EMAIL_NOT_ACCEPTED"])(
    "does not retry or fall back after %s",
    async code => {
      mocks.send.mockRejectedValue(
        Object.assign(new Error("Safe send failure"), { code })
      );
      await expect(sendCancellationEmail(input)).rejects.toMatchObject({
        code,
      });
      expect(mocks.send).toHaveBeenCalledOnce();
      expect(mocks.token).toHaveBeenCalledOnce();
      expect(mocks.smtp).not.toHaveBeenCalled();
    }
  );
  it("validates before obtaining credentials or contacting the provider", async () => {
    await expect(
      sendCancellationEmail({
        ...input,
        to: "invalid\r\nBcc: injected@example.com",
      })
    ).rejects.toMatchObject({ code: "CANCELLATION_EMAIL_INVALID_INPUT" });
    expect(mocks.token).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });
});
