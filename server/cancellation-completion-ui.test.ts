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
  effectIndex: 0,
  effects: new Map<number, { deps: any[]; cleanup?: () => void }>(),
  pendingEffects: [] as (() => void)[],
  dirty: false,
  tree: null as any,
  candidates: {
    data: { bookings: [] as any[], suggestedBookingId: null as number | null },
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
      if (!mocks.state.has(index)) mocks.state.set(index, value);
      return [
        value,
        (next: any) => {
          const current = mocks.state.get(index);
          const updated = typeof next === "function" ? next(current) : next;
          if (!Object.is(current, updated)) mocks.dirty = true;
          mocks.state.set(index, updated);
        },
      ];
    },
    useRef: (initial: any) => {
      const index = mocks.refIndex++;
      if (!mocks.refs.has(index)) mocks.refs.set(index, { current: initial });
      return mocks.refs.get(index);
    },
    useEffect: (effect: () => void | (() => void), deps: any[]) => {
      const index = mocks.effectIndex++;
      const previous = mocks.effects.get(index);
      if (
        previous &&
        deps.length === previous.deps.length &&
        deps.every((value, index) => Object.is(value, previous.deps[index]))
      )
        return;
      mocks.pendingEffects.push(() => {
        previous?.cleanup?.();
        const cleanup = effect();
        mocks.effects.set(index, { deps, cleanup: cleanup || undefined });
      });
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
  DialogContent: ({ children, className }: any) =>
    React.createElement("div", { role: "dialog", className }, children),
  DialogDescription: ({ children }: any) =>
    React.createElement("p", {}, children),
  DialogFooter: ({ children, className }: any) =>
    React.createElement("div", { className }, children),
  DialogHeader: ({ children, className }: any) =>
    React.createElement("div", { className }, children),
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
    source: "booking_snapshot",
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
    suggestedRefundCents: 50000,
    calculationSource: "verified_receipt",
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
  function Wrapper() {
    mocks.tree = component();
    return mocks.tree;
  }
  // SSR normally skips effects. Run just these mocked effects, flushing state
  // updates until stable, so automatic read-only preview behavior is exercised.
  for (let pass = 0; pass < 10; pass++) {
    mocks.index = 0;
    mocks.refIndex = 0;
    mocks.effectIndex = 0;
    mocks.dirty = false;
    const html = renderToStaticMarkup(React.createElement(Wrapper));
    const pending = mocks.pendingEffects.splice(0);
    pending.forEach(effect => effect());
    if (!mocks.dirty) return html;
  }
  throw new Error("Cancellation UI effects did not settle");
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
  byText("Cancel this reservation").props.onClick();
  render();
  if (byId("cancellation-booking-7").props.value !== 101) {
    change("cancellation-booking-7", "101");
    render();
  }
}
function loadPreview(next = preview()) {
  selectBooking();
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
  mocks.effects.forEach(effect => effect.cleanup?.());
  mocks.effects.clear();
  mocks.pendingEffects = [];
  mocks.state.clear();
  mocks.refs.clear();
  mocks.index = 0;
  mocks.refIndex = 0;
  mocks.candidates.data = {
    suggestedBookingId: null,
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
  mocks.candidates.isFetching = false;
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
  it("requires matching, current preview, verified contact and configured original recipients, but not notes", () => {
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
    expect(ready(valid, 101, 7, true, false, "  ")).toBe(true);
    expect(canApproveCancellation(valid, 101, 7, true, false)).toBe(true);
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
  it("labels missing booking-time evidence as owner-applied current website policy, not historical acceptance", () => {
    const fallback = preview();
    fallback.requestedAt = Date.UTC(2026, 11, 6);
    fallback.policy = {
      ...fallback.policy,
      source: "owner_website",
      text: "Current website 14/7 nightly refund policy.",
      evidence: "Owner elects current website terms at approval.",
    };
    fallback.finance.calculationSource = "booking";
    const html = render(() =>
      CancellationPreviewDetails({ preview: fallback })
    );
    for (const text of [
      "Booking-time policy evidence is missing",
      "owner-applied at approval",
      "not evidence of the guest’s original agreement",
      "does not change",
      "stored booking-time policy snapshot",
      "14/7",
      "Original request received",
      "not today",
      "Calculated policy refund",
      "payment receipts are not independently verified",
    ])
      expect(html).toContain(text);
    expect(html).not.toContain("Original booked policy &amp; evidence");
    expect(mocks.approve.mutate).not.toHaveBeenCalled();
  });
  it("does not infer historical guest acceptance from a saved or assigned booking snapshot", () => {
    const assigned = preview();
    assigned.policy.evidence =
      "Assigned booking-time snapshot; no recorded guest acceptance.";
    const html = render(() =>
      CancellationPreviewDetails({ preview: assigned })
    );
    expect(html).toContain("Saved booking-time policy");
    expect(html).toContain("no recorded guest acceptance");
    expect(html).toContain("does not establish guest acceptance");
    expect(html).not.toContain("Original booked policy &amp; evidence");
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
  it("shows a destructive, accessible entry button without starting cancellation, money or email actions", () => {
    const html = render();
    const entry = byText("Cancel this reservation");
    expect(entry.props.type).toBe("button");
    expect(entry.props.variant).toBe("destructive");
    expect(entry.props["aria-expanded"]).toBe(false);
    expect(entry.props["aria-controls"]).toBe("cancellation-review-7");
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('aria-controls="cancellation-review-7"');
    expect(html).toContain("Cancel this reservation</button>");
    expect(html).not.toContain('role="dialog"');
    expect(byId("cancellation-review-7")).toBeUndefined();
    expect(byText("Continue to final confirmation")).toBeUndefined();
    expect(mocks.preview.mutate).not.toHaveBeenCalled();
    expect(mocks.approve.mutate).not.toHaveBeenCalled();
    expect(mocks.resume.mutate).not.toHaveBeenCalled();
    expect(mocks.external.mutate).not.toHaveBeenCalled();
    expect(mocks.email.mutate).not.toHaveBeenCalled();
  });
  it.each(["resolved", "declined"] as const)(
    "labels the collapsed entry as details, not a new cancellation, for a %s request",
    requestStatus => {
      const html = render(() =>
        CancellationAction({ requestId: 7, onSaved, requestStatus })
      );
      const entry = byText("View cancellation details");
      expect(entry.props.type).toBe("button");
      expect(entry.props["aria-expanded"]).toBe(false);
      expect(entry.props["aria-controls"]).toBe("cancellation-review-7");
      expect(html).toContain("View cancellation details</button>");
      expect(byText("Cancel this reservation")).toBeUndefined();
      expect(mocks.query).toHaveBeenLastCalledWith(
        { requestId: 7 },
        { enabled: false, retry: false }
      );
      expect(mocks.preview.mutate).not.toHaveBeenCalled();
      expect(mocks.approve.mutate).not.toHaveBeenCalled();
      expect(mocks.resume.mutate).not.toHaveBeenCalled();
      expect(mocks.external.mutate).not.toHaveBeenCalled();
      expect(mocks.email.mutate).not.toHaveBeenCalled();
    }
  );
  it("loads candidates only when expanded, then auto-selects a single active match and previews without approval", () => {
    const html = render();
    expect(html).toContain("Cancel this reservation");
    expect(mocks.query).toHaveBeenLastCalledWith(
      { requestId: 7 },
      { enabled: false, retry: false }
    );
    byText("Cancel this reservation").props.onClick();
    const expanded = render();
    expect(byId("cancellation-review-7").type).toBe("div");
    expect(expanded).toContain('id="cancellation-review-7"');
    expect(expanded).not.toContain('role="dialog"');
    expect(expanded).toContain("Not canceled yet");
    expect(expanded).toContain(
      "Opening this request only prepares the review."
    );
    expect(expanded).toContain("Verify the original guest contact");
    expect(expanded).toContain("continue to final confirmation");
    expect(expanded).toContain("select Confirm cancellation now");
    expect(expanded).toContain("to submit the actual cancellation");
    expect(expanded).not.toContain("Confirm cancellation now</button>");
    expect(byText("Continue to final confirmation")).toBeUndefined();
    expect(byText("Cancel this reservation")).toBeUndefined();
    expect(mocks.query).toHaveBeenLastCalledWith(
      { requestId: 7 },
      { enabled: true, retry: false }
    );
    expect(byId("cancellation-booking-7").props.value).toBe(101);
    expect(mocks.preview.mutate).toHaveBeenCalledOnce();
    expect(mocks.preview.mutate).toHaveBeenCalledWith(
      { requestId: 7, bookingId: 101, useWebsitePolicy: true },
      expect.any(Object)
    );
    render();
    expect(mocks.preview.mutate).toHaveBeenCalledOnce();
    expect(mocks.approve.mutate).not.toHaveBeenCalled();
    expect(mocks.resume.mutate).not.toHaveBeenCalled();
    expect(mocks.external.mutate).not.toHaveBeenCalled();
    expect(mocks.email.mutate).not.toHaveBeenCalled();
    expect(expanded).toContain("Dec 20, 2026");
    expect(expanded).toContain("original@example.com");
    mocks.preview.mutate.mock.calls.at(-1)![1].onSuccess(preview());
    const previewHtml = render();
    expect(previewHtml).toContain("Exact reservation to cancel");
    expect(previewHtml).toContain("HA-400");
    expect(previewHtml).toContain("Not canceled yet");
    expect(previewHtml).not.toContain('role="dialog"');
    expect(byText("Continue to final confirmation").props.disabled).toBe(true);
    expect(mocks.approve.mutate).not.toHaveBeenCalled();
    expect(mocks.resume.mutate).not.toHaveBeenCalled();
    expect(mocks.external.mutate).not.toHaveBeenCalled();
    expect(mocks.email.mutate).not.toHaveBeenCalled();
  });
  it("puts the guarded contact, partial consent, notes and confirmation stage before optional refund controls and long preview details", () => {
    const next = preview();
    next.finance.automatic = false;
    const html = loadPreview(next);
    const confirmationMarkers = [
      "Finish this cancellation",
      'id="cancellation-contact-7"',
      'id="cancellation-partial-7"',
      'id="cancellation-notes-7"',
      "Continue to final confirmation</button>",
    ];
    const optionalAndDetailMarkers = [
      'id="cancellation-refund-7"',
      "Advanced: use different documented terms",
      'id="cancellation-policy-7"',
      'id="cancellation-evidence-7"',
      "Exact reservation to cancel",
      "Saved booking-time policy &amp; evidence",
      "Refund &amp; payment review",
      "Original notification recipients",
    ];
    for (const marker of [...confirmationMarkers, ...optionalAndDetailMarkers])
      expect(html, `Missing UI marker: ${marker}`).toContain(marker);
    const stagePositions = confirmationMarkers.map(marker =>
      html.indexOf(marker)
    );
    expect(stagePositions).toEqual([...stagePositions].sort((a, b) => a - b));
    for (const marker of optionalAndDetailMarkers)
      expect(
        html.indexOf(marker),
        `${marker} must follow the confirmation stage`
      ).toBeGreaterThan(
        html.indexOf("Continue to final confirmation</button>")
      );
    expect(byText("Continue to final confirmation").props.disabled).toBe(true);
    expect(html).not.toContain('role="dialog"');
    expect(mocks.approve.mutate).not.toHaveBeenCalled();
    expect(mocks.resume.mutate).not.toHaveBeenCalled();
    expect(mocks.external.mutate).not.toHaveBeenCalled();
    expect(mocks.email.mutate).not.toHaveBeenCalled();
  });
  it("explains that original-contact verification is needed and that continuing still does not cancel the reservation", () => {
    const html = loadPreview();
    expect(byId("cancellation-contact-7").props.checked).toBe(false);
    expect(byText("Continue to final confirmation").props.disabled).toBe(true);
    expect(html).toContain(
      "Check the original-contact verification box above to continue."
    );
    expect(html).toContain("original reservation contact");
    expect(html).toContain("not just the submitted email or phone");
    check("cancellation-contact-7");
    const readyHtml = render();
    expect(byText("Continue to final confirmation").props.disabled).toBe(false);
    expect(readyHtml).toContain(
      "The next window contains Confirm cancellation now. Nothing has been canceled yet."
    );
    expect(readyHtml).not.toContain('role="dialog"');
    expect(readyHtml).not.toContain("Confirm cancellation now</button>");
    expect(mocks.approve.mutate).not.toHaveBeenCalled();
  });
  it("explains required partial-completion consent without bypassing the final confirmation", () => {
    const next = preview();
    next.finance.automatic = false;
    loadPreview(next);
    check("cancellation-contact-7");
    const html = render();
    expect(byText("Continue to final confirmation").props.disabled).toBe(true);
    expect(html).toContain(
      "Acknowledge the listed follow-up work above to continue."
    );
    expect(html).not.toContain(
      "Check the original-contact verification box above to continue."
    );
    check("cancellation-partial-7");
    const readyHtml = render();
    expect(byText("Continue to final confirmation").props.disabled).toBe(false);
    expect(readyHtml).toContain("Nothing has been canceled yet.");
    expect(readyHtml).not.toContain('role="dialog"');
    expect(mocks.approve.mutate).not.toHaveBeenCalled();
  });
  it("never autochooses among multiple active matches and automatically previews a manual selection", () => {
    mocks.candidates.data.bookings.push({
      ...mocks.candidates.data.bookings[0],
      id: 202,
    });
    render();
    byText("Cancel this reservation").props.onClick();
    render();
    expect(byId("cancellation-booking-7").props.value).toBe("");
    expect(mocks.preview.mutate).not.toHaveBeenCalled();
    expect(byText("Preview policy & refund").props.disabled).toBe(true);
    change("cancellation-booking-7", "202");
    render();
    expect(mocks.preview.mutate).toHaveBeenCalledWith(
      { requestId: 7, bookingId: 202, useWebsitePolicy: true },
      expect.any(Object)
    );
    expect(mocks.approve.mutate).not.toHaveBeenCalled();
  });
  it("uses a server-suggested active reference match among multiple bookings", () => {
    mocks.candidates.data.bookings.push({
      ...mocks.candidates.data.bookings[0],
      id: 202,
    });
    mocks.candidates.data.suggestedBookingId = 202;
    render();
    byText("Cancel this reservation").props.onClick();
    render();
    expect(byId("cancellation-booking-7").props.value).toBe(202);
    expect(mocks.preview.mutate).toHaveBeenCalledWith(
      { requestId: 7, bookingId: 202, useWebsitePolicy: true },
      expect.any(Object)
    );
    expect(mocks.approve.mutate).not.toHaveBeenCalled();
  });
  it("ignores inactive candidates for single active auto-selection and does not select a cancelled booking", () => {
    mocks.candidates.data.bookings.push({
      ...mocks.candidates.data.bookings[0],
      id: 202,
      status: "cancelled",
    });
    mocks.candidates.data.suggestedBookingId = 202;
    selectBooking();
    expect(byId("cancellation-booking-7").props.value).toBe(101);
    expect(mocks.preview.mutate).toHaveBeenCalledOnce();
  });
  it("does not automatically retry a failed read-only preview but permits an explicit refresh", () => {
    selectBooking();
    mocks.preview.isError = true;
    const html = render();
    render();
    expect(html).toContain("Not canceled yet");
    expect(html).toContain("The reservation preview could not be loaded.");
    expect(html).toContain("No cancellation was submitted.");
    expect(html).toContain(
      "Resolve the preview error shown below and try again."
    );
    expect(html).toContain("Preview failed");
    expect(html).not.toContain('role="dialog"');
    expect(byText("Continue to final confirmation")).toBeUndefined();
    expect(byId("cancellation-contact-7")).toBeUndefined();
    expect(mocks.preview.mutate).toHaveBeenCalledOnce();
    byText("Preview policy & refund").props.onClick();
    expect(mocks.preview.mutate).toHaveBeenCalledTimes(2);
    expect(mocks.approve.mutate).not.toHaveBeenCalled();
    expect(mocks.resume.mutate).not.toHaveBeenCalled();
    expect(mocks.external.mutate).not.toHaveBeenCalled();
    expect(mocks.email.mutate).not.toHaveBeenCalled();
  });
  it("does not auto-select or preview when only inactive bookings match", () => {
    mocks.candidates.data.bookings[0].status = "cancelled";
    mocks.candidates.data.suggestedBookingId = 101;
    render();
    byText("Cancel this reservation").props.onClick();
    render();
    expect(byId("cancellation-booking-7").props.value).toBe("");
    expect(mocks.preview.mutate).not.toHaveBeenCalled();
    expect(mocks.approve.mutate).not.toHaveBeenCalled();
  });
  it("requires a final modal and verified contact but submits trimmed blank notes without blocking approval", () => {
    loadPreview();
    expect(mocks.preview.mutate).toHaveBeenCalledWith(
      { requestId: 7, bookingId: 101, useWebsitePolicy: true },
      expect.any(Object)
    );
    expect(byText("Continue to final confirmation").props.disabled).toBe(true);
    expect(byText("Continue to final confirmation").props.type).toBe("button");
    expect(byText("Continue to final confirmation").props.variant).toBe(
      "destructive"
    );
    byText("Confirm cancellation now").props.onClick();
    expect(mocks.approve.mutate).not.toHaveBeenCalled();
    check("cancellation-contact-7");
    change("cancellation-notes-7", "  ");
    render();
    expect(byText("Continue to final confirmation").props.disabled).toBe(false);
    // Even with contact verified, the final approval handler cannot run before
    // the owner opens the existing confirmation dialog.
    byText("Confirm cancellation now").props.onClick();
    expect(mocks.approve.mutate).not.toHaveBeenCalled();
    byText("Continue to final confirmation").props.onClick();
    const html = render();
    expect(html).toContain('role="dialog"');
    expect(html).toContain("Confirm actual cancellation");
    expect(html).toContain("HA-400");
    expect(html).toContain("Guest notification: original@example.com");
    expect(html).toContain("Owner notification: owner@example.com");
    expect(mocks.approve.mutate).not.toHaveBeenCalled();
    expect(mocks.resume.mutate).not.toHaveBeenCalled();
    expect(mocks.external.mutate).not.toHaveBeenCalled();
    expect(mocks.email.mutate).not.toHaveBeenCalled();
    const finalButton = byText("Confirm cancellation now");
    expect(finalButton.props.variant).toBe("destructive");
    expect(finalButton.props.disabled).toBe(false);
    const dialog = elements().find(node =>
      node.props.className?.split(" ").includes("max-h-[90dvh]")
    );
    expect(dialog).toBeDefined();
    expect(dialog.props.className.split(" ")).toEqual(
      expect.arrayContaining(["flex", "flex-col", "overflow-hidden"])
    );
    const dialogChildren = (
      Array.isArray(dialog.props.children)
        ? dialog.props.children
        : [dialog.props.children]
    ).filter(React.isValidElement) as React.ReactElement<any>[];
    const scrollArea = dialogChildren.find(node =>
      node.props.className?.split(" ").includes("overflow-y-auto")
    );
    expect(scrollArea).toBeDefined();
    expect(scrollArea!.props.className.split(" ")).toContain("min-h-0");
    expect(elements(scrollArea)).not.toContain(finalButton);
    expect(dialogChildren[0].props.className.split(" ")).toContain("shrink-0");
    const footer = elements().find(
      node =>
        node.props.className?.split(" ").includes("shrink-0") &&
        elements(node).includes(finalButton)
    );
    expect(footer).toBeDefined();
    expect(footer.props.className.split(" ")).toEqual(
      expect.arrayContaining(["shrink-0", "border-t", "bg-background"])
    );
    expect(dialogChildren.indexOf(footer)).toBeGreaterThan(
      dialogChildren.indexOf(scrollArea!)
    );
    expect(html).toContain('class="shrink-0 border-t');
    check("cancellation-contact-7", false);
    render();
    expect(byText("Confirm cancellation now").props.disabled).toBe(true);
    byText("Confirm cancellation now").props.onClick();
    expect(mocks.approve.mutate).not.toHaveBeenCalled();
    check("cancellation-contact-7");
    render();
    const approveButton = byText("Confirm cancellation now");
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
        notes: "",
        useWebsitePolicy: true,
      }),
      expect.any(Object)
    );
  });
  it("previews and approves a dollar-only override without custom policy, evidence or notes", () => {
    loadPreview();
    change("cancellation-refund-7", "250.50");
    render();
    expect(byId("cancellation-policy-7").props.value).toBe("");
    expect(byId("cancellation-evidence-7").props.value).toBe("");
    expect(byText("Preview policy & refund").props.disabled).toBe(false);
    byText("Preview policy & refund").props.onClick();
    const input = mocks.preview.mutate.mock.calls.at(-1)![0];
    expect(input).toEqual({
      requestId: 7,
      bookingId: 101,
      useWebsitePolicy: true,
      refundOverrideCents: 25050,
    });
    const overridden = preview();
    overridden.finance = {
      ...overridden.finance,
      automatic: false,
      refundCents: 25050,
    };
    mocks.preview.mutate.mock.calls.at(-1)![1].onSuccess(overridden);
    render();
    check("cancellation-contact-7");
    render();
    expect(byText("Continue to final confirmation").props.disabled).toBe(true);
    check("cancellation-partial-7");
    render();
    byText("Continue to final confirmation").props.onClick();
    const html = render();
    expect(html).toContain("Owner dollar override: $250.50");
    expect(html).toContain("$500.00");
    expect(mocks.approve.mutate).not.toHaveBeenCalled();
    byText("Confirm cancellation now").props.onClick();
    expect(mocks.approve.mutate.mock.calls.at(-1)![0]).toEqual({
      requestId: 7,
      bookingId: 101,
      token: overridden.token,
      expiresAt: overridden.expiresAt,
      contactVerified: true,
      partialCompletionApproved: true,
      notes: "",
      useWebsitePolicy: true,
      refundOverrideCents: 25050,
    });
  });
  it("Use calculated amount clears the override and advanced terms, then loads a fresh default-policy quote", () => {
    loadPreview();
    change("cancellation-refund-7", "250.50");
    change("cancellation-policy-7", "Different historical documented policy.");
    change("cancellation-evidence-7", "Original signed terms checked.");
    render();
    byText("Use calculated amount").props.onClick();
    render();
    expect(byId("cancellation-refund-7").props.value).toBe("");
    expect(byId("cancellation-policy-7").props.value).toBe("");
    expect(byId("cancellation-evidence-7").props.value).toBe("");
    expect(mocks.preview.mutate.mock.calls.at(-1)![0]).toEqual({
      requestId: 7,
      bookingId: 101,
      useWebsitePolicy: true,
    });
    expect(byId("cancellation-contact-7")).toBeUndefined();
    expect(mocks.approve.mutate).not.toHaveBeenCalled();
  });
  it("preserves an explicit zero-dollar override without requiring advanced fields", () => {
    loadPreview();
    change("cancellation-refund-7", "0");
    render();
    byText("Preview policy & refund").props.onClick();
    expect(mocks.preview.mutate.mock.calls.at(-1)![0]).toEqual({
      requestId: 7,
      bookingId: 101,
      useWebsitePolicy: true,
      refundOverrideCents: 0,
    });
    const zero = preview();
    zero.finance.automatic = false;
    zero.finance.refundCents = 0;
    mocks.preview.mutate.mock.calls.at(-1)![1].onSuccess(zero);
    render();
    check("cancellation-contact-7");
    render();
    expect(byId("cancellation-partial-7")).toBeUndefined();
    byText("Continue to final confirmation").props.onClick();
    render();
    byText("Confirm cancellation now").props.onClick();
    expect(mocks.approve.mutate.mock.calls.at(-1)![0]).toEqual(
      expect.objectContaining({
        useWebsitePolicy: true,
        refundOverrideCents: 0,
        notes: "",
        partialCompletionApproved: false,
      })
    );
    expect(mocks.approve.mutate.mock.calls.at(-1)![0]).not.toHaveProperty(
      "manualFinance"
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
      { requestId: 7, bookingId: 101, useWebsitePolicy: true, manualFinance },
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
    manual.policy.source = "manual";
    mocks.preview.mutate.mock.calls.at(-1)![1].onSuccess(manual);
    render();
    verifyAndNote();
    expect(byText("Continue to final confirmation").props.disabled).toBe(true);
    check("cancellation-partial-7");
    render();
    byText("Continue to final confirmation").props.onClick();
    const html = render();
    expect(html).toContain("$250.50");
    expect(html).toContain("Original signed agreement reviewed by owner.");
    expect(html).toContain("no automatic refund is authorized");
    byText("Confirm cancellation now").props.onClick();
    expect(mocks.approve.mutate).toHaveBeenCalledWith(
      expect.objectContaining({
        manualFinance,
        partialCompletionApproved: true,
        useWebsitePolicy: true,
      }),
      expect.any(Object)
    );
    expect(mocks.approve.mutate.mock.calls.at(-1)![0]).not.toHaveProperty(
      "refundOverrideCents"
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
    expect(byText("Continue to final confirmation")).toBeUndefined();
    change("cancellation-booking-7", "202");
    render();
    expect(byId("cancellation-policy-7").props.value).toBe("");
  });
  it("ignores a stale preview response after selection changed", () => {
    selectBooking();
    const old = mocks.preview.mutate.mock.calls.at(-1)![1];
    change("cancellation-booking-7", "202");
    old.onSuccess(preview());
    render();
    expect(byId("cancellation-contact-7")).toBeUndefined();
  });
  it("keeps a newer override quote when an older automatic preview resolves late", () => {
    selectBooking();
    const stale = mocks.preview.mutate.mock.calls.at(-1)![1];
    change("cancellation-refund-7", "125.00");
    render();
    byText("Preview policy & refund").props.onClick();
    const updated = preview();
    updated.token = "b".repeat(64);
    updated.finance.automatic = false;
    updated.finance.refundCents = 12500;
    mocks.preview.mutate.mock.calls.at(-1)![1].onSuccess(updated);
    stale.onSuccess(preview());
    const html = render();
    expect(html).toContain("Owner-reviewed refund: $125.00");
    check("cancellation-contact-7");
    check("cancellation-partial-7");
    render();
    byText("Continue to final confirmation").props.onClick();
    render();
    byText("Confirm cancellation now").props.onClick();
    expect(mocks.approve.mutate.mock.calls.at(-1)![0]).toEqual(
      expect.objectContaining({
        token: updated.token,
        refundOverrideCents: 12500,
        useWebsitePolicy: true,
      })
    );
  });
  it("rejects a preview response carrying different reservation identifiers", () => {
    selectBooking();
    const mismatched = preview();
    mismatched.booking.id = 202;
    mocks.preview.mutate.mock.calls.at(-1)![1].onSuccess(mismatched);
    render();
    expect(byId("cancellation-contact-7")).toBeUndefined();
    expect(byText("Continue to final confirmation")).toBeUndefined();
    expect(mocks.approve.mutate).not.toHaveBeenCalled();
  });
  it("locks new approvals after an interrupted outcome and only resumes the existing operation", () => {
    loadPreview();
    verifyAndNote();
    byText("Continue to final confirmation").props.onClick();
    render();
    byText("Confirm cancellation now").props.onClick();
    mocks.approve.mutate.mock.calls.at(-1)![1].onError();
    const html = render();
    expect(html).toContain("Do not approve again");
    expect(byId("cancellation-booking-7").props.disabled).toBe(true);
    expect(byText("Continue to final confirmation")).toBeUndefined();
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
    expect(byText("Continue to final confirmation")).toBeUndefined();
  });
  it("shows existing operations without offering reapproval and resumes safely even with uncertain emails", () => {
    const next = preview();
    next.existing = result();
    const html = loadPreview(next);
    expect(html).toContain("Cancellation requires follow-up");
    expect(byText("Continue to final confirmation")).toBeUndefined();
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
    expect(byText("Continue to final confirmation").props.disabled).toBe(true);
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
