import { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import GoogleCancellationEmailSetup from "@/components/GoogleCancellationEmailSetup";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type {
  CancellationCompletionResult,
  CancellationPreview,
  CancellationStepStatus,
} from "@shared/cancellationCompletion";
import AdminLayout from "./AdminLayout";

type Filter = "all" | "pending" | "reviewed" | "declined" | "resolved";
type ReviewStatus = "reviewed" | "declined" | "resolved";
type CancellationRequest = {
  id: number;
  reservationReference: string;
  bookingEmail: string;
  phone: string | null;
  reason: string;
  requestedAt: number;
  status: string;
  reviewNotes: string | null;
  reviewedAt: number | null;
};

const money = (cents: number | null) =>
  cents === null
    ? "Unknown — verify receipts"
    : new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: "USD",
      }).format(cents / 100);
const stayDate = (timestamp: number) =>
  new Date(timestamp).toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
const centralTime = (timestamp: number) =>
  new Date(timestamp).toLocaleString("en-US", { timeZone: "America/Chicago" });

type ManualFinanceReview = {
  policyText: string;
  refundCents: number;
  evidence: string;
};

export function parseRefundDollars(value: string): number | null {
  const match = /^(0|[1-9]\d*)(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) return null;
  const cents =
    Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return Number.isSafeInteger(cents) && cents <= 100000000 ? cents : null;
}

export function requiresPartialCompletion(
  preview: CancellationPreview
): boolean {
  return (
    preview.finance.refundCents === null ||
    (!preview.finance.automatic && preview.finance.refundCents > 0) ||
    preview.collections.requiresFollowUp ||
    preview.deposit.requiresFollowUp
  );
}

export function cancellationRefundOutcome(
  preview: CancellationPreview
): string {
  if (preview.finance.refundCents === null)
    return "Manual finance follow-up — refund amount is not confirmed. This is not a $0 refund decision.";
  if (preview.finance.refundCents === 0)
    return preview.finance.automatic && preview.policy.refundPercent !== null
      ? "No refund ($0.00) under the policy shown in this preview."
      : "Owner-reviewed no-refund outcome: $0.00. No automatic refund is authorized.";
  if (!preview.finance.automatic)
    return `Owner-reviewed refund: ${money(preview.finance.refundCents)}. Manual finance follow-up in the original payment system; no automatic refund is authorized.`;
  return `Automatic refund: ${money(preview.finance.refundCents)} to the original payment method.`;
}

export function canApproveCancellation(
  preview: CancellationPreview | null,
  bookingId: number | null,
  requestId: number,
  contactVerified: boolean,
  partialApproved: boolean,
  _notes = "",
  now = Date.now()
): boolean {
  return (
    !!preview &&
    preview.requestId === requestId &&
    preview.booking.id === bookingId &&
    !preview.existing &&
    preview.blockers.length === 0 &&
    preview.email.configured &&
    !!preview.email.from &&
    !!preview.email.owner &&
    !!preview.booking.guestEmail &&
    !!preview.token &&
    preview.expiresAt > now &&
    contactVerified &&
    (!requiresPartialCompletion(preview) || partialApproved)
  );
}

