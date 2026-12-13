import { describe, expect, it } from "vitest";
import { calculateLodgingTax, createCustomTaxSnapshot, getLodgingTaxLines, parseLodgingTaxSnapshot } from "./lodgingTax";

describe("Tyler lodging tax snapshots", () => {
  it("calculates six/seven/two percent on net room rent plus occupancy fees", () => {
    const snapshot = calculateLodgingTax({ nightlySubtotal: 600, discountAmount: 60, cleaningFee: 100, extraGuestFee: 40, lodgingFees: [20] });
    expect(snapshot.components.map(item => [item.code, item.taxableBase, item.rate, item.amount])).toEqual([
      ["tx_state_hot", 700, .06, 42], ["tyler_city_hot", 700, .07, 49], ["tyler_additional_hot", 700, .02, 14],
    ]);
    expect(snapshot.total).toBe(105);
    expect(snapshot.basis?.discountAmount).toBe(60);
  });
  it("rounds each remittable component and sums their exact cents", () => {
    const snapshot = calculateLodgingTax({ nightlySubtotal: .25 });
    expect(snapshot.components.map(item => item.amount)).toEqual([.02, .02, .01]);
    expect(snapshot.total).toBe(.05);
  });
  it("handles a zero cleaning charge and a fully discounted room without waiving fees", () => {
    expect(calculateLodgingTax({ nightlySubtotal: 100, discountAmount: 100, cleaningFee: 0, extraGuestFee: 10 }).total).toBe(1.5);
  });
  it("does not expose a deposit or payment-credit input that reduces taxable rent", () => {
    expect(calculateLodgingTax({ nightlySubtotal: 100 }).total).toBe(15);
  });
  it.each([NaN, Infinity, -1])("rejects invalid monetary input %s", value => {
    expect(() => calculateLodgingTax({ nightlySubtotal: value })).toThrow();
  });
  it("rejects a nightly discount exceeding rent", () => {
    expect(() => calculateLodgingTax({ nightlySubtotal: 1, discountAmount: 2 })).toThrow("Nightly discount");
  });
  it("preserves a documented custom zero amount without fabricating a state/local split", () => {
    const snapshot = createCustomTaxSnapshot(0, "Owner reviewed permanent-resident documentation");
    expect(snapshot.source).toBe("owner_override");
    expect(snapshot.components).toHaveLength(1);
    expect(snapshot.components[0]).toMatchObject({ rate: null, taxableBase: null, amount: 0 });
    expect(parseLodgingTaxSnapshot(JSON.stringify(snapshot), 0)).toEqual(snapshot);
  });
  it("reads a recorded snapshot without applying current rates", () => {
    const snapshot = calculateLodgingTax({ nightlySubtotal: 123.45 });
    expect(parseLodgingTaxSnapshot(JSON.stringify(snapshot), snapshot.total)).toEqual(snapshot);
    expect(getLodgingTaxLines(JSON.stringify(snapshot), snapshot.total)).toEqual(snapshot.components);
  });
  it("marks an old nine-percent aggregate unallocated rather than calling it state tax", () => {
    expect(getLodgingTaxLines(null, "9.00")).toEqual([{ code: "unallocated", label: "Occupancy tax (recorded total; unallocated)", rate: null, taxableBase: null, amount: 9 }]);
  });
  it.each(["not-json", "null", "{}"])("rejects malformed snapshots %s", raw => {
    expect(parseLodgingTaxSnapshot(raw, 9)).toBeNull();
  });
  it("rejects a stale or internally inconsistent component sum", () => {
    const snapshot = calculateLodgingTax({ nightlySubtotal: 100 });
    expect(parseLodgingTaxSnapshot(snapshot, 9)).toBeNull();
    expect(parseLodgingTaxSnapshot({ ...snapshot, total: 9 }, 9)).toBeNull();
    expect(getLodgingTaxLines(JSON.stringify(snapshot), 9)[0].code).toBe("unallocated");
  });
  it("rejects negative components even if a forged sum would reconcile", () => {
    const snapshot = createCustomTaxSnapshot(9);
    snapshot.components[0].amount = -9;
    snapshot.total = -9;
    expect(parseLodgingTaxSnapshot(snapshot, -9)).toBeNull();
  });
});
