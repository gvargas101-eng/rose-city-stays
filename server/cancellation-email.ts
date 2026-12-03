import { isIP } from "node:net";
import type { Transporter } from "nodemailer";
import {
  cancellationDaysBeforeArrival,
  cancellationRefundPercent,
} from "../shared/cancellationCompletion";
import { FUTURE_DIRECT_CANCELLATION_POLICY_TEXT } from "../shared/cancellationPolicy";
import {
  getGoogleCancellationAccessToken,
  getGoogleCancellationEmailStatus,
  GOOGLE_MAILBOX,
  isGoogleCancellationEmailSelected,
} from "./cancellation-google-email";
import { sendGoogleCancellationMessage } from "./cancellation-google-api";

const ADMIN_URL = "https://www.rosecitystays.com/admin/cancellation-requests";
const HEADER_CONTROLS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

/** Deliberately accepts only a single ASCII addr-spec, never a display name or list. */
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

function smtpConfig() {
  const host = process.env.CANCELLATION_SMTP_HOST;
  const rawPort = process.env.CANCELLATION_SMTP_PORT;
  const port =
    rawPort === undefined
      ? 465
      : /^\d{1,5}$/.test(rawPort)
        ? Number(rawPort)
        : NaN;
  const user = process.env.CANCELLATION_SMTP_USER;
  const password = process.env.CANCELLATION_SMTP_PASSWORD;
  const from = isPlainEmail(process.env.CANCELLATION_EMAIL_FROM)
    ? process.env.CANCELLATION_EMAIL_FROM
    : null;
  const owner = isPlainEmail(process.env.CANCELLATION_OWNER_EMAIL)
    ? process.env.CANCELLATION_OWNER_EMAIL
    : null;
  const validHost =
    typeof host === "string" &&
    host.length <= 253 &&
    (isIP(host) !== 0 ||
      host
        .split(".")
        .every(label =>
          /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/.test(label)
        ));
  const configured = Boolean(
    validHost &&
      Number.isInteger(port) &&
      port >= 1 &&
      port <= 65535 &&
      user &&
      user.trim() &&
      !HEADER_CONTROLS.test(user) &&
      password &&
      password.trim() &&
      !HEADER_CONTROLS.test(password) &&
      from &&
      owner
  );
  return { configured, host, port, user, password, from, owner };
}

/** Google requires a real saved connection and live authorization check, not just client credentials. */
export async function getCancellationEmailConfig(): Promise<{
  configured: boolean;
  from: string | null;
  owner: string | null;
}> {
  if (isGoogleCancellationEmailSelected()) {
    const status = await getGoogleCancellationEmailStatus(true);
    return {
      configured: status.ready,
      from: GOOGLE_MAILBOX,
      owner: GOOGLE_MAILBOX,
    };
  }
  const { configured, from, owner } = smtpConfig();
  return { configured, from, owner };
}

function emailError(code: string, message: string): Error & { code: string } {
  return Object.assign(new Error(message), { code });
}

/**
 * SMTP is not idempotent. The caller must hold its durable send lease and must not
 * automatically resend an uncertain outcome. A stable Message-ID is for tracing,
 * not deduplication. SMTP acceptance does not establish delivery to an inbox.
 */
