import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  properties: undefined as any,
  property: undefined as any,
  reviews: [] as any[],
  slug: "synthetic-new-retreat",
  seo: vi.fn(),
}));
vi.mock("@/hooks/useSEO", () => ({ useSEO: (...args: any[]) => mocks.seo(...args) }));
vi.mock("wouter", () => ({
  useParams: () => ({ id: mocks.slug }),
  Link: ({ href, children }: any) => React.createElement("a", { href }, children),
}));
vi.mock("@/components/Navbar", () => ({ default: () => null }));
vi.mock("@/components/DateRangePicker", () => ({ default: () => null }));
vi.mock("@/components/AvailabilityCalendar", () => ({ default: () => null }));
vi.mock("@/components/CheckoutModal", () => ({ default: () => null }));
vi.mock("@/components/CameraGuestCountModal", () => ({ default: () => null }));
vi.mock("@/lib/trpc", () => ({ trpc: {
  properties: {
    list: { useQuery: () => ({ data: mocks.properties }) },
    bySlug: { useQuery: () => ({ data: mocks.property, isLoading: false, error: null }) },
  },
  reviews: {
    all: { useQuery: () => ({ data: [] }) },
    byProperty: { useQuery: () => ({ data: mocks.reviews }) },
  },
  hostaway: {
    batchPrices: { useQuery: () => ({ data: undefined }) },
    basePrice: { useQuery: () => ({ data: undefined }) },
    calendar: { useQuery: () => ({ data: undefined }) },
  },
  settings: {
    getTaxRate: { useQuery: () => ({ data: undefined }) },
    getActiveFees: { useQuery: () => ({ data: undefined }) },
    getSecurityDeposit: { useQuery: () => ({ data: undefined }) },
  },
  inquiry: {
    submit: { useMutation: () => ({ mutate: vi.fn() }) },
    submitCorporate: { useMutation: () => ({ mutate: vi.fn() }) },
  },
} }));

import Home from "../client/src/pages/Home";
import CorporateStays from "../client/src/pages/CorporateStays";
import Footer from "../client/src/components/Footer";
import PropertyDetail from "../client/src/pages/PropertyDetail";
import PropertyCard from "../client/src/components/PropertyCard";
import BookingPanel from "../client/src/components/BookingPanel";
import { properties as staticProperties, type Property } from "../client/src/lib/properties";

const listing = (overrides: any = {}) => ({
  id: 90001, slug: "synthetic-new-retreat", name: "Synthetic New Retreat", shortName: "Synthetic Retreat",
  type: "House", guests: 8, bedrooms: 3, bathrooms: "2.0", description: "Verified listing description.",
  neighborhood: "Tyler", photos: ["https://example.test/new-1.jpg", "https://example.test/new-2.jpg"],
  image: "https://example.test/new-1.jpg", amenities: [], rating: 0, reviewCount: 0,
  ...overrides,
});
const render = (Component: any, props: any = {}) => renderToStaticMarkup(React.createElement(Component, props));
beforeEach(() => {
  vi.stubGlobal("React", React);
  mocks.properties = undefined;
  mocks.property = listing();
  mocks.reviews = [];
  mocks.slug = "synthetic-new-retreat";
  mocks.seo.mockClear();
});
afterEach(() => vi.unstubAllGlobals());

