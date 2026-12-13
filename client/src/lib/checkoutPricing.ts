import { calculateLodgingTax } from "@shared/lodgingTax";
import type { CheckoutCustomFee } from "./stayEstimate";

export const roundCurrency = (amount: number) => Math.round(amount * 100) / 100;

/** Required percentage fees round individually, on gross nightly rent, like the server. */
export function priceRequiredFees(nightlySubtotal: number, fees: CheckoutCustomFee[]) {
  return fees.map(fee => ({ ...fee, computed: roundCurrency(fee.type === "flat" ? fee.amount : nightlySubtotal * fee.amount / 100) }));
}

/** Preview only: the server revalidates every price, discount and selected add-on. */
export function calculateCheckoutPreview({ nightlySubtotal, cleaningFee, extraGuestFee = 0, customFees = [], addonPrices = [], discountAmount = 0 }: {
  nightlySubtotal: number;
  cleaningFee: number;
  extraGuestFee?: number;
  customFees?: CheckoutCustomFee[];
  addonPrices?: number[];
  discountAmount?: number;
}) {
  const customFeeLines = priceRequiredFees(nightlySubtotal, customFees);
  const customFeesTotal = roundCurrency(customFeeLines.reduce((sum, fee) => sum + fee.computed, 0));
  const addonsTotal = roundCurrency(addonPrices.reduce((sum, price) => sum + roundCurrency(price), 0));
  const taxSnapshot = calculateLodgingTax({ nightlySubtotal, discountAmount, cleaningFee, extraGuestFee,
    lodgingFees: [...customFeeLines.map(fee => fee.computed), ...addonPrices.map(roundCurrency)] });
  return { customFeeLines, customFeesTotal, addonsTotal, taxSnapshot, taxAmount: taxSnapshot.total,
    total: roundCurrency(nightlySubtotal - discountAmount + cleaningFee + extraGuestFee + customFeesTotal + addonsTotal + taxSnapshot.total) };
}