export async function sendCancellationEmail(input: {
  to: string;
  subject: string;
  text: string;
  messageKey: string;
}): Promise<{ messageId: string }> {
  if (
    !isPlainEmail(input.to) ||
    typeof input.subject !== "string" ||
    !input.subject.trim() ||
    input.subject.length > 998 ||
    HEADER_CONTROLS.test(input.subject) ||
    typeof input.text !== "string" ||
    !input.text.trim() ||
    typeof input.messageKey !== "string" ||
    input.messageKey.length > 180 ||
    !/^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/.test(input.messageKey)
  ) {
    throw emailError(
      "CANCELLATION_EMAIL_INVALID_INPUT",
      "Invalid cancellation email input."
    );
  }
  const messageId = `<${input.messageKey}@rosecitystays.com>`;
  if (isGoogleCancellationEmailSelected()) {
    const accessToken = await getGoogleCancellationAccessToken();
    return sendGoogleCancellationMessage({
      ...input,
      from: GOOGLE_MAILBOX,
      messageId,
      accessToken,
    });
  }
  const config = smtpConfig();
  if (!config.configured)
    throw emailError(
      "CANCELLATION_EMAIL_NOT_CONFIGURED",
      "Cancellation email is not configured."
    );
  let transport: Transporter;
  try {
    const { default: nodemailer } = await import("nodemailer");
    transport = nodemailer.createTransport({
      host: config.host!,
      port: config.port,
      secure: config.port === 465,
      // Require encrypted submission even on a custom STARTTLS port.
      requireTLS: config.port !== 465,
      auth: { user: config.user!, pass: config.password! },
      tls: { minVersion: "TLSv1.2", rejectUnauthorized: true },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 30_000,
      pool: false,
      logger: false,
      debug: false,
    });
  } catch {
    // Never expose raw provider errors: they may contain credentials or addresses.
    throw emailError(
      "CANCELLATION_EMAIL_SETUP_FAILED",
      "Cancellation email transport could not be initialized."
    );
  }
  try {
    let result;
    try {
      result = await transport.sendMail({
        from: config.from!,
        to: input.to,
        envelope: { from: config.from!, to: [input.to] },
        subject: input.subject,
        text: input.text,
        messageId,
        disableFileAccess: true,
        disableUrlAccess: true,
      });
    } catch {
      throw emailError(
        "CANCELLATION_EMAIL_UNCERTAIN",
        "Cancellation email acceptance is uncertain; reconcile with the SMTP provider before retrying."
      );
    }
    const matchesRecipient = (entry: unknown): boolean => {
      const address =
        typeof entry === "string"
          ? entry
          : entry && typeof entry === "object" && "address" in entry
            ? entry.address
            : null;
      return (
        typeof address === "string" &&
        address.toLowerCase() === input.to.toLowerCase()
      );
    };
    if (
      !Array.isArray(result?.accepted) ||
      !result.accepted.some(matchesRecipient) ||
      (Array.isArray(result?.rejected) &&
        result.rejected.some(matchesRecipient))
    ) {
      throw emailError(
        "CANCELLATION_EMAIL_NOT_ACCEPTED",
        "The SMTP provider did not confirm acceptance for the intended recipient."
      );
    }
    return { messageId };
  } finally {
    // A cleanup error after acceptance must not encourage a duplicate send.
    try {
      transport.close();
    } catch {
      /* No provider details are logged. */
    }
  }
}

export interface CancellationEmailInput {
  guestName: string;
  propertyId: string;
  propertyName?: string | null;
  checkIn: number;
  checkOut: number;
  bookingId: number;
  requestedAt?: number | null;
  /** Saved reviewed percentage; null for historical/manual decisions, never guessed from today's terms. */
  refundPercent?: number | null;
  policySource?: "booking_snapshot" | "owner_website" | "manual";
  policyText: string | null;
  refundCents: number | null;
  refundStatus: string;
  collectionsStatus: string;
  depositStatus: string;
  reservationStatus: string;
}

function singleLine(value: string): string {
  return value
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ")
    .trim();
}

function stayDate(timestamp: number): string {
  if (
    !Number.isFinite(timestamp) ||
    !Number.isFinite(new Date(timestamp).getTime())
  )
    throw new Error("Invalid cancellation stay dates.");
  // Booking dates are encoded at UTC midnight, not an instant to shift to Chicago.
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    year: "numeric",
    month: "long",
    day: "numeric",
  }).format(timestamp);
}

