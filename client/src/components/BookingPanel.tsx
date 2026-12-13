/**
 * BookingPanel — sticky sidebar panel on property detail pages
 * Shows: date range picker, booking summary, and Book Now / Send Inquiry CTAs
 * Replaces the old "Book on Hostaway" button with a native booking flow
 */

import { useEffect, useState } from "react";
import { format } from "date-fns";
import { Button } from "@/components/ui/button";
import { CalendarDays, Users, Star, ChevronDown, ChevronUp, Moon, ShieldCheck } from "lucide-react";
import DateRangePicker from "@/components/DateRangePicker";
import type { CalendarDay } from "@/lib/calendar-types";
import type { StaySelection } from "@/lib/staySelection";
import { calculateStayEstimate, type CheckoutCustomFee } from "@/lib/stayEstimate";
import { trpc } from "@/lib/trpc";
import TaxLineItems from "@/components/TaxLineItems";
import { priceRequiredFees } from "@/lib/checkoutPricing";
import { TYLER_TAX_RATE } from "@shared/lodgingTax";

interface BookingPanelProps {
  propertyId: string;
  propertyName: string;
  basePrice: number | null;
  rating: number;
  reviewCount: number;
  calendarDays: CalendarDay[];
  /** Admin-managed per-property cleaning fee used in checkout. */
  cleaningFee?: number;
  /** Current occupancy tax rate used in checkout. */
  taxRate?: number;
  /** Active required fees shown in checkout. */
  customFees?: CheckoutCustomFee[];
  /** Default minimum stay shown before a check-in date is selected (from next available day) */
  minStay?: number;
  /** Per-date minimum stay map from Hostaway: date string -> minimumStay nights */
  minStayMap?: Record<string, number>;
  /** Maximum number of guests allowed at this property (from Hostaway personCapacity) */
  maxGuests?: number;
  /** A valid stay selected from the visible availability calendar. */
  selectedStay?: StaySelection | null;
  /** Keeps the visible availability calendar and this selector in sync. */
  onStaySelectionChange?: (range: StaySelection | null, checkInDateStr?: string) => void;
  /** Keeps the calendar estimate accurate when guests adjust the party size. */
  onGuestCountChange?: (guestCount: number) => void;
  onBookNow: (booking: BookingSelection) => void;
  onInquiry: () => void;
}

export interface BookingSelection extends StaySelection {
  guestCount: number;
}

const CLEANING_FEES: Record<string, number> = {
  "the-briar": 150,
  "hospital-district": 125,
  "hollytree-golf-dining": 150,
  "alamo-house": 175,
  "green-acres": 150,
  "legacy-house": 150,
  "azalea-spring-cottage": 125,
  "noir-hollytree": 125,
  "hollytree-king-bed": 125,
  "hollytree-townhouse": 125,
};

