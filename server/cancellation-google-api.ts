import type { Transporter } from "nodemailer";

const SEND_URL = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";
const HEADER_CONTROLS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
const MAX_TEXT_LENGTH = 200_000;

type GoogleCancellationInput = {
  accessToken: string;
  from: string;
  to: string;
  subject: string;
  text: string;
  messageId: string;
};

type EmailErrorCode =
  | "CANCELLATION_EMAIL_INVALID_INPUT"
  | "CANCELLATION_EMAIL_SETUP_FAILED"
  | "CANCELLATION_EMAIL_NOT_ACCEPTED"
  | "CANCELLATION_EMAIL_UNCERTAIN";

function emailError(code: EmailErrorCode): Error & { code: EmailErrorCode } {
  const messages: Record<EmailErrorCode, string> = {
    CANCELLATION_EMAIL_INVALID_INPUT: "Invalid cancellation email input.",
    CANCELLATION_EMAIL_SETUP_FAILED:
      "Cancellation email transport could not be initialized.",
    CANCELLATION_EMAIL_NOT_ACCEPTED:
      "The email provider did not accept the cancellation email.",
    CANCELLATION_EMAIL_UNCERTAIN:
      "Cancellation email acceptance is uncertain; reconcile with the email provider before retrying.",
  };
  // Never attach a cause, response, token, recipient, or raw provider error.
  return Object.assign(new Error(messages[code]), { code });
}

/** One ASCII dot-atom addr-spec; no display names, lists, or header syntax. */
function isPlainEmail(value: unknown): value is string {
  if (
    typeof value !== "string" ||
    value.length > 254 ||
    HEADER_CONTROLS.test(value)
  )
    return false;
  const parts = value.split("@");
  if (parts.length !== 2) return false;
  const [local, domain] = parts;
  if (
    !local ||
    local.length > 64 ||
    !/^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/.test(
      local
    )
  )
    return false;
  const labels = domain.split(".");
  return (
    labels.length >= 2 &&
    labels.every(label =>
      /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/.test(label)
    ) &&
    /^(?:[A-Za-z]{2,63}|xn--[A-Za-z0-9-]{2,59})$/.test(
      labels[labels.length - 1]
    )
  );
}

function validatedInput(
  input: GoogleCancellationInput
): GoogleCancellationInput {
  try {
    // Snapshot the values before awaiting MIME generation or provider work.
    const { accessToken, from, to, subject, text, messageId } = input;
    const id =
      typeof messageId === "string"
        ? /^<(cancellation-[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*)@rosecitystays\.com>$/.exec(
            messageId
          )
        : null;
    if (
      typeof accessToken !== "string" ||
      accessToken.length > 16_384 ||
      HEADER_CONTROLS.test(accessToken) ||
      !/^[A-Za-z0-9._~+/-]+=*$/.test(accessToken) ||
      !isPlainEmail(from) ||
      !isPlainEmail(to) ||
      typeof subject !== "string" ||
      !subject.trim() ||
      subject.length > 998 ||
      HEADER_CONTROLS.test(subject) ||
      typeof text !== "string" ||
      !text.trim() ||
      text.length > MAX_TEXT_LENGTH ||
      !id ||
      id[1].length > 180 ||
      HEADER_CONTROLS.test(messageId)
    )
      throw emailError("CANCELLATION_EMAIL_INVALID_INPUT");
    return { accessToken, from, to, subject, text, messageId };
  } catch {
    throw emailError("CANCELLATION_EMAIL_INVALID_INPUT");
  }
}

/** Compile locally only: stream transport never contacts SMTP or fetches URLs. */
async function compileMime(input: GoogleCancellationInput): Promise<Buffer> {
  let transport: Transporter | undefined;
  try {
    const { default: nodemailer } = await import("nodemailer");
    const { encodeWord } = await import("nodemailer/lib/mime-funcs");
    transport = nodemailer.createTransport({
      streamTransport: true,
      buffer: true,
      newline: "windows",
      disableFileAccess: true,
      disableUrlAccess: true,
      logger: false,
      debug: false,
    });
    const result = await transport.sendMail({
      from: input.from,
      to: input.to,
      envelope: { from: input.from, to: [input.to] },
      // Encode even ASCII: a 998-character unbroken word otherwise overflows
      // the header's hard line limit. Also preserve literal encoded-word text.
      subject: encodeWord(input.subject, "B", 52),
      text: input.text,
      // Base64 folds long body lines and preserves UTF-8 without attachments.
      textEncoding: "base64",
      encoding: "base64",
      messageId: input.messageId,
      disableFileAccess: true,
      disableUrlAccess: true,
    });
    if (
      !Buffer.isBuffer(result?.message) ||
      !result.message.length ||
      result.messageId !== input.messageId
    )
      throw emailError("CANCELLATION_EMAIL_SETUP_FAILED");
    return result.message;
  } finally {
    try {
      transport?.close();
    } catch {
      // A local cleanup failure must not change a send's acceptance semantics.
    }
  }
}

/**
 * Server-only, Gmail send scope only. The caller owns OAuth/token storage and a
 * durable send lease. One call makes at most one POST: no refresh, retry, reads,
 * or automatic redirect, even for 401. A stable MIME Message-ID aids tracing;
 * it is not an idempotency key, and acceptance is not proof of inbox delivery.
 */
export async function sendGoogleCancellationMessage(
  input: GoogleCancellationInput
): Promise<{ messageId: string }> {
  const message = validatedInput(input);
  let send: typeof fetch;
  let request: RequestInit;
  try {
    send = globalThis.fetch;
    if (typeof send !== "function")
      throw emailError("CANCELLATION_EMAIL_SETUP_FAILED");
    const mime = await compileMime(message);
    request = {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
      headers: {
        Authorization: `Bearer ${message.accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ raw: mime.toString("base64url") }),
    };
  } catch {
    throw emailError("CANCELLATION_EMAIL_SETUP_FAILED");
  }

  let outcome: "accepted" | "rejected" | "uncertain" = "uncertain";
  try {
    const response = await send(SEND_URL, request);
    const status = response.status;
    // With redirect:error a real redirect rejects fetch. Stay conservative if
    // an unexpected response nevertheless reports that it followed a redirect.
    if (!response.redirected) {
      if (status >= 400 && status < 500 && status !== 408) {
        // Never inspect the error body: it may contain sensitive provider data.
        outcome = "rejected";
      } else if (status >= 200 && status < 300) {
        const result: unknown = await response.json();
        if (
          result !== null &&
          typeof result === "object" &&
          !Array.isArray(result) &&
          "id" in result &&
          typeof result.id === "string" &&
          !HEADER_CONTROLS.test(result.id) &&
          /^[A-Za-z0-9_-]{1,256}$/.test(result.id)
        )
          outcome = "accepted";
      }
    }
  } catch {
    // Includes network failures, timeouts, rejected redirects and invalid JSON.
    // Never log or propagate raw errors, response bodies, or credentials.
  }
  if (outcome === "accepted") return { messageId: message.messageId };
  throw emailError(
    outcome === "rejected"
      ? "CANCELLATION_EMAIL_NOT_ACCEPTED"
      : "CANCELLATION_EMAIL_UNCERTAIN"
  );
}
