/** Owner reservations and the separate legacy payment-link-only flow. */

import { useEffect, useState, useMemo, useRef } from "react";
import { trpc } from "@/lib/trpc";
import { getStayPriceSummary } from "@/lib/manualBookingPricing";
import { parseCalendarBookingDraft } from "@/lib/calendarBooking";
import { calculateManualBookingTax } from "@/lib/manualBookingTax";
import TaxLineItems from "@/components/TaxLineItems";
import { getManualBookingAmounts, getNightlyDiscount, validateManualBookingAmounts } from "@shared/manualBookingAmounts";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Link2,
  Copy,
  CheckCircle2,
  XCircle,
  Clock,
  Camera,
  Users,
  FileText,
  CreditCard,
  Plus,
  RefreshCw,
  Trash2,
  ExternalLink,
  ChevronDown,
  ChevronUp,
  Tag,
  Shield,
  MessageSquare,
  DollarSign,
  X,
  Mail,
  Smartphone,
  Phone,
  Search,
  UserRound,
} from "lucide-react";
import { properties as staticProperties } from "@/lib/properties";
import { openGoogleMessagesWithCopiedText } from "@/lib/googleMessages";
import AdminLayout from "./AdminLayout";

// ── Helpers ────────────────────────────────────────────────────────────────

function fmt(n: number | string) {
  return Number(n).toLocaleString("en-US", { style: "currency", currency: "USD" });
}

function fmtDate(ms: number) {
  return new Date(ms).toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "short", day: "numeric", year: "numeric",
  });
}

function fmtDateTime(ms: number) {
  return new Date(ms).toLocaleString("en-US", {
    month: "short", day: "numeric", year: "numeric",
    hour: "numeric", minute: "2-digit",
  });
}

