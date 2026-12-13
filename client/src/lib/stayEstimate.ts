import type { CalendarDay } from "./calendar-types";
import type { StaySelection } from "./staySelection";
import type { LodgingTaxSnapshot } from "@shared/lodgingTax";
import { calculateCheckoutPreview, roundCurrency } from "./checkoutPricing";

export interface CheckoutCustomFee {
  id: number;
  name: string;
  description?: string | null;
  type: "flat" | "percent";
  amount: number;
}

export interface StayEstimate {
  nightlySubtotal: number;
  cleaningFee: number;
  taxAmount: number;
  taxSnapshot: LodgingTaxSnapshot;
  customFeesTotal: number;
  extraGuestFee: number;
  total: number;
  guestCount: number;
  extraGuestCount: number;
}

/** Fixed owner-verified Tyler profile; legacy taxRate argument is accepted for callers only. */
export function calculateStayEstimate({
  selection, cleaningFee, customFees = [], guestCount = 2,
  includedGuestCount = 4, extraGuestFeePerNight = 10,
}: {
  selection: StaySelection;
  cleaningFee: number;
  taxRate?: number;
  customFees?: CheckoutCustomFee[];
  guestCount?: number;
  includedGuestCount?: number;
  extraGuestFeePerNight?: number;
}): StayEstimate {
  const nightlySubtotal = roundCurrency(selection.avgNightlyRate * selection.nights);
  const extraGuestCount = Math.max(0, guestCount - includedGuestCount);
  const extraGuestFee = roundCurrency(extraGuestCount * extraGuestFeePerNight * selection.nights);
  const quote = calculateCheckoutPreview({ nightlySubtotal, cleaningFee, extraGuestFee, customFees });
  return { nightlySubtotal, cleaningFee, taxAmount: quote.taxAmount, taxSnapshot: quote.taxSnapshot,
    customFeesTotal: quote.customFeesTotal, extraGuestFee, total: quote.total, guestCount, extraGuestCount };
}

/** Returns the lowest positive nightly rate among currently visible, bookable nights. */
export function getBestValueNightlyRate(calendarDays: CalendarDay[]): number | null {
  const rates = calendarDays.filter(day => day.isAvailable && day.price > 0).map(day => day.price);
  return rates.length > 0 ? Math.min(...rates) : null;
}