export function CancellationPreviewDetails({
  preview,
}: {
  preview: CancellationPreview;
}) {
  const partial = requiresPartialCompletion(preview);
  return (
    <div className="space-y-4 text-sm">
      <div className="rounded-lg border border-border p-4 space-y-1">
        <h4 className="font-semibold">Exact reservation to cancel</h4>
        <p>
          Website booking #{preview.booking.id} · {preview.booking.propertyId}
        </p>
        <p>
          {preview.booking.guestName} · {stayDate(preview.booking.checkIn)} –{" "}
          {stayDate(preview.booking.checkOut)}
        </p>
        <p className="break-words">
          Hostaway reservation: {preview.booking.hostawayReservationId}
        </p>
      </div>
      <div className="space-y-2">
        <h4 className="font-semibold">
          {preview.policy.source === "owner_website"
            ? "Current website policy — owner-applied at approval"
            : preview.policy.source === "manual"
              ? "Different documented terms — owner-reviewed"
              : "Saved booking-time policy & evidence"}
        </h4>
        {preview.policy.source === "owner_website" && (
          <p className="rounded-md bg-amber-50 p-3 text-amber-950">
            Booking-time policy evidence is missing. The owner will apply the
            current website 14/7 policy at approval: 100% of eligible nightly
            rent at 14+ days, 50% at 7–13 days, and 0% at fewer than 7 days.
            This is not evidence of the guest’s original agreement and does not
            change the stored booking-time policy snapshot.
          </p>
        )}
        <p className="whitespace-pre-wrap break-words">
          {preview.policy.text ||
            "Policy text unavailable — review the preview blockers before approval."}
        </p>
        <p className="text-xs text-muted-foreground whitespace-pre-wrap break-words">
          Evidence: {preview.policy.evidence}
        </p>
        {preview.policy.source === "booking_snapshot" && (
          <p className="text-xs text-muted-foreground">
            A saved or assigned policy alone does not establish guest
            acceptance. See the evidence above for what was recorded.
          </p>
        )}
        <p>
          {preview.policy.daysBeforeArrival} calendar days before arrival at the
          time this request was received (Central Time), not today.
        </p>
        {preview.requestedAt !== undefined && (
          <p className="text-xs text-muted-foreground">
            Original request received: {centralTime(preview.requestedAt)}{" "}
            Central Time.
          </p>
        )}
        <p>
          Nightly refund rate:{" "}
          {preview.policy.refundPercent === null
            ? "Not automatically determined — see reviewed outcome and evidence"
            : `${preview.policy.refundPercent}%`}
        </p>
      </div>
      <div
        className={`rounded-lg border p-4 space-y-2 ${partial ? "border-amber-200 bg-amber-50 text-amber-950" : "border-border bg-muted/40"}`}
      >
        <h4 className="font-semibold">Refund & payment review</h4>
        <p>Paid / recorded amount: {money(preview.finance.paidCents)}</p>
        <p>Nightly refund basis: {money(preview.finance.nightlyCents)}</p>
        {preview.finance.suggestedRefundCents !== undefined && (
          <p>
            Calculated policy refund:{" "}
            {money(preview.finance.suggestedRefundCents)}
          </p>
        )}
        {preview.finance.calculationSource && (
          <p className="text-xs">
            Calculation source:{" "}
            {preview.finance.calculationSource === "verified_receipt"
              ? "Verified payment receipt"
              : preview.finance.calculationSource === "booking"
                ? "Booking records — payment receipts are not independently verified"
                : "Manual owner review"}
          </p>
        )}
        <p className="font-medium">{cancellationRefundOutcome(preview)}</p>
        <p className="text-xs whitespace-pre-wrap break-words">
          {preview.finance.explanation}
        </p>
        <p>
          Future collections:{" "}
          {preview.collections.requiresFollowUp
            ? "Follow-up required; stopping all collection is not confirmed."
            : "No collection follow-up identified in this preview."}
        </p>
        {preview.collections.details.length > 0 && (
          <ul className="list-disc pl-5 space-y-1">
            {preview.collections.details.map((detail, index) => (
              <li key={index} className="break-words">
                {detail}
              </li>
            ))}
          </ul>
        )}
        <p>
          Security deposit: {preview.deposit.status}
          {preview.deposit.requiresFollowUp
            ? " — follow-up required; release is not confirmed."
            : " — no deposit follow-up identified in this preview."}
        </p>
      </div>
      <div className="rounded-lg border border-border p-4 space-y-1 break-words">
        <h4 className="font-semibold">Original notification recipients</h4>
        <p>
          Guest:{" "}
          {preview.booking.guestEmail || "Missing original booking email"}
        </p>
        <p>Owner: {preview.email.owner || "Not configured"}</p>
        <p className="text-xs text-muted-foreground">
          From: {preview.email.from || "Not configured"}
        </p>
        <p className="text-xs">
          {preview.email.configured
            ? "Email configuration available. Provider acceptance does not confirm delivery."
            : "Email is not configured. Approval is blocked."}{" "}
          Request-submitted contacts are not substituted.
        </p>
      </div>
      {preview.blockers.length > 0 && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 p-4 text-red-800"
        >
          <h4 className="font-semibold">Approval blocked</h4>
          <ul className="list-disc pl-5 mt-2 space-y-1">
            {preview.blockers.map((blocker, index) => (
              <li key={index} className="break-words">
                {blocker}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs">
            Resolve these issues, then refresh the preview. Partial-completion
            consent does not override blockers.
          </p>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        Preview expires {centralTime(preview.expiresAt)} Central Time. Approval
        rechecks the reservation and signed preview.
      </p>
    </div>
  );
}

const stepLabels: Record<CancellationStepStatus, string> = {
  pending: "Pending",
  verified: "Verified",
  not_required: "Not required",
  follow_up: "Follow-up required",
  failed: "Failed — follow-up required",
  sending: "In progress — do not duplicate",
  accepted: "Accepted by email provider — delivery not confirmed",
  uncertain: "Uncertain — reconcile with provider; do not resend",
};

export function CancellationCompletionSteps({
  result,
}: {
  result: CancellationCompletionResult;
}) {
  const steps: [string, CancellationStepStatus][] = [
    ["Reservation cancellation", result.reservation],
    ["Refund", result.refund],
    ["Future collections", result.collections],
    ["Security deposit", result.deposit],
    ["Guest email", result.guestEmail],
    ["Owner email", result.ownerEmail],
  ];
  const uncertainEmail =
    result.guestEmail === "uncertain" ||
    result.ownerEmail === "uncertain" ||
    result.guestEmail === "sending" ||
    result.ownerEmail === "sending";
  return (
    <section
      aria-label="Cancellation operation status"
      className="rounded-lg border border-border p-4 space-y-3 text-sm"
      role="status"
    >
      <h4 className="font-semibold">
        {result.state === "completed"
          ? "Cancellation workflow completed"
          : result.state === "follow_up"
            ? "Cancellation requires follow-up — not completed"
            : "Cancellation in progress — not completed"}
      </h4>
      <p className="text-xs text-muted-foreground">
        Operation #{result.id} · Website booking #{result.bookingId}
      </p>
      <dl className="space-y-2">
        {steps.map(([label, status]) => (
          <div
            key={label}
            className="flex flex-col gap-1 sm:flex-row sm:justify-between sm:gap-4"
          >
            <dt className="font-medium shrink-0">{label}</dt>
            <dd
              className={`sm:text-right ${["failed", "uncertain", "follow_up"].includes(status) ? "text-amber-800" : "text-muted-foreground"}`}
            >
              {stepLabels[status]}
            </dd>
          </div>
        ))}
      </dl>
      <p>
        {result.refundCents === null
          ? "Refund amount: manual finance follow-up — not a confirmed $0 refund."
          : `Refund amount: ${money(result.refundCents)}. See the refund step above for its actual outcome.`}
      </p>
      {result.refundId && (
        <p className="text-xs break-all">Refund reference: {result.refundId}</p>
      )}
      {result.error && (
        <p
          role="alert"
          className="text-amber-800 whitespace-pre-wrap break-words"
        >
          {result.error}
        </p>
      )}
      {uncertainEmail && (
        <p className="text-xs text-amber-800">
          Email submission is in progress or uncertain. Reconcile it with the
          email provider; safe resume must not blindly resend it.
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        Each step is independent. A cancelled reservation does not by itself
        confirm a refund, stopped collection, deposit release, or delivered
        email.
      </p>
    </section>
  );
}

export function ExternalRefundRecord({
  requestId,
  refundCents,
  disabled,
  onRecorded,
  onPending,
}: {
  requestId: number;
  refundCents: number;
  disabled: boolean;
  onRecorded: (result: CancellationCompletionResult) => void;
  onPending: (pending: boolean) => void;
}) {
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const inFlight = useRef(false);
  const record = trpc.cancellations.recordExternalRefund.useMutation({
    retry: false,
  });
  const valid =
    refundCents > 0 &&
    confirmed &&
    reference.trim().length >= 3 &&
    notes.trim().length >= 10;
  function recordCompletedRefund() {
    if (!valid || disabled || inFlight.current || record.isPending) return;
    inFlight.current = true;
    onPending(true);
    record.mutate(
      {
        requestId,
        reference: reference.trim(),
        notes: notes.trim(),
        confirmed: true,
      },
      {
        onSuccess: onRecorded,
        onSettled: () => {
          inFlight.current = false;
          onPending(false);
        },
      }
    );
  }
  return (
    <details className="rounded-lg border border-border p-4 text-sm">
      <summary className="cursor-pointer font-medium">
        Record refund already completed in original payment system
      </summary>
      <div className="space-y-3 mt-3">
        <p>
          This does not initiate or send a refund. First verify that the
          previously approved {money(refundCents)} refund was actually completed
          in the original payment system. You cannot change its amount or policy
          here.
        </p>
        <div>
          <Label htmlFor={`external-refund-reference-${requestId}`}>
            Original payment-system refund reference
          </Label>
          <input
            id={`external-refund-reference-${requestId}`}
            className="block w-full rounded-md border border-border bg-background px-3 py-2 mt-2"
            value={reference}
            maxLength={256}
            disabled={disabled || record.isPending}
            onChange={event => setReference(event.target.value)}
          />
        </div>
        <div>
          <Label htmlFor={`external-refund-notes-${requestId}`}>
            Completion evidence (at least 10 characters)
          </Label>
          <Textarea
            id={`external-refund-notes-${requestId}`}
            rows={3}
            maxLength={2000}
            disabled={disabled || record.isPending}
            value={notes}
            className="mt-2"
            onChange={event => setNotes(event.target.value)}
            placeholder="Record payment-system confirmation and when the exact approved refund completed. No card data."
          />
        </div>
        <label className="flex gap-3 leading-relaxed">
          <input
            id={`external-refund-confirm-${requestId}`}
            type="checkbox"
            className="mt-1 accent-primary shrink-0"
            checked={confirmed}
            disabled={disabled || record.isPending}
            onChange={event => setConfirmed(event.target.checked)}
          />
          <span>
            I verified the exact {money(refundCents)} refund is already
            completed, not merely requested, in the original payment system.
          </span>
        </label>
        {record.isError && (
          <p role="alert" className="text-red-700">
            {record.error.message} Only the record update was attempted; do not
            issue another refund.
          </p>
        )}
        <Button
          className="whitespace-normal"
          variant="outline"
          disabled={!valid || disabled || record.isPending}
          onClick={recordCompletedRefund}
        >
          {record.isPending
            ? "Saving refund evidence…"
            : "Record completed external refund only"}
        </Button>
      </div>
    </details>
  );
}

export function EmailOutcomeRecord({
  result,
  disabled,
  onRecorded,
  onPending,
}: {
  result: CancellationCompletionResult;
  disabled: boolean;
  onRecorded: (result: CancellationCompletionResult) => void;
  onPending: (pending: boolean) => void;
}) {
  const [recipient, setRecipient] = useState<"" | "guest" | "owner">("");
  const [outcome, setOutcome] = useState<"" | "accepted" | "not_sent">("");
  const [notes, setNotes] = useState("");
  const [checked, setChecked] = useState(false);
  const inFlight = useRef(false);
  const reconcile = trpc.cancellations.reconcileEmail.useMutation({
    retry: false,
  });
  const ambiguous = (value: CancellationStepStatus) =>
    value === "uncertain" || value === "sending";
  const valid =
    recipient !== "" &&
    outcome !== "" &&
    ambiguous(recipient === "guest" ? result.guestEmail : result.ownerEmail) &&
    notes.trim().length >= 10 &&
    checked;
  function recordOutcome() {
    if (
      !valid ||
      !recipient ||
      !outcome ||
      disabled ||
      inFlight.current ||
      reconcile.isPending
    )
      return;
    inFlight.current = true;
    onPending(true);
    reconcile.mutate(
      {
        requestId: result.requestId,
        recipient,
        outcome,
        notes: notes.trim(),
        providerChecked: true,
      },
      {
        onSuccess: onRecorded,
        onSettled: () => {
          inFlight.current = false;
          onPending(false);
        },
      }
    );
  }
  return (
    <details className="rounded-lg border border-border p-4 text-sm">
      <summary className="cursor-pointer font-medium">
        Reconcile uncertain email — provider check required
      </summary>
      <div className="space-y-3 mt-3">
        <p>
          Check the sending mailbox / email provider for Booking #
          {result.bookingId}, the original recipient and the cancellation
          notification. Do not guess from an empty inbox. Accepted means
          accepted by the provider, not delivered. Confirmed not sent authorizes
          a safe retry of that recipient; do not select it if the provider
          outcome is still unknown.
        </p>
        <div>
          <Label htmlFor={`email-recipient-${result.requestId}`}>
            Ambiguous recipient
          </Label>
          <select
            id={`email-recipient-${result.requestId}`}
            value={recipient}
            disabled={disabled || reconcile.isPending}
            className="block w-full rounded-md border border-border bg-background px-3 py-2 mt-2"
            onChange={event => {
              setRecipient(event.target.value as "" | "guest" | "owner");
              setChecked(false);
            }}
          >
            <option value="">Choose recipient checked with provider</option>
            {ambiguous(result.guestEmail) && (
              <option value="guest">Guest email</option>
            )}
            {ambiguous(result.ownerEmail) && (
              <option value="owner">Owner email</option>
            )}
          </select>
        </div>
        <div>
          <Label htmlFor={`email-outcome-${result.requestId}`}>
            Verified provider outcome
          </Label>
          <select
            id={`email-outcome-${result.requestId}`}
            value={outcome}
            disabled={disabled || reconcile.isPending}
            className="block w-full rounded-md border border-border bg-background px-3 py-2 mt-2"
            onChange={event => {
              setOutcome(event.target.value as "" | "accepted" | "not_sent");
              setChecked(false);
            }}
          >
            <option value="">Choose verified outcome</option>
            <option value="accepted">
              Accepted by provider — do not send again
            </option>
            <option value="not_sent">
              Confirmed not sent — authorize safe retry
            </option>
          </select>
        </div>
        <div>
          <Label htmlFor={`email-evidence-${result.requestId}`}>
            Provider / mailbox evidence (at least 10 characters)
          </Label>
          <Textarea
            id={`email-evidence-${result.requestId}`}
            value={notes}
            rows={3}
            maxLength={2000}
            disabled={disabled || reconcile.isPending}
            className="mt-2"
            onChange={event => setNotes(event.target.value)}
            placeholder="Record provider evidence or a sending-mailbox confirmation for this recipient and message."
          />
        </div>
        <label className="flex gap-3 leading-relaxed">
          <input
            id={`email-checked-${result.requestId}`}
            type="checkbox"
            className="mt-1 accent-primary shrink-0"
            checked={checked}
            disabled={disabled || reconcile.isPending}
            onChange={event => setChecked(event.target.checked)}
          />
          <span>
            I checked the sending mailbox / provider and verified this exact
            outcome for the selected original recipient.
          </span>
        </label>
        {reconcile.isError && (
          <p role="alert" className="text-red-700">
            {reconcile.error.message} Recheck the saved operation before
            retrying; do not blindly resend email.
          </p>
        )}
        <Button
          variant="outline"
          className="whitespace-normal"
          disabled={!valid || disabled || reconcile.isPending}
          onClick={recordOutcome}
        >
          {reconcile.isPending
            ? "Recording provider evidence…"
            : "Record verified email outcome"}
        </Button>
      </div>
    </details>
  );
}

export function CancellationAction({
  requestId,
  onSaved,
  requestStatus = "pending",
}: {
  requestId: number;
  onSaved: () => void;
  requestStatus?: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const [bookingId, setBookingId] = useState<number | null>(null);
  const [preview, setPreview] = useState<CancellationPreview | null>(null);
  const [result, setResult] = useState<CancellationCompletionResult | null>(
    null
  );
  const [contactVerified, setContactVerified] = useState(false);
  const [partialApproved, setPartialApproved] = useState(false);
  const [notes, setNotes] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [expired, setExpired] = useState(false);
  const [attemptUncertain, setAttemptUncertain] = useState(false);
  const [manualPolicy, setManualPolicy] = useState("");
  const [manualDollars, setManualDollars] = useState("");
  const [manualEvidence, setManualEvidence] = useState("");
  const [previewManualFinance, setPreviewManualFinance] = useState<
    ManualFinanceReview | undefined
  >();
  const [previewOverrideCents, setPreviewOverrideCents] = useState<
    number | undefined
  >();
  const [recordingRefund, setRecordingRefund] = useState(false);
  const [recordingEmail, setRecordingEmail] = useState(false);
  const selectionVersion = useRef(0);
  const operationInFlight = useRef(false);
  const autoSelectionAttempted = useRef(false);
  const candidates = trpc.cancellations.candidates.useQuery(
    { requestId },
    { enabled: expanded, retry: false }
  );
  const previewMutation = trpc.cancellations.preview.useMutation({
    retry: false,
  });
  const approve = trpc.cancellations.approve.useMutation({ retry: false });
  const resume = trpc.cancellations.resume.useMutation({ retry: false });
  const operation = result ?? preview?.existing;
  const busy =
    approve.isPending || resume.isPending || recordingRefund || recordingEmail;
  const locked = busy || !!operation || attemptUncertain;
  const manualEntered = !!(manualPolicy.trim() || manualEvidence.trim());
  const overrideEntered = !!manualDollars.trim();
  const manualCents = parseRefundDollars(manualDollars);
  const manualValid =
    (!overrideEntered || manualCents !== null) &&
    (!manualEntered ||
      (manualPolicy.trim().length >= 20 &&
        manualEvidence.trim().length >= 10 &&
        manualCents !== null));
  const ready =
    !busy &&
    !attemptUncertain &&
    !expired &&
    canApproveCancellation(
      preview,
      bookingId,
      requestId,
      contactVerified,
      partialApproved,
      notes
    );

  useEffect(() => {
    if (!preview) return;
    const timer = setTimeout(
      () => {
        setExpired(true);
        setConfirmOpen(false);
      },
      Math.max(0, preview.expiresAt - Date.now())
    );
    return () => clearTimeout(timer);
  }, [preview]);

  useEffect(() => {
    if (
      !expanded ||
      locked ||
      bookingId !== null ||
      candidates.isLoading ||
      candidates.isFetching ||
      candidates.isError ||
      !candidates.data ||
      autoSelectionAttempted.current
    )
      return;
    autoSelectionAttempted.current = true;
    const data = candidates.data;
    const active = data.bookings.filter(booking =>
      ["paid", "confirmed"].includes(booking.status)
    );
    const suggested = active.find(
      booking => booking.id === data.suggestedBookingId
    );
    const match = suggested ?? (active.length === 1 ? active[0] : undefined);
    if (match) changeBooking(String(match.id));
  }, [
    expanded,
    locked,
    bookingId,
    candidates.data,
    candidates.isLoading,
    candidates.isFetching,
    candidates.isError,
  ]);

  function invalidatePreview() {
    selectionVersion.current += 1;
    setPreview(null);
    setPreviewManualFinance(undefined);
    setPreviewOverrideCents(undefined);
    setContactVerified(false);
    setPartialApproved(false);
    setConfirmOpen(false);
    setExpired(false);
    previewMutation.reset();
  }

  function changeBooking(value: string) {
    invalidatePreview();
    const nextBookingId = value ? Number(value) : null;
    setBookingId(nextBookingId);
    setManualPolicy("");
    setManualDollars("");
    setManualEvidence("");
    if (nextBookingId) loadPreview(nextBookingId, true);
  }

  function loadPreview(selectedBookingId = bookingId, useCalculated = false) {
    if (
      !selectedBookingId ||
      locked ||
      (!useCalculated && (previewMutation.isPending || !manualValid))
    )
      return;
    const version = ++selectionVersion.current;
    const manualFinance =
      !useCalculated && manualEntered
        ? {
            policyText: manualPolicy.trim(),
            refundCents: manualCents!,
            evidence: manualEvidence.trim(),
          }
        : undefined;
    const refundOverrideCents =
      !useCalculated && !manualFinance && overrideEntered
        ? manualCents!
        : undefined;
    setPreview(null);
    setPreviewManualFinance(undefined);
    setPreviewOverrideCents(undefined);
    setContactVerified(false);
    setPartialApproved(false);
    setConfirmOpen(false);
    previewMutation.mutate(
      {
        requestId,
        bookingId: selectedBookingId,
        useWebsitePolicy: true,
        ...(manualFinance ? { manualFinance } : {}),
        ...(refundOverrideCents !== undefined ? { refundOverrideCents } : {}),
      },
      {
        onSuccess: next => {
          if (
            version !== selectionVersion.current ||
            next.requestId !== requestId ||
            next.booking.id !== selectedBookingId
          )
            return;
          setExpired(next.expiresAt <= Date.now());
          setPreviewManualFinance(manualFinance);
          setPreviewOverrideCents(refundOverrideCents);
          setPreview(next);
        },
      }
    );
  }

  function saveResult(next: CancellationCompletionResult) {
    operationInFlight.current = false;
    setResult(next);
    setAttemptUncertain(false);
    setConfirmOpen(false);
  }

  function approveCancellation() {
    if (
      operationInFlight.current ||
      !confirmOpen ||
      !ready ||
      !preview ||
      !bookingId
    )
      return;
    if (
      !canApproveCancellation(
        preview,
        bookingId,
        requestId,
        contactVerified,
        partialApproved,
        notes
      )
    ) {
      setExpired(preview.expiresAt <= Date.now());
      setConfirmOpen(false);
      return;
    }
    operationInFlight.current = true;
    approve.mutate(
      {
        requestId,
        bookingId,
        token: preview.token,
        expiresAt: preview.expiresAt,
        contactVerified: true,
        partialCompletionApproved: partialApproved,
        notes: notes.trim(),
        useWebsitePolicy: true,
        ...(previewManualFinance
          ? { manualFinance: previewManualFinance }
          : {}),
        ...(previewOverrideCents !== undefined
          ? { refundOverrideCents: previewOverrideCents }
          : {}),
      },
      {
        onSuccess: saveResult,
        onError: () => {
          operationInFlight.current = false;
          setAttemptUncertain(true);
          setConfirmOpen(false);
        },
      }
    );
  }

  function resumeCancellation() {
    if (operationInFlight.current || busy || operation?.state === "completed")
      return;
    operationInFlight.current = true;
    resume.mutate(
      { requestId },
      {
        onSuccess: saveResult,
        onError: () => {
          operationInFlight.current = false;
        },
      }
    );
  }

  return (
    <section
      aria-label={`Cancellation actions for request #${requestId}`}
      className="border-t border-border pt-4 space-y-4"
    >
      <div>
        <h3 className="font-semibold">
          Cancel the reservation for this request
        </h3>
        <p className="text-xs text-muted-foreground mt-1">
          Review the matched reservation, policy and refund here, then confirm
          its cancellation and notifications. No separate Hostaway cancellation
          is needed. OTA or unmatched reservations still need original-platform
          review.
        </p>
      </div>
      {!expanded ? (
        <Button
          type="button"
          variant={
            ["resolved", "declined"].includes(requestStatus)
              ? "outline"
              : "destructive"
          }
          className="w-full sm:w-auto whitespace-normal"
          aria-expanded={false}
          aria-controls={`cancellation-review-${requestId}`}
          onClick={() => setExpanded(true)}
        >
          {["resolved", "declined"].includes(requestStatus)
            ? "View cancellation details"
            : "Cancel this reservation"}
        </Button>
      ) : (
        <div id={`cancellation-review-${requestId}`} className="space-y-4">
          {!operation && !attemptUncertain && (
            <div
              role="status"
              className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950 space-y-2"
            >
              <p className="font-semibold">Not canceled yet</p>
              <p>
                Opening this request only prepares the review. Verify the
                original guest contact, continue to final confirmation, then
                select Confirm cancellation now to submit the actual
                cancellation.
              </p>
              {!preview && (
                <p>
                  {previewMutation.isError
                    ? "The reservation preview could not be loaded. No cancellation was submitted. Resolve the preview error shown below and try again."
                    : previewMutation.isPending
                      ? "Preparing the reservation and refund preview…"
                      : "Select the exact reservation below to load its cancellation preview."}
                </p>
              )}
            </div>
          )}
          {preview && !operation && !attemptUncertain && (
            <div className="rounded-lg border border-border bg-muted/30 p-4 space-y-4">
              <h4 className="font-semibold">Finish this cancellation</h4>
              <p className="text-sm">
                Booking #{preview.booking.id} · {preview.booking.propertyId} ·{" "}
                {preview.booking.guestName}
                <br />
                {stayDate(preview.booking.checkIn)} –{" "}
                {stayDate(preview.booking.checkOut)}
              </p>
              <p className="text-sm break-words">
                Original guest email: {preview.booking.guestEmail}
              </p>
              <p className="text-sm font-medium">
                {cancellationRefundOutcome(preview)}
              </p>
              <p className="text-xs text-muted-foreground">
                {preview.policy.source === "owner_website"
                  ? "Current website 14/7 policy — owner-applied for this cancellation, not proof of the original agreement."
                  : preview.policy.source === "manual"
                    ? "Different documented terms — owner-reviewed."
                    : "Saved booking-time policy; acceptance is not inferred."}{" "}
                Request received {preview.policy.daysBeforeArrival} days before
                arrival. Full policy and evidence are below.
              </p>
              {(preview.collections.requiresFollowUp ||
                preview.deposit.requiresFollowUp) && (
                <div className="text-sm text-amber-900 space-y-1">
                  {preview.collections.requiresFollowUp && (
                    <p>
                      Follow-up required: resolve outstanding or unverified
                      collection schedules in the original payment system.
                    </p>
                  )}
                  {preview.deposit.requiresFollowUp && (
                    <p>
                      Deposit follow-up required: {preview.deposit.status}. It
                      is not automatically settled by canceling the stay.
                    </p>
                  )}
                </div>
              )}
              {preview.blockers.length > 0 && (
                <p role="alert" className="text-sm text-red-700">
                  Approval is blocked: {preview.blockers.join(" ")}
                </p>
              )}
              {!preview.email.configured && (
                <p role="alert" className="text-sm text-amber-800">
                  Verify the Google email connection, then refresh the policy
                  &amp; refund preview before confirming.
                </p>
              )}
              {expired && (
                <p role="alert" className="text-sm text-amber-800">
                  This preview has expired. Refresh it and review the current
                  evidence before approval.
                </p>
              )}
              <label className="flex gap-3 text-sm leading-relaxed">
                <input
                  id={`cancellation-contact-${requestId}`}
                  type="checkbox"
                  className="mt-1 accent-primary shrink-0"
                  checked={contactVerified}
                  disabled={busy}
                  onChange={event => setContactVerified(event.target.checked)}
                />
                <span>
                  I verified this request with the guest using the original
                  reservation contact, not just the submitted email or phone,
                  and matched this exact booking.
                </span>
              </label>
              {requiresPartialCompletion(preview) && (
                <label className="flex gap-3 text-sm leading-relaxed text-amber-900">
                  <input
                    id={`cancellation-partial-${requestId}`}
                    type="checkbox"
                    className="mt-1 accent-primary shrink-0"
                    checked={partialApproved}
                    disabled={busy}
                    onChange={event => setPartialApproved(event.target.checked)}
                  />
                  <span>
                    I explicitly approve partial completion: cancel the
                    reservation and send accurate guest + owner notifications
                    while the listed finance, collection, or deposit work
                    remains open. This must not be reported as fully completed.
                  </span>
                </label>
              )}
              <div>
                <Label htmlFor={`cancellation-notes-${requestId}`}>
                  Approval & follow-up notes (optional)
                </Label>
                <Textarea
                  id={`cancellation-notes-${requestId}`}
                  rows={3}
                  maxLength={4000}
                  className="mt-2"
                  value={notes}
                  disabled={busy}
                  onChange={event => setNotes(event.target.value)}
                  placeholder="Optional context or follow-up responsibility. Routine approval details are recorded automatically. No card data or door codes."
                />
              </div>
              <Button
                type="button"
                variant="destructive"
                className="w-full sm:w-auto whitespace-normal"
                disabled={!ready}
                onClick={() => setConfirmOpen(true)}
              >
                Continue to final confirmation
              </Button>
              <p className="text-xs text-muted-foreground">
                {!contactVerified
                  ? "Check the original-contact verification box above to continue."
                  : requiresPartialCompletion(preview) && !partialApproved
                    ? "Acknowledge the listed follow-up work above to continue."
                    : ready
                      ? "The next window contains Confirm cancellation now. Nothing has been canceled yet."
                      : "Resolve the listed blockers or refresh the preview before continuing."}
              </p>
            </div>
          )}
          <div className="space-y-2">
            <Label htmlFor={`cancellation-booking-${requestId}`}>
              Match the original reservation
            </Label>
            {candidates.isLoading && (
              <p className="text-sm" role="status">
                Finding website booking matches…
              </p>
            )}
            {candidates.isError && (
              <p className="text-sm text-red-700" role="alert">
                {candidates.error.message}
              </p>
            )}
            <select
              id={`cancellation-booking-${requestId}`}
              className="block w-full min-w-0 rounded-md border border-border bg-background text-foreground px-3 py-2 text-sm"
              value={bookingId ?? ""}
              disabled={
                locked || previewMutation.isPending || candidates.isLoading
              }
              onChange={event => changeBooking(event.target.value)}
            >
              <option value="">
                Choose the exact booking when multiple matches remain
              </option>
              {candidates.data?.bookings.map(booking => (
                <option key={booking.id} value={booking.id}>
                  #{booking.id} · {booking.propertyId} · {booking.guestName} ·{" "}
                  {stayDate(booking.checkIn)} – {stayDate(booking.checkOut)} ·{" "}
                  {booking.guestEmail} · {booking.status}
                </option>
              ))}
            </select>
            {candidates.data && candidates.data.bookings.length === 0 && (
              <p className="text-sm text-amber-800">
                No eligible website booking matches. Do not guess or apply a
                cancellation to another stay; use administrative review and
                verify the original booking system.
              </p>
            )}
            {!operation && !attemptUncertain && (
              <div className="rounded-lg border border-border p-3 space-y-3 text-sm">
                <p className="text-xs text-muted-foreground">
                  A read-only preview loads for a single active match, a server
                  reference match, or your selected booking. Nothing is
                  cancelled, refunded, or sent until you verify the original
                  contact and confirm approval. Saved booking terms take
                  precedence; missing policy evidence uses the current website
                  14/7 terms applied by the owner at approval, not a claim of
                  historical guest acceptance.
                </p>
                <div>
                  <Label htmlFor={`cancellation-refund-${requestId}`}>
                    Refund override (optional, USD)
                  </Label>
                  <input
                    id={`cancellation-refund-${requestId}`}
                    type="text"
                    inputMode="decimal"
                    className="block w-full rounded-md border border-border bg-background px-3 py-2 mt-2"
                    disabled={locked || previewMutation.isPending}
                    value={manualDollars}
                    placeholder="Leave blank to use calculated amount"
                    onChange={event => {
                      invalidatePreview();
                      setManualDollars(event.target.value);
                    }}
                  />
                  <p className="text-xs text-muted-foreground mt-2">
                    Enter 0 for no refund. A dollar-only override does not
                    require custom policy text, evidence, or handwritten notes.
                    Refresh the preview to review any change.
                  </p>
                </div>
                {overrideEntered && manualCents === null && (
                  <p role="alert" className="text-xs text-amber-800">
                    Use a non-negative dollar amount with no more than two
                    decimal places (maximum $1,000,000.00).
                  </p>
                )}
                <Button
                  variant="ghost"
                  disabled={!bookingId || locked || previewMutation.isPending}
                  onClick={() => {
                    invalidatePreview();
                    setManualDollars("");
                    setManualPolicy("");
                    setManualEvidence("");
                    loadPreview(bookingId, true);
                  }}
                >
                  Use calculated amount
                </Button>
                <p className="text-xs text-muted-foreground">
                  Reset uses the saved policy or owner-applied website policy
                  and clears any different documented terms below.
                </p>
              </div>
            )}
            {!operation && !attemptUncertain && (
              <details className="rounded-lg border border-border p-3">
                <summary className="cursor-pointer text-sm font-medium">
                  Advanced: use different documented terms
                </summary>
                <div className="mt-3 space-y-3 text-sm">
                  <p className="text-xs text-muted-foreground">
                    Only use this for a genuinely different documented
                    historical agreement. Enter its policy text, evidence, and
                    exact refund using the dollar field above. This does not
                    replace a stored snapshot or authorize an automatic Stripe
                    refund. These fields are not required for the standard
                    policy or a dollar-only override.
                  </p>
                  <div>
                    <Label htmlFor={`cancellation-policy-${requestId}`}>
                      Original booked policy text (at least 20 characters)
                    </Label>
                    <Textarea
                      id={`cancellation-policy-${requestId}`}
                      rows={3}
                      minLength={20}
                      maxLength={4000}
                      disabled={locked || previewMutation.isPending}
                      value={manualPolicy}
                      onChange={event => {
                        invalidatePreview();
                        setManualPolicy(event.target.value);
                      }}
                      className="mt-2"
                    />
                  </div>
                  <div>
                    <Label htmlFor={`cancellation-evidence-${requestId}`}>
                      Policy evidence & refund reason (at least 10 characters)
                    </Label>
                    <Textarea
                      id={`cancellation-evidence-${requestId}`}
                      rows={3}
                      minLength={10}
                      maxLength={2000}
                      disabled={locked || previewMutation.isPending}
                      value={manualEvidence}
                      onChange={event => {
                        invalidatePreview();
                        setManualEvidence(event.target.value);
                      }}
                      className="mt-2"
                      placeholder="Identify the original agreement and explain the exact refund / no-refund decision. No card data."
                    />
                  </div>
                  {manualEntered && !manualValid && (
                    <p role="alert" className="text-xs text-amber-800">
                      For different documented terms, provide policy text (at
                      least 20 characters), evidence (at least 10 characters),
                      and an exact refund amount above. Clear these advanced
                      fields to use the standard policy.
                    </p>
                  )}
                </div>
              </details>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                disabled={
                  !bookingId ||
                  locked ||
                  previewMutation.isPending ||
                  !manualValid
                }
                onClick={() => loadPreview()}
              >
                {previewMutation.isPending
                  ? "Preparing preview…"
                  : preview
                    ? "Refresh policy & refund preview"
                    : "Preview policy & refund"}
              </Button>
              <Button
                variant="ghost"
                disabled={
                  locked || candidates.isFetching || previewMutation.isPending
                }
                onClick={() => {
                  autoSelectionAttempted.current = false;
                  changeBooking("");
                  void candidates.refetch();
                }}
              >
                Refresh matches
              </Button>
            </div>
          </div>
          {previewMutation.isError && (
            <p role="alert" className="text-sm text-red-700">
              {previewMutation.error.message}
            </p>
          )}
          {preview && <CancellationPreviewDetails preview={preview} />}
          {operation && <CancellationCompletionSteps result={operation} />}
          {operation?.refund === "follow_up" &&
            operation.reservation === "verified" &&
            operation.refundCents !== null &&
            operation.refundCents > 0 && (
              <ExternalRefundRecord
                requestId={requestId}
                refundCents={operation.refundCents}
                disabled={busy}
                onRecorded={saveResult}
                onPending={setRecordingRefund}
              />
            )}
          {operation &&
            [operation.guestEmail, operation.ownerEmail].some(
              status => status === "uncertain" || status === "sending"
            ) && (
              <EmailOutcomeRecord
                result={operation}
                disabled={busy}
                onRecorded={saveResult}
                onPending={setRecordingEmail}
              />
            )}
          {operation && (
            <Button variant="ghost" disabled={busy} onClick={onSaved}>
              Refresh request list
            </Button>
          )}
          {attemptUncertain && (
            <p role="alert" className="text-sm text-amber-800">
              Approval did not return a confirmed outcome. An operation may
              already exist. Do not approve again; safely check / resume the
              existing operation.
            </p>
          )}
          {approve.isError && (
            <p role="alert" className="text-sm text-red-700">
              {approve.error.message}
            </p>
          )}
          {resume.isError && (
            <p role="alert" className="text-sm text-red-700">
              {resume.error.message} No new approval or blind email resend was
              attempted. Resolve the issue before retrying.
            </p>
          )}
          {(operation || attemptUncertain) &&
            operation?.state !== "completed" && (
              <Button
                variant="outline"
                disabled={busy}
                onClick={resumeCancellation}
              >
                {resume.isPending
                  ? "Checking existing operation…"
                  : "Check / resume existing operation safely"}
              </Button>
            )}
        </div>
      )}
      <Dialog
        open={confirmOpen}
        onOpenChange={open => {
          if (!busy) setConfirmOpen(open);
        }}
      >
        <DialogContent
          className="flex max-h-[90dvh] flex-col overflow-hidden"
          showCloseButton={!busy}
        >
          <DialogHeader className="shrink-0">
            <DialogTitle>Confirm actual cancellation</DialogTitle>
            <DialogDescription>
              This authorizes real reservation and eligible payment actions,
              plus guest and owner notification submissions.
            </DialogDescription>
          </DialogHeader>
          {preview && (
            <div className="min-h-0 overflow-y-auto text-sm space-y-3 break-words">
              <p className="font-semibold">
                Website booking #{preview.booking.id} ·{" "}
                {preview.booking.propertyId}
              </p>
              <p>
                {preview.booking.guestName} ·{" "}
                {stayDate(preview.booking.checkIn)} –{" "}
                {stayDate(preview.booking.checkOut)}
              </p>
              <p>
                Hostaway reservation: {preview.booking.hostawayReservationId}
              </p>
              <p className="font-medium">
                {cancellationRefundOutcome(preview)}
              </p>
              <p>
                Paid: {money(preview.finance.paidCents)} · Nightly basis:{" "}
                {money(preview.finance.nightlyCents)}
              </p>
              <p className="font-medium">
                {preview.policy.source === "owner_website"
                  ? "Missing booking-time evidence: current website 14/7 policy will be owner-applied at approval, not treated as the guest’s original agreement."
                  : preview.policy.source === "manual"
                    ? "Different documented terms reviewed by owner."
                    : "Saved booking-time policy and evidence shown above; guest acceptance is not inferred."}
              </p>
              {previewOverrideCents !== undefined && (
                <p>
                  Owner dollar override: {money(previewOverrideCents)}{" "}
                  (calculated policy amount:{" "}
                  {money(preview.finance.suggestedRefundCents ?? null)}).
                </p>
              )}
              <p>
                Guest notification: {preview.booking.guestEmail}
                <br />
                Owner notification: {preview.email.owner}
                <br />
                From: {preview.email.from}
              </p>
              {previewManualFinance && (
                <div className="space-y-2">
                  <p className="font-medium">
                    Owner-reviewed original terms & evidence
                  </p>
                  <p className="whitespace-pre-wrap">
                    {previewManualFinance.policyText}
                  </p>
                  <p className="whitespace-pre-wrap text-xs">
                    {previewManualFinance.evidence}
                  </p>
                </div>
              )}
              {requiresPartialCompletion(preview) && (
                <div className="rounded-md bg-amber-50 text-amber-950 p-3 space-y-1">
                  <p className="font-medium">
                    Partial completion explicitly approved; follow-up remains
                    open.
                  </p>
                  {preview.finance.refundCents === null ? (
                    <p>
                      Finance: manual review; refund amount is not confirmed.
                    </p>
                  ) : (
                    !preview.finance.automatic &&
                    preview.finance.refundCents > 0 && (
                      <p>
                        Finance: complete the approved{" "}
                        {money(preview.finance.refundCents)} refund in the
                        original payment system.
                      </p>
                    )
                  )}
                  {preview.collections.requiresFollowUp && (
                    <p>Future collection: requires follow-up.</p>
                  )}
                  {preview.deposit.requiresFollowUp && (
                    <p>
                      Deposit: {preview.deposit.status} — requires follow-up.
                    </p>
                  )}
                </div>
              )}
              <p className="text-xs text-muted-foreground">
                Email acceptance is not delivery. Blockers cannot be overridden.
                A retry resumes the same operation rather than creating another
                refund or blindly resending uncertain email.
              </p>
            </div>
          )}
          <DialogFooter className="shrink-0 border-t border-border bg-background py-3">
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => setConfirmOpen(false)}
            >
              Go back
            </Button>
            <Button
              variant="destructive"
              className="whitespace-normal"
              disabled={!ready}
              onClick={approveCancellation}
            >
              {approve.isPending
                ? "Processing cancellation…"
                : "Confirm cancellation now"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

function ReviewCard({
  request,
  onSaved,
}: {
  request: CancellationRequest;
  onSaved: () => void;
}) {
  const [notes, setNotes] = useState(request.reviewNotes ?? "");
  const [status, setStatus] = useState<ReviewStatus>("reviewed");
  const [acknowledged, setAcknowledged] = useState(false);
  const review = trpc.cancellations.review.useMutation({ onSuccess: onSaved });
  return (
    <article className="rounded-xl border border-border bg-background p-4 sm:p-5 space-y-4 min-w-0">
      <div className="flex flex-wrap justify-between gap-2">
        <h2 className="font-semibold break-words">
          Request #{request.id} · {request.reservationReference}
        </h2>
        <span className="text-xs rounded-full bg-muted px-3 py-1">
          Request record: {request.status}
        </span>
      </div>
      <p className="text-xs text-muted-foreground">
        Received {centralTime(request.requestedAt)} Central Time
      </p>
      <CancellationAction
        requestId={request.id}
        requestStatus={request.status}
        onSaved={onSaved}
      />
      <div className="text-sm break-words">
        <p>Submitted email: {request.bookingEmail}</p>
        {request.phone && <p>Submitted phone: {request.phone}</p>}
        <p className="text-xs text-amber-800 mt-2">
          Unverified input. Do not use these contact details as proof or as the
          sole contact for approval.
        </p>
      </div>
      <p className="text-sm whitespace-pre-wrap break-words">
        {request.reason}
      </p>
      {request.reviewedAt && (
        <p className="text-xs text-muted-foreground">
          Last review: {centralTime(request.reviewedAt)} Central Time
        </p>
      )}
      <details className="border-t border-border pt-4">
        <summary className="cursor-pointer text-sm font-medium">
          Optional administrative review — record only
        </summary>
        <div className="space-y-4 mt-4">
          <p className="text-xs text-muted-foreground">
            For declining, documenting manual / OTA handling, or recording
            follow-up. These statuses never prove a cancellation is complete.
          </p>
          <div>
            <Label htmlFor={`request-status-${request.id}`}>
              Administrative request status
            </Label>
            <select
              id={`request-status-${request.id}`}
              className="block w-full sm:w-auto mt-2 rounded-md border border-border bg-background text-foreground px-3 py-2 text-sm"
              value={status}
              onChange={event => setStatus(event.target.value as ReviewStatus)}
            >
              <option value="reviewed">Reviewed — needs follow-up</option>
              <option value="declined">Declined — request closed</option>
              <option value="resolved">
                Resolved — request record closed only
              </option>
            </select>
          </div>
          <div>
            <Label htmlFor={`request-notes-${request.id}`}>
              Internal review notes (required)
            </Label>
            <Textarea
              id={`request-notes-${request.id}`}
              value={notes}
              onChange={event => setNotes(event.target.value)}
              rows={3}
              maxLength={4000}
              className="mt-2"
              placeholder="Record verification, booked-policy evidence, and any separately completed provider actions. No card data or door codes."
            />
          </div>
          <label className="flex gap-3 text-xs leading-relaxed">
            <input
              type="checkbox"
              checked={acknowledged}
              onChange={event => setAcknowledged(event.target.checked)}
              className="mt-1 accent-primary shrink-0"
            />
            <span>
              I understand this only updates the request record. It does not
              cancel the booking, notify the guest, refund a payment, release a
              deposit, or stop scheduled collection.
            </span>
          </label>
          {review.isError && (
            <p role="alert" className="text-sm text-red-700">
              {review.error.message}
            </p>
          )}
          {review.isSuccess && (
            <p role="status" className="text-sm text-green-700">
              Administrative record saved only. This action did not change the
              reservation or payments.
            </p>
          )}
          <Button
            className="whitespace-normal"
            disabled={!acknowledged || !notes.trim() || review.isPending}
            onClick={() =>
              review.mutate({
                id: request.id,
                status,
                notes,
                administrativeOnlyAcknowledged: true,
              })
            }
          >
            {review.isPending ? "Saving…" : "Save review record only"}
          </Button>
        </div>
      </details>
    </article>
  );
}

export default function AdminCancellationRequests() {
  const [filter, setFilter] = useState<Filter>("pending");
  const [beforeId, setBeforeId] = useState<number | undefined>();
  const requests = trpc.cancellations.list.useQuery(
    { status: filter, beforeId },
    { retry: false }
  );
  return (
    <AdminLayout>
      <div className="p-4 sm:p-8 max-w-6xl">
        <Link href="/admin" className="text-sm text-primary hover:underline">
          ← Dashboard
        </Link>
        <h1 className="text-2xl font-semibold mt-5">Cancellation requests</h1>
        <p className="text-muted-foreground text-sm mt-2">
          Review the original booking and policy before approving a direct
          website cancellation. Track reservation, payment, collection, deposit,
          and email outcomes separately.
        </p>
        <GoogleCancellationEmailSetup />
        <section className="my-6 rounded-xl border border-amber-200 bg-amber-50 p-4 sm:p-5 text-amber-950 text-sm leading-relaxed">
          <h2 className="font-semibold mb-2">
            Verify first. Preview before approval.
          </h2>
          <p>
            Requests are unverified. Use the original reservation contact to
            verify the guest, then select the exact website booking. The preview
            uses the original booked terms and request date, not a new policy or
            today’s date. Missing policy evidence or other blockers prevent
            approval.
          </p>
          <p className="mt-3">
            OTA guests must cancel through the original booking platform. Manual
            finance, collection, or deposit work needs explicit
            partial-completion consent and stays open until verified. “Resolved”
            only closes the request record; only a completed cancellation
            operation is fully complete. Use All requests to find previously
            handled requests.
          </p>
          <Link href="/admin/bookings" className="inline-block mt-3 underline">
            Review website booking records
          </Link>
        </section>
        <div className="flex flex-wrap items-center gap-3 mb-6">
          <Label htmlFor="request-filter">Show requests</Label>
          <select
            id="request-filter"
            value={filter}
            onChange={event => {
              setFilter(event.target.value as Filter);
              setBeforeId(undefined);
            }}
            className="rounded-md border border-border bg-background text-foreground px-3 py-2 text-sm"
          >
            {(
              ["pending", "reviewed", "declined", "resolved", "all"] as Filter[]
            ).map(value => (
              <option key={value} value={value}>
                {value[0].toUpperCase() + value.slice(1)}
              </option>
            ))}
          </select>
          <Button
            variant="outline"
            onClick={() => requests.refetch()}
            disabled={requests.isFetching}
          >
            Refresh requests
          </Button>
          {beforeId && (
            <Button variant="outline" onClick={() => setBeforeId(undefined)}>
              Newest
            </Button>
          )}
        </div>
        {requests.isLoading && <p>Loading requests…</p>}
        {requests.isError && (
          <p role="alert" className="text-red-700 text-sm">
            Unable to load requests. Verify your admin access and that the
            cancellation migrations have been applied.
          </p>
        )}
        {requests.data && !requests.data.requests.length && (
          <div className="p-10 border border-dashed border-border rounded-xl text-center text-muted-foreground">
            No requests in this view.
          </div>
        )}
        <div className="space-y-5">
          {requests.data?.requests.map(request => (
            <ReviewCard
              key={request.id}
              request={request}
              onSaved={() => {
                void requests.refetch();
              }}
            />
          ))}
        </div>
        {requests.data?.nextCursor && (
          <Button
            className="mt-6"
            variant="outline"
            onClick={() => setBeforeId(requests.data!.nextCursor!)}
          >
            Older requests
          </Button>
        )}
      </div>
    </AdminLayout>
  );
}
