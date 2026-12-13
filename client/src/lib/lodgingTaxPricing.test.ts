import { describe, expect, it } from "vitest";
import { calculateCheckoutPreview, priceRequiredFees } from "./checkoutPricing";
import { calculateStayEstimate } from "./stayEstimate";
import { calculateManualBookingTax } from "./manualBookingTax";
import { getManualBookingAmounts } from "@shared/manualBookingAmounts";

const selection = { checkIn: new Date("2027-01-01"), checkOut: new Date("2027-01-03"), nights: 2, avgNightlyRate: 150 };
const required = [{ id: 1, name: "Required lodging fee", type: "percent" as const, amount: 3.33 }];
const ownerInput = { subtotal: 300, discountAmount: 30, cleaningFee: 125, extraGuestFee: 40,
  customLineItems: [{ amount: 20 }, { amount: -100 }], taxRate: 15, taxOverride: "", taxNote: "" };

describe("client lodging tax quote math", () => {
  it("uses all taxable lodging charges and the component sum, not legacy 9% rent-only tax", () => {
    const quote = calculateCheckoutPreview({ nightlySubtotal: 300, cleaningFee: 125, extraGuestFee: 40,
      customFees: required, addonPrices: [25], discountAmount: 30 });
    expect(quote.customFeesTotal).toBe(9.99);
    expect(quote.taxSnapshot.components.map(line => line.taxableBase)).toEqual([469.99, 469.99, 469.99]);
    expect(quote.taxSnapshot.components.map(line => line.amount)).toEqual([28.2, 32.9, 9.4]);
    expect(quote.taxAmount).toBe(70.5);
    expect(quote.total).toBe(540.49);
  });

  it("recalculates tax when coupons or selected occupancy add-ons change", () => {
    const input = { nightlySubtotal: 300, cleaningFee: 125, extraGuestFee: 40 };
    const original = calculateCheckoutPreview(input);
    const discounted = calculateCheckoutPreview({ ...input, discountAmount: 30 });
    const withAddon = calculateCheckoutPreview({ ...input, discountAmount: 30, addonPrices: [25] });
    expect(original.taxAmount).toBe(69.75);
    expect(discounted.taxAmount).toBe(65.25);
    expect(withAddon.taxAmount).toBe(69);
    expect(original.total - discounted.total).toBe(34.5);
    expect(withAddon.total - discounted.total).toBe(28.75);
    expect(calculateCheckoutPreview(input).total).toBe(original.total);
  });

  it("rounds each required percentage fee before summing and taxing", () => {
    const fees = [1, 2].map(id => ({ id, name: "Lodging fee", type: "percent" as const, amount: 0.5 }));
    expect(priceRequiredFees(1, fees).map(fee => fee.computed)).toEqual([0.01, 0.01]);
    const quote = calculateCheckoutPreview({ nightlySubtotal: 1, cleaningFee: 0, customFees: fees });
    expect(quote.customFeesTotal).toBe(0.02);
    expect(quote.taxSnapshot.components[0].taxableBase).toBe(1.02);
    expect(quote.total).toBe(1.17);
  });

  it("preserves legitimate zero cleaning and backwards-compatible taxRate input", () => {
    const estimate = calculateStayEstimate({ selection, cleaningFee: 0, taxRate: 0.09 });
    expect(estimate.cleaningFee).toBe(0);
    expect(estimate.taxAmount).toBe(45);
    expect(estimate.total).toBe(345);
    expect(estimate.taxSnapshot.components.map(line => line.rate)).toEqual([0.06, 0.07, 0.02]);
  });

  it("never adds a security-deposit hold to a taxable base or grand total", () => {
    const inputWithDeposit = { nightlySubtotal: 300, cleaningFee: 125, depositAmount: 500 };
    const quote = calculateCheckoutPreview(inputWithDeposit);
    expect(quote.taxSnapshot.components[0].taxableBase).toBe(425);
    expect(quote.total).toBe(488.75);
  });

  it("does not automatically exempt a 30-night stay", () => {
    const estimate = calculateStayEstimate({ selection: { ...selection, nights: 30 }, cleaningFee: 0 });
    expect(estimate.taxAmount).toBe(675);
    expect(estimate.taxSnapshot.components).toHaveLength(3);
  });
});

describe("owner tax preview modes", () => {
  it("uses net rent + cleaning + extra guests + positive charges, never payment credits", () => {
    const result = calculateManualBookingTax(ownerInput);
    expect(result.taxMode).toBe("standard");
    expect(result.taxSnapshot.components[0].taxableBase).toBe(455);
    expect(result.taxAmount).toBe(68.25);
    const withoutCredit = calculateManualBookingTax({ ...ownerInput, customLineItems: [{ amount: 20 }] });
    expect(result.taxAmount).toBe(withoutCredit.taxAmount);
    const amounts = getManualBookingAmounts({ nightlyRate: 150, nights: 2, cleaningFee: 125, extraGuestFee: 40,
      discountAmount: 30, taxAmount: result.taxAmount, customLineItems: [{ label: "Fee", amount: 20 }, { label: "Credit", amount: -100 }] });
    expect(amounts.total).toBe(423.25);
  });

  it("keeps an explicit custom rate truthful and unallocated", () => {
    const result = calculateManualBookingTax({ ...ownerInput, taxRate: 9, taxNote: "Owner verified special rate" });
    expect(result.taxMode).toBe("custom");
    expect(result.taxAmount).toBe(40.95);
    expect(result.taxSnapshot.source).toBe("owner_override");
    expect(result.taxSnapshot.components).toMatchObject([{ rate: null, taxableBase: null, amount: 40.95 }]);
    expect(result.taxSnapshot.note).toBe("Owner verified special rate");
  });

  it("preserves a custom zero amount and exemption reason even when the selected rate is 15", () => {
    const result = calculateManualBookingTax({ ...ownerInput, taxOverride: "0", taxNote: "Documented exemption reviewed by owner" });
    expect(result.taxMode).toBe("custom");
    expect(result.taxAmount).toBe(0);
    expect(result.taxSnapshot.components).toMatchObject([{ rate: null, amount: 0 }]);
    expect(result.taxSnapshot.note).toContain("Documented exemption");
  });

  it("does not crash while a discount draft exceeds rent (submission rejects the original input)", () => {
    expect(() => calculateManualBookingTax({ ...ownerInput, discountAmount: 999 })).not.toThrow();
  });
});
