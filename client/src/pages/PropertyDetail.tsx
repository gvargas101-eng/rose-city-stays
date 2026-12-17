import { TYLER_TAX_RATE } from "@shared/lodgingTax";
import { calculateCheckoutPreview } from "@/lib/checkoutPricing";
// Rose City Stays — Property Detail Page
// Design: Rose City Luxe — full-width image gallery, booking sidebar

import { useCallback, useEffect, useRef, useState } from "react";
import { useParams, Link } from "wouter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import {
  Star,
  Users,
  BedDouble,
  Bath,
  Wifi,
  Clock,
  ChevronLeft,
  CheckCircle2,
  MapPin,
  Calendar,
  CigaretteOff,
  PawPrint,
  PartyPopper,
  Volume2,
  Baby,
  ShieldCheck,
  Home as HomeIcon,
  Fingerprint,
  Camera,
} from "lucide-react";
import { useSEO } from "@/hooks/useSEO";
import { generatePropertySchema, generateBreadcrumbSchema } from "@/lib/seo";
import { propertySEOMap } from "@/lib/propertySEO";
import { trackGoogleAnalyticsEvent } from "@/lib/googleAnalytics";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { getPropertyById, properties as staticProperties, type Property } from "@/lib/properties";
import PropertyCard from "@/components/PropertyCard";
import ShareListingButton from "@/components/ShareListingButton";
import PhotoLightbox from "@/components/PhotoLightbox";
import AvailabilityCalendar from "@/components/AvailabilityCalendar";
import ReviewsSection from "@/components/ReviewsSection";
import { propertyReviews } from "@/lib/reviews";
import { trpc } from "@/lib/trpc";
import BookingPanel, { type BookingSelection } from "@/components/BookingPanel";
import CheckoutModal from "@/components/CheckoutModal";
import CameraGuestCountModal from "@/components/CameraGuestCountModal";
import type { StaySelection } from "@/lib/staySelection";
import { calculateStayEstimate } from "@/lib/stayEstimate";
import { inquirySubmissionErrorMessage, normalizeInquiryDraft } from "@/lib/inquiryForm";