function requestContext(input: CancellationEmailInput): {
  text: string;
  days: number | null;
} {
  if (input.requestedAt == null) return { text: "", days: null };
  if (
    !Number.isFinite(input.requestedAt) ||
    !Number.isFinite(new Date(input.requestedAt).getTime())
  )
    throw new Error("Invalid cancellation request date.");
  const requestedDate = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Chicago",
    year: "numeric",
    month: "long",
    day: "numeric",
  }).format(input.requestedAt);
  const days = cancellationDaysBeforeArrival(input.checkIn, input.requestedAt);
  const timing =
    days > 0
      ? `${days} ${days === 1 ? "day" : "days"} before check-in`
      : days === 0
        ? "on your check-in date"
        : `${Math.abs(days)} ${days === -1 ? "day" : "days"} after check-in`;
  return {
    text: `We received your cancellation request on ${requestedDate}, ${timing}. This uses the original request date in Tyler, Texas (Central Time), not the approval or email date.`,
    days,
  };
}

function refundEligibilityText(
  input: CancellationEmailInput,
  days: number | null
): string {
  // The saved decision is authoritative. Never turn an amount or current policy into legacy eligibility.
  if (
    input.policyText?.trim() !== FUTURE_DIRECT_CANCELLATION_POLICY_TEXT ||
    days === null ||
    input.refundPercent == null ||
    input.refundPercent !== cancellationRefundPercent(days) ||
    input.refundCents == null
  )
    return "";
  if (input.refundPercent === 0) {
    if (
      input.refundCents !== 0 ||
      !["verified", "not_required"].includes(input.refundStatus)
    )
      return "";
    return "Because your cancellation was requested fewer than seven days before check-in or on/after the check-in date, no refund is due under your booking's cancellation policy. Your accommodation charges, cleaning fees, and taxes are non-refundable.";
  }
  if (input.refundCents === 0) return "";
  const amount = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(input.refundCents / 100);
  const basis =
    input.policySource === "owner_website"
      ? "Under the website cancellation policy applied by your host to this cancellation"
      : "Based on the cancellation policy associated with your booking";
  return input.refundPercent === 100
    ? `${basis}, your cancellation qualifies for a 100% refund of your nightly accommodation charges, after any discounts, totaling ${amount}. Cleaning fees and taxes are non-refundable and are not included in this amount.`
    : `${basis}, your cancellation qualifies for a 50% refund of your nightly accommodation charges, after any discounts, totaling ${amount}. The remaining accommodation charges, cleaning fees, and taxes are non-refundable.`;
}

function rentalRefundText(input: CancellationEmailInput): string {
  if (input.refundCents === null)
    return "The rental refund outcome requires follow-up and manual review. No refund amount or payment is confirmed.";
  if (input.refundCents === 0) {
    if (
      input.policyText?.trim() &&
      ["verified", "not_required"].includes(input.refundStatus)
    ) {
      if (input.policySource === "owner_website")
        return "Under the website policy approved by your host for this cancellation, no rental refund is due. This cancellation approval has not issued a rental refund.";
      return "Under the applicable policy used for this cancellation review, no rental refund is due for this cancellation approval. This cancellation approval has not issued a rental refund.";
    }
    return "The current rental refund calculation is $0.00, but the outcome requires follow-up under the applicable booked policy. No rental refund is confirmed.";
  }
  const amount = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(input.refundCents / 100);
  if (input.refundStatus === "external_confirmed")
    return `Your host has confirmed that the rental refund of ${amount} was completed through the original payment channel. Please contact us if you need its transaction reference.`;
  if (input.refundStatus === "verified")
    return `A rental refund of ${amount} has been confirmed by the payment provider. Your bank may need additional time to post it.`;
  if (["pending", "sending", "accepted"].includes(input.refundStatus))
    return `The rental refund of ${amount} is pending, not confirmed as sent. We will follow up when the payment provider confirms the outcome.`;
  return `The rental refund outcome for ${amount} requires follow-up. No successful refund is confirmed.`;
}

function collectionText(status: string): string {
  if (status === "verified")
    return "The website payment links and currently listed Hostaway charges have been checked. No outstanding collection was found in those checks.";
  if (status === "not_required")
    return "No future payment collection cleanup was required.";
  if (status === "pending" || status === "sending")
    return "Future payment collection cleanup is pending; it is not confirmed complete.";
  return "Future payment collection cleanup requires follow-up; it is not confirmed complete.";
}