export default function BookingPanel({
  propertyId,
  propertyName,
  basePrice,
  rating,
  reviewCount,
  calendarDays,
  cleaningFee,
  taxRate = TYLER_TAX_RATE,
  customFees = [],
  minStay = 1,
  minStayMap = {},
  maxGuests = 16,
  selectedStay,
  onStaySelectionChange,
  onGuestCountChange,
  onBookNow,
  onInquiry,
}: BookingPanelProps) {
  const [showPicker, setShowPicker] = useState(false);
  const [guestCount, setGuestCount] = useState(Math.min(2, maxGuests));
  const [selection, setSelection] = useState<StaySelection | null>(selectedStay ?? null);

  const EXTRA_GUEST_FEE_PER_NIGHT = 10;
  const MAX_INCLUDED_GUESTS = 4;

  const { data: depositData } = trpc.settings.getSecurityDeposit.useQuery();
  const depositAmount = depositData?.amount ?? 500;

  const effectiveCleaningFee = cleaningFee ?? CLEANING_FEES[propertyId] ?? 125;
  const nightlyRate = selection?.avgNightlyRate || basePrice || 0;
  const extraGuests = Math.max(0, guestCount - MAX_INCLUDED_GUESTS);
  const estimate = selection
    ? calculateStayEstimate({
        selection,
        cleaningFee: effectiveCleaningFee,
        taxRate,
        customFees,
        guestCount,
        includedGuestCount: MAX_INCLUDED_GUESTS,
        extraGuestFeePerNight: EXTRA_GUEST_FEE_PER_NIGHT,
      })
    : null;

  // When a check-in date is selected, use its specific minimum stay from Hostaway
  const [pendingCheckIn, setPendingCheckIn] = useState<string | null>(null);
  const effectiveMinStay = pendingCheckIn
    ? (minStayMap[pendingCheckIn] ?? minStay)
    : minStay;

  useEffect(() => {
    setSelection(selectedStay ?? null);
    setPendingCheckIn(selectedStay ? format(selectedStay.checkIn, "yyyy-MM-dd") : null);
  }, [selectedStay]);

  useEffect(() => {
    onGuestCountChange?.(guestCount);
  }, [guestCount, onGuestCountChange]);

  const handleRangeChange = (
    range: { checkIn: Date; checkOut: Date; nights: number; avgNightlyRate: number } | null,
    checkInDateStr?: string
  ) => {
    if (checkInDateStr !== undefined) {
      setPendingCheckIn(checkInDateStr);
    }
    setSelection(range);
    onStaySelectionChange?.(range, checkInDateStr);
    if (range) setShowPicker(false);
  };

  const handleBookNow = () => {
    if (!selection) {
      setShowPicker(true);
      return;
    }
    onBookNow({ ...selection, guestCount });
  };

  return (
    <div className="bg-card border border-border rounded-2xl shadow-lg p-6 space-y-5">
      {/* Price + rating header */}
      <div className="flex items-start justify-between">
        <div>
          {nightlyRate > 0 ? (
            <div className="flex items-baseline gap-1">
              <span className="text-2xl font-semibold text-foreground">${nightlyRate}</span>
              <span className="text-muted-foreground text-sm">/ night</span>
            </div>
          ) : (
            <span className="text-muted-foreground text-sm">Loading price…</span>
          )}
        </div>
        {Number.isFinite(rating) && rating > 0 && reviewCount > 0 ? (
          <div className="flex items-center gap-1 text-sm text-foreground">
            <Star className="w-4 h-4 fill-primary text-primary" />
            <span className="font-medium">{rating.toFixed(2)}</span>
            <span className="text-muted-foreground">({reviewCount} reviews)</span>
          </div>
        ) : (
          <span className="text-sm text-muted-foreground">New listing</span>
        )}
      </div>

      {/* Max guests notice */}
      {maxGuests < 16 && (
        <div className="flex items-center gap-2 px-3 py-2 bg-muted/50 rounded-lg text-xs text-muted-foreground">
          <Users className="w-3.5 h-3.5 flex-shrink-0 text-primary" />
          <span>Up to <strong className="text-foreground">{maxGuests} guests</strong></span>
        </div>
      )}

      {/* Minimum stay notice */}
      {effectiveMinStay > 1 && (
        <div className="flex items-center gap-2 px-3 py-2 bg-primary/10 rounded-lg text-xs text-primary font-medium">
          <Moon className="w-3.5 h-3.5 flex-shrink-0" />
          <span>{effectiveMinStay}-night minimum stay required</span>
        </div>
      )}

      {/* Date selector */}
      <div>
        <button
          onClick={() => setShowPicker(v => !v)}
          className="w-full flex items-center justify-between border border-border rounded-xl px-4 py-3 text-sm hover:border-primary transition-colors bg-background"
        >
          <div className="flex items-center gap-2 text-foreground">
            <CalendarDays className="w-4 h-4 text-primary" />
            {selection ? (
              <span>
                {format(selection.checkIn, "MMM d")} → {format(selection.checkOut, "MMM d, yyyy")}
                <span className="text-muted-foreground ml-2">({selection.nights} nights)</span>
              </span>
            ) : (
              <span className="text-muted-foreground">Select dates</span>
            )}
          </div>
          {showPicker ? <ChevronUp className="w-4 h-4 text-muted-foreground" /> : <ChevronDown className="w-4 h-4 text-muted-foreground" />}
        </button>

        {showPicker && (
          <div className="mt-2 border border-border rounded-xl p-3 bg-background overflow-hidden">
            <DateRangePicker
              calendarDays={calendarDays}
              onRangeChange={handleRangeChange}
              minStay={effectiveMinStay}
              minStayMap={minStayMap}
            />
          </div>
        )}
      </div>

      {/* Guest count */}
      <div className="flex items-center justify-between border border-border rounded-xl px-4 py-3">
        <div className="flex items-center gap-2 text-sm text-foreground">
          <Users className="w-4 h-4 text-primary" />
          <span>Guests</span>
        </div>
        <div className="flex items-center gap-3">
          <button
            onClick={() => setGuestCount(g => Math.max(1, g - 1))}
            className="w-7 h-7 rounded-full border border-border flex items-center justify-center text-foreground hover:border-primary transition-colors text-base leading-none"
          >
            −
          </button>
          <span className="text-sm font-medium w-4 text-center text-foreground">{guestCount}</span>
          <button
            onClick={() => setGuestCount(g => Math.min(maxGuests, g + 1))}
            className="w-7 h-7 rounded-full border border-border flex items-center justify-center text-foreground hover:border-primary transition-colors text-base leading-none"
          >
            +
          </button>
        </div>
      </div>

      {/* Price breakdown (only when dates selected) */}
      {selection && estimate && nightlyRate > 0 && (
        <div className="space-y-2 text-sm border-t border-border pt-4">
          <div className="flex justify-between text-foreground">
            <span>${nightlyRate} × {selection.nights} nights</span>
            <span>${estimate.nightlySubtotal.toLocaleString()}</span>
          </div>
          {estimate.extraGuestFee > 0 && (
            <div className="flex justify-between text-amber-700">
              <span className="flex items-center gap-1">
                <Users className="w-3.5 h-3.5" />
                {extraGuests} extra guest{extraGuests > 1 ? 's' : ''} × ${EXTRA_GUEST_FEE_PER_NIGHT}/night × {selection.nights} nights
              </span>
              <span>+${estimate.extraGuestFee.toLocaleString()}</span>
            </div>
          )}
          <div className="flex justify-between text-foreground">
            <span>Cleaning fee</span>
            <span>${estimate.cleaningFee.toLocaleString()}</span>
          </div>
          <TaxLineItems snapshot={estimate.taxSnapshot} total={estimate.taxAmount} />
          {priceRequiredFees(estimate.nightlySubtotal, customFees).map((fee) => (
            <div key={fee.id} className="flex justify-between text-foreground">
              <span>{fee.name}{fee.type === "percent" ? ` (${fee.amount}%)` : ""}</span>
              <span>${fee.computed.toFixed(2)}</span>
            </div>
          ))}
          {estimate.customFeesTotal > 0 && customFees.length === 0 && (
            <div className="flex justify-between text-foreground">
              <span>Required fees</span>
              <span>${estimate.customFeesTotal.toLocaleString()}</span>
            </div>
          )}
          <div className="flex justify-between font-semibold text-foreground border-t border-border pt-2 mt-2">
            <span>Estimated total</span>
            <span>${estimate.total.toLocaleString()}</span>
          </div>
          {selection.nights >= 30 && <p className="text-xs text-muted-foreground">For stays of 30 nights or more, contact the owner for tax/exemption review. No automatic exemption.</p>}
        </div>
      )}

      {/* Guest overage notice — shown when guest count exceeds base */}
      {guestCount > MAX_INCLUDED_GUESTS && (
        <div className="flex items-start gap-2 px-3 py-2.5 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-800">
          <Users className="w-3.5 h-3.5 text-amber-600 flex-shrink-0 mt-0.5" />
          <span>
            Base rate covers up to <strong>{MAX_INCLUDED_GUESTS} guests</strong>. You have{" "}
            <strong>{extraGuests} extra guest{extraGuests > 1 ? 's' : ''}</strong> — an additional{" "}
            <strong>${EXTRA_GUEST_FEE_PER_NIGHT}/night per guest</strong> will be added.
          </span>
        </div>
      )}

      {/* Security Deposit Hold Notice */}
      <div className="flex items-start gap-2.5 px-3 py-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-800" style={{ fontFamily: "var(--font-body)" }}>
        <ShieldCheck className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5" />
        <div>
          <span className="font-semibold">${depositAmount} security deposit hold</span> — A temporary authorization hold of ${depositAmount} will be placed on your card at checkout. This is <em>not</em> a charge; it will be released within 3–5 business days after checkout if no damages are reported.
        </div>
      </div>

      {/* Book Now CTA */}
      <Button
        onClick={handleBookNow}
        className="w-full bg-primary text-primary-foreground hover:bg-primary/90 rounded-xl py-6 text-base font-medium"
      >
        {selection ? "Book Now — No Platform Fees" : "Check Availability"}
      </Button>

      {/* Divider */}
      <div className="flex items-center gap-3 text-xs text-muted-foreground">
        <div className="flex-1 h-px bg-border" />
        <span>or</span>
        <div className="flex-1 h-px bg-border" />
      </div>

      {/* Inquiry link */}
      <button
        onClick={onInquiry}
        className="w-full text-sm text-center text-primary hover:text-primary/80 transition-colors underline underline-offset-2"
      >
        Send a direct inquiry — no platform fees
      </button>
    </div>
  );
}