export default function PropertyDetail() {
  const { id } = useParams<{ id: string }>();

  // Load DB reviews for this property
  const { data: dbReviews = [] } = trpc.reviews.byProperty.useQuery(
    { propertySlug: id || "" },
    { enabled: !!id, staleTime: 2 * 60 * 1000 }
  );
  const ratedDbReviews = dbReviews.filter((review) => Number.isFinite(review.rating) && review.rating > 0 && review.rating <= 5);
  const dbReviewRating = ratedDbReviews.length
    ? ratedDbReviews.reduce((sum, review) => sum + review.rating, 0) / ratedDbReviews.length
    : 0;

  // Load property from DB (falls back to static data while loading)
  const { data: dbProperty, isLoading: dbLoading, error: dbPropertyError } = trpc.properties.bySlug.useQuery(
    { slug: id || "" },
    { enabled: !!id, staleTime: 5 * 60 * 1000, retry: false }
  );

  // A deliberate NOT_FOUND (including hidden listings) must never expose static content.
  const staticProperty = dbPropertyError?.data?.code === "NOT_FOUND" ? null : getPropertyById(id || "");
  const hasStaticReviews = Number(staticProperty?.rating) > 0 && Number(staticProperty?.reviewCount) > 0;
  const property: Property | null = dbProperty
    ? ({
        ...(staticProperty ?? {}),
        ...dbProperty,
        id: dbProperty.slug || id || "",
        guests: Number(dbProperty.guests) || staticProperty?.guests || 1,
        bedrooms: Number(dbProperty.bedrooms) || staticProperty?.bedrooms || 1,
        bathrooms: Number(dbProperty.bathrooms) || staticProperty?.bathrooms || 1,
        images: dbProperty.photos?.length ? dbProperty.photos : (staticProperty?.images ?? []),
        image: dbProperty.image || staticProperty?.image || "",
        rating: hasStaticReviews ? staticProperty!.rating : dbReviewRating,
        reviewCount: hasStaticReviews ? staticProperty!.reviewCount : ratedDbReviews.length,
        highlights: staticProperty?.highlights ?? [],
        priceNote: staticProperty?.priceNote ?? "",
        hostaway_url: dbProperty.hostaway_url || staticProperty?.hostaway_url || "",
        checkIn: dbProperty.checkInTime || staticProperty?.checkIn || "3:00 PM",
        checkOut: dbProperty.checkOutTime || staticProperty?.checkOut || "11:00 AM",
        houseRules: dbProperty.houseRules ?? null,
      } as unknown as Property)
    : (staticProperty ?? null);
  const hasReviews = Number.isFinite(property?.rating) && Number(property?.rating) > 0 && Number(property?.reviewCount) > 0;

  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState(0);
  const [checkoutBooking, setCheckoutBooking] = useState<BookingSelection | null>(null);
  const [showInquiry, setShowInquiry] = useState(false);
  const [pendingBooking, setPendingBooking] = useState<BookingSelection | null>(null);
  const [showCameraModal, setShowCameraModal] = useState(false);
  const [selectedStay, setSelectedStay] = useState<StaySelection | null>(null);
  const [selectedGuestCount, setSelectedGuestCount] = useState(2);
  const [calendarClearSignal, setCalendarClearSignal] = useState(0);
  const bookingPanelRef = useRef<HTMLDivElement>(null);

  const openLightbox = (index: number) => {
    setLightboxIndex(index);
    setLightboxOpen(true);
  };
  const [inquiryForm, setInquiryForm] = useState({
    name: "",
    email: "",
    dates: "",
    guests: "2",
    message: "",
  });
  const [submitting, setSubmitting] = useState(false);

  // ── ALL HOOKS MUST BE CALLED BEFORE ANY EARLY RETURNS (React rules of hooks) ──
  // Use slug (from URL param `id`) for all Hostaway lookups — the map keys are slugs, not numeric IDs
  const propertySlug = id || "";

  const submitInquiry = trpc.inquiry.submit.useMutation({
    onSuccess: () => {
      trackGoogleAnalyticsEvent("generate_lead", { form_name: "property_inquiry", item_id: propertySlug });
      toast.success("Inquiry sent!", {
        description: "We'll confirm availability and get back to you within 24 hours.",
      });
      setInquiryForm({ name: "", email: "", dates: "", guests: "2", message: "" });
      setSubmitting(false);
    },
    onError: (error) => {
      toast.error(inquirySubmissionErrorMessage(error));
      setSubmitting(false);
    },
  });

  const { data: priceData } = trpc.hostaway.basePrice.useQuery(
    { propertyId: propertySlug },
    { enabled: !!propertySlug, staleTime: 10 * 60 * 1000 }
  );

  const { data: calendarData } = trpc.hostaway.calendar.useQuery(
    {
      propertyId: propertySlug,
      startDate: new Date().toISOString().split("T")[0],
      endDate: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString().split("T")[0],
    },
    { enabled: !!propertySlug, staleTime: 5 * 60 * 1000 }
  );

  const { data: taxRateData } = trpc.settings.getTaxRate.useQuery(undefined, {
    staleTime: 5 * 60 * 1000,
  });
  const liveTaxRate = taxRateData?.taxRate ?? TYLER_TAX_RATE;

  const { data: activeFeesData } = trpc.settings.getActiveFees.useQuery(undefined, {
    staleTime: 5 * 60 * 1000,
  });
    const activeFees = activeFeesData ?? [];

  // Build a lookup map: date string -> minimumStay (from Hostaway calendar data)
  const minStayMap = (() => {
    const map: Record<string, number> = {};
    for (const d of calendarData?.days ?? []) {
      if (d.minimumStay > 0) map[d.date] = d.minimumStay;
    }
    return map;
  })();

  // Default minimum stay shown in the panel badge before a check-in date is chosen:
  // use the minimum stay of the next available day, falling back to 1.
  const defaultMinStay = (() => {
    const today = new Date().toISOString().split("T")[0];
    const nextAvail = (calendarData?.days ?? [])
      .filter(d => d.isAvailable && d.date >= today)
      .sort((a, b) => a.date.localeCompare(b.date))[0];
    return nextAvail?.minimumStay ?? 1;
  })();

  const handleStaySelection = (range: StaySelection | null, checkInDateStr?: string) => {
    setSelectedStay(range);
    if (!range && checkInDateStr === undefined) {
      setCalendarClearSignal((signal) => signal + 1);
    }
    if (!range || typeof window === "undefined") return;

    // The sidebar stays visible on desktop. On phones, return guests to the
    // booking controls after they select both dates in the larger calendar.
    if (window.matchMedia("(max-width: 1023px)").matches) {
      window.requestAnimationFrame(() => {
        bookingPanelRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }
  };

  const handleGuestCountChange = useCallback((guestCount: number) => {
    setSelectedGuestCount(guestCount);
  }, []);

  // Keep the large calendar's estimate aligned with the checkout pricing model.
  // Add-ons and discounts are optional choices made later in checkout.
  const calendarCleaningFee = Number(dbProperty?.cleaningFee ?? 125);
  const calendarEstimate = selectedStay
    ? calculateStayEstimate({
        selection: selectedStay,
        cleaningFee: calendarCleaningFee,
        taxRate: liveTaxRate,
        guestCount: selectedGuestCount,
        customFees: activeFees.map((fee) => ({
          id: fee.id,
          name: fee.name,
          type: fee.type,
          amount: fee.amount,
        })),
      })
    : null;

  // ── SEO / AEO / GEO — must be called before early returns (React rules of hooks) ──
  const seoProperty = property || staticProperty;
  // Use hand-crafted per-property SEO copy when available; fall back to dynamic generation.
  const seoSlug = id || "";
  const seoOverride = propertySEOMap[seoSlug];
  useSEO(
    {
      title: seoOverride?.title
        ?? (seoProperty
          ? `${seoProperty.name} | Rose City Stays — Tyler, TX`
          : "Property | Rose City Stays"),
      description: seoOverride?.description
        ?? (seoProperty
          ? `${seoProperty.bedrooms}-bedroom, ${seoProperty.bathrooms}-bath rental in Tyler, TX. Sleeps ${seoProperty.guests}. Book direct and save on fees. ${seoProperty.description?.slice(0, 80) ?? ""}`
          : "Luxury short-term rental in Tyler, TX."),
      ogImage: seoProperty?.image || seoProperty?.images?.[0] || null,
      ogType: "product",
      path: id ? `/property/${id}` : undefined,
      keywords: seoOverride?.keywords
        ?? (seoProperty
          ? [
              `${seoProperty.name} Tyler TX`,
              `Tyler TX ${seoProperty.bedrooms} bedroom rental`,
              `short-term rental ${seoProperty.neighborhood ?? "Tyler"}`,
              "book direct Tyler Texas",
              "Rose City Stays",
            ]
          : []),
    },
    seoProperty
      ? {
          "@context": "https://schema.org",
          "@graph": [
            generatePropertySchema({
              name: seoProperty.name,
              description: seoProperty.description ?? "",
              image: seoProperty.image || seoProperty.images?.[0] || "",
              bedrooms: seoProperty.bedrooms,
              bathrooms: seoProperty.bathrooms,
              guests: seoProperty.guests,
              rating: seoProperty.rating,
              reviewCount: seoProperty.reviewCount,
              slug: seoSlug,
              amenities: seoProperty.amenities,
            }),
            generateBreadcrumbSchema([
              { name: "Home", path: "/" },
              { name: "Properties", path: "/#properties" },
              { name: seoProperty.name, path: `/property/${seoSlug}` },
            ]),
          ],
        }
      : undefined
  );

  const trackedPropertyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!seoProperty || trackedPropertyRef.current === String(seoProperty.id)) return;
    trackedPropertyRef.current = String(seoProperty.id);
    trackGoogleAnalyticsEvent("view_item", {
      currency: "USD",
      property_id: String(seoProperty.id),
      property_neighborhood: seoProperty.neighborhood ?? "Tyler",
      items: [{
        item_id: String(seoProperty.id),
        item_name: seoProperty.name,
        item_category: "short_term_rental",
        quantity: 1,
      }],
    });
  }, [seoProperty]);

  // ── Early returns after all hooks ──
  if (dbLoading && !staticProperty) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="w-8 h-8 border-2 border-primary border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (!property) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-background">
        <Navbar />
        <div className="text-center px-4 mt-20">
          <h1 className="text-4xl font-light text-foreground mb-4" style={{ fontFamily: "var(--font-display)" }}>
            Property Not Found
          </h1>
          <p className="text-muted-foreground mb-8" style={{ fontFamily: "var(--font-body)" }}>
            The property you're looking for doesn't exist or has been removed.
          </p>
          <Link href="/#properties">
            <Button className="bg-primary text-primary-foreground rounded-full px-8" style={{ fontFamily: "var(--font-body)" }}>
              Browse All Properties
            </Button>
          </Link>
        </div>
      </div>
    );
  }

  const handleInquiry = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    submitInquiry.mutate(normalizeInquiryDraft({
      ...inquiryForm,
      property: property!.shortName,
    }));
  };

  const relatedProperties = staticProperties
    // The live property record uses a numeric database ID while this fallback
    // catalog uses the public slug as its ID. Compare public identities so the
    // current home never appears as its own recommendation.
    .filter((p: Property) => p.id !== propertySlug && p.slug !== propertySlug)
    .slice(0, 3);

  return (
    <div className="min-h-screen bg-background">
      <Navbar />

      {/* Back nav */}
      <div className="pt-20 lg:pt-24 pb-4 border-b border-border">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-wrap items-center justify-between gap-3">
          <Link href="/#properties">
            <button className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground transition-colors py-2" style={{ fontFamily: "var(--font-body)" }}>
              <ChevronLeft className="w-4 h-4" />
              Back to all properties
            </button>
          </Link>
          <ShareListingButton
            slug={propertySlug}
            name={property.shortName || property.name}
            className="w-full sm:w-auto whitespace-normal"
          />
        </div>
      </div>

      {/* Image Gallery */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-8">
        <div className="relative">
          <div className="grid grid-cols-2 lg:grid-cols-3 lg:grid-rows-2 lg:h-96 gap-3 rounded-xl overflow-hidden">
            <div
              className="col-span-2 row-span-2 relative cursor-pointer group"
              onClick={() => openLightbox(0)}
            >
              {property.images[0] ? (
                <img
                  src={property.images[0]}
                  alt={property.shortName}
                  className="w-full h-72 lg:h-full object-cover transition-transform duration-500 group-hover:scale-105"
                />
              ) : (
                <div className="w-full h-72 lg:h-full bg-muted flex items-center justify-center">
                  <span className="text-muted-foreground">No photo available</span>
                </div>
              )}
              <div className="absolute inset-0 bg-black/0 group-hover:bg-black/10 transition-colors" />
            </div>
            {property.images.slice(1, 3).map((img, i) => (
              <div
                key={i}
                className="relative cursor-pointer group overflow-hidden"
                onClick={() => openLightbox(i + 1)}
              >
                {img ? (
                  <img
                    src={img}
                    alt={`${property.shortName} ${i + 2}`}
                    className="w-full h-36 lg:h-full object-cover transition-transform duration-500 group-hover:scale-105"
                  />
                ) : (
                  <div className="w-full h-36 lg:h-full bg-muted" />
                )}
                <div className="absolute inset-0 bg-black/0 group-hover:bg-black/10 transition-colors" />
              </div>
            ))}
          </div>
          {/* View all photos button */}
          {property.images.length > 3 && (
            <button
              onClick={() => openLightbox(0)}
              className="absolute bottom-4 right-4 bg-white/90 backdrop-blur-sm text-foreground text-sm font-medium px-4 py-2 rounded-full shadow-md hover:bg-white transition-colors flex items-center gap-2"
              style={{ fontFamily: "var(--font-body)" }}
            >
              <span className="grid grid-cols-2 gap-0.5 w-4 h-4">
                {[0,1,2,3].map(n => <span key={n} className="bg-foreground/70 rounded-sm" />)}
              </span>
              View all {property.images.length} photos
            </button>
          )}
        </div>
      </div>

      {/* Lightbox */}
      {lightboxOpen && (
        <PhotoLightbox
          images={property.images}
          currentIndex={lightboxIndex}
          onClose={() => setLightboxOpen(false)}
          onNavigate={setLightboxIndex}
        />
      )}

      {/* Main Content */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-12">
          {/* Left: Details */}
          <div className="lg:col-span-2">
            {/* Header */}
            <div className="mb-8">
              <div className="flex items-center gap-3 mb-3 flex-wrap">
                <span className="badge-mauve">{property.type}</span>
                <span className="badge-mauve">{property.neighborhood}</span>
                {/* Pets badge from DB */}
                {(property as any).petsAllowed === 1 ? (
                  <span className="inline-flex items-center gap-1 text-[11px] bg-green-100 text-green-700 px-2.5 py-1 rounded-full font-medium" style={{ fontFamily: "var(--font-body)" }}>
                    <PawPrint className="w-3 h-3" />
                    Pets Welcome
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-[11px] bg-muted text-muted-foreground px-2.5 py-1 rounded-full" style={{ fontFamily: "var(--font-body)" }}>
                    <PawPrint className="w-3 h-3 opacity-40" />
                    No Pets
                  </span>
                )}
              </div>
              <h1
                className="text-3xl lg:text-4xl font-light text-foreground mb-3"
                style={{ fontFamily: "var(--font-display)" }}
              >
                {property.name}
              </h1>
              <div className="flex items-center gap-6 text-sm text-muted-foreground" style={{ fontFamily: "var(--font-body)" }}>
                {hasReviews ? (
                  <span className="flex items-center gap-1">
                    <Star className="w-4 h-4 fill-amber-400 text-amber-400" />
                    <strong className="text-foreground">{property.rating.toFixed(2)}</strong>
                    <span>({property.reviewCount} reviews)</span>
                  </span>
                ) : <span>New listing</span>}
                <span className="flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5" />
                  Tyler, TX
                </span>
              </div>
            </div>

            <div className="rule-thin mb-8" />

            {/* Quick Stats */}
            <div className="grid grid-cols-3 gap-6 mb-8">
              {[
                { icon: <Users className="w-5 h-5" />, value: `${property.guests} guests`, label: "Max Capacity" },
                { icon: <BedDouble className="w-5 h-5" />, value: `${property.bedrooms} bedrooms`, label: "Bedrooms" },
                { icon: <Bath className="w-5 h-5" />, value: `${property.bathrooms} bathrooms`, label: "Bathrooms" },
              ].map((stat) => (
                <div key={stat.label} className="text-center">
                  <div className="flex justify-center text-primary mb-2">{stat.icon}</div>
                  <div className="text-sm font-medium text-foreground" style={{ fontFamily: "var(--font-body)" }}>{stat.value}</div>
                  <div className="text-xs text-muted-foreground" style={{ fontFamily: "var(--font-body)" }}>{stat.label}</div>
                </div>
              ))}
            </div>

            <div className="rule-thin mb-8" />

            {/* Description */}
            <div className="mb-10">
              <h2 className="text-2xl font-light text-foreground mb-4" style={{ fontFamily: "var(--font-display)" }}>
                About This Property
              </h2>
              <p className="text-base text-muted-foreground leading-relaxed" style={{ fontFamily: "var(--font-body)" }}>
                {property.description}
              </p>
            </div>

            {/* Highlights */}
            <div className="mb-10">
              <h2 className="text-2xl font-light text-foreground mb-5" style={{ fontFamily: "var(--font-display)" }}>
                Property Highlights
              </h2>
              <div className="grid grid-cols-2 gap-3">
                {property.highlights.map((h) => (
                  <div key={h} className="flex items-center gap-2 text-sm text-foreground" style={{ fontFamily: "var(--font-body)" }}>
                    <CheckCircle2 className="w-4 h-4 text-primary flex-shrink-0" />
                    {h}
                  </div>
                ))}
              </div>
            </div>

            <div className="rule-thin mb-8" />

            {/* Amenities */}
            <div className="mb-10">
              <h2 className="text-2xl font-light text-foreground mb-5" style={{ fontFamily: "var(--font-display)" }}>
                Amenities
              </h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {property.amenities.map((amenity) => (
                  <div key={amenity} className="flex items-center gap-2 text-sm text-muted-foreground" style={{ fontFamily: "var(--font-body)" }}>
                    <CheckCircle2 className="w-4 h-4 text-primary/60 flex-shrink-0" />
                    {amenity}
                  </div>
                ))}
              </div>
            </div>

            <div className="rule-thin mb-8" />

            {/* Availability Calendar */}
            <div className="mb-10">
              <AvailabilityCalendar
                propertyId={propertySlug}
                minStay={defaultMinStay}
                minStayMap={minStayMap}
                selectedStay={selectedStay}
                estimate={calendarEstimate}
                clearSelectionSignal={calendarClearSignal}
                onRangeChange={handleStaySelection}
              />
            </div>

            <div className="rule-thin mb-8" />

            {/* House Rules */}
            <div className="mb-10">
              <h2 className="text-2xl font-light text-foreground mb-5" style={{ fontFamily: "var(--font-display)" }}>
                House Rules & Policies
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {[
                  { icon: <Clock className="w-4 h-4" />, label: "Check-in", value: property.checkIn },
                  { icon: <Clock className="w-4 h-4" />, label: "Check-out", value: property.checkOut },
                  { icon: <Wifi className="w-4 h-4" />, label: "WiFi", value: "1 Gig included" },
                  { icon: <Calendar className="w-4 h-4" />, label: "Self Check-In", value: "24-hour access" },
                ].map((rule) => (
                  <div key={rule.label} className="flex items-start gap-3 p-4 bg-muted/40 rounded-lg">
                    <span className="text-primary mt-0.5">{rule.icon}</span>
                    <div>
                      <div className="text-xs text-muted-foreground uppercase tracking-wide" style={{ fontFamily: "var(--font-body)" }}>{rule.label}</div>
                      <div className="text-sm font-medium text-foreground" style={{ fontFamily: "var(--font-body)" }}>{rule.value}</div>
                    </div>
                  </div>
                ))}
              </div>
              {/* House Rules from Hostaway — parsed into icon tiles */}
              {(property as any).houseRules && (() => {
                const raw: string = (property as any).houseRules;
                const lines = raw.split(/\n/).map((l: string) => l.trim()).filter(Boolean);

                // Map keywords → icon + clean label
                const iconMap: { keywords: string[]; icon: React.ReactNode; label: string }[] = [
                  { keywords: ['no smoking', 'smoking or vaping', 'no vaping', 'smoking'], icon: <CigaretteOff className="w-5 h-5" />, label: 'No smoking or vaping' },
                  { keywords: ['no pet', 'no unauthorized pet', 'no animals'], icon: <PawPrint className="w-5 h-5" />, label: 'No unauthorized pets' },
                  { keywords: ['no part', 'no event', 'no gathering'], icon: <PartyPopper className="w-5 h-5" />, label: 'No parties or events' },
                  { keywords: ['quiet hour', 'no loud', 'noise'], icon: <Volume2 className="w-5 h-5" />, label: 'Quiet hours enforced' },
                  { keywords: ['child', 'infant', 'baby', 'kid'], icon: <Baby className="w-5 h-5" />, label: 'Children welcome' },
                  { keywords: ['all overnight guest', 'disclose', 'registered guest'], icon: <Users className="w-5 h-5" />, label: 'All guests must be registered' },
                  { keywords: ['self check', 'keypad', 'lockbox', 'smart lock'], icon: <Fingerprint className="w-5 h-5" />, label: 'Self check-in' },
                  { keywords: ['security deposit', 'damage', 'liability'], icon: <ShieldCheck className="w-5 h-5" />, label: 'Security deposit may apply' },
                  { keywords: ['respect', 'property', 'treat', 'home'], icon: <HomeIcon className="w-5 h-5" />, label: 'Treat property with respect' },
                ];

                const matched = new Set<string>();
                const tiles: { icon: React.ReactNode; label: string }[] = [];

                for (const rule of iconMap) {
                  const found = rule.keywords.some(kw =>
                    lines.some((line: string) => line.toLowerCase().includes(kw))
                  );
                  if (found && !matched.has(rule.label)) {
                    matched.add(rule.label);
                    tiles.push({ icon: rule.icon, label: rule.label });
                  }
                }

                // Any lines that didn't match a known icon become plain text tiles
                const unmatchedLines = lines.filter((line: string) => {
                  const lower = line.toLowerCase();
                  return !iconMap.some(r => r.keywords.some(kw => lower.includes(kw)));
                });

                return (
                  <div className="mt-5">
                    <h3 className="text-base font-medium text-foreground mb-3" style={{ fontFamily: "var(--font-body)" }}>House Rules</h3>
                    {tiles.length > 0 && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
                        {tiles.map((tile) => (
                          <div key={tile.label} className="flex items-center gap-3 p-3 bg-muted/40 rounded-lg">
                            <span className="text-primary flex-shrink-0">{tile.icon}</span>
                            <span className="text-sm text-foreground" style={{ fontFamily: "var(--font-body)" }}>{tile.label}</span>
                          </div>
                        ))}
                      </div>
                    )}
                    {unmatchedLines.length > 0 && (
                      <div className="p-3 bg-muted/30 rounded-lg">
                        {unmatchedLines.map((line: string, i: number) => (
                          <p key={i} className="text-sm text-foreground/80 leading-relaxed" style={{ fontFamily: "var(--font-body)" }}>{line}</p>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })()}
              <div className="mt-4 p-4 bg-accent/30 rounded-lg">
                <p className="text-sm text-foreground/70" style={{ fontFamily: "var(--font-body)" }}>
                  <strong className="text-foreground">Cancellation Policy:</strong> {property.cancellationPolicy}
                </p>
              </div>

              {/* Outdoor Camera & Guest Count Notice */}
              <div className="mt-5 flex items-start gap-3 p-4 bg-amber-50 border border-amber-200 rounded-xl">
                <Camera className="w-5 h-5 text-amber-600 flex-shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-amber-900" style={{ fontFamily: "var(--font-body)" }}>
                    Outdoor Security Cameras &amp; Guest Count Policy
                  </p>
                  <p className="text-xs text-amber-800 leading-relaxed" style={{ fontFamily: "var(--font-body)" }}>
                    This property has <strong>outdoor security cameras</strong> at entry points (front door, driveway,
                    and/or backyard entrance) for security and guest count verification. Cameras are exterior only.
                    The base rate covers up to <strong>4 guests</strong> — additional guests are{" "}
                    <strong>$10/night per extra guest</strong>. Please ensure your guest count is accurate;
                    undisclosed guests may result in additional charges or cancellation without refund.
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Right: Booking Sidebar */}
          <div className="lg:col-span-1">
            <div ref={bookingPanelRef} className="sticky top-24 space-y-6">
              <BookingPanel
                propertyId={propertySlug}
                propertyName={property.name}
                basePrice={priceData?.price || null}
                rating={property.rating}
                reviewCount={property.reviewCount}
                calendarDays={calendarData?.days || []}
                cleaningFee={calendarCleaningFee}
                taxRate={liveTaxRate}
                customFees={activeFees.map((fee) => ({
                  id: fee.id,
                  name: fee.name,
                  type: fee.type,
                  amount: fee.amount,
                }))}
                minStay={defaultMinStay}
                minStayMap={minStayMap}
                maxGuests={property.guests || 16}
                selectedStay={selectedStay}
                onStaySelectionChange={handleStaySelection}
                onGuestCountChange={handleGuestCountChange}
                onBookNow={(booking) => {
                  setPendingBooking(booking);
                  setShowCameraModal(true);
                }}
                onInquiry={() => setShowInquiry(true)}
              />

              {/* Direct Inquiry Form (collapsible) */}
              {showInquiry && (
                <div className="bg-card border border-border rounded-xl p-6 shadow-sm">
                  <h3 className="text-xl font-light text-foreground mb-5" style={{ fontFamily: "var(--font-display)" }}>
                    Send Direct Inquiry
                  </h3>
                  <form onSubmit={handleInquiry} className="space-y-4">
                    <div>
                      <label className="block text-xs text-muted-foreground mb-1 uppercase tracking-wide" style={{ fontFamily: "var(--font-body)" }}>Name *</label>
                      <Input
                        required
                        value={inquiryForm.name}
                        onChange={(e) => setInquiryForm({ ...inquiryForm, name: e.target.value })}
                        placeholder="Your name"
                        className="bg-background text-sm"
                        style={{ fontFamily: "var(--font-body)" }}
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-muted-foreground mb-1 uppercase tracking-wide" style={{ fontFamily: "var(--font-body)" }}>Email *</label>
                      <Input
                        required
                        type="email"
                        value={inquiryForm.email}
                        onChange={(e) => setInquiryForm({ ...inquiryForm, email: e.target.value })}
                        placeholder="your@email.com"
                        className="bg-background text-sm"
                        style={{ fontFamily: "var(--font-body)" }}
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-muted-foreground mb-1 uppercase tracking-wide" style={{ fontFamily: "var(--font-body)" }}>Dates</label>
                      <Input
                        value={inquiryForm.dates}
                        onChange={(e) => setInquiryForm({ ...inquiryForm, dates: e.target.value })}
                        placeholder="Apr 15 – Apr 20"
                        className="bg-background text-sm"
                        style={{ fontFamily: "var(--font-body)" }}
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-muted-foreground mb-1 uppercase tracking-wide" style={{ fontFamily: "var(--font-body)" }}>Guests</label>
                      <Input
                        type="number"
                        min="1"
                        max={property.guests}
                        value={inquiryForm.guests}
                        onChange={(e) => setInquiryForm({ ...inquiryForm, guests: e.target.value })}
                        className="bg-background text-sm"
                        style={{ fontFamily: "var(--font-body)" }}
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-muted-foreground mb-1 uppercase tracking-wide" style={{ fontFamily: "var(--font-body)" }}>Message</label>
                      <Textarea
                        value={inquiryForm.message}
                        onChange={(e) => setInquiryForm({ ...inquiryForm, message: e.target.value })}
                        placeholder="Any questions or special requests?"
                        rows={3}
                        className="bg-background text-sm resize-none"
                        style={{ fontFamily: "var(--font-body)" }}
                      />
                    </div>
                    <Button
                      type="submit"
                      disabled={submitting}
                      className="w-full bg-primary text-primary-foreground hover:bg-primary/90 rounded-full font-medium"
                      style={{ fontFamily: "var(--font-body)" }}
                    >
                      {submitting ? "Sending..." : "Send Inquiry"}
                    </Button>
                  </form>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Camera & Guest Count Acknowledgment Modal — hard stop before checkout */}
      {showCameraModal && pendingBooking && (
        <CameraGuestCountModal
          guestCount={pendingBooking.guestCount}
          maxIncludedGuests={4}
          overageFeePerNight={10}
          nights={pendingBooking.nights}
          onConfirm={() => {
            setShowCameraModal(false);
            setCheckoutBooking(pendingBooking);
            setPendingBooking(null);
          }}
          onClose={() => {
            setShowCameraModal(false);
            setPendingBooking(null);
          }}
        />
      )}

      {/* Checkout Modal */}
      {checkoutBooking && property && (() => {
        // The admin-managed DB value is the source of truth for every property.
        // Do not duplicate cleaning fees in client code, where they can become stale.
        const cleaningFee = Number(dbProperty?.cleaningFee ?? 125);
        const subtotal = Math.round(checkoutBooking.avgNightlyRate * checkoutBooking.nights * 100) / 100;
        // Extra guest overage fee — must match server-side calculation in booking.ts
        const EXTRA_GUEST_FEE_PER_NIGHT = 10;
        const MAX_INCLUDED_GUESTS = 4;
        const extraGuests = Math.max(0, checkoutBooking.guestCount - MAX_INCLUDED_GUESTS);
        const overageFee = Math.round(extraGuests * EXTRA_GUEST_FEE_PER_NIGHT * checkoutBooking.nights * 100) / 100;
        const preview = calculateCheckoutPreview({ nightlySubtotal: subtotal, cleaningFee, extraGuestFee: overageFee, customFees: activeFees });
        return (
          <CheckoutModal
            propertyId={propertySlug}
            propertyName={property.name}
            cancellationPolicy={property.cancellationPolicy}
            checkIn={checkoutBooking.checkIn}
            checkOut={checkoutBooking.checkOut}
            nights={checkoutBooking.nights}
            avgNightlyRate={checkoutBooking.avgNightlyRate}
            guestCount={checkoutBooking.guestCount}
            cleaningFee={cleaningFee}
            subtotal={subtotal}
            taxAmount={preview.taxAmount}
            taxRate={liveTaxRate}
            totalAmount={preview.total}
            extraGuestCount={extraGuests}
            extraGuestFee={overageFee}
            customFees={activeFees}
            onClose={() => setCheckoutBooking(null)}
          />
        );
      })()}

      {/* Guest Reviews — DB reviews take priority; fall back to static Hostaway reviews */}
      <div className="bg-background py-4">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex flex-wrap items-baseline gap-4 mb-4">
            <h2 className="text-3xl font-light text-foreground" style={{ fontFamily: "var(--font-display)" }}>
              Guest Reviews
            </h2>
            {dbReviews.length > 0 && (() => {
              const avg = dbReviews.reduce((s, r) => s + r.rating, 0) / dbReviews.length;
              return (
                <div className="flex items-center gap-1.5">
                  {[1,2,3,4,5].map(n => (
                    <Star key={n} className={`w-4 h-4 ${n <= Math.round(avg) ? "fill-yellow-400 text-yellow-400" : "text-muted-foreground/30"}`} />
                  ))}
                  <span className="text-sm text-muted-foreground ml-1">
                    {avg.toFixed(1)} ({dbReviews.length} review{dbReviews.length !== 1 ? "s" : ""})
                  </span>
                </div>
              );
            })()}
          </div>
          {dbReviews.length > 0 ? (
            <div className="space-y-5">
              {dbReviews.map(review => (
                <div key={review.id} className="border border-border rounded-xl p-5 bg-card">
                  <div className="flex items-start justify-between gap-3 mb-2">
                    <div>
                      <div className="flex items-center gap-2 mb-0.5">
                        <span className="font-semibold text-foreground">{review.guestName}</span>
                        <span className="flex gap-0.5">
                          {[1,2,3,4,5].map(n => (
                            <Star key={n} className={`w-3.5 h-3.5 ${n <= review.rating ? "fill-yellow-400 text-yellow-400" : "text-muted-foreground/30"}`} />
                          ))}
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {new Date(review.createdAt).toLocaleDateString("en-US", { year: "numeric", month: "long", timeZone: "UTC" })}
                      </p>
                    </div>
                  </div>
                  {review.title && <p className="font-medium text-foreground/90 mb-1 text-sm">{review.title}</p>}
                  <p className="text-sm text-foreground/80 leading-relaxed whitespace-pre-wrap">{review.body}</p>
                  {review.hostResponse && (
                    <div className="mt-3 bg-muted/40 border border-border/50 rounded-lg p-3">
                      <p className="text-xs font-semibold text-primary uppercase tracking-wide mb-1">Response from Host</p>
                      <p className="text-sm text-foreground/80 leading-relaxed">{review.hostResponse}</p>
                    </div>
                  )}
                </div>
              ))}
              <div className="pt-2">
                <a href={`/leave-a-review?property=${id}`} className="text-sm text-primary hover:text-primary/80 underline underline-offset-2">
                  Leave a review for this property
                </a>
              </div>
            </div>
          ) : (
            <ReviewsSection
              reviews={propertyReviews[propertySlug] || []}
              propertyName={property.name}
            />
          )}
        </div>
      </div>

      {/* Related Properties */}
      <div className="bg-muted/30 py-16">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <h2 className="text-3xl font-light text-foreground mb-8" style={{ fontFamily: "var(--font-display)" }}>
            More Properties You May Like
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {relatedProperties.map((p: Property, i: number) => (
              <PropertyCard key={p.id} property={p} index={i} />
            ))}
          </div>
        </div>
      </div>

      <Footer />
    </div>
  );
}