function depositText(status: string): string {
  if (["verified", "authorization_released", "released"].includes(status))
    return "Any required uncaptured security-deposit authorization release has been verified. An authorization release is not a refund of a captured deposit; your bank controls when an authorization hold disappears.";
  if (status === "not_required")
    return "No uncaptured security-deposit authorization release was required. Any captured deposit is a separate review and is not included in the rental refund.";
  if (status === "pending" || status === "sending")
    return "Security-deposit authorization handling is pending. No authorization release or captured-deposit refund is confirmed.";
  return "Security-deposit handling requires follow-up. Any captured deposit requires a separate review, not an authorization release. No deposit refund is confirmed.";
}

export function formatCancellationEmails(input: CancellationEmailInput): {
  guest: { subject: string; text: string };
  owner: { subject: string; text: string };
} {
  if (
    !Number.isSafeInteger(input.bookingId) ||
    input.bookingId <= 0 ||
    (input.refundCents !== null &&
      (!Number.isSafeInteger(input.refundCents) || input.refundCents < 0)) ||
    input.checkOut <= input.checkIn
  )
    throw new Error("Invalid cancellation email booking details.");
  const confirmed = input.reservationStatus === "verified";
  const booking = `Booking #${input.bookingId}`;
  const propertyName = singleLine(input.propertyName || "").slice(0, 256);
  const stay = `${propertyName || singleLine(input.propertyId)} | ${stayDate(input.checkIn)} – ${stayDate(input.checkOut)}`;
  const reservation = confirmed
    ? "Your reservation cancellation has been confirmed."
    : "Your cancellation request is being reviewed. The reservation cancellation has not been verified; do not assume the reservation is canceled.";
  const request = requestContext(input);
  const eligibility = refundEligibilityText(input, request.days);
  const refund = rentalRefundText(input);
  const collections = collectionText(input.collectionsStatus);
  const deposit = depositText(input.depositStatus);
  const policy = input.policyText?.trim()
    ? `${input.policySource === "owner_website" ? "Owner-approved website policy applied to this cancellation (not a saved historical guest agreement)" : "Booked policy used for this cancellation review"}:\n${input.policyText.trim()}`
    : "The applicable booked policy requires follow-up; current policies are not applied retroactively.";
  const subjectBase = confirmed
    ? `Cancellation confirmed — ${booking}`
    : `Cancellation update — ${booking}`;
  const subject = propertyName
    ? `${confirmed ? "Cancellation confirmed" : "Cancellation update"} — ${propertyName} | ${booking}`
    : subjectBase;
  const details = [
    booking,
    stay,
    reservation,
    request.text,
    eligibility,
    refund,
    collections,
    deposit,
    policy,
  ].filter(Boolean);
  return {
    guest: {
      subject,
      text: [
        `Hi ${singleLine(input.guestName) || "Guest"},`,
        "We're sorry your plans have changed.",
        ...details,
        "If you have any questions about your cancellation, please reply to this email. Refund, collection, and deposit follow-up are separate from the reservation cancellation.",
        "We appreciate you choosing Rose City Stays and hope to welcome you another time.",
        "Warmly,",
        "Rose City Stays",
        GOOGLE_MAILBOX,
        "www.rosecitystays.com",
      ].join("\n\n"),
    },
    owner: {
      subject: `Owner: ${subject}`,
      text: [
        "Cancellation completion summary — Rose City Stays",
        `Guest: ${singleLine(input.guestName) || "Guest"}`,
        ...details,
        `Reservation status: ${singleLine(input.reservationStatus)}`,
        `Rental refund status: ${singleLine(input.refundStatus)}`,
        `Rental refund amount (USD cents): ${input.refundCents === null ? "unknown — manual follow-up required" : input.refundCents}`,
        `Future collections status: ${singleLine(input.collectionsStatus)}`,
        `Security deposit status: ${singleLine(input.depositStatus)}`,
        "Verify all outstanding financial and deposit steps before considering the workflow complete. Email-provider acceptance is not proof of inbox delivery.",
        `Review and follow up: ${ADMIN_URL}`,
      ].join("\n\n"),
    },
  };
}
