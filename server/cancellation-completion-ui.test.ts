import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  CancellationCompletionResult,
  CancellationPreview,
} from "../shared/cancellationCompletion";

const mocks = vi.hoisted(() => ({
  state: new Map<number, any>(),
  refs: new Map<number, any>(),
  index: 0,
  refIndex: 0,
  tree: null as any,
  candidates: {
    data: { bookings: [] as any[] },
    isLoading: false,
    isError: false,
    isFetching: false,
    error: { message: "No access" },
    refetch: vi.fn(),
  },
  query: vi.fn(),
  preview: {
    mutate: vi.fn(),
    reset: vi.fn(),
    isPending: false,
    isError: false,
    error: { message: "Preview failed" },
  },
  approve: {
    mutate: vi.fn(),
    isPending: false,
    isError: false,
    error: { message: "Approval interrupted" },
  },
  resume: {
    mutate: vi.fn(),
    isPending: false,
    isError: false,
    error: { message: "Resume failed" },
  },
  external: {
    mutate: vi.fn(),
    isPending: false,
    isError: false,
    error: { message: "Recording failed" },
  },
  email: {
    mutate: vi.fn(),
    isPending: false,
    isError: false,
    error: { message: "Reconciliation failed" },
  },
}));
vi.mock("react", async original => {
  const actual = await original<typeof import("react")>();
  return {
    ...actual,
    useState: (initial: any) => {
      const index = mocks.index++;
      const [value] = actual.useState(
        mocks.state.has(index) ? mocks.state.get(index) : initial
      );
      return [
        value,
        (next: any) =>
          mocks.state.set(
            index,
            typeof next === "function" ? next(value) : next
          ),
      ];
    },
    useRef: (initial: any) => {
      const index = mocks.refIndex++;
      if (!mocks.refs.has(index)) mocks.refs.set(index, { current: initial });
      return mocks.refs.get(index);
    },
  };
});
vi.mock("@/lib/trpc", () => ({
  trpc: {
    cancellations: {
      candidates: {
        useQuery: (...args: any[]) => {
          mocks.query(...args);
          return mocks.candidates;
        },
      },
      preview: { useMutation: () => mocks.preview },
      approve: { useMutation: () => mocks.approve },
      resume: { useMutation: () => mocks.resume },
      recordExternalRefund: { useMutation: () => mocks.external },
      reconcileEmail: { useMutation: () => mocks.email },
    },
  },
}));
vi.mock("../client/src/pages/admin/AdminLayout", () => ({
  default: ({ children }: any) => children,
}));
vi.mock("@/components/ui/dialog", () => ({
  useDialogComposition: () => ({
    isComposing: () => false,
    setComposing: () => {},
    justEndedComposing: () => false,
    markCompositionEnd: () => {},
  }),
  Dialog: ({ open, children }: any) => (open ? children : null),
  DialogContent: ({ children }: any) =>
    React.createElement("div", { role: "dialog" }, children),
  DialogDescription: ({ children }: any) =>
    React.createElement("p", {}, children),
  DialogFooter: ({ children }: any) => React.createElement("div", {}, children),
  DialogHeader: ({ children }: any) => React.createElement("div", {}, children),
  DialogTitle: ({ children }: any) => React.createElement("h2", {}, children),
}));
import {
  CancellationAction,
  CancellationCompletionSteps,
  CancellationPreviewDetails,
  ExternalRefundRecord,
  EmailOutcomeRecord,
  canApproveCancellation,
  cancellationRefundOutcome,
  parseRefundDollars,
  requiresPartialCompletion,
} from "../client/src/pages/admin/AdminCancellationRequests";

