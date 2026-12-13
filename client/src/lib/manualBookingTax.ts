import { calculateLodgingTax, createCustomTaxSnapshot, TYLER_TAX_RATE } from "@shared/lodgingTax";

/** Credits are payment adjustments, not evidence of a lodging tax exemption. */
export function calculateManualBookingTax(input: {
  subtotal: number;
  discountAmount: number;
  cleaningFee: number;
  extraGuestFee: number;
  customLineItems: { amount: number }[];
  taxRate: number;
  taxOverride: string;
  taxNote?: string;
}) {
  // Keep invalid draft input renderable; submission validates the original amounts.
  const nonnegative = (amount: number) => Number.isFinite(amount) ? Math.max(0, amount) : 0;
  const snapshot = calculateLodgingTax({ nightlySubtotal: nonnegative(input.subtotal),
    discountAmount: Math.min(nonnegative(input.subtotal), nonnegative(input.discountAmount)),
    cleaningFee: nonnegative(input.cleaningFee), extraGuestFee: nonnegative(input.extraGuestFee),
    lodgingFees: input.customLineItems.filter(item => item.amount > 0).map(item => nonnegative(item.amount)) });
  const taxMode = input.taxRate === TYLER_TAX_RATE * 100 && input.taxOverride === "" ? "standard" : "custom";
  const taxableBase = snapshot.components[0].taxableBase ?? 0;
  const taxAmount = taxMode === "standard" ? snapshot.total : input.taxOverride !== ""
    ? Number(input.taxOverride) : Math.round(taxableBase * input.taxRate) / 100;
  return { taxMode, taxAmount, taxSnapshot: taxMode === "standard" ? snapshot
    : createCustomTaxSnapshot(nonnegative(taxAmount), (input.taxNote ?? "").trim() || `Owner-entered ${input.taxOverride !== "" ? "tax amount" : `${input.taxRate}% tax rate`}; no verified component allocation.`) } as const;
}
