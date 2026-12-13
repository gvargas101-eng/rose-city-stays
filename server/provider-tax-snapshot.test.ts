import { describe, expect, it } from "vitest";
import { calculateLodgingTax } from "../shared/lodgingTax";
import { createProviderTaxSnapshot, extensionTaxSnapshot, providerTaxTotal } from "./provider-tax-snapshot";

const tax = (amount: number) => [{ type: "tax", total: amount, isIncludedInTotalPrice: 1 }];

describe("Hostaway quoted tax provenance", () => {
  it("keeps provider aggregate tax unallocated rather than manufacturing a state/local split", () => {
    expect(createProviderTaxSnapshot(15, "Live provider quote")).toMatchObject({ source: "provider", total: 15, components: [{ code: "provider_unallocated", rate: null, taxableBase: null, amount: 15 }] });
  });
  it("ignores excluded provider charges and distinguishes missing detail from explicit zero", () => {
    expect(providerTaxTotal([{ type: "tax", total: 90, isIncludedInTotalPrice: 0 }])).toBeNull();
    expect(providerTaxTotal(tax(0))).toBe(0);
    expect(providerTaxTotal([{ type: "tax" }])).toBeNull();
    expect(providerTaxTotal(tax(-1))).toBeNull();
  });
  it("adds only the provider tax difference to the original recorded tax", () => {
    const original = calculateLodgingTax({ nightlySubtotal: 100 });
    const revised = extensionTaxSnapshot({ taxSnapshot: JSON.stringify(original), taxAmount: 15, currentComponents: tax(9), extendedComponents: tax(18) });
    expect(revised).toMatchObject({ source: "provider", total: 24 });
  });
  it("preserves a negative provider tax delta without clamping or double charging", () => {
    const original = calculateLodgingTax({ nightlySubtotal: 100 });
    expect(extensionTaxSnapshot({ taxSnapshot: JSON.stringify(original), taxAmount: 15, currentComponents: tax(9), extendedComponents: tax(0) })?.total).toBe(6);
  });
  it("leaves legacy bookings unchanged rather than backfilling an allocation", () => {
    expect(extensionTaxSnapshot({ taxSnapshot: null, taxAmount: 9 })).toBeNull();
  });
  it("requires explicit before/after tax detail before versioned extension payment", () => {
    const original = calculateLodgingTax({ nightlySubtotal: 100 });
    expect(() => extensionTaxSnapshot({ taxSnapshot: JSON.stringify(original), taxAmount: 15, currentComponents: tax(9), extendedComponents: [] })).toThrow("explicit tax detail");
  });
  it("rejects a stale component snapshot or impossible negative total", () => {
    const original = calculateLodgingTax({ nightlySubtotal: 100 });
    expect(() => extensionTaxSnapshot({ taxSnapshot: JSON.stringify(original), taxAmount: 9, currentComponents: tax(9), extendedComponents: tax(18) })).toThrow("owner reconciliation");
    expect(() => extensionTaxSnapshot({ taxSnapshot: JSON.stringify(original), taxAmount: 15, currentComponents: tax(30), extendedComponents: tax(0) })).toThrow("exemption or tax basis");
  });
});