const preview = (): CancellationPreview => ({
  requestId: 7,
  booking: {
    id: 101,
    propertyId: "the-briar",
    guestName: "Original Guest",
    guestEmail: "original@example.com",
    checkIn: Date.UTC(2026, 11, 20),
    checkOut: Date.UTC(2026, 11, 24),
    hostawayReservationId: "HA-400",
  },
  policy: {
    text: "The original booked policy applies to nightly rent.",
    evidence: "Original booking snapshot 2026-10-01",
    daysBeforeArrival: 14,
    refundPercent: 100,
  },
  finance: {
    automatic: true,
    refundCents: 50000,
    paidCents: 70000,
    nightlyCents: 50000,
    explanation: "Nightly rent only; fees are not included in this basis.",
  },
  collections: {
    requiresFollowUp: false,
    details: ["No scheduled charges found"],
  },
  deposit: { status: "none", requiresFollowUp: false },
  email: {
    configured: true,
    from: "stays@example.com",
    owner: "owner@example.com",
  },
  blockers: [],
  token: "a".repeat(64),
  expiresAt: Date.now() + 300000,
  existing: null,
});
const result = (): CancellationCompletionResult => ({
  id: 91,
  requestId: 7,
  bookingId: 101,
  state: "follow_up",
  reservation: "verified",
  refund: "follow_up",
  refundCents: 50000,
  refundId: null,
  collections: "verified",
  deposit: "not_required",
  guestEmail: "accepted",
  ownerEmail: "uncertain",
  error: null,
});
const onSaved = vi.fn();
function render(
  component: () => any = () => CancellationAction({ requestId: 7, onSaved })
) {
  mocks.index = 0;
  mocks.refIndex = 0;
  function Wrapper() {
    mocks.tree = component();
    return mocks.tree;
  }
  return renderToStaticMarkup(React.createElement(Wrapper));
}
function elements(...args: any[]): any[] {
  const node = args.length ? args[0] : mocks.tree;
  if (Array.isArray(node)) return node.flatMap(child => elements(child));
  if (!React.isValidElement(node)) return [];
  return [node, ...elements((node.props as any).children)];
}
const byId = (id: string) => elements().find(node => node.props.id === id);
const byText = (text: string) =>
  elements().find(node => node.props.children === text);
const change = (id: string, value: string) =>
  byId(id).props.onChange({ target: { value } });
const check = (id: string, checked = true) =>
  byId(id).props.onChange({ target: { checked } });
function selectBooking() {
  render();
  byText("Find exact booking & preview cancellation").props.onClick();
  render();
  change("cancellation-booking-7", "101");
  render();
}
function loadPreview(next = preview()) {
  selectBooking();
  byText("Preview policy & refund").props.onClick();
  mocks.preview.mutate.mock.calls.at(-1)![1].onSuccess(next);
  return render();
}
function verifyAndNote() {
  check("cancellation-contact-7");
  change("cancellation-notes-7", "Verified with the original booking contact.");
  render();
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  mocks.state.clear();
  mocks.refs.clear();
  mocks.index = 0;
  mocks.refIndex = 0;
  mocks.candidates.data = {
    bookings: [
      {
        id: 101,
        propertyId: "the-briar",
        guestName: "Original Guest",
        guestEmail: "original@example.com",
        checkIn: Date.UTC(2026, 11, 20),
        checkOut: Date.UTC(2026, 11, 24),
        status: "confirmed",
      },
    ],
  };
  mocks.candidates.isLoading = false;
  mocks.candidates.isError = false;
  for (const mutation of [
    mocks.preview,
    mocks.approve,
    mocks.resume,
    mocks.external,
    mocks.email,
  ]) {
    mutation.isPending = false;
    mutation.isError = false;
  }
  vi.clearAllMocks();
});

