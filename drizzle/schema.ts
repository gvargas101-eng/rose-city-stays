import { bigint, decimal, index, int, mysqlEnum, mysqlTable, text, timestamp, uniqueIndex, varchar } from "drizzle-orm/mysql-core";

/**
 * Core user table backing auth flow.
 */
export const users = mysqlTable("users", {
  id: int("id").autoincrement().primaryKey(),
  openId: varchar("openId", { length: 64 }).notNull().unique(),
  name: text("name"),
  email: varchar("email", { length: 320 }),
  loginMethod: varchar("loginMethod", { length: 64 }),
  role: mysqlEnum("role", ["user", "admin"]).default("user").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  lastSignedIn: timestamp("lastSignedIn").defaultNow().notNull(),
});

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;

/**
 * Properties table — stores all property details editable from the admin dashboard.
 */
export const properties = mysqlTable("properties", {
  id: int("id").autoincrement().primaryKey(),
  slug: varchar("slug", { length: 64 }).notNull().unique(),          // e.g. "hollytree-golf-dining"
  name: varchar("name", { length: 256 }).notNull(),
  shortName: varchar("shortName", { length: 64 }).notNull(),
  type: varchar("type", { length: 32 }).notNull().default("House"),  // House, Townhouse, Condo, etc.
  guests: int("guests").notNull().default(4),
  bedrooms: int("bedrooms").notNull().default(2),
  bathrooms: decimal("bathrooms", { precision: 3, scale: 1 }).notNull().default("1.0"),
  description: text("description"),
  shortDescription: varchar("shortDescription", { length: 512 }),
  neighborhood: varchar("neighborhood", { length: 128 }),
  checkInTime: varchar("checkInTime", { length: 16 }).default("3:00 PM"),
  checkOutTime: varchar("checkOutTime", { length: 16 }).default("11:00 AM"),
  cancellationPolicy: text("cancellationPolicy"),
  houseRules: text("houseRules"),
  petsAllowed: int("petsAllowed").notNull().default(0), // 1 = pets OK, 0 = no pets
  hostawayListingId: int("hostawayListingId"),
  cleaningFee: decimal("cleaningFee", { precision: 8, scale: 2 }).notNull().default("125.00"),
  active: int("active").notNull().default(1),                        // 1 = visible, 0 = hidden
  sortOrder: int("sortOrder").notNull().default(0),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type Property = typeof properties.$inferSelect;
export type InsertProperty = typeof properties.$inferInsert;

/**
 * Property photos — ordered list of photo URLs per property.
 */
export const propertyPhotos = mysqlTable("property_photos", {
  id: int("id").autoincrement().primaryKey(),
  propertyId: int("propertyId").notNull(),
  url: text("url").notNull(),
  sortOrder: int("sortOrder").notNull().default(0),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type PropertyPhoto = typeof propertyPhotos.$inferSelect;

/**
 * Property amenities — list of amenity strings per property.
 */
export const propertyAmenities = mysqlTable("property_amenities", {
  id: int("id").autoincrement().primaryKey(),
  propertyId: int("propertyId").notNull(),
  amenity: varchar("amenity", { length: 128 }).notNull(),
  sortOrder: int("sortOrder").notNull().default(0),
});

export type PropertyAmenity = typeof propertyAmenities.$inferSelect;

/**
 * Bookings table — tracks direct reservations made through the site.
 */
export const bookings = mysqlTable("bookings", {
  id: int("id").autoincrement().primaryKey(),

  propertyId: varchar("propertyId", { length: 64 }).notNull(),
  hostawayListingId: int("hostawayListingId").notNull(),

  guestName: varchar("guestName", { length: 256 }).notNull(),
  guestEmail: varchar("guestEmail", { length: 320 }).notNull(),
  guestPhone: varchar("guestPhone", { length: 32 }),
  guestCount: int("guestCount").notNull().default(1),

  checkIn: bigint("checkIn", { mode: "number" }).notNull(),
  checkOut: bigint("checkOut", { mode: "number" }).notNull(),
  nights: int("nights").notNull(),

  nightlyRate: decimal("nightlyRate", { precision: 10, scale: 2 }).notNull(),
  subtotal: decimal("subtotal", { precision: 10, scale: 2 }).notNull(),
  cleaningFee: decimal("cleaningFee", { precision: 10, scale: 2 }).notNull().default("0"),
  taxAmount: decimal("taxAmount", { precision: 10, scale: 2 }).notNull().default("0"),
  taxRate: decimal("taxRate", { precision: 5, scale: 4 }).notNull().default("0.0900"), // e.g. 0.0900 = 9%
  taxSnapshot: text("taxSnapshot"), // Versioned tax evidence; null means historical aggregate/unallocated.
  totalAmount: decimal("totalAmount", { precision: 10, scale: 2 }).notNull(),

  // Owner-created reservations separate reservation confirmation from money received.
  bookingSource: varchar("bookingSource", { length: 32 }).notNull().default("website"),
  paidAmount: decimal("paidAmount", { precision: 10, scale: 2 }),
  externalPaymentReference: varchar("externalPaymentReference", { length: 256 }),
  ownerRequestKey: varchar("ownerRequestKey", { length: 64 }).unique(),
  ownerRequestHash: varchar("ownerRequestHash", { length: 64 }),
  ownerCreatedBy: varchar("ownerCreatedBy", { length: 128 }),
  ownerCreateError: text("ownerCreateError"),

  stripePaymentIntentId: varchar("stripePaymentIntentId", { length: 256 }),
  stripeCheckoutSessionId: varchar("stripeCheckoutSessionId", { length: 256 }),
  stripeCustomerId: varchar("stripeCustomerId", { length: 256 }),
  hostawayReservationId: varchar("hostawayReservationId", { length: 64 }),

  status: mysqlEnum("status", ["pending", "paid", "confirmed", "cancelled", "failed"])
    .default("pending")
    .notNull(),

  message: text("message"),
  guestIdUrl: varchar("guestIdUrl", { length: 1024 }), // S3 URL of uploaded government ID photo
  agreementAcceptedAt: bigint("agreementAcceptedAt", { mode: "number" }), // Unix ms timestamp of agreement acceptance
  smsConsentAt: bigint("smsConsentAt", { mode: "number" }), // Optional guest consent timestamp for SMS communications
  depositHoldIntentId: varchar("depositHoldIntentId", { length: 256 }), // Stripe PaymentIntent ID for $500 security deposit hold
  depositHoldStatus: mysqlEnum("depositHoldStatus", ["pending", "authorized", "captured", "released", "failed"]), // Current state of the deposit hold
  depositHoldAmount: decimal("depositHoldAmount", { precision: 10, scale: 2 }), // Actual hold amount, including per-manual-booking overrides

  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  addonsSnapshot: text("addonsSnapshot"), // JSON: [{name, price}] — snapshot of selected add-ons at booking time
  // Loyalty discount code applied at checkout
  discountCodeId: int("discountCodeId"),
  discountCodeLabel: varchar("discountCodeLabel", { length: 128 }),
  discountCodeAmount: decimal("discountCodeAmount", { precision: 10, scale: 2 }),
});

export type Booking = typeof bookings.$inferSelect;
export type InsertBooking = typeof bookings.$inferInsert;

/**
 * Extension attempts are kept separately from the original booking so each
 * Hostaway date update, payment attempt, and payment-link fallback is auditable.
 */
export const bookingExtensions = mysqlTable("booking_extensions", {
  id: int("id").autoincrement().primaryKey(),
  bookingId: int("bookingId").notNull(),
  hostawayReservationId: varchar("hostawayReservationId", { length: 64 }).notNull(),
  previousCheckOut: bigint("previousCheckOut", { mode: "number" }).notNull(),
  newCheckOut: bigint("newCheckOut", { mode: "number" }).notNull(),
  additionalNights: int("additionalNights").notNull(),
  amount: decimal("amount", { precision: 10, scale: 2 }).notNull(),
  hostawayNewTotal: decimal("hostawayNewTotal", { precision: 10, scale: 2 }).notNull(),
  taxSnapshotBefore: text("taxSnapshotBefore"),
  taxSnapshotAfter: text("taxSnapshotAfter"),
  status: mysqlEnum("status", ["pending", "paid", "payment_link_sent", "failed", "cancelled"]).notNull().default("pending"),
  stripePaymentIntentId: varchar("stripePaymentIntentId", { length: 256 }),
  stripeCheckoutSessionId: varchar("stripeCheckoutSessionId", { length: 256 }),
  hostawayChargeId: varchar("hostawayChargeId", { length: 64 }),
  paymentError: text("paymentError"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type BookingExtension = typeof bookingExtensions.$inferSelect;

/**
 * Reservation moves and date changes are kept as a separate ledger from the
 * original booking. A replacement Hostaway reservation is created before the
 * original is cancelled, and any card refund remains an explicit owner action.
 */
export const bookingChanges = mysqlTable("booking_changes", {
  id: int("id").autoincrement().primaryKey(),
  bookingId: int("bookingId").notNull(),
  originalHostawayReservationId: varchar("originalHostawayReservationId", { length: 64 }).notNull(),
  replacementHostawayReservationId: varchar("replacementHostawayReservationId", { length: 64 }),

  originalPropertyId: varchar("originalPropertyId", { length: 64 }).notNull(),
  newPropertyId: varchar("newPropertyId", { length: 64 }).notNull(),
  originalCheckIn: bigint("originalCheckIn", { mode: "number" }).notNull(),
  originalCheckOut: bigint("originalCheckOut", { mode: "number" }).notNull(),
  newCheckIn: bigint("newCheckIn", { mode: "number" }).notNull(),
  newCheckOut: bigint("newCheckOut", { mode: "number" }).notNull(),

  originalTotalAmount: decimal("originalTotalAmount", { precision: 10, scale: 2 }).notNull(),
  hostawayQuotedTotal: decimal("hostawayQuotedTotal", { precision: 10, scale: 2 }).notNull().default("0"),
  priceAdjustment: decimal("priceAdjustment", { precision: 10, scale: 2 }).notNull().default("0"),
  adjustmentReason: varchar("adjustmentReason", { length: 256 }),
  newTotalAmount: decimal("newTotalAmount", { precision: 10, scale: 2 }).notNull(),
  creditApplied: decimal("creditApplied", { precision: 10, scale: 2 }).notNull().default("0"),
  balanceDue: decimal("balanceDue", { precision: 10, scale: 2 }).notNull().default("0"),
  refundAmount: decimal("refundAmount", { precision: 10, scale: 2 }).notNull().default("0"),

  taxSnapshotBefore: text("taxSnapshotBefore"),
  taxSnapshotAfter: text("taxSnapshotAfter"),
  status: mysqlEnum("status", ["quoted", "payment_link_sent", "completed", "failed", "cancelled"]).notNull().default("quoted"),
  settlement: mysqlEnum("settlement", ["none", "paid", "refund_pending", "refunded", "credit_retained"]).notNull().default("none"),
  stripeCheckoutSessionId: varchar("stripeCheckoutSessionId", { length: 256 }),
  stripePaymentIntentId: varchar("stripePaymentIntentId", { length: 256 }),
  stripeRefundId: varchar("stripeRefundId", { length: 256 }),
  failureReason: text("failureReason"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => [
  index("booking_changes_booking_idx").on(table.bookingId),
]);

export type BookingChange = typeof bookingChanges.$inferSelect;
export type InsertBookingChange = typeof bookingChanges.$inferInsert;

/**
 * Admin credentials — standalone password-based admin login (independent of Manus OAuth).
 * Only one row is needed (the site owner). Password is bcrypt-hashed.
 */
export const adminCredentials = mysqlTable("admin_credentials", {
  id: int("id").autoincrement().primaryKey(),
  username: varchar("username", { length: 64 }).notNull().unique(),
  passwordHash: varchar("passwordHash", { length: 256 }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type AdminCredential = typeof adminCredentials.$inferSelect;

/**
 * Site settings — key/value store for configurable site-wide settings.
 * Keys: "taxRate" (decimal string, e.g. "0.0900" for 9%), etc.
 */
export const siteSettings = mysqlTable("site_settings", {
  id: int("id").autoincrement().primaryKey(),
  key: varchar("key", { length: 64 }).notNull().unique(),
  value: text("value").notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type SiteSetting = typeof siteSettings.$inferSelect;

/**
 * Custom fees — owner-defined line item fees shown in the booking quote.
 * Examples: extra guest fee, extra cleaning, pet fee, etc.
 * type: "flat" = fixed dollar amount, "percent" = percentage of nightly subtotal
 */
export const customFees = mysqlTable("custom_fees", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 128 }).notNull(),          // e.g. "Extra Guest Fee"
  description: text("description"),                          // optional note shown to guest
  type: mysqlEnum("type", ["flat", "percent"]).notNull().default("flat"),
  amount: decimal("amount", { precision: 10, scale: 2 }).notNull().default("0.00"), // dollars or percent
  active: int("active").notNull().default(1),                // 1 = shown in quote, 0 = hidden
  sortOrder: int("sortOrder").notNull().default(0),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type CustomFee = typeof customFees.$inferSelect;
export type InsertCustomFee = typeof customFees.$inferInsert;

/**
 * Blog posts — SEO-optimized articles about Tyler, TX.
 * Can be written manually or auto-generated by the AI blog writer.
 */
export const blogPosts = mysqlTable("blog_posts", {
  id: int("id").autoincrement().primaryKey(),
  slug: varchar("slug", { length: 128 }).notNull().unique(),
  title: varchar("title", { length: 256 }).notNull(),
  excerpt: text("excerpt"),
  content: text("content").notNull(),
  featuredImage: text("featuredImage"),
  author: varchar("author", { length: 128 }).notNull().default("Rose City Stays"),
  category: varchar("category", { length: 64 }).notNull().default("Tyler, TX"),
  tags: text("tags"),                    // JSON array stored as string
  metaDescription: varchar("metaDescription", { length: 320 }),
  readTime: int("readTime").notNull().default(5),
  published: int("published").notNull().default(1),  // 1 = live, 0 = draft
  aiGenerated: int("aiGenerated").notNull().default(0), // 1 = written by AI
  newsContext: text("newsContext"),       // the news/events that inspired the post
  publishedAt: timestamp("publishedAt").defaultNow().notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type BlogPost = typeof blogPosts.$inferSelect;
export type InsertBlogPost = typeof blogPosts.$inferInsert;

/**
 * Corporate / Extended Stay Inquiries
 * Stores 30+ night stay requests from businesses and traveling professionals.
 */
export const corporateInquiries = mysqlTable("corporate_inquiries", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 128 }).notNull(),
  company: varchar("company", { length: 128 }),
  email: varchar("email", { length: 256 }).notNull(),
  phone: varchar("phone", { length: 32 }),
  propertyPreference: varchar("propertyPreference", { length: 128 }),
  checkIn: varchar("checkIn", { length: 32 }),
  checkOut: varchar("checkOut", { length: 32 }),
  durationMonths: int("durationMonths"),
  guestCount: int("guestCount"),
  notes: text("notes"),
  status: varchar("status", { length: 32 }).notNull().default("new"), // new | contacted | booked | closed
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});
export type CorporateInquiry = typeof corporateInquiries.$inferSelect;
export type InsertCorporateInquiry = typeof corporateInquiries.$inferInsert;

/**
 * Manual Booking Links — admin-generated one-time payment links sent to guests.
 * Allows the owner to set a custom rate, apply discounts, and bypass individual
 * hard-stop steps (camera disclosure, guest count, T&C) per booking.
 */
export const manualBookingLinks = mysqlTable("manual_booking_links", {
  id: int("id").autoincrement().primaryKey(),

  // Unique token used in the guest-facing URL: /booking/pay/:token
  token: varchar("token", { length: 64 }).notNull().unique(),

  // Property
  propertySlug: varchar("propertySlug", { length: 64 }).notNull(),
  propertyName: varchar("propertyName", { length: 256 }).notNull(),
  hostawayListingId: int("hostawayListingId"),

  // Dates & guests
  checkIn: bigint("checkIn", { mode: "number" }).notNull(),   // Unix ms
  checkOut: bigint("checkOut", { mode: "number" }).notNull(),  // Unix ms
  nights: int("nights").notNull(),
  guestCount: int("guestCount").notNull().default(1),

  // Pricing (all in USD)
  nightlyRate: decimal("nightlyRate", { precision: 10, scale: 2 }).notNull(),
  cleaningFee: decimal("cleaningFee", { precision: 10, scale: 2 }).notNull().default("0"),
  discountAmount: decimal("discountAmount", { precision: 10, scale: 2 }).notNull().default("0"),
  discountCodeId: int("discountCodeId"),
  discountLabel: varchar("discountLabel", { length: 128 }),  // e.g. "Welcome Back 10%" — shown as named line item
  extraGuestFee: decimal("extraGuestFee", { precision: 10, scale: 2 }).notNull().default("0"),
  taxAmount: decimal("taxAmount", { precision: 10, scale: 2 }).notNull().default("0"),
  taxSnapshot: text("taxSnapshot"), // Issued quote snapshot; copied unchanged when paid.
  totalAmount: decimal("totalAmount", { precision: 10, scale: 2 }).notNull(),

  // Per-hard-stop bypass flags (1 = bypassed by admin, guest skips that step)
  bypassCameraDisclosure: int("bypassCameraDisclosure").notNull().default(0),
  bypassGuestCount: int("bypassGuestCount").notNull().default(0),
  bypassTermsAcceptance: int("bypassTermsAcceptance").notNull().default(0),
  bypassIdUpload: int("bypassIdUpload").notNull().default(0),
  // 1 = skip Hostaway availability check at payment time (admin override for owner-blocked dates)
  bypassAvailabilityCheck: int("bypassAvailabilityCheck").notNull().default(0),

  // Security deposit override — null means use global site setting
  securityDepositOverride: decimal("securityDepositOverride", { precision: 10, scale: 2 }),
  // Guest-facing note shown on the payment page (e.g. "Your rate includes a 10% loyalty discount.")
  guestNote: text("guestNote"),
  // Custom line items — JSON array: [{label: string, amount: number}]
  customLineItems: text("customLineItems"),
  // Admin notes (internal, not shown to guest)
  adminNotes: text("adminNotes"),

  // Guest info (pre-filled if admin knows it)
  guestName: varchar("guestName", { length: 256 }),
  guestEmail: varchar("guestEmail", { length: 320 }),
  guestPhone: varchar("guestPhone", { length: 32 }),

  // Status lifecycle
  status: mysqlEnum("status", ["active", "paid", "expired", "revoked"]).notNull().default("active"),
  expiresAt: bigint("expiresAt", { mode: "number" }).notNull(), // Unix ms — link expires after this

  // Stripe & Hostaway references (populated after payment)
  stripeCheckoutSessionId: varchar("stripeCheckoutSessionId", { length: 256 }),
  hostawayReservationId: varchar("hostawayReservationId", { length: 64 }),

  // Guest ID photo — S3 URL uploaded during payment flow
  guestIdUrl: varchar("guestIdUrl", { length: 1024 }),

  // Booking record created after payment
  bookingId: int("bookingId"),

  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type ManualBookingLink = typeof manualBookingLinks.$inferSelect;
export type InsertManualBookingLink = typeof manualBookingLinks.$inferInsert;

/** Audited actual receipts for owner reservations; credits remain pricing concessions. */
export const ownerBookingPayments = mysqlTable("owner_booking_payments", {
  id: int("id").autoincrement().primaryKey(),
  bookingId: int("bookingId").notNull(),
  eventKey: varchar("eventKey", { length: 128 }).notNull().unique(),
  amount: decimal("amount", { precision: 10, scale: 2 }).notNull(),
  method: varchar("method", { length: 32 }).notNull(), // external or stripe
  reference: varchar("reference", { length: 256 }).notNull(),
  stripeCheckoutSessionId: varchar("stripeCheckoutSessionId", { length: 256 }),
  hostawayChargeId: varchar("hostawayChargeId", { length: 64 }),
  hostawaySyncStatus: mysqlEnum("hostawaySyncStatus", ["pending", "synced", "failed"]).notNull().default("pending"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [index("owner_booking_payments_booking_idx").on(table.bookingId)]);

/**
 * Upsell add-ons — optional paid upgrades guests can select at checkout.
 * Examples: Early Check-In ($50), Late Checkout ($50), Mid-Stay Cleaning ($75).
 */
export const upsellAddons = mysqlTable("upsell_addons", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 128 }).notNull(),           // "Early Check-In"
  description: varchar("description", { length: 512 }),       // "Check in as early as 10 AM"
  price: decimal("price", { precision: 8, scale: 2 }).notNull(), // "50.00"
  active: int("active").notNull().default(1),                  // 1 = shown at checkout
  sortOrder: int("sortOrder").notNull().default(0),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});
export type UpsellAddon = typeof upsellAddons.$inferSelect;
export type InsertUpsellAddon = typeof upsellAddons.$inferInsert;

/**
 * Guest reviews — submitted by guests, visible publicly, manageable by admin.
 */
export const reviews = mysqlTable("reviews", {
  id: int("id").autoincrement().primaryKey(),
  propertySlug: varchar("propertySlug", { length: 64 }).notNull(),   // e.g. "hollytree-golf-dining"
  guestName: varchar("guestName", { length: 128 }).notNull(),
  guestEmail: varchar("guestEmail", { length: 320 }),                // stored privately, not shown publicly
  rating: int("rating").notNull(),                                   // 1–5
  title: varchar("title", { length: 256 }),
  body: text("body").notNull(),
  hostResponse: text("hostResponse"),                                // admin reply, shown publicly
  isVisible: int("isVisible").notNull().default(1),                  // 1 = shown, 0 = hidden
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});
export type Review = typeof reviews.$inferSelect;
export type InsertReview = typeof reviews.$inferInsert;

// ─────────────────────────────────────────────────────────────────────────────
// Loyalty Discount Codes
// ─────────────────────────────────────────────────────────────────────────────

/**
 * discount_codes — admin-managed promo/loyalty codes.
 * Discount is applied to the nightly subtotal only (not cleaning fee or tax).
 */
export const discountCodes = mysqlTable("discount_codes", {
  id: int("id").autoincrement().primaryKey(),

  // The code guests type at checkout (stored uppercase, compared case-insensitively)
  code: varchar("code", { length: 64 }).notNull().unique(),

  // Human-readable label shown to guest as a line item, e.g. "Welcome Back 10%"
  label: varchar("label", { length: 128 }).notNull(),

  // Discount type: "percent" = % off nightly subtotal, "fixed" = flat $ off nightly subtotal
  discountType: mysqlEnum("discountType", ["percent", "fixed"]).notNull().default("percent"),

  // Value: for percent = 10 means 10%, for fixed = 25 means $25 off
  discountValue: decimal("discountValue", { precision: 8, scale: 2 }).notNull(),

  // Max total uses across all guests (null = unlimited)
  maxTotalUses: int("maxTotalUses"),

  // Default absolute lifetime successful-use cap per normalized guest email.
  maxUsesPerGuest: int("maxUsesPerGuest").notNull().default(3),

  // Optional expiration date (Unix ms, null = never expires)
  expiresAt: bigint("expiresAt", { mode: "number" }),

  // Optional restriction to specific property slugs (JSON array, null = all properties)
  propertyRestrictions: text("propertyRestrictions"), // JSON: string[] | null

  // Active toggle — admin can pause without deleting
  isActive: int("isActive").notNull().default(1),

  // Internal notes (not shown to guest)
  adminNotes: text("adminNotes"),

  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});
export type DiscountCode = typeof discountCodes.$inferSelect;
export type InsertDiscountCode = typeof discountCodes.$inferInsert;

/**
 * discount_code_uses — one row per successful use of a discount code.
 * Used to enforce maxTotalUses and maxUsesPerGuest limits.
 */
export const discountCodeUses = mysqlTable("discount_code_uses", {
  id: int("id").autoincrement().primaryKey(),
  discountCodeId: int("discountCodeId").notNull(),
  bookingId: int("bookingId"),                        // null until booking confirmed
  guestEmail: varchar("guestEmail", { length: 320 }).notNull(),
  discountAmount: decimal("discountAmount", { precision: 10, scale: 2 }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [uniqueIndex("discount_code_uses_code_booking_unique").on(table.discountCodeId, table.bookingId)]);
export type DiscountCodeUse = typeof discountCodeUses.$inferSelect;
export type InsertDiscountCodeUse = typeof discountCodeUses.$inferInsert;

/** Absolute lifetime cap, not additional uses. Zero blocks new coupon checkouts. */
export const discountCodeGuestOverrides = mysqlTable("discount_code_guest_overrides", {
  id: int("id").autoincrement().primaryKey(),
  discountCodeId: int("discountCodeId").notNull(),
  guestEmail: varchar("guestEmail", { length: 320 }).notNull(),
  maxUses: int("maxUses").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [uniqueIndex("discount_guest_override_unique").on(table.discountCodeId, table.guestEmail)]);

/** Temporary capacity claims, separate from retained successful-use history. */
export const discountCodeClaims = mysqlTable("discount_code_claims", {
  id: varchar("id", { length: 36 }).primaryKey(),
  checkoutKey: varchar("checkoutKey", { length: 128 }).notNull().unique(),
  discountCodeId: int("discountCodeId").notNull(),
  guestEmail: varchar("guestEmail", { length: 320 }).notNull(),
  discountAmount: decimal("discountAmount", { precision: 10, scale: 2 }).notNull(),
  status: mysqlEnum("status", ["pending", "succeeded", "released"]).notNull().default("pending"),
  bookingId: int("bookingId"),
  stripeCheckoutSessionId: varchar("stripeCheckoutSessionId", { length: 256 }).unique(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  settledAt: timestamp("settledAt"),
}, table => [index("discount_claim_capacity_idx").on(table.discountCodeId, table.status), index("discount_claim_booking_idx").on(table.bookingId)]);

/**
 * Guest profiles — contact directory built from Hostaway reservations and direct bookings.
 * It intentionally excludes payment data and identity-document links. Profiles are matched
 * by normalized email first, then phone when no email is available.
 */
export const guestProfiles = mysqlTable("guest_profiles", {
  id: int("id").autoincrement().primaryKey(),
  fullName: varchar("fullName", { length: 256 }).notNull(),
  firstName: varchar("firstName", { length: 128 }),
  lastName: varchar("lastName", { length: 128 }),
  email: varchar("email", { length: 320 }),
  normalizedEmail: varchar("normalizedEmail", { length: 320 }),
  phone: varchar("phone", { length: 32 }),
  normalizedPhone: varchar("normalizedPhone", { length: 32 }),
  hostawayGuestId: varchar("hostawayGuestId", { length: 64 }),
  lastHostawayReservationId: varchar("lastHostawayReservationId", { length: 64 }),
  lastPropertySlug: varchar("lastPropertySlug", { length: 128 }),
  lastChannel: varchar("lastChannel", { length: 128 }),
  totalReservations: int("totalReservations").notNull().default(0),
  firstStayAt: bigint("firstStayAt", { mode: "number" }),
  lastStayAt: bigint("lastStayAt", { mode: "number" }),
  lastSyncedAt: timestamp("lastSyncedAt").defaultNow().notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => [
  index("guest_profiles_normalized_email_idx").on(table.normalizedEmail),
  index("guest_profiles_normalized_phone_idx").on(table.normalizedPhone),
  index("guest_profiles_last_name_idx").on(table.lastName),
]);
export type GuestProfile = typeof guestProfiles.$inferSelect;

/**
 * One source record per Hostaway reservation. This preserves a safe idempotency key for
 * imports and allows each guest's stay count to be recalculated without storing card data.
 */
export const hostawayGuestReservations = mysqlTable("hostaway_guest_reservations", {
  id: int("id").autoincrement().primaryKey(),
  hostawayReservationId: varchar("hostawayReservationId", { length: 64 }).notNull().unique(),
  guestProfileId: int("guestProfileId").notNull(),
  hostawayListingId: int("hostawayListingId"),
  propertySlug: varchar("propertySlug", { length: 128 }),
  channel: varchar("channel", { length: 128 }),
  reservationStatus: varchar("reservationStatus", { length: 64 }),
  arrivalAt: bigint("arrivalAt", { mode: "number" }),
  departureAt: bigint("departureAt", { mode: "number" }),
  guestCount: int("guestCount"),
  sourceUpdatedAt: bigint("sourceUpdatedAt", { mode: "number" }),
  syncedAt: timestamp("syncedAt").defaultNow().notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => [
  index("hostaway_guest_reservations_profile_idx").on(table.guestProfileId),
  index("hostaway_guest_reservations_listing_idx").on(table.hostawayListingId),
]);

/** Stores status for the Hostaway guest import and reconciliation process. */
export const guestSyncState = mysqlTable("guest_sync_state", {
  id: int("id").autoincrement().primaryKey(),
  syncKey: varchar("syncKey", { length: 64 }).notNull().unique().default("hostaway-guests"),
  lastHistoricalImportAt: timestamp("lastHistoricalImportAt"),
  lastWebhookSyncAt: timestamp("lastWebhookSyncAt"),
  lastReconciledAt: timestamp("lastReconciledAt"),
  lastStatus: varchar("lastStatus", { length: 32 }).notNull().default("never"),
  lastError: text("lastError"),
  lastImportedReservations: int("lastImportedReservations").notNull().default(0),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export { cancellationRequests, bookingCancellationPolicies, cancellationRequestLimits, cancellationCompletions } from "./cancellation-schema";