function statusBadge(status: string, expiresAt: number) {
  const expired = status === "active" && Date.now() > expiresAt;
  const s = expired ? "expired" : status;
  const map: Record<string, string> = {
    active: "bg-green-100 text-green-800",
    paid: "bg-blue-100 text-blue-800",
    expired: "bg-gray-100 text-gray-600",
    revoked: "bg-red-100 text-red-700",
  };
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium ${map[s] ?? "bg-muted text-muted-foreground"}`}>
      {s.charAt(0).toUpperCase() + s.slice(1)}
    </span>
  );
}

// ── Types ──────────────────────────────────────────────────────────────────

interface CustomLineItem {
  label: string;
  amount: number;
  kind: "charge" | "credit";
}

interface AppliedDiscount {
  id: number;
  code: string;
  label: string;
  discountAmount: number;
  usesRemaining: number;
}

interface OwnerBookingResult {
  bookingId: number;
  hostawayReservationId: string | number | null;
  status: "confirmed" | "failed" | "pending";
  totalAmount: number;
  amountPaid: number;
  balanceDue: number;
  paymentStatus: string;
  token?: string;
  alreadyCreated: boolean;
  error?: string;
}

const REQUEST_KEY_STORAGE = "rose-city-owner-booking-request-key";
function newRequestKey() {
  return globalThis.crypto.randomUUID();
}
function initialRequestKey() {
  try { return window.sessionStorage.getItem(REQUEST_KEY_STORAGE) || newRequestKey(); }
  catch { return newRequestKey(); }
}

function initialCalendarSelection() {
  // Read the query once on mount. Only the shared parser's property/date draft
  // is retained; URL pricing, guest details, modes and payment flags are ignored.
  try {
    const search = window.location.search || "";
    const params = new URLSearchParams(search);
    const requested = params.get("source") === "calendar";
    return { requested, draft: parseCalendarBookingDraft(search) };
  } catch {
    return { requested: true, draft: null };
  }
}

type CalendarPrefillStatus = "none" | "waiting" | "applied" | "invalid" | "unknown" | "blocked";

interface FormState {
  propertySlug: string;
  checkIn: string;
  checkOut: string;
  guestCount: number;
  nightlyRate: number;
  cleaningFee: number;
  discountAmount: number;
  discountMode: "fixed" | "percent";
  discountPercent: number;
  discountLabel: string;
  extraGuestFee: number;
  taxRate: number;
  taxOverride: string;
  taxNote: string;
  bypassCameraDisclosure: boolean;
  bypassGuestCount: boolean;
  bypassTermsAcceptance: boolean;
  bypassIdUpload: boolean;
  bypassAvailabilityCheck: boolean;
  adminNotes: string;
  guestName: string;
  guestEmail: string;
  guestPhone: string;
  expiryDays: number;
  securityDepositOverride: string; // string so input can be empty
  guestNote: string;
  customLineItems: CustomLineItem[];
  amountReceived: number;
  paymentReference: string;
  allowUnpaid: boolean;
  createPaymentLink: boolean;
}

const INITIAL_FORM: FormState = {
  propertySlug: "",
  checkIn: "",
  checkOut: "",
  guestCount: 2,
  nightlyRate: 0,
  cleaningFee: 125,
  discountAmount: 0,
  discountMode: "fixed",
  discountPercent: 0,
  discountLabel: "",
  extraGuestFee: 0,
  taxRate: 15,
  taxOverride: "",
  taxNote: "",
  bypassCameraDisclosure: false,
  bypassGuestCount: false,
  bypassTermsAcceptance: false,
  bypassIdUpload: false,
  bypassAvailabilityCheck: false,
  adminNotes: "",
  guestName: "",
  guestEmail: "",
  guestPhone: "",
  expiryDays: 7,
  securityDepositOverride: "",
  guestNote: "",
  customLineItems: [],
  amountReceived: 0,
  paymentReference: "",
  allowUnpaid: false,
  createPaymentLink: false,
};

// ── Component ──────────────────────────────────────────────────────────────

export default function AdminManualBookings() {
  const [form, setForm] = useState<FormState>(INITIAL_FORM);
  const [mode, setMode] = useState<"booking" | "link">("booking");
  const [requestKey, setRequestKey] = useState(initialRequestKey);
  const [bookingResult, setBookingResult] = useState<OwnerBookingResult | null>(null);
  const submitting = useRef(false);
  const requestAttempted = useRef((() => {
    try { return window.sessionStorage.getItem(REQUEST_KEY_STORAGE) === requestKey; }
    catch { return false; }
  })());
  const [generatedToken, setGeneratedToken] = useState<string | null>(null);
  const [generatedExpiry, setGeneratedExpiry] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const [showForm, setShowForm] = useState(true);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [guestSearch, setGuestSearch] = useState("");
  const [showGuestResults, setShowGuestResults] = useState(false);
  const [discountCodeInput, setDiscountCodeInput] = useState("");
  const [appliedDiscount, setAppliedDiscount] = useState<AppliedDiscount | null>(null);
  const [lastAutoFilledRateKey, setLastAutoFilledRateKey] = useState<string | null>(null);
  const [manualRateOverrideKey, setManualRateOverrideKey] = useState<string | null>(null);
  const [activeGuestIndex, setActiveGuestIndex] = useState(-1);
  // Append hooks to preserve the existing form and guest-lookup state order.
  const [calendarSelection] = useState(initialCalendarSelection);
  const [calendarPrefillStatus, setCalendarPrefillStatus] = useState<CalendarPrefillStatus>(() =>
    !calendarSelection.requested ? "none" : requestAttempted.current ? "blocked"
      : calendarSelection.draft ? "waiting" : "invalid"
  );
  const calendarPrefillHandled = useRef(!calendarSelection.draft || requestAttempted.current);

  const utils = trpc.useUtils();

  // Fetch DB properties for the dropdown
  const { data: dbProperties, error: propertiesError } = trpc.admin.listProperties.useQuery();

  useEffect(() => {
    if (calendarPrefillHandled.current || !calendarSelection.draft) return;
    // Never associate a new stay with a possibly completed prior request.
    // This guard is terminal, even if the owner later explicitly resets.
    if (requestAttempted.current) {
      calendarPrefillHandled.current = true;
      setCalendarPrefillStatus("blocked");
      return;
    }
    if (!dbProperties) return;

    calendarPrefillHandled.current = true;
    const draft = calendarSelection.draft;
    const property = dbProperties.find(p => p.slug === draft.propertySlug);
    // Admin-only/unpublished DB properties are valid; static fallbacks are not
    // sufficient to trust a property supplied by a URL.
    if (!property) {
      setCalendarPrefillStatus("unknown");
      return;
    }
    const cleaningFee = property.cleaningFee == null ? INITIAL_FORM.cleaningFee : Number(property.cleaningFee);
    setForm(prev => ({
      ...prev,
      propertySlug: property.slug,
      checkIn: draft.checkIn,
      checkOut: draft.checkOut,
      cleaningFee: Number.isFinite(cleaningFee) && cleaningFee >= 0 ? cleaningFee : INITIAL_FORM.cleaningFee,
    }));
    setLastAutoFilledRateKey(null);
    setManualRateOverrideKey(null);
    setCalendarPrefillStatus("applied");
    // Existing availability/rate queries load Hostaway prices on the next render.
  }, [calendarSelection, dbProperties]);

  // List all manual booking links
  const { data: links, isLoading: linksLoading } = trpc.admin.listManualBookingLinks.useQuery();

  // Search the private Hostaway guest directory only after at least two characters.
  const { data: guestMatches, isFetching: guestSearchLoading, error: guestSearchError, refetch: retryGuestSearch } = trpc.admin.searchGuestProfiles.useQuery(
    { query: guestSearch.trim() },
    { enabled: guestSearch.trim().length >= 2 && showGuestResults, staleTime: 30_000 }
  );
  const { data: guestSyncStatus, isLoading: guestSyncStatusLoading, error: guestSyncStatusError } = trpc.admin.getGuestSyncStatus.useQuery(undefined, { refetchInterval: 30_000 });
  const syncGuestsMutation = trpc.admin.syncHostawayGuests.useMutation({
    onSuccess: () => {
      void utils.admin.searchGuestProfiles.invalidate();
      void utils.admin.getGuestSyncStatus.invalidate();
    },
    onError: () => {
      // A failed import may have saved some contacts before failing.
      void utils.admin.searchGuestProfiles.invalidate();
      void utils.admin.getGuestSyncStatus.invalidate();
    },
  });
  const selectableGuestMatches = guestSearch.trim().length >= 2 && !guestSearchLoading && !guestSearchError
    ? guestMatches ?? [] : [];

  // ── Real-time availability check ──────────────────────────────────────────
  // Fires as soon as property + checkIn + checkOut are all filled in.
  // Uses the same calendar procedure the booking calendar uses, which overlays
  // both Hostaway data and recent DB bookings.
  const canCheckAvailability = !!(form.propertySlug && form.checkIn && form.checkOut && form.checkIn < form.checkOut);
  const { data: availData, isFetching: availFetching } = trpc.hostaway.calendar.useQuery(
    {
      propertyId: form.propertySlug,
      startDate: form.checkIn,
      endDate: form.checkOut,
    },
    { enabled: canCheckAvailability, staleTime: 30_000 }
  );

  const liveRateKey = canCheckAvailability
    ? `${form.propertySlug}|${form.checkIn}|${form.checkOut}`
    : null;
  const livePriceSummary = useMemo(
    () => getStayPriceSummary(availData?.days, form.checkIn, form.checkOut),
    [availData?.days, form.checkIn, form.checkOut]
  );

  // Load current Hostaway pricing as soon as complete dates are selected.
  // A rate edited by the owner for these same dates is never overwritten.
  useEffect(() => {
    if (!liveRateKey || !livePriceSummary || availFetching) return;
    if (manualRateOverrideKey === liveRateKey || lastAutoFilledRateKey === liveRateKey) return;

    setForm((prev) => ({ ...prev, nightlyRate: livePriceSummary.nightlyRate }));
    setLastAutoFilledRateKey(liveRateKey);
  }, [availFetching, lastAutoFilledRateKey, livePriceSummary, liveRateKey, manualRateOverrideKey]);

  const blockedStayDates = useMemo(() => {
    if (!availData?.days || !form.checkIn || !form.checkOut) return [];
    const stayDates = new Set<string>();
    let cur = form.checkIn;
    while (cur < form.checkOut) {
      stayDates.add(cur);
      const d = new Date(cur + "T12:00:00Z");
      d.setUTCDate(d.getUTCDate() + 1);
      cur = d.toISOString().slice(0, 10);
    }
    return availData.days.filter(
      (d: { date: string; isAvailable: boolean; status: string }) =>
        stayDates.has(d.date) && (!d.isAvailable || d.status !== "available")
    );
  }, [availData, form.checkIn, form.checkOut]);

  // Create mutation
  const createMutation = trpc.admin.createManualBookingLink.useMutation({
    onSuccess: (data) => {
      setGeneratedToken(data.token);
      setGeneratedExpiry(data.expiresAt);
      utils.admin.listManualBookingLinks.invalidate();
      toast.success("Booking link created!");
    },
    onError: (err) => {
      toast.error(err.message || "Failed to create booking link");
    },
  });

  const createBookingMutation = trpc.ownerBookings.create.useMutation({
    onSuccess: (data) => {
      setBookingResult(data);
      setGeneratedToken(data.token ?? null);
      setGeneratedExpiry(null);
      void utils.admin.listBookings.invalidate();
      void utils.admin.listManualBookingLinks.invalidate();
      void utils.admin.getReservationsForCalendar.invalidate();
      void utils.hostaway.calendar.invalidate();
      if (data.status === "confirmed") {
        renewRequestKey();
        toast.success(data.alreadyCreated ? "Existing Hostaway booking retrieved — no duplicate created." : "Booking confirmed in Hostaway. Creating here did not charge a card; check Hostaway auto-payment rules.");
        if (data.error) toast.warning(`Booking exists — do not recreate it. ${data.error}`);
      } else {
        toast.warning(data.error || "Reservation not confirmed. Check Hostaway before starting a new request. Retry only the existing request to retrieve its outcome.");
      }
    },
    onError: (error) => toast.error(`${error.message || "Booking request failed"}. Retry with the same request key to avoid duplicates.`),
    onSettled: () => { submitting.current = false; },
  });

  const createBalanceLink = trpc.ownerBookings.createPaymentLink.useMutation({
    onSuccess: (data) => {
      setGeneratedToken(data.token);
      setGeneratedExpiry(data.expiresAt);
      setBookingResult(prev => prev?.error?.startsWith("Reservation created. Payment link not created:")
        ? { ...prev, error: undefined }
        : prev);
      void utils.admin.listManualBookingLinks.invalidate();
      toast.success("Balance payment link created. No card was charged.");
    },
    onError: (error) => toast.error(error.message || "Failed to generate a balance payment link"),
  });

  const applyDiscountMutation = trpc.discountCodes.validate.useMutation({
    onSuccess: (discount) => {
      setAppliedDiscount(discount);
      setDiscountCodeInput(discount.code);
      set("discountAmount", discount.discountAmount);
      set("discountMode", "fixed");
      toast.success(`${discount.code} applied — saving ${fmt(discount.discountAmount)}`);
    },
    onError: (error) => toast.error(error.message || "That discount code cannot be applied"),
  });

  // Revoke mutation
  const revokeMutation = trpc.admin.revokeManualBookingLink.useMutation({
    onSuccess: () => {
      utils.admin.listManualBookingLinks.invalidate();
      toast.success("Link revoked");
    },
    onError: () => toast.error("Failed to revoke link"),
  });

  // ── Computed pricing ──────────────────────────────────────────────────────

  const nights = useMemo(() => {
    if (!form.checkIn || !form.checkOut) return 0;
    const diff = new Date(form.checkOut).getTime() - new Date(form.checkIn).getTime();
    return Math.max(0, Math.round(diff / (1000 * 60 * 60 * 24)));
  }, [form.checkIn, form.checkOut]);

  const subtotal = Math.round(form.nightlyRate * nights * 100) / 100;
  const discountAmount = getNightlyDiscount(subtotal, form.discountMode,
    form.discountMode === "percent" ? form.discountPercent : form.discountAmount);
  const signedLineItems = form.customLineItems.map(item => ({
    label: item.label.trim(), amount: item.kind === "credit" ? -Math.abs(item.amount) : Math.abs(item.amount),
  }));
  const { taxAmount, taxMode, taxSnapshot } = calculateManualBookingTax({ subtotal, discountAmount,
    cleaningFee: form.cleaningFee, extraGuestFee: form.extraGuestFee, customLineItems: signedLineItems,
    taxRate: form.taxRate, taxOverride: form.taxOverride, taxNote: form.taxNote });
  const pricingInput = { nightlyRate: form.nightlyRate, nights, cleaningFee: form.cleaningFee,
    extraGuestFee: form.extraGuestFee, discountAmount, taxAmount, customLineItems: signedLineItems };
  const total = getManualBookingAmounts(pricingInput).total;
  const balanceDue = Math.round((total - form.amountReceived) * 100) / 100;
  const isSubmitting = createMutation.isPending || createBookingMutation.isPending;
  const bookingConfirmed = bookingResult?.status === "confirmed";

  // Managed codes must be checked again if the priced stay or guest changes.
  useEffect(() => {
    if (!appliedDiscount) return;
    setAppliedDiscount(null);
    setDiscountCodeInput("");
    setForm(prev => ({ ...prev, discountAmount: 0 }));
  }, [subtotal, form.guestEmail, form.propertySlug]);

  // ── Handlers ──────────────────────────────────────────────────────────────

  function set<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm(prev => ({ ...prev, [key]: value }));
  }

  function handlePropertyChange(slug: string) {
    set("propertySlug", slug);
    setLastAutoFilledRateKey(null);
    setManualRateOverrideKey(null);
    // Auto-fill cleaning fee from DB or static
    const dbProp = dbProperties?.find(p => p.slug === slug);
    if (dbProp?.cleaningFee != null) {
      set("cleaningFee", Number(dbProp.cleaningFee));
    }
  }

  function handleDateChange(key: "checkIn" | "checkOut", value: string) {
    set(key, value);
    setLastAutoFilledRateKey(null);
    setManualRateOverrideKey(null);
  }

  function useLiveNightlyRate() {
    if (!livePriceSummary || !liveRateKey) return;
    set("nightlyRate", livePriceSummary.nightlyRate);
    setManualRateOverrideKey(null);
    setLastAutoFilledRateKey(liveRateKey);
  }

  function openGoogleMessages(message: string) {
    void openGoogleMessagesWithCopiedText(message).then(() => {
      toast.success("Message copied. Choose the guest in Google Messages, then paste and send.");
    });
  }

  function addCustomLineItem(kind: "charge" | "credit" = "charge") {
    setForm(prev => ({
      ...prev,
      customLineItems: [...prev.customLineItems, { label: "", amount: 0, kind }],
    }));
  }

  function updateCustomLineItem(index: number, field: keyof CustomLineItem, value: string | number) {
    setForm(prev => {
      const updated = [...prev.customLineItems];
      updated[index] = { ...updated[index], [field]: value };
      return { ...prev, customLineItems: updated };
    });
  }

  function removeCustomLineItem(index: number) {
    setForm(prev => ({
      ...prev,
      customLineItems: prev.customLineItems.filter((_, i) => i !== index),
    }));
  }

  function selectGuest(profile: { id: number; fullName: string; email: string | null; phone: string | null }) {
    setForm(prev => ({
      ...prev,
      guestName: profile.fullName,
      guestEmail: profile.email ?? "",
      guestPhone: profile.phone ?? "",
    }));
    setGuestSearch(profile.fullName);
    setShowGuestResults(false);
    setActiveGuestIndex(-1);
    toast.success(profile.email && profile.phone
      ? `${profile.fullName}'s details were added to this stay`
      : `${profile.fullName} selected. Please enter any missing email or phone.`);
  }

  function applyDiscountCode() {
    if (!discountCodeInput.trim()) return toast.error("Enter a discount code");
    if (!form.guestEmail) return toast.error("Enter or select the guest email before applying a code");
    if (!form.propertySlug) return toast.error("Select a property before applying a code");
    if (subtotal <= 0) return toast.error("Enter dates and a nightly rate before applying a code");
    applyDiscountMutation.mutate({
      code: discountCodeInput.trim(),
      guestEmail: form.guestEmail,
      nightlySubtotal: subtotal,
      propertyId: form.propertySlug,
    });
  }

  function removeAppliedDiscount() {
    setAppliedDiscount(null);
    setDiscountCodeInput("");
    set("discountAmount", 0);
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (isSubmitting || submitting.current || bookingConfirmed) return;
    if (!form.propertySlug) return toast.error("Select a property");
    if (!form.checkIn || !form.checkOut) return toast.error("Select check-in and check-out dates");
    if (nights < 1) return toast.error("Check-out must be after check-in");
    if (form.nightlyRate < 0) return toast.error("Nightly rate cannot be negative");
    if (form.discountMode === "percent" && (form.discountPercent < 0 || form.discountPercent > 100)) {
      return toast.error("Percentage discount must be between 0% and 100%");
    }
    if (taxMode === "custom" && !(form.taxNote ?? "").trim()) return toast.error("Enter a tax override reason or exemption documentation details (including for $0 tax)");
    try { validateManualBookingAmounts(pricingInput, { allowZero: mode === "booking" }); }
    catch (error) { return toast.error((error as Error).message); }

    if (mode === "booking") {
      if (!form.guestName.trim() || !form.guestEmail.trim()) return toast.error("Guest name and email are required to create a booking");
      if (!Number.isFinite(form.amountReceived) || form.amountReceived < 0 || Math.abs(Math.round(form.amountReceived * 100) / 100 - form.amountReceived) > 0.00000001) {
        return toast.error("Amount received must be a nonnegative amount with no more than two decimal places");
      }
      if (balanceDue < 0) return toast.error("Amount received cannot exceed the reservation total");
      if (form.amountReceived > 0 && !form.paymentReference.trim()) return toast.error("Enter a payment reference for money already received");
      if (balanceDue > 0 && !form.allowUnpaid) return toast.error("Explicitly allow an unpaid balance before creating this booking");
      if (form.createPaymentLink && balanceDue > 0 && balanceDue < 0.5) return toast.error("A payment link requires an outstanding balance of at least $0.50");
      // A timed-out first request may itself block these dates. The server retrieves
      // the existing request outcome before doing any occupancy check or new POST.
      if (blockedStayDates.length > 0 && !requestAttempted.current) return toast.error("These dates have conflicts. Resolve them before creating an actual booking; availability cannot be overridden");
    }

    const prop = staticProperties.find(p => p.id === form.propertySlug)
      || dbProperties?.find(p => p.slug === form.propertySlug);
    const propName = (prop as any)?.name || form.propertySlug;
    const rawHostawayId = dbProperties?.find(p => p.slug === form.propertySlug)?.hostawayListingId;
    const hostawayListingId = rawHostawayId != null ? Number(rawHostawayId) : undefined;

    const depositOverride = form.securityDepositOverride !== ""
      ? Number(form.securityDepositOverride)
      : undefined;

    const input = {
      propertySlug: form.propertySlug,
      propertyName: propName,
      hostawayListingId,
      checkIn: new Date(form.checkIn).getTime(),
      checkOut: new Date(form.checkOut).getTime(),
      nights,
      guestCount: form.guestCount,
      nightlyRate: form.nightlyRate,
      cleaningFee: form.cleaningFee,
      discountAmount,
      discountCodeId: appliedDiscount?.id,
      discountLabel: discountAmount > 0
        ? (appliedDiscount?.label || form.discountLabel.trim() || (form.discountMode === "percent" ? `${form.discountPercent}% nightly discount` : "Nightly discount"))
        : undefined,
      extraGuestFee: form.extraGuestFee,
      taxAmount,
      taxMode,
      taxNote: taxMode === "custom" ? (form.taxNote ?? "").trim() : undefined,
      totalAmount: total,
      bypassCameraDisclosure: form.bypassCameraDisclosure,
      bypassGuestCount: form.bypassGuestCount,
      bypassTermsAcceptance: form.bypassTermsAcceptance,
      bypassIdUpload: form.bypassIdUpload,
      bypassAvailabilityCheck: mode === "link" && form.bypassAvailabilityCheck,
      adminNotes: form.adminNotes || undefined,
      guestName: form.guestName.trim() || undefined,
      guestEmail: form.guestEmail.trim() || undefined,
      guestPhone: form.guestPhone || undefined,
      expiryDays: form.expiryDays,
      securityDepositOverride: depositOverride,
      guestNote: form.guestNote || undefined,
      customLineItems: signedLineItems.length > 0 ? signedLineItems : undefined,
    };

    if (mode === "link") {
      createMutation.mutate(input);
      return;
    }

    if (!window.confirm(`Create an actual Hostaway booking?\n\nGuest: ${form.guestName.trim()} (${form.guestEmail.trim()})\nProperty: ${propName}\nDates: ${form.checkIn} → ${form.checkOut}\nReservation total: ${fmt(total)}\nAmount received: ${fmt(form.amountReceived)}\nBalance due: ${fmt(balanceDue)}\n\nThe dates will be blocked in Hostaway even if this booking is unpaid.\nCreating here does not charge a card. Hostaway auto-payment rules may still schedule collection. Use one collection channel only.\n\nConfirm only if you intend to create this reservation.`)) return;

    try { window.sessionStorage.setItem(REQUEST_KEY_STORAGE, requestKey); } catch { /* Retain the key in component state when storage is unavailable. */ }
    submitting.current = true;
    requestAttempted.current = true;
    createBookingMutation.mutate({
      ...input,
      guestName: form.guestName.trim(),
      guestEmail: form.guestEmail.trim(),
      requestKey,
      amountReceived: form.amountReceived,
      paymentReference: form.paymentReference.trim() || undefined,
      allowUnpaid: balanceDue > 0 && form.allowUnpaid,
      createPaymentLink: balanceDue > 0 && form.createPaymentLink,
    });
  }

  function copyLink() {
    if (!generatedToken) return;
    const url = `${window.location.origin}/booking/pay/${generatedToken}`;
    navigator.clipboard.writeText(url).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }

  function renewRequestKey() {
    const key = newRequestKey();
    setRequestKey(key);
    requestAttempted.current = false;
    try { window.sessionStorage.removeItem(REQUEST_KEY_STORAGE); } catch { /* Storage is optional. */ }
  }

  function resetForm() {
    if (isSubmitting || createBalanceLink.isPending) return;
    if (requestAttempted.current && !bookingConfirmed && !window.confirm("This reservation request is not confirmed. Resetting starts a new request key and can create a duplicate if the previous request completed in Hostaway. Check Hostaway or retry the existing request first. Reset anyway?")) return;
    calendarPrefillHandled.current = true;
    setCalendarPrefillStatus("none");
    setForm(INITIAL_FORM);
    setAppliedDiscount(null);
    setDiscountCodeInput("");
    setGeneratedToken(null);
    setGeneratedExpiry(null);
    setBookingResult(null);
    setGuestSearch("");
    setShowGuestResults(false);
    setActiveGuestIndex(-1);
    setLastAutoFilledRateKey(null);
    setManualRateOverrideKey(null);
    renewRequestKey();
  }

  // ── Render ─────────────────────────────────────────────────────────────────

  const allProperties = useMemo(() => {
    const slugs = new Set<string>();
    const result: { slug: string; name: string }[] = [];
    (dbProperties ?? []).forEach(p => {
      if (!slugs.has(p.slug)) { slugs.add(p.slug); result.push({ slug: p.slug, name: Number(p.active) === 0 ? `${p.name} (Private / unpublished)` : p.name }); }
    });
    staticProperties.forEach(p => {
      const id = String(p.id);
      if (!slugs.has(id)) { slugs.add(id); result.push({ slug: id, name: p.name }); }
    });
    return result;
  }, [dbProperties]);

  return (
    <AdminLayout>
      <div className="p-6 max-w-4xl mx-auto space-y-8">

        {/* ── Header ── */}
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-semibold text-foreground" style={{ fontFamily: "var(--font-display)" }}>
              Create a Manual Booking
            </h1>
            <p className="text-sm text-muted-foreground mt-1" style={{ fontFamily: "var(--font-body)" }}>
              Create an actual Hostaway reservation now, including unpaid or complimentary stays. Payment links are optional and do not charge a card automatically.
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setShowForm(f => !f)}
            className="gap-2"
          >
            {showForm ? <ChevronUp className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
            {showForm ? "Hide Form" : "Show Form"}
          </Button>
        </div>

        {calendarPrefillStatus === "applied" && !bookingResult && !generatedToken && !requestAttempted.current && (
          <div role="status" className="rounded-lg border border-blue-200 bg-blue-50 p-4 text-sm text-blue-900">
            Selected from Master Calendar — review availability, pricing and guest details before creating. No reservation has been created.
          </div>
        )}
        {calendarPrefillStatus === "waiting" && (
          <div role={propertiesError ? "alert" : "status"} className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            {propertiesError
              ? "Could not verify the calendar property. No selection was applied. Check your owner sign-in and retry loading this page, or select the property and dates manually."
              : "Verifying the Master Calendar selection against your properties. No reservation has been created."}
          </div>
        )}
        {(calendarPrefillStatus === "invalid" || calendarPrefillStatus === "unknown") && (
          <div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            {calendarPrefillStatus === "unknown"
              ? "The calendar property could not be found. No selection was applied. Return to Master Calendar or select a property and dates manually."
              : "The calendar selection is invalid or incomplete. No selection was applied. Return to Master Calendar or select a property and valid dates manually."}
          </div>
        )}
        {calendarPrefillStatus === "blocked" && (
          <div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            Calendar selection was not applied because an existing reservation request is unresolved. Retry the existing request using its original details and request key, or check Hostaway before explicitly choosing Reset. This calendar selection has not created a reservation.
          </div>
        )}

        {/* ── Create Form ── */}
        {showForm && (
          <form onSubmit={handleSubmit} className="bg-background border border-border rounded-2xl p-6 space-y-6">
            <fieldset disabled={isSubmitting || bookingConfirmed} className="space-y-6 min-w-0">
            <h2 className="text-base font-semibold text-foreground" style={{ fontFamily: "var(--font-body)" }}>
              {mode === "booking" ? "Create Booking — Actual Hostaway Reservation" : "Payment Link Only — No Reservation Yet"}
            </h2>
            <div className="grid sm:grid-cols-2 gap-3" role="group" aria-label="Manual booking mode">
              <Button type="button" variant={mode === "booking" ? "default" : "outline"} aria-pressed={mode === "booking"}
                onClick={() => { setMode("booking"); setGeneratedToken(null); setGeneratedExpiry(null); }}>
                Create Booking (default)
              </Button>
              <Button type="button" variant={mode === "link" ? "default" : "outline"} aria-pressed={mode === "link"}
                onClick={() => { setMode("link"); setGeneratedToken(null); setGeneratedExpiry(null); }}>
                Payment Link Only
              </Button>
            </div>
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
              {mode === "booking"
                ? "Creates and blocks dates in Hostaway even when unpaid. You will review and explicitly confirm before creation. Creating here does not charge a card. Hostaway auto-payment rules may still schedule collection. Use one collection channel only."
                : "Creates a payment request only; dates are not reserved now. The reservation is confirmed only after payment succeeds."}
            </div>

            {/* Property + Dates + Guests */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-muted-foreground mb-1.5">Property *</label>
                <select
                  value={form.propertySlug}
                  onChange={e => handlePropertyChange(e.target.value)}
                  className="w-full h-10 rounded-lg border border-input bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/50"
                  required
                >
                  <option value="">Select a property…</option>
                  {allProperties.map(p => (
                    <option key={p.slug} value={p.slug}>{p.name}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-muted-foreground mb-1.5">Check-In *</label>
                <Input
                  type="date"
                  value={form.checkIn}
                  onChange={e => handleDateChange("checkIn", e.target.value)}
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-muted-foreground mb-1.5">Check-Out *</label>
                <Input
                  type="date"
                  value={form.checkOut}
                  onChange={e => handleDateChange("checkOut", e.target.value)}
                  min={form.checkIn || undefined}
                  required
                />
              </div>

            </div>

            {/* ── Availability Warning Banner ── */}
            {canCheckAvailability && (
              <div>
                {availFetching && (
                  <div className="flex items-center gap-2 text-xs text-muted-foreground py-2">
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    Checking availability in Hostaway…
                  </div>
                )}
                {!availFetching && blockedStayDates.length > 0 && (
                  <div className="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800">
                    <p className="font-semibold mb-1">⚠️ Dates have conflicts in Hostaway</p>
                    <p className="text-xs text-red-700 mb-2">
                      {mode === "booking"
                        ? "The following nights are already reserved or blocked. Resolve conflicts before creating an actual booking. Occupied or blocked dates cannot be overridden here."
                        : "The following nights are already reserved or blocked. You can still generate the link, but the guest will be blocked from paying unless you explicitly override availability."}
                    </p>
                    <ul className="text-xs space-y-0.5">
                      {blockedStayDates.map((d: { date: string; status: string }) => (
                        <li key={d.date}>
                          {new Date(d.date + "T12:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" })}
                          {" "}<span className="opacity-70">({d.status})</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {!availFetching && blockedStayDates.length === 0 && availData?.days && (
                  <div className="flex items-center gap-2 text-xs text-green-700 py-1">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    All dates are available in Hostaway
                  </div>
                )}
              </div>
            )}

            {/* Guests + Expiry */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-muted-foreground mb-1.5">Guests *</label>
                <Input
                  type="number"
                  min={1}
                  max={20}
                  value={form.guestCount}
                  onChange={e => set("guestCount", Number(e.target.value))}
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-muted-foreground mb-1.5">Link Expires In (days)</label>
                <Input
                  type="number"
                  min={1}
                  max={30}
                  value={form.expiryDays}
                  onChange={e => set("expiryDays", Number(e.target.value))}
                />
              </div>
            </div>

            {/* Pricing */}
            <div>
              <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-3">Pricing</h3>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <label className="block text-xs font-medium text-muted-foreground">Nightly Rate ($) *</label>
                    {livePriceSummary && !availFetching && (
                      <button
                        type="button"
                        onClick={useLiveNightlyRate}
                        className="text-[11px] font-medium text-primary hover:underline"
                      >
                        Use live rate
                      </button>
                    )}
                  </div>
                  <Input
                    type="number"
                    min={0}
                    step={0.01}
                    value={form.nightlyRate}
                    onChange={e => {
                      set("nightlyRate", Number(e.target.value));
                      if (liveRateKey) setManualRateOverrideKey(liveRateKey);
                    }}
                    placeholder="0.00"
                    required
                  />
                  {availFetching && canCheckAvailability && (
                    <p className="mt-1.5 flex items-center gap-1 text-[11px] text-muted-foreground">
                      <RefreshCw className="h-3 w-3 animate-spin" /> Loading live Hostaway rate…
                    </p>
                  )}
                  {!availFetching && livePriceSummary && (
                    <p className="mt-1.5 text-[11px] text-green-700">
                      Live Hostaway average: <strong>{fmt(livePriceSummary.nightlyRate)}/night</strong>
                      {manualRateOverrideKey === liveRateKey ? " — custom rate in use" : " — loaded automatically"}
                    </p>
                  )}
                  {!availFetching && canCheckAvailability && !livePriceSummary && availData?.days && (
                    <p className="mt-1.5 text-[11px] text-amber-700">No complete live rate is available for these dates. Enter a custom rate.</p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-muted-foreground mb-1.5">Cleaning Fee ($)</label>
                  <Input
                    type="number"
                    min={0}
                    step={0.01}
                    value={form.cleaningFee}
                    onChange={e => set("cleaningFee", Number(e.target.value))}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-muted-foreground mb-1.5">Extra Guest Fee ($)</label>
                  <Input
                    type="number"
                    min={0}
                    step={0.01}
                    value={form.extraGuestFee}
                    onChange={e => set("extraGuestFee", Number(e.target.value))}
                    placeholder="0.00"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-muted-foreground mb-1.5">Nightly Discount</label>
                  <div className="flex gap-2">
                    <select aria-label="Discount type" value={form.discountMode} disabled={!!appliedDiscount}
                      onChange={e => set("discountMode", e.target.value as "fixed" | "percent")}
                      className="rounded-md border border-border bg-background text-foreground px-2 text-sm">
                      <option value="fixed">Dollars ($)</option><option value="percent">Percent (%)</option>
                    </select>
                    <Input type="number" min={0} max={form.discountMode === "percent" ? 100 : undefined} step={0.01}
                      aria-label="Nightly discount amount" disabled={!!appliedDiscount}
                      value={form.discountMode === "percent" ? form.discountPercent : form.discountAmount}
                      onChange={e => set(form.discountMode === "percent" ? "discountPercent" : "discountAmount", Number(e.target.value))} />
                  </div>
                  <p className="text-[11px] text-muted-foreground mt-1">Applies to nights only. Use a custom credit to reduce any other charge.</p>
                </div>
                {discountAmount > 0 && (
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-muted-foreground mb-1.5">
                      Discount Label <span className="text-muted-foreground/70">(shown to guest)</span>
                    </label>
                    <Input
                      value={form.discountLabel}
                      onChange={e => set("discountLabel", e.target.value)}
                      placeholder="e.g. Welcome Back 10%, Returning Guest Rate"
                    />
                  </div>
                )}
                <div>
                  <label className="block text-xs font-medium text-muted-foreground mb-1.5">Tax Rate (%)</label>
                  <Input
                    type="number"
                    min={0}
                    max={30}
                    step={0.01}
                    value={form.taxRate}
                    onChange={e => set("taxRate", Number(e.target.value))}
                    disabled={form.taxOverride !== ""}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-muted-foreground mb-1.5">Custom Tax Amount ($) — optional</label>
                  <Input type="number" min={0} step={0.01} value={form.taxOverride}
                    onChange={e => set("taxOverride", e.target.value)} placeholder="Leave blank to calculate from rate" />
                  <p className="text-[11px] text-muted-foreground mt-1">Owner override; credits do not automatically waive taxes.</p>
                </div>
                {taxMode === "custom" && <label className="sm:col-span-2 block text-xs font-medium text-muted-foreground">
                  Tax override reason / exemption documentation *
                  <Textarea value={form.taxNote ?? ""} onChange={e => set("taxNote", e.target.value)} required maxLength={1000}
                    placeholder="Explain the custom rate/amount, including evidence for any $0 tax or exemption." className="mt-1.5" />
                </label>}
              </div>
              <p className="text-xs text-muted-foreground mt-3">Standard tax is Texas state 6% + Tyler city 7% + Tyler additional 2% = 15%, on net nightly rent, cleaning, extra guests and positive custom lodging charges. Custom payment credits do not reduce taxable lodging automatically. Unrelated/non-lodging items need an explicit custom tax override and reason; do not apply a blanket extra sales tax. Deposit holds are not taxed. The server verifies the final calculation.</p>
              {nights >= 30 && <p className="text-xs text-amber-800 mt-2">30+ nights: review tax/exemption eligibility with supporting documentation. No automatic exemption is applied.</p>}

              <div className="mt-4 rounded-lg border border-primary/20 bg-primary/5 p-3">
                <label className="block text-xs font-semibold text-foreground mb-2">Loyalty / Discount Code</label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <Input
                    value={discountCodeInput}
                    onChange={e => {
                      setDiscountCodeInput(e.target.value.toUpperCase());
                      if (appliedDiscount) setAppliedDiscount(null);
                    }}
                    placeholder="e.g. WELCOMEBACK10"
                    className="font-mono uppercase"
                    disabled={!!appliedDiscount}
                  />
                  {appliedDiscount ? (
                    <Button type="button" variant="outline" onClick={removeAppliedDiscount}>Remove</Button>
                  ) : (
                    <Button type="button" variant="outline" onClick={applyDiscountCode} disabled={applyDiscountMutation.isPending}>
                      {applyDiscountMutation.isPending ? "Checking…" : "Apply Code"}
                    </Button>
                  )}
                </div>
                {appliedDiscount ? (
                  <p className="mt-2 text-xs text-green-700">
                    <strong>{appliedDiscount.code}</strong> — {appliedDiscount.label}; saving {fmt(appliedDiscount.discountAmount)} on the nightly subtotal. {appliedDiscount.usesRemaining} use{appliedDiscount.usesRemaining === 1 ? "" : "s"} remaining for this guest.
                  </p>
                ) : (
                  <p className="mt-2 text-xs text-muted-foreground">Apply a managed loyalty code to preserve its guest-use limit and show a named discount on the payment page.</p>
                )}
              </div>

              {/* Live price breakdown */}
              {nights > 0 && (
                <div className="mt-4 p-4 bg-muted/40 rounded-xl space-y-1.5 text-sm">
                  <div className="flex justify-between text-muted-foreground">
                    <span>{fmt(form.nightlyRate)} × {nights} night{nights !== 1 ? "s" : ""}</span>
                    <span>{fmt(subtotal)}</span>
                  </div>
                  {form.cleaningFee > 0 && (
                    <div className="flex justify-between text-muted-foreground">
                      <span>Cleaning fee</span>
                      <span>{fmt(form.cleaningFee)}</span>
                    </div>
                  )}
                  {form.extraGuestFee > 0 && (
                    <div className="flex justify-between text-muted-foreground">
                      <span>Extra guest fee</span>
                      <span>{fmt(form.extraGuestFee)}</span>
                    </div>
                  )}
                  {signedLineItems.map((item, i) => item.amount !== 0 && item.label && (
                    <div key={i} className={`flex justify-between ${item.amount < 0 ? "text-green-700" : "text-muted-foreground"}`}>
                      <span>{item.label}</span>
                      <span>{item.amount < 0 ? "−" : ""}{fmt(Math.abs(item.amount))}</span>
                    </div>
                  ))}
                  {discountAmount > 0 && (
                    <div className="flex justify-between text-green-700">
                      <span className="flex items-center gap-1"><Tag className="w-3.5 h-3.5" /> {appliedDiscount?.label || form.discountLabel.trim() || (form.discountMode === "percent" ? `${form.discountPercent}% nightly discount` : "Nightly discount")}</span>
                      <span>−{fmt(discountAmount)}</span>
                    </div>
                  )}
                  <TaxLineItems snapshot={taxSnapshot} total={Number.isFinite(taxAmount) && taxAmount >= 0 ? taxAmount : 0} />
                  <div className="flex justify-between font-semibold text-foreground pt-1.5 border-t border-border">
                    <span>{mode === "booking" ? "Reservation total" : "Guest pays"}</span>
                    <span>{fmt(total)}</span>
                  </div>
                </div>
              )}
            </div>

            {mode === "booking" && (
              <section className="rounded-xl border border-border bg-muted/20 p-4 space-y-4" aria-label="Owner payment accounting">
                <h3 className="text-sm font-semibold text-foreground">Payment received & outstanding balance</h3>
                <p className="text-xs text-muted-foreground">Record money already received outside this checkout, not a future payment or credit. Creating a booking does not charge the guest or authorize a deposit hold.</p>
                <div className="grid sm:grid-cols-2 gap-4">
                  <label className="grid gap-1.5 text-xs font-medium text-muted-foreground">
                    Amount received ($)
                    <Input type="number" min={0} step={0.01} value={form.amountReceived}
                      onChange={e => set("amountReceived", Number(e.target.value))} />
                  </label>
                  <label className="grid gap-1.5 text-xs font-medium text-muted-foreground">
                    Payment reference {form.amountReceived > 0 ? "*" : "(optional when $0 received)"}
                    <Input value={form.paymentReference} onChange={e => set("paymentReference", e.target.value)}
                      required={form.amountReceived > 0} placeholder="e.g. Cash receipt, bank transfer reference" />
                  </label>
                </div>
                <dl className="grid sm:grid-cols-3 gap-3 text-sm">
                  <div><dt className="text-muted-foreground">Reservation total</dt><dd className="font-semibold">{fmt(total)}</dd></div>
                  <div><dt className="text-muted-foreground">Amount received</dt><dd className="font-semibold">{fmt(form.amountReceived)}</dd></div>
                  <div><dt className="text-muted-foreground">Balance due</dt><dd className="font-semibold">{fmt(balanceDue)}</dd></div>
                </dl>
                {total === 0 && <p className="text-xs text-green-700">Complimentary reservation — no payment due.</p>}
                {balanceDue > 0 && (
                  <label className="flex items-start gap-2 text-sm font-medium text-amber-900">
                    <input type="checkbox" checked={form.allowUnpaid} onChange={e => set("allowUnpaid", e.target.checked)} className="mt-0.5 accent-primary" />
                    I explicitly allow this unpaid balance and understand the dates will still be blocked in Hostaway.
                  </label>
                )}
                <label className="flex items-start gap-2 text-sm text-foreground">
                  <input type="checkbox" checked={form.createPaymentLink} disabled={balanceDue <= 0}
                    onChange={e => set("createPaymentLink", e.target.checked)} className="mt-0.5 accent-primary" />
                  Also generate an optional payment link for the outstanding balance (minimum $0.50).
                </label>
                <p className="text-xs text-muted-foreground">Website balance links are available only when Hostaway balance checks pass and no native collection is scheduled. Use one collection channel only.</p>
              </section>
            )}

            {/* Custom Line Items */}
            <div>
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                  Custom Charges & Credits
                </h3>
                <div className="flex gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={() => addCustomLineItem("charge")} className="gap-1.5 text-xs h-7">
                    <Plus className="w-3.5 h-3.5" />Add Charge
                  </Button>
                  <Button type="button" variant="outline" size="sm" onClick={() => addCustomLineItem("credit")} className="gap-1.5 text-xs h-7 text-green-700">
                    <Plus className="w-3.5 h-3.5" />Add Credit
                  </Button>
                </div>
              </div>
              {form.customLineItems.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  Add any named charge or credit, such as a pet fee, waived cleaning fee, or courtesy credit. Credits reduce the amount collected; they are not refunds or proof of payment elsewhere.
                </p>
              ) : (
                <div className="space-y-2">
                  {form.customLineItems.map((item, i) => (
                    <div key={i} className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
                      <select aria-label="Adjustment type" value={item.kind} onChange={e => updateCustomLineItem(i, "kind", e.target.value)} className="rounded-md border border-border bg-background text-foreground px-2 py-2 text-sm">
                        <option value="charge">Charge (+)</option><option value="credit">Credit (−)</option>
                      </select>
                      <Input
                        value={item.label}
                        onChange={e => updateCustomLineItem(i, "label", e.target.value)}
                        placeholder={item.kind === "credit" ? "e.g. Courtesy credit, Cleaning credit" : "e.g. Pet fee, Early check-in"}
                        className="flex-1"
                      />
                      <div className="relative w-32">
                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground text-sm">$</span>
                        <Input
                          type="number"
                          min={0.01}
                          step={0.01}
                          value={item.amount || ""}
                          onChange={e => updateCustomLineItem(i, "amount", Number(e.target.value))}
                          placeholder="0.00"
                          className="pl-7"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => removeCustomLineItem(i)}
                        className="p-1.5 rounded-lg text-muted-foreground hover:text-red-600 hover:bg-red-50 transition-colors"
                        title="Remove item"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Security Deposit Override */}
            <div>
              <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-3">Security Deposit</h3>
              <div className="max-w-xs">
                <label className="block text-xs font-medium text-muted-foreground mb-1.5">
                  Deposit Override ($)
                </label>
                <div className="relative">
                  <Shield className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                  <Input
                    type="number"
                    min={0}
                    step={0.01}
                    value={form.securityDepositOverride}
                    onChange={e => set("securityDepositOverride", e.target.value)}
                    placeholder="Leave blank to use global setting"
                    className="pl-9"
                  />
                </div>
                <p className="text-xs text-muted-foreground mt-1">
                  Override the security deposit amount for this booking only. Leave blank to use the global amount from Settings. Creating an owner booking does not authorize a card hold; a payment-page hold requires the guest's card.
                </p>
              </div>
            </div>

            {/* Hard-stop bypass toggles */}
            <div>
              <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-3">
                Hard-Stop Bypass
              </h3>
              <p className="text-xs text-muted-foreground mb-3" style={{ fontFamily: "var(--font-body)" }}>
                Toggle off any steps you have already completed with this guest. Bypassed steps are skipped on the guest's payment page.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {[
                  { key: "bypassCameraDisclosure" as const, icon: Camera, label: "Camera Disclosure", desc: "Guest has already been informed about outdoor cameras" },
                  { key: "bypassGuestCount" as const, icon: Users, label: "Guest Count Acknowledgment", desc: "Guest count is verified and agreed upon" },
                  { key: "bypassTermsAcceptance" as const, icon: FileText, label: "Terms & Conditions / House Rules", desc: "Guest has already signed or accepted the agreement" },
                  { key: "bypassIdUpload" as const, icon: CreditCard, label: "Government ID Upload", desc: "You already have a copy of the guest's ID on file" },
                  { key: "bypassAvailabilityCheck" as const, icon: Shield, label: "Availability Check (Override)", desc: "Skip the Hostaway availability block — use for owner-blocked dates you are intentionally overriding" },
                ].filter(({ key }) => mode === "link" || key !== "bypassAvailabilityCheck").map(({ key, icon: Icon, label, desc }) => (
                  <label
                    key={key}
                    className={`flex items-start gap-3 p-3.5 rounded-xl border-2 cursor-pointer transition-all ${
                      form[key]
                        ? "border-primary/60 bg-primary/5"
                        : "border-border bg-muted/20 hover:border-primary/30"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={form[key]}
                      onChange={e => set(key, e.target.checked)}
                      className="mt-0.5 w-4 h-4 accent-primary flex-shrink-0"
                    />
                    <div>
                      <div className="flex items-center gap-1.5 text-sm font-medium text-foreground">
                        <Icon className="w-3.5 h-3.5 text-primary" />
                        {label}
                      </div>
                      <p className="text-xs text-muted-foreground mt-0.5">{desc}</p>
                      {form[key] && (
                        <span className="inline-block mt-1 text-xs text-primary font-medium">✓ Bypassed — guest will skip this step</span>
                      )}
                    </div>
                  </label>
                ))}
              </div>
            </div>

            {/* Guest info (optional) */}
            <div>
              <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-3">Guest Info ({mode === "booking" ? "Name & Email Required" : "Optional"})</h3>
              <div className="mb-4 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor="previous-guest-search" id="previous-guest-label" className="text-xs font-medium text-muted-foreground flex items-center gap-1.5">
                    <UserRound className="w-3.5 h-3.5" />
                    Find previous guest
                  </label>
                  <Button type="button" variant="outline" size="sm" className="gap-2"
                    disabled={syncGuestsMutation.isPending || guestSyncStatus?.lastStatus === "running"}
                    onClick={() => syncGuestsMutation.mutate({ mode: "historical" })}>
                    <RefreshCw className={`w-3.5 h-3.5 ${syncGuestsMutation.isPending ? "animate-spin" : ""}`} />
                    {syncGuestsMutation.isPending ? "Importing previous guests…" : "Import/refresh previous guests"}
                  </Button>
                </div>
                <div className="relative" onBlur={e => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                    setShowGuestResults(false);
                    setActiveGuestIndex(-1);
                  }
                }}>
                  <div className="relative">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                    <Input
                      id="previous-guest-search"
                      role="combobox"
                      aria-autocomplete="list"
                      aria-expanded={showGuestResults}
                      aria-controls="previous-guest-options"
                      aria-describedby="previous-guest-hint"
                      aria-activedescendant={showGuestResults && selectableGuestMatches[activeGuestIndex] ? `previous-guest-${selectableGuestMatches[activeGuestIndex].id}` : undefined}
                      value={guestSearch}
                      maxLength={120}
                      onChange={e => {
                        setGuestSearch(e.target.value);
                        setShowGuestResults(true);
                        setActiveGuestIndex(-1);
                      }}
                      onFocus={() => setShowGuestResults(true)}
                      onKeyDown={e => {
                        if (e.key === "Escape") {
                          e.preventDefault();
                          setShowGuestResults(false);
                          setActiveGuestIndex(-1);
                        } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                          e.preventDefault();
                          setShowGuestResults(true);
                          if (selectableGuestMatches.length) {
                            setActiveGuestIndex(index => e.key === "ArrowDown"
                              ? (index + 1) % selectableGuestMatches.length
                              : (index <= 0 ? selectableGuestMatches.length - 1 : index - 1));
                          }
                        } else if (e.key === "Enter") {
                          e.preventDefault();
                          if (showGuestResults && selectableGuestMatches[activeGuestIndex]) selectGuest(selectableGuestMatches[activeGuestIndex]);
                        }
                      }}
                      placeholder="Type at least 2 characters of a name, email, or phone…"
                      className="pl-9"
                      autoComplete="off"
                    />
                  </div>
                  {showGuestResults && (
                    <div className="absolute z-30 mt-1 w-full overflow-hidden rounded-lg border border-border bg-popover text-popover-foreground shadow-lg">
                      <div id="previous-guest-options" role="listbox" aria-labelledby="previous-guest-label" className="max-h-56 overflow-y-auto">
                        {guestSearch.trim().length < 2 ? (
                          <div role="status" className="px-3 py-2.5 text-xs text-muted-foreground">Type at least 2 characters to find a previous guest.</div>
                        ) : guestSearchLoading ? (
                          <div role="status" className="px-3 py-2.5 text-xs text-muted-foreground">Searching guest directory…</div>
                        ) : guestSearchError ? (
                          <div role="alert" className="px-3 py-2.5 text-xs text-destructive">Could not search previous guests. This is not a no-match result. Retry; if it still fails, check your owner sign-in or Hostaway connection.</div>
                        ) : guestMatches && guestMatches.length > 0 ? (
                          guestMatches.map((profile, index) => (
                            <button
                              key={profile.id}
                              id={`previous-guest-${profile.id}`}
                              type="button"
                              role="option"
                              aria-selected={activeGuestIndex === index}
                              tabIndex={-1}
                              onMouseDown={e => e.preventDefault()}
                              onClick={() => selectGuest(profile)}
                              className={`w-full px-3 py-2.5 text-left hover:bg-muted transition-colors ${activeGuestIndex === index ? "bg-muted" : ""}`}
                            >
                              <div className="flex items-center justify-between gap-3">
                                <span className="text-sm font-medium text-foreground truncate">{profile.fullName}</span>
                                <span className="shrink-0 text-[11px] text-primary font-medium">
                                  {profile.totalReservations} stay{profile.totalReservations === 1 ? "" : "s"}
                                </span>
                              </div>
                              <div className="mt-0.5 text-xs text-muted-foreground truncate">
                                {[profile.email, profile.phone].filter(Boolean).join(" · ") || "No contact details available"}
                              </div>
                            </button>
                          ))
                        ) : guestMatches ? (
                          <div role="status" className="px-3 py-2.5 text-xs text-muted-foreground">No matching guest found in the imported directory. Try another name, email, or phone. For an older guest, use Import/refresh previous guests. Only contact details Hostaway provides can be found.</div>
                        ) : (
                          <div role="status" className="px-3 py-2.5 text-xs text-muted-foreground">Waiting for the guest directory…</div>
                        )}
                      </div>
                      {guestSearch.trim().length >= 2 && guestSearchError && (
                        <Button type="button" variant="outline" size="sm" className="m-2" disabled={guestSearchLoading}
                          onClick={() => { void retryGuestSearch(); }}>Retry guest search</Button>
                      )}
                    </div>
                  )}
                </div>
                <p id="previous-guest-hint" className="text-xs text-muted-foreground">Type at least 2 characters above to search previous guests. Select a result to auto-fill name, email, and phone; or enter a new guest below.</p>
                <p className="text-xs text-muted-foreground">Imports guest contacts only from Hostaway history. No reservations are created and no payments are made.</p>
                <div className="text-xs text-muted-foreground" aria-live="polite">
                  {guestSyncStatusLoading ? "Loading directory status…" : guestSyncStatusError ? "Directory status unavailable — this does not mean the directory is empty." : (
                    <>
                      Last full import: {guestSyncStatus?.lastHistoricalImportAt ? fmtDateTime(new Date(guestSyncStatus.lastHistoricalImportAt).getTime()) : "Not imported yet"}.
                      {guestSyncStatus?.lastStatus && <span> Latest sync: {guestSyncStatus.lastStatus}.</span>}
                      {guestSyncStatus?.lastImportedReservations != null && <span> {guestSyncStatus.lastImportedReservations} historical records checked in the latest sync.</span>}
                      {guestSyncStatus?.lastStatus === "failed" && <span> The latest sync failed; retry the import to refresh contacts.</span>}
                    </>
                  )}
                  {(syncGuestsMutation.isPending || guestSyncStatus?.lastStatus === "running") && <p role="status" className="mt-1">Importing previous guest contacts. This may take a few minutes; your booking fields will stay unchanged.</p>}
                  {!syncGuestsMutation.isPending && syncGuestsMutation.error && <p role="alert" className="mt-1 text-destructive">Previous guest import failed. Some contacts may already have been imported. Retry the import, or check your owner sign-in and Hostaway connection.</p>}
                  {!syncGuestsMutation.isPending && !syncGuestsMutation.error && syncGuestsMutation.data && <p role="status" className="mt-1 text-green-700">Import complete: {syncGuestsMutation.data.createdGuests} new guests, {syncGuestsMutation.data.updatedGuests} contact refreshes ({syncGuestsMutation.data.processed} historical records checked).</p>}
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="manual-guest-name" className="block text-xs font-medium text-muted-foreground mb-1.5">Guest Name {mode === "booking" && "*"}</label>
                  <Input
                    id="manual-guest-name"
                    aria-describedby="previous-guest-hint"
                    value={form.guestName}
                    onChange={e => set("guestName", e.target.value)}
                    placeholder="Jane Smith"
                    required={mode === "booking"}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-muted-foreground mb-1.5">Guest Email {mode === "booking" && "*"}</label>
                  <Input
                    type="email"
                    value={form.guestEmail}
                    onChange={e => set("guestEmail", e.target.value)}
                    required={mode === "booking"}
                  placeholder="jane@example.com"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-muted-foreground mb-1.5">Guest Phone</label>
                <Input
                  type="tel"
                  value={form.guestPhone}
                  onChange={e => set("guestPhone", e.target.value)}
                  placeholder="+1 (555) 000-0000"
                />
              </div>
            </div>
          </div>

            {/* Guest Note */}
            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-1.5 flex items-center gap-1.5">
                <MessageSquare className="w-3.5 h-3.5" />
                Guest Note (shown to guest on payment page)
              </label>
              <Textarea
                value={form.guestNote}
                onChange={e => set("guestNote", e.target.value)}
                placeholder="e.g. Early check-in approved at 1pm. Parking code is 4821. Please bring your ID."
                rows={3}
              />
              <p className="text-xs text-muted-foreground mt-1">This message will appear in an amber info box on the guest's payment page.</p>
            </div>

            {/* Admin notes */}
            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-1.5">Admin Notes (internal, not shown to guest)</label>
              <Textarea
                value={form.adminNotes}
                onChange={e => set("adminNotes", e.target.value)}
                placeholder="e.g. Referred by John, corporate rate, returning guest…"
                rows={2}
              />
            </div>
            </fieldset>

            {/* Submit */}
            <div className="flex gap-3">
              <Button
                type="submit"
                disabled={isSubmitting || bookingConfirmed}
                className="gap-2"
              >
                {isSubmitting ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <Link2 className="w-4 h-4" />
                )}
                {isSubmitting ? "Submitting…" : mode === "booking" ? "Review & Create Booking" : "Generate Payment Link Only"}
              </Button>
              <Button type="button" variant="outline" onClick={resetForm} disabled={isSubmitting || createBalanceLink.isPending}>
                Reset
              </Button>
            </div>
          </form>
        )}

        {bookingResult && (
          <section aria-label="Owner booking result" className={`rounded-2xl border p-5 space-y-3 ${bookingConfirmed ? "border-green-200 bg-green-50 text-green-900" : "border-amber-200 bg-amber-50 text-amber-900"}`}>
            <h2 className="font-semibold">{bookingConfirmed ? "Booking confirmed in Hostaway" : bookingResult.status === "failed" ? "Booking creation failed — not confirmed" : "Booking request pending — not yet confirmed"}</h2>
            <p className="text-sm">Booking #{bookingResult.bookingId} · Hostaway reservation: <strong>{bookingResult.hostawayReservationId || "Not confirmed"}</strong></p>
            <dl className="grid sm:grid-cols-4 gap-3 text-sm">
              <div><dt>Reservation total</dt><dd className="font-semibold">{fmt(bookingResult.totalAmount)}</dd></div>
              <div><dt>Amount received</dt><dd className="font-semibold">{fmt(bookingResult.amountPaid)}</dd></div>
              <div><dt>Balance due</dt><dd className="font-semibold">{fmt(bookingResult.balanceDue)}</dd></div>
              <div><dt>Payment state</dt><dd className="font-semibold capitalize">{bookingResult.paymentStatus}</dd></div>
            </dl>
            <p className="text-xs">{bookingConfirmed ? "Dates are blocked even if payment is unpaid or partial. Creating here does not charge a card. Hostaway auto-payment rules may still schedule collection. Use one collection channel only. Amount received is your recorded payment." : "Do not assume dates are reserved. Check Hostaway before starting a new request. Retry the existing request only to retrieve its outcome without posting a second reservation."}</p>
            {bookingResult.alreadyCreated && <p className="text-xs">Existing booking retrieved — no duplicate reservation created.</p>}
            {bookingResult.error && <p role="alert" className="text-sm">{bookingConfirmed && "Booking exists — do not recreate it. Follow up on this payment/link warning: "}{bookingResult.error}</p>}
            <div className="flex flex-wrap gap-3 items-center">
              {bookingConfirmed && bookingResult.balanceDue >= 0.5 && !generatedToken && (
                <Button type="button" variant="outline" disabled={createBalanceLink.isPending}
                  onClick={() => createBalanceLink.mutate({ bookingId: bookingResult.bookingId, expiryDays: form.expiryDays })}>
                  {createBalanceLink.isPending ? "Generating…" : "Generate payment link for balance"}
                </Button>
              )}
              {bookingConfirmed && bookingResult.balanceDue > 0 && bookingResult.balanceDue < 0.5 && <p className="text-xs">Balance is below the $0.50 payment-link minimum.</p>}
              <a href="/admin/bookings" className="text-sm underline font-medium">View in Bookings</a>
              {bookingConfirmed && <Button type="button" variant="outline" onClick={resetForm} disabled={createBalanceLink.isPending}>Create Another Booking</Button>}
            </div>
          </section>
        )}

        {/* ── Generated Link Banner ── */}
        {generatedToken && (() => {
          const bookingUrl = `${window.location.origin}/booking/pay/${generatedToken}`;
          const propertyLabel = allProperties.find(p => p.slug === form.propertySlug)?.name || form.propertySlug;
          const checkInLabel = form.checkIn ? new Date(form.checkIn).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" }) : "";
          const checkOutLabel = form.checkOut ? new Date(form.checkOut).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" }) : "";
          const emailSubject = encodeURIComponent(`Your booking link — ${propertyLabel}`);
          const emailBody = encodeURIComponent(
            `Hi${form.guestName ? ` ${form.guestName.split(" ")[0]}` : ""},\n\n${bookingConfirmed ? `Your reservation is already confirmed. Here is your secure link to pay the outstanding balance of ${fmt(bookingResult!.balanceDue)}` : "Here is your secure payment link"} for ${propertyLabel}${checkInLabel ? ` (${checkInLabel} – ${checkOutLabel})` : ""}:\n\n${bookingUrl}\n\nThis link will expire on ${generatedExpiry ? fmtDateTime(generatedExpiry) : "the date shown on the page"}.\n\nPlease let me know if you have any questions.\n\nThank you!`
          );
          const googleMessage =
            `Hi${form.guestName ? ` ${form.guestName.split(" ")[0]}` : ""}! ${bookingConfirmed ? `Your reservation is already confirmed. Please pay the ${fmt(bookingResult!.balanceDue)} outstanding balance using this link` : "Here is your booking payment link"} for ${propertyLabel}${checkInLabel ? ` (${checkInLabel} – ${checkOutLabel})` : ""}: ${bookingUrl}`
          const mailtoHref = `mailto:${form.guestEmail || ""}?subject=${emailSubject}&body=${emailBody}`;

          return (
            <div className="bg-green-50 border border-green-200 rounded-2xl p-5 space-y-3">
              <div className="flex items-center gap-2 text-green-800 font-semibold text-sm">
                <CheckCircle2 className="w-5 h-5 text-green-600" />
                {bookingConfirmed ? "Balance payment link ready — reservation is already confirmed. No payment has been collected by creating this link." : "Payment link created! Share it with your guest."}
              </div>
              <div className="flex items-center gap-2">
                <code className="flex-1 bg-white border border-green-200 rounded-lg px-3 py-2 text-xs text-green-900 font-mono break-all">
                  {bookingUrl}
                </code>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={copyLink}
                  className="gap-1.5 shrink-0 border-green-300 text-green-800 hover:bg-green-100"
                >
                  {copied ? <CheckCircle2 className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                  {copied ? "Copied!" : "Copy"}
                </Button>
              </div>

              {/* Share actions */}
              <div className="flex flex-wrap gap-2 pt-1">
                <a href={mailtoHref}>
                  <Button
                    size="sm"
                    variant="outline"
                    className="gap-1.5 border-green-300 text-green-800 hover:bg-green-100"
                  >
                    <Mail className="w-3.5 h-3.5" />
                    Send via Email
                  </Button>
                </a>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => openGoogleMessages(googleMessage)}
                  className="gap-1.5 border-green-300 text-green-800 hover:bg-green-100"
                >
                  <Smartphone className="w-3.5 h-3.5" />
                  Open Google Messages
                </Button>
              </div>

              {generatedExpiry && (
                <p className="text-xs text-green-700 flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5" />
                  Expires {fmtDateTime(generatedExpiry)}
                </p>
              )}
              <Button size="sm" variant="outline" onClick={resetForm} disabled={isSubmitting || createBalanceLink.isPending} className="gap-1.5">
                <Plus className="w-4 h-4" /> Create Another
              </Button>
            </div>
          );
        })()}

        {/* ── Links List ── */}
        <div>
          <h2 className="text-base font-semibold text-foreground mb-4" style={{ fontFamily: "var(--font-body)" }}>
            All Booking Links
          </h2>

          {linksLoading ? (
            <div className="flex justify-center py-12">
              <div className="w-7 h-7 border-2 border-primary border-t-transparent rounded-full animate-spin" />
            </div>
          ) : !links || links.length === 0 ? (
            <div className="text-center py-12 text-muted-foreground text-sm">
              No manual booking links yet. Create one above.
            </div>
          ) : (
            <div className="space-y-3">
              {links.map(link => {
                const isExpanded = expandedId === link.id;
                const url = `${window.location.origin}/booking/pay/${link.token}`;
                const isActionable = link.status === "active" && Date.now() <= link.expiresAt;

                return (
                  <div key={link.id} className="bg-background border border-border rounded-xl overflow-hidden">
                    {/* Row header */}
                    <div
                      className="flex items-center gap-3 p-4 cursor-pointer hover:bg-muted/30 transition-colors"
                      onClick={() => setExpandedId(isExpanded ? null : link.id)}
                    >
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-medium text-foreground">{link.propertyName}</span>
                          {statusBadge(link.status, link.expiresAt)}
                          {link.bookingStatus && <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${link.bookingStatus === "cancelled" ? "bg-red-100 text-red-700" : "bg-muted text-muted-foreground"}`}>Booking: {link.bookingStatus === "cancelled" ? "Canceled" : link.bookingStatus}</span>}
                        </div>
                        <div className="text-xs text-muted-foreground mt-0.5">
                          {fmtDate(link.checkIn)} → {fmtDate(link.checkOut)} · {link.guestCount} guest{link.guestCount !== 1 ? "s" : ""} · {fmt(link.totalAmount)}
                          {link.guestName && <span> · {link.guestName}</span>}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {isActionable && (
                          <button
                            onClick={e => {
                              e.stopPropagation();
                              navigator.clipboard.writeText(url);
                              toast.success("Link copied!");
                            }}
                            className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                            title="Copy link"
                          >
                            <Copy className="w-4 h-4" />
                          </button>
                        )}
                        {isExpanded ? <ChevronUp className="w-4 h-4 text-muted-foreground" /> : <ChevronDown className="w-4 h-4 text-muted-foreground" />}
                      </div>
                    </div>

                    {/* Expanded detail */}
                    {isExpanded && (
                      <div className="border-t border-border p-4 space-y-4 bg-muted/10">
                        {/* Pricing breakdown */}
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
                          <div>
                            <div className="text-xs text-muted-foreground">Nightly Rate</div>
                            <div className="font-medium">{fmt(link.nightlyRate)}</div>
                          </div>
                          <div>
                            <div className="text-xs text-muted-foreground">Nights</div>
                            <div className="font-medium">{link.nights}</div>
                          </div>
                          <div>
                            <div className="text-xs text-muted-foreground">Cleaning Fee</div>
                            <div className="font-medium">{fmt(link.cleaningFee)}</div>
                          </div>
                          {Number(link.discountAmount) > 0 && (
                            <div>
                              <div className="text-xs text-muted-foreground">Discount</div>
                              <div className="font-medium text-green-700">−{fmt(link.discountAmount)}</div>
                            </div>
                          )}
                          {Number(link.extraGuestFee) > 0 && (
                            <div>
                              <div className="text-xs text-muted-foreground">Extra Guest Fee</div>
                              <div className="font-medium">{fmt(link.extraGuestFee)}</div>
                            </div>
                          )}
                          <div className="col-span-2 sm:col-span-4">
                            <TaxLineItems snapshot={link.taxSnapshot} total={link.taxAmount} />
                          </div>
                          <div>
                            <div className="text-xs text-muted-foreground font-semibold">Total</div>
                            <div className="font-bold text-foreground">{fmt(link.totalAmount)}</div>
                          </div>
                        </div>

                        {link.customLineItems && <div className="space-y-1 text-sm">
                          {(() => { try { return (JSON.parse(link.customLineItems) as {label: string; amount: number}[]).map((item, i) => (
                            <div key={i} className={`flex justify-between ${item.amount < 0 ? "text-green-700" : "text-muted-foreground"}`}>
                              <span>{item.label}</span><span>{item.amount < 0 ? "−" : ""}{fmt(Math.abs(item.amount))}</span>
                            </div>)); } catch { return null; } })()}
                        </div>}

                        {/* Bypass flags */}
                        <div>
                          <div className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">Hard-Stop Bypass</div>
                          <div className="flex flex-wrap gap-2">
                            {[
                              { flag: link.bypassCameraDisclosure, label: "Camera Disclosure", icon: Camera },
                              { flag: link.bypassGuestCount, label: "Guest Count", icon: Users },
                              { flag: link.bypassTermsAcceptance, label: "T&C / House Rules", icon: FileText },
                              { flag: link.bypassIdUpload, label: "ID Upload", icon: CreditCard },
                            ].map(({ flag, label, icon: Icon }) => (
                              <span
                                key={label}
                                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium ${
                                  flag
                                    ? "bg-amber-100 text-amber-800"
                                    : "bg-green-100 text-green-800"
                                }`}
                              >
                                <Icon className="w-3 h-3" />
                                {label}: {flag ? "Bypassed" : "Required"}
                              </span>
                            ))}
                          </div>
                        </div>

                        {/* Guest info */}
                        {(link.guestName || link.guestEmail) && (
                          <div>
                            <div className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1">Guest</div>
                            <div className="text-sm text-foreground">
                              {link.guestName && <span>{link.guestName}</span>}
                             {link.guestEmail && (
                               <a href={`mailto:${link.guestEmail}`} className="ml-2 text-primary hover:underline">
                                 {link.guestEmail}
                               </a>
                             )}
                              {link.guestPhone && (
                               <span className="inline-flex items-center gap-2 ml-2">
                                  <a href={`tel:${link.guestPhone}`} className="inline-flex items-center gap-1 text-xs text-primary hover:text-primary/80">
                                    <Phone className="w-3 h-3" />{link.guestPhone}
                                  </a>
                                  <button
                                    type="button"
                                    onClick={e => {
                                      e.stopPropagation();
                                      openGoogleMessages(`Hi ${link.guestName ?? ""}! Here is your booking payment link for ${link.propertyName}: ${window.location.origin}/booking/pay/${link.token}`);
                                    }}
                                    className="inline-flex items-center gap-0.5 text-xs text-emerald-600 hover:text-emerald-700 font-medium">
                                    <MessageSquare className="w-3 h-3" />Google Messages
                                  </button>
                                  <button
                                    onClick={e => { e.stopPropagation(); navigator.clipboard.writeText(link.guestPhone!); }}
                                    className="inline-flex items-center gap-0.5 text-xs text-muted-foreground hover:text-foreground"
                                    title="Copy phone number">
                                    <Copy className="w-3 h-3" />
                                  </button>
                                </span>
                              )}
                            </div>
                          </div>
                        )}

                        {/* Admin notes */}
                        {link.adminNotes && (
                          <div>
                            <div className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1">Admin Notes</div>
                            <p className="text-sm text-muted-foreground">{link.adminNotes}</p>
                          </div>
                        )}

                        {/* Expiry & Stripe */}
                        <div className="flex flex-wrap gap-4 text-xs text-muted-foreground">
                          <span className="flex items-center gap-1">
                            <Clock className="w-3.5 h-3.5" />
                            Expires {fmtDateTime(link.expiresAt)}
                          </span>
                          {link.stripeCheckoutSessionId && (
                            <span className="flex items-center gap-1">
                              <CheckCircle2 className="w-3.5 h-3.5 text-green-600" />
                              Stripe: {link.stripeCheckoutSessionId.slice(0, 20)}…
                            </span>
                          )}
                          {link.hostawayReservationId && (
                            <span className="flex items-center gap-1">
                              <CheckCircle2 className="w-3.5 h-3.5 text-blue-600" />
                              Hostaway: #{link.hostawayReservationId}
                            </span>
                          )}
                        </div>

                        {/* Actions */}
                        <div className="flex flex-wrap gap-2 pt-1">
                          {isActionable && (
                            <a href={url} target="_blank" rel="noopener noreferrer">
                              <Button size="sm" variant="outline" className="gap-1.5">
                                <ExternalLink className="w-3.5 h-3.5" />
                                Preview Guest Page
                              </Button>
                            </a>
                          )}
                          {isActionable && (() => {
                            const checkInLabel = new Date(link.checkIn).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });
                            const checkOutLabel = new Date(link.checkOut).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });
                            const emailSubject = encodeURIComponent(`Your booking link — ${link.propertyName}`);
                            const emailBody = encodeURIComponent(
                              `Hi${link.guestName ? ` ${link.guestName.split(" ")[0]}` : ""},\n\nHere is your secure payment link for ${link.propertyName} (${checkInLabel} – ${checkOutLabel}):\n\n${url}\n\nThis link expires on ${fmtDateTime(link.expiresAt)}.\n\nPlease let me know if you have any questions.\n\nThank you!`
                            );
                            const googleMessage =
                              `Hi${link.guestName ? ` ${link.guestName.split(" ")[0]}` : ""}! Here is your booking payment link for ${link.propertyName} (${checkInLabel} – ${checkOutLabel}): ${url}`
                            return (
                              <>
                                <a href={`mailto:${link.guestEmail || ""}?subject=${emailSubject}&body=${emailBody}`}>
                                  <Button size="sm" variant="outline" className="gap-1.5">
                                    <Mail className="w-3.5 h-3.5" />
                                    Email
                                  </Button>
                                </a>
                                <Button type="button" size="sm" variant="outline" className="gap-1.5" onClick={() => openGoogleMessages(googleMessage)}>
                                  <Smartphone className="w-3.5 h-3.5" />
                                  Google Messages
                                </Button>
                              </>
                            );
                          })()}
                          {link.status === "active" && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="gap-1.5 text-red-600 border-red-200 hover:bg-red-50"
                              onClick={() => {
                                if (confirm("Revoke this link? The guest will no longer be able to pay.")) {
                                  revokeMutation.mutate({ id: link.id });
                                }
                              }}
                              disabled={revokeMutation.isPending}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Revoke
                            </Button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </AdminLayout>
  );
}