describe("cancellation approval safety and truthful status", () => {
  it("requires complete matching, current preview, verified contact, notes, configured original recipients and no blockers", () => {
    const valid = preview();
    const ready = (
      next = valid,
      bookingId = 101,
      requestId = 7,
      contact = true,
      partial = false,
      notes = "Verified"
    ) =>
      canApproveCancellation(
        next,
        bookingId,
        requestId,
        contact,
        partial,
        notes
      );
    expect(ready()).toBe(true);
    expect(ready(valid, 202)).toBe(false);
    expect(ready(valid, 101, 9)).toBe(false);
    expect(ready(valid, 101, 7, false)).toBe(false);
    expect(ready(valid, 101, 7, true, false, "  ")).toBe(false);
    expect(ready({ ...valid, blockers: ["Missing policy evidence"] })).toBe(
      false
    );
    expect(ready({ ...valid, expiresAt: Date.now() - 1 })).toBe(false);
    expect(ready({ ...valid, token: "" })).toBe(false);
    expect(ready({ ...valid, existing: result() })).toBe(false);
    for (const email of [
      { ...valid.email, configured: false },
      { ...valid.email, owner: null },
      { ...valid.email, from: null },
    ])
      expect(ready({ ...valid, email })).toBe(false);
    expect(
      ready({ ...valid, booking: { ...valid.booking, guestEmail: "" } })
    ).toBe(false);
  });
  it("never treats unknown manual finance as zero, but supports explicit reviewed zero with no automatic authority", () => {
    const base = preview();
    const unknown = {
      ...base,
      finance: { ...base.finance, automatic: false, refundCents: null },
    };
    expect(cancellationRefundOutcome(unknown)).toContain(
      "not a $0 refund decision"
    );
    expect(requiresPartialCompletion(unknown)).toBe(true);
    const zero = {
      ...unknown,
      finance: { ...unknown.finance, refundCents: 0 },
    };
    expect(cancellationRefundOutcome(zero)).toContain(
      "Owner-reviewed no-refund"
    );
    expect(cancellationRefundOutcome(zero)).toContain("No automatic refund");
    expect(requiresPartialCompletion(zero)).toBe(false);
    const manualPaid = {
      ...zero,
      finance: { ...zero.finance, refundCents: 50000 },
    };
    expect(requiresPartialCompletion(manualPaid)).toBe(true);
    expect(cancellationRefundOutcome(manualPaid)).toContain(
      "Manual finance follow-up"
    );
    for (const next of [
      unknown,
      manualPaid,
      { ...base, collections: { requiresFollowUp: true, details: [] } },
      { ...base, deposit: { status: "held", requiresFollowUp: true } },
    ]) {
      expect(
        canApproveCancellation(next, 101, 7, true, false, "Verified")
      ).toBe(false);
      expect(canApproveCancellation(next, 101, 7, true, true, "Verified")).toBe(
        true
      );
    }
  });
  it("parses exact non-negative dollar amounts and rejects ambiguous/overprecision amounts", () => {
    for (const [value, cents] of [
      ["0", 0],
      ["0.00", 0],
      ["123.45", 12345],
      ["5.5", 550],
      ["1000000.00", 100000000],
    ] as const)
      expect(parseRefundDollars(value)).toBe(cents);
    for (const value of [
      "",
      "-1",
      "1.005",
      "1e3",
      "$20",
      "1,000.00",
      "1000000.01",
      "Infinity",
      "01",
    ])
      expect(parseRefundDollars(value)).toBeNull();
  });
  it("renders request-date policy evidence, nightly basis, actual paid and original email recipients", () => {
    const html = render(() =>
      CancellationPreviewDetails({ preview: preview() })
    );
    for (const text of [
      "original booked policy",
      "Original booking snapshot",
      "14 calendar days",
      "not today",
      "100%",
      "$700.00",
      "$500.00",
      "original@example.com",
      "owner@example.com",
      "stays@example.com",
      "not substituted",
      "delivery",
    ])
      expect(html).toContain(text);
    const blocked = render(() =>
      CancellationPreviewDetails({
        preview: { ...preview(), blockers: ["OTA cannot be cancelled here"] },
      })
    );
    expect(blocked).toContain("Approval blocked");
    expect(blocked).toContain("does not override blockers");
  });
  it("only calls the workflow completed for completed state and separates all six step outcomes", () => {
    const html = render(() =>
      CancellationCompletionSteps({ result: result() })
    );
    expect(html).toContain("not completed");
    expect(html).not.toContain("Cancellation workflow completed");
    for (const step of [
      "Reservation cancellation",
      "Refund",
      "Future collections",
      "Security deposit",
      "Guest email",
      "Owner email",
    ])
      expect(html).toContain(step);
    expect(html).toContain(
      "Accepted by email provider — delivery not confirmed"
    );
    expect(html).toContain("do not resend");
    expect(html).toContain("must not blindly resend");
    expect(
      render(() =>
        CancellationCompletionSteps({
          result: { ...result(), state: "completed" },
        })
      )
    ).toContain("Cancellation workflow completed");
  });
  it("does not load candidate records until expanded or auto-select a match", () => {
    const html = render();
    expect(html).toContain("Find exact booking");
    expect(mocks.query).toHaveBeenLastCalledWith(
      { requestId: 7 },
      { enabled: false, retry: false }
    );
    byText("Find exact booking & preview cancellation").props.onClick();
    const expanded = render();
    expect(mocks.query).toHaveBeenLastCalledWith(
      { requestId: 7 },
      { enabled: true, retry: false }
    );
    expect(byId("cancellation-booking-7").props.value).toBe("");
    expect(byText("Preview policy & refund").props.disabled).toBe(true);
    expect(expanded).toContain("Dec 20, 2026");
    expect(expanded).toContain("original@example.com");
  });
  it("requires a final modal and submits exact original identifiers only after contact and notes", () => {
    loadPreview();
    expect(mocks.preview.mutate).toHaveBeenCalledWith(
      { requestId: 7, bookingId: 101 },
      expect.any(Object)
    );
    expect(
      byText("Review final cancellation confirmation").props.disabled
    ).toBe(true);
    byText("Approve cancellation & notify").props.onClick();
    expect(mocks.approve.mutate).not.toHaveBeenCalled();
    verifyAndNote();
    expect(
      byText("Review final cancellation confirmation").props.disabled
    ).toBe(false);
    byText("Review final cancellation confirmation").props.onClick();
    const html = render();
    expect(html).toContain('role="dialog"');
    expect(html).toContain("HA-400");
    expect(html).toContain("Guest notification: original@example.com");
    expect(html).toContain("Owner notification: owner@example.com");
    const approveButton = byText("Approve cancellation & notify");
    approveButton.props.onClick();
    approveButton.props.onClick();
    expect(mocks.approve.mutate).toHaveBeenCalledTimes(1);
    expect(mocks.approve.mutate).toHaveBeenCalledWith(
      expect.objectContaining({
        requestId: 7,
        bookingId: 101,
        token: "a".repeat(64),
        contactVerified: true,
        partialCompletionApproved: false,
        notes: "Verified with the original booking contact.",
      }),
      expect.any(Object)
    );
  });
  it("uses all manual review fields consistently in preview and approval and requires partial consent for positive manual refunds", () => {
    selectBooking();
    change(
      "cancellation-policy-7",
      "Original agreed manual cancellation policy."
    );
    render();
    expect(byText("Preview policy & refund").props.disabled).toBe(true);
    change("cancellation-refund-7", "250.50");
    change(
      "cancellation-evidence-7",
      "Original signed agreement reviewed by owner."
    );
    render();
    byText("Preview policy & refund").props.onClick();
    const manualFinance = {
      policyText: "Original agreed manual cancellation policy.",
      refundCents: 25050,
      evidence: "Original signed agreement reviewed by owner.",
    };
    expect(mocks.preview.mutate).toHaveBeenCalledWith(
      { requestId: 7, bookingId: 101, manualFinance },
      expect.any(Object)
    );
    const manual = preview();
    manual.finance = {
      ...manual.finance,
      automatic: false,
      refundCents: 25050,
    };
    manual.policy.text = manualFinance.policyText;
    manual.policy.evidence = manualFinance.evidence;
    mocks.preview.mutate.mock.calls.at(-1)![1].onSuccess(manual);
    render();
    verifyAndNote();
    expect(
      byText("Review final cancellation confirmation").props.disabled
    ).toBe(true);
    check("cancellation-partial-7");
    render();
    byText("Review final cancellation confirmation").props.onClick();
    const html = render();
    expect(html).toContain("$250.50");
    expect(html).toContain("Original signed agreement reviewed by owner.");
    expect(html).toContain("no automatic refund is authorized");
    byText("Approve cancellation & notify").props.onClick();
    expect(mocks.approve.mutate).toHaveBeenCalledWith(
      expect.objectContaining({
        manualFinance,
        partialCompletionApproved: true,
      }),
      expect.any(Object)
    );
  });
  it("invalidates preview and consent when original terms or matched reservation change", () => {
    loadPreview();
    verifyAndNote();
    change(
      "cancellation-policy-7",
      "Updated evidence from original agreement."
    );
    render();
    expect(byId("cancellation-contact-7")).toBeUndefined();
    expect(byText("Review final cancellation confirmation")).toBeUndefined();
    change("cancellation-booking-7", "202");
    render();
    expect(byId("cancellation-policy-7").props.value).toBe("");
  });
  it("ignores a stale preview response after selection changed", () => {
    selectBooking();
    byText("Preview policy & refund").props.onClick();
    const old = mocks.preview.mutate.mock.calls.at(-1)![1];
    change("cancellation-booking-7", "202");
    old.onSuccess(preview());
    render();
    expect(byId("cancellation-contact-7")).toBeUndefined();
  });
  it("locks new approvals after an interrupted outcome and only resumes the existing operation", () => {
    loadPreview();
    verifyAndNote();
    byText("Review final cancellation confirmation").props.onClick();
    render();
    byText("Approve cancellation & notify").props.onClick();
    mocks.approve.mutate.mock.calls.at(-1)![1].onError();
    const html = render();
    expect(html).toContain("Do not approve again");
    expect(byId("cancellation-booking-7").props.disabled).toBe(true);
    expect(byText("Review final cancellation confirmation")).toBeUndefined();
    byText("Check / resume existing operation safely").props.onClick();
    expect(mocks.resume.mutate).toHaveBeenCalledWith(
      { requestId: 7 },
      expect.any(Object)
    );
    mocks.resume.mutate.mock.calls.at(-1)![1].onSuccess(result());
    render();
    expect(onSaved).not.toHaveBeenCalled();
    byText("Refresh request list").props.onClick();
    expect(onSaved).toHaveBeenCalledOnce();
    expect(byText("Review final cancellation confirmation")).toBeUndefined();
  });
  it("shows existing operations without offering reapproval and resumes safely even with uncertain emails", () => {
    const next = preview();
    next.existing = result();
    const html = loadPreview(next);
    expect(html).toContain("Cancellation requires follow-up");
    expect(byText("Review final cancellation confirmation")).toBeUndefined();
    byText("Check / resume existing operation safely").props.onClick();
    expect(mocks.resume.mutate).toHaveBeenCalledWith(
      { requestId: 7 },
      expect.any(Object)
    );
  });
  it("never approves expired or blocked previews even after consent", () => {
    const next = preview();
    next.expiresAt = Date.now() - 1;
    loadPreview(next);
    verifyAndNote();
    expect(
      byText("Review final cancellation confirmation").props.disabled
    ).toBe(true);
    expect(mocks.approve.mutate).not.toHaveBeenCalled();
  });
  it("records only an already completed external refund with reference, evidence and explicit confirmation", () => {
    const onRecorded = vi.fn();
    const onPending = vi.fn();
    const component = () =>
      ExternalRefundRecord({
        requestId: 7,
        refundCents: 50000,
        disabled: false,
        onRecorded,
        onPending,
      });
    const html = render(component);
    expect(html).toContain("does not initiate or send a refund");
    expect(byText("Record completed external refund only").props.disabled).toBe(
      true
    );
    byText("Record completed external refund only").props.onClick();
    expect(mocks.external.mutate).not.toHaveBeenCalled();
    change("external-refund-reference-7", "external-ref-123");
    change(
      "external-refund-notes-7",
      "Payment system confirms exact refund completed."
    );
    check("external-refund-confirm-7");
    render(component);
    byText("Record completed external refund only").props.onClick();
    expect(mocks.external.mutate).toHaveBeenCalledWith(
      {
        requestId: 7,
        reference: "external-ref-123",
        notes: "Payment system confirms exact refund completed.",
        confirmed: true,
      },
      expect.any(Object)
    );
    expect(onPending).toHaveBeenCalledWith(true);
    expect(mocks.approve.mutate).not.toHaveBeenCalled();
  });
  it.each(["accepted", "not_sent"] as const)(
    "requires provider evidence and explicit check before recording email as %s",
    outcome => {
      const onRecorded = vi.fn();
      const onPending = vi.fn();
      const operation = {
        ...result(),
        guestEmail: "accepted" as const,
        ownerEmail: "uncertain" as const,
      };
      const component = () =>
        EmailOutcomeRecord({
          result: operation,
          disabled: false,
          onRecorded,
          onPending,
        });
      const html = render(component);
      expect(html).toContain("Booking #101");
      expect(html).toContain("not delivered");
      expect(html).toContain("still unknown");
      const recipientOptions = elements(byId("email-recipient-7"))
        .filter(node => node.type === "option")
        .map(node => node.props.value);
      expect(recipientOptions).toEqual(["", "owner"]);
      expect(byText("Record verified email outcome").props.disabled).toBe(true);
      byText("Record verified email outcome").props.onClick();
      expect(mocks.email.mutate).not.toHaveBeenCalled();
      change("email-recipient-7", "owner");
      change("email-outcome-7", outcome);
      change(
        "email-evidence-7",
        "Provider checked this exact owner cancellation message."
      );
      render(component);
      expect(byText("Record verified email outcome").props.disabled).toBe(true);
      check("email-checked-7");
      render(component);
      const button = byText("Record verified email outcome");
      button.props.onClick();
      button.props.onClick();
      expect(mocks.email.mutate).toHaveBeenCalledOnce();
      expect(mocks.email.mutate).toHaveBeenCalledWith(
        {
          requestId: 7,
          recipient: "owner",
          outcome,
          notes: "Provider checked this exact owner cancellation message.",
          providerChecked: true,
        },
        expect.any(Object)
      );
      expect(onPending).toHaveBeenCalledWith(true);
      expect(mocks.approve.mutate).not.toHaveBeenCalled();
      expect(mocks.resume.mutate).not.toHaveBeenCalled();
    }
  );
});
