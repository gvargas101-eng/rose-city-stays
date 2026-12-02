import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  state: new Map<number, any>(), index: 0, refIndex: 0, tree: null as any, attempt: { current: 0 },
  lookup: { mutate: vi.fn(), reset: vi.fn(), isPending: false },
  submit: { mutate: vi.fn(), reset: vi.fn(), isPending: false, isSuccess: false, isError: false, data: { message: "Request received. Reservation remains active." }, error: { message: "Try again" } },
}));
vi.mock("react", async original => {
  const actual = await original<typeof import("react")>();
  return { ...actual, useRef: (initial: any) => mocks.refIndex++ === 0 ? mocks.attempt : actual.useRef(initial), useState: (initial: any) => {
    const index = mocks.index++;
    const [value] = actual.useState(mocks.state.has(index) ? mocks.state.get(index) : initial);
    return [value, (next: any) => mocks.state.set(index, typeof next === "function" ? next(value) : next)];
  } };
});
vi.mock("@/lib/trpc", () => ({ trpc: { cancellations: { lookup: { useMutation: () => mocks.lookup }, submit: { useMutation: () => mocks.submit } } } }));
vi.mock("@/components/Navbar", () => ({ default: () => null }));
vi.mock("@/components/Footer", () => ({ default: () => null }));
vi.mock("wouter", () => ({ Link: ({ children, href, ...props }: any) => React.createElement("a", { href, ...props }, children) }));
import RequestCancellation from "../client/src/pages/RequestCancellation";
function render() {
  mocks.index = 0; mocks.refIndex = 0;
  function Wrapper() { mocks.tree = RequestCancellation(); return mocks.tree; }
  return renderToStaticMarkup(React.createElement(Wrapper));
}
function elements(...args: any[]): any[] {
  const node = args.length ? args[0] : mocks.tree;
  if (Array.isArray(node)) return node.flatMap(child => elements(child));
  if (!React.isValidElement(node)) return [];
  return [node, ...elements((node.props as any).children)];
}
const byId = (id: string) => elements().find(node => node.props.id === id);
const forms = () => elements().filter(node => node.type === "form");
const radios = () => elements().filter(node => node.type === "input" && node.props.type === "radio");
const ack = () => elements().find(node => node.type === "input" && node.props.type === "checkbox");
const event = () => ({ preventDefault: vi.fn() });
const stay = (id = 101, propertyId = "the-briar") => ({ id, propertyId, checkIn: Date.UTC(2026, 11, 20), checkOut: Date.UTC(2026, 11, 24) });
function lookup(reservations: any[] = [stay()], hasMore = false) {
  render(); byId("cancellation-email").props.onChange({ target: { value: " Guest@Example.com " } });
  render(); forms()[0].props.onSubmit(event());
  const options = mocks.lookup.mutate.mock.calls.at(-1)![1];
  options.onSuccess({ reservations, hasMore }); return render();
}
beforeEach(() => {
  vi.stubGlobal("React", React); mocks.state.clear(); mocks.index = 0; mocks.attempt.current = 0;
  mocks.lookup.isPending = false; mocks.submit.isPending = false; mocks.submit.isSuccess = false; mocks.submit.isError = false;
  vi.clearAllMocks();
});
describe("email-first cancellation request page", () => {
  it("starts with just booking email, no required reference or premature request form", () => {
    const html = render(); expect(html).toContain("no booking reference needed"); expect(byId("cancellation-email")).toBeDefined();
    expect(byId("cancellation-reference")).toBeUndefined(); expect(forms()).toHaveLength(1);
    expect(byId("cancellation-reason")).toBeUndefined(); expect(mocks.lookup.mutate).not.toHaveBeenCalled();
  });
  it("normalizes email and automatically selects a single result using exact stay dates", () => {
    const html = lookup(); expect(mocks.lookup.mutate).toHaveBeenCalledWith({ bookingEmail: "guest@example.com" }, expect.any(Object));
    expect(html).toContain("The Briar"); expect(html).toContain("Dec 20, 2026"); expect(html).toContain("Dec 24, 2026");
    expect(radios()[0].props.checked).toBe(true); expect(forms()).toHaveLength(2); expect(html).toContain("You don’t need to enter a reference");
  });
  it("requires a choice for multiple stays and includes only the chosen reference automatically", () => {
    lookup([stay(), stay(202, "alamo-crossing-retreat")]); expect(forms()).toHaveLength(1);
    radios()[1].props.onChange(); render(); byId("cancellation-reason").props.onChange({ target: { value: "Plans changed" } });
    ack().props.onChange({ target: { checked: true } }); render(); forms()[1].props.onSubmit(event());
    expect(mocks.submit.mutate).toHaveBeenCalledWith(expect.objectContaining({ reservationReference: "Website booking #202", bookingEmail: "guest@example.com", reason: "Plans changed", acknowledged: true }));
  });
  it("does not submit before explicit request-only acknowledgment", () => {
    lookup(); forms()[1].props.onSubmit(event()); expect(mocks.submit.mutate).not.toHaveBeenCalled();
  });
  it("allows no-match email-only intake without any reference and preserves policy wording", () => {
    const html = lookup([]); expect(html).toContain("No reference is needed"); expect(forms()).toHaveLength(2);
    expect(html).toContain("policy agreed to when I booked"); expect(html).toContain("No refund or deposit release happens automatically");
    byId("cancellation-reason").props.onChange({ target: { value: "My stay was at The Briar" } });
    ack().props.onChange({ target: { checked: true } }); render(); forms()[1].props.onSubmit(event());
    expect(mocks.submit.mutate).toHaveBeenCalledWith(expect.objectContaining({ reservationReference: undefined, bookingEmail: "guest@example.com" }));
  });
  it("keeps lookup failures actionable without leaking server details and permits owner-review fallback", () => {
    render(); byId("cancellation-email").props.onChange({ target: { value: "guest@example.com" } }); render(); forms()[0].props.onSubmit(event());
    mocks.lookup.mutate.mock.calls.at(-1)![1].onError({ message: "private SQL" });
    const html = render(); expect(html).toContain("couldn’t look up"); expect(html).not.toContain("private SQL");
    const fallback = elements().find(node => node.props.children === "Continue with an email-only request"); fallback.props.onClick();
    render(); expect(forms()).toHaveLength(2);
  });
  it("clears results/selection/acknowledgment when email changes and ignores late lookup success", () => {
    lookup(); const oldOptions = mocks.lookup.mutate.mock.calls.at(-1)![1];
    byId("cancellation-email").props.onChange({ target: { value: "different@example.com" } });
    oldOptions.onSuccess({ reservations: [stay()], hasMore: false }); const html = render();
    expect(html).not.toContain("The Briar"); expect(radios()).toHaveLength(0); expect(forms()).toHaveLength(1);
    expect(mocks.lookup.reset).toHaveBeenCalled(); expect(mocks.submit.reset).toHaveBeenCalled();
  });
  it("supports selecting the not-listed fallback when results are capped", () => {
    const html = lookup([stay(), stay(202)], true); expect(html).toContain("Showing up to 20 stays");
    elements().find(node => node.props.children === "My stay isn’t listed—ask the host to find it").props.onClick();
    render(); expect(forms()).toHaveLength(2); expect(radios().every(node => !node.props.checked)).toBe(true);
  });
  it("shows loading and prevents duplicate lookup/submission while pending", () => {
    mocks.lookup.isPending = true; const html = render(); expect(html).toContain("Finding your reservations");
    forms()[0].props.onSubmit(event()); expect(mocks.lookup.mutate).not.toHaveBeenCalled();
    mocks.lookup.isPending = false; lookup(); mocks.submit.isPending = true; render();
    expect(byId("cancellation-email").props.disabled).toBe(true); forms()[1].props.onSubmit(event()); expect(mocks.submit.mutate).not.toHaveBeenCalled();
  });
  it("receipt remains request-only and removes editable controls", () => {
    mocks.submit.isSuccess = true; const html = render(); expect(html).toContain("Request received for owner review");
    expect(html).toContain("Reservation remains active"); expect(forms()).toHaveLength(0); expect(html).not.toContain("refund has been issued");
  });
});