describe("public listing presentation", () => {
  it.each([0, 1, 12])("uses the active public list count (%i) in all home/footer claims and schema", (count) => {
    mocks.properties = Array.from({ length: count }, (_, i) => listing({ id: i + 1, slug: `synthetic-${i}` }));
    const html = render(Home);
    expect(html).toContain(`${count} designer ${count === 1 ? "property" : "properties"}`);
    expect(html).toContain(`${count} ${count === 1 ? "Property" : "Properties"}. Every Stay`);
    expect(html).toContain(`${count} ${count === 1 ? "property" : "properties"}, professionally managed`);
    const graph = mocks.seo.mock.calls[0][1]["@graph"];
    expect(graph[0].description).toContain(`${count} designer ${count === 1 ? "property" : "properties"}`);
    expect(graph[1].mainEntity[1].acceptedAnswer.text).toContain(`The ${count} Rose City Stays`);
  });

  it.each([0, 1, 12])("uses the active public count (%i) in corporate claims and property options", (count) => {
    mocks.properties = Array.from({ length: count }, (_, i) => listing({ id: i + 1, slug: `synthetic-${i}`, shortName: i === 0 ? "Alamo Crossing Retreat" : `Synthetic ${i}` }));
    const html = render(CorporateStays);
    expect(html).toContain(`${count} ${count === 1 ? "Property" : "Properties"}`);
    expect(html).toContain(`${count} fully furnished ${count === 1 ? "home" : "homes"}`);
    if (count) expect(html).toContain("Alamo Crossing Retreat");
    else expect(html).not.toContain("Alamo Crossing Retreat");
  });

  it("uses the actual static catalog length only before the public query returns", () => {
    expect(render(Footer)).toContain(`${staticProperties.length} properties, professionally managed`);
    mocks.properties = [];
    expect(render(Footer)).toContain("0 properties, professionally managed");
  });

  it("routes a DB-only property by slug with its own photo, no invented stars or old reviews", () => {
    const html = render(PropertyDetail);
    const [config, schema] = mocks.seo.mock.calls.at(-1)!;
    expect(config.path).toBe("/property/synthetic-new-retreat");
    expect(config.ogImage).toBe("https://example.test/new-1.jpg");
    expect(schema["@graph"][0].url).toBe("https://www.rosecitystays.com/property/synthetic-new-retreat");
    expect(schema["@graph"][0]).not.toHaveProperty("aggregateRating");
    expect(schema["@graph"][1].itemListElement.at(-1).item).toContain("/property/synthetic-new-retreat");
    expect(html).toContain("New listing");
    expect(html).not.toContain("(0 reviews)");
    expect(html).not.toContain("verified guest reviews for Synthetic New Retreat");
    expect(html).not.toContain("/property/90001");
    expect(html).toContain("https://example.test/new-2.jpg");
    expect(html).toContain("lg:grid-rows-2 lg:h-96");
    expect(html).not.toContain("calc(50% - 6px)");
  });

  it("uses real property reviews when present rather than a fallback five-star rating", () => {
    mocks.reviews = [
      { id: 1, rating: 4, guestName: "Synthetic A", body: "One real review", createdAt: new Date("2026-11-20") },
      { id: 2, rating: 5, guestName: "Synthetic B", body: "Another real review", createdAt: new Date("2026-11-21") },
    ];
    const html = render(PropertyDetail);
    expect(html).toContain("4.50");
    expect(html).toContain("(2 reviews)");
    expect(mocks.seo.mock.calls.at(-1)![1]["@graph"][0].aggregateRating.ratingValue).toBe("4.5");
  });

  it("preserves an existing reviewed property's detail rating", () => {
    const existing = staticProperties[0];
    mocks.slug = String(existing.id);
    mocks.property = listing({ slug: existing.id });
    mocks.reviews = [{ id: 1, rating: 4, guestName: "Synthetic", body: "Review", createdAt: new Date("2026-11-20") }];
    const html = render(PropertyDetail);
    expect(html).toContain(existing.rating.toFixed(2));
    expect(html).toContain(`(${existing.reviewCount} reviews)`);
  });

  it("does not borrow a different property's image when a DB-only home has none", () => {
    mocks.property = listing({ photos: [], image: "" });
    const html = render(PropertyDetail);
    expect(html).toContain("No photo available");
    expect(mocks.seo.mock.calls.at(-1)![0].ogImage).toBeNull();
    expect(mocks.seo.mock.calls.at(-1)![1]["@graph"][0]).not.toHaveProperty("image");
  });

  it.each([{ rating: 0, reviewCount: 0 }, { rating: 5, reviewCount: 0 }])("cards and sidebar never rate a home without reviews: %j", (reviews) => {
    const property = { ...staticProperties[0], ...reviews } as Property;
    const card = render(PropertyCard, { property });
    const panel = render(BookingPanel, { propertyId: "synthetic-new-retreat", propertyName: "Synthetic", basePrice: null,
      ...reviews, calendarDays: [], onBookNow: vi.fn(), onInquiry: vi.fn() });
    for (const html of [card, panel]) {
      expect(html).toContain("New listing");
      expect(html).not.toContain("5.00");
      expect(html).not.toContain("0 reviews");
    }
  });

  it("preserves positive-count existing ratings on cards and sidebar", () => {
    const property = { ...staticProperties[0], rating: 4.9, reviewCount: 24 };
    expect(render(PropertyCard, { property })).toContain("4.90");
    expect(render(BookingPanel, { propertyId: "the-briar", propertyName: "The Briar", basePrice: null,
      rating: 4.9, reviewCount: 24, calendarDays: [], onBookNow: vi.fn(), onInquiry: vi.fn() })).toContain("(24 reviews)");
  });

  it("shares a DB-backed card by public slug without nesting its button in the navigation link", () => {
    const property = { ...staticProperties[0], id: 90001, slug: "synthetic-new-retreat" };
    const html = render(PropertyCard, { property });
    expect(html).toContain('href="/property/synthetic-new-retreat"');
    expect(html).not.toContain("/property/90001");
    expect(html).toContain(`aria-label="Share this listing: ${property.shortName}"`);
    const links = html.match(/<a\b[^>]*>[\s\S]*?<\/a>/g) ?? [];
    expect(links).toHaveLength(1);
    expect(links[0]).toContain("View Details");
    expect(links[0]).not.toContain("Share this listing");
    expect(links[0]).not.toContain("<button");
  });

  it("adds one share action for each live public card without hardcoding the catalog", () => {
    mocks.properties = [listing(), listing({ id: 90002, slug: "another-future-home", shortName: "Future Home" })];
    const html = render(Home);
    expect(html.match(/aria-label="Share this listing:/g)).toHaveLength(2);
    expect(html).toContain('href="/property/synthetic-new-retreat"');
    expect(html).toContain('href="/property/another-future-home"');
  });

  it("offers sharing above the property gallery as well as on related listing cards", () => {
    const html = render(PropertyDetail);
    const shareIndex = html.indexOf('aria-label="Share this listing: Synthetic Retreat"');
    expect(shareIndex).toBeGreaterThan(-1);
    expect(shareIndex).toBeLessThan(html.indexOf('alt="Synthetic Retreat"'));
    expect(html.match(/aria-label="Share this listing:/g)).toHaveLength(4);
    expect(html).not.toContain("/property/90001");
  });
});
