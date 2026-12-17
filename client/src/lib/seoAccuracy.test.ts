import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { propertySEOMap } from "./propertySEO";
import {
  defaultSEO,
  generateArticleSchema,
  generateFAQSchema,
  generateOrganizationSchema,
  generatePropertySchema,
  injectSchema,
  setSEOMeta,
  shortenSEOText,
} from "./seo";

const mocks = vi.hoisted(() => ({
  article: undefined as any,
  isLoading: false,
  isError: false,
  slug: "tyler-weekend-guide",
  seo: vi.fn(),
  effects: [] as Array<() => void | (() => void)>,
}));
// Run captured effects explicitly to exercise client metadata in the node suite.
vi.mock("react", async (importOriginal) => ({
  ...await importOriginal<typeof import("react")>(),
  useEffect: (effect: () => void | (() => void)) => { mocks.effects.push(effect); },
}));
vi.mock("@/hooks/useSEO", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/hooks/useSEO")>();
  return { useSEO: (...args: Parameters<typeof actual.useSEO>) => {
    mocks.seo(...args);
    actual.useSEO(...args);
  } };
});
vi.mock("wouter", () => ({
  useRoute: () => [true, { slug: mocks.slug }],
  Link: ({ href, children }: any) => React.createElement("a", { href }, children),
}));
vi.mock("@/components/Navbar", () => ({ default: () => null }));
vi.mock("@/components/Footer", () => ({ default: () => null }));
vi.mock("streamdown", () => ({ Streamdown: ({ children }: any) => React.createElement("div", null, children) }));
vi.mock("@/lib/trpc", () => ({ trpc: {
  blog: {
    list: { useQuery: () => ({ data: [], isLoading: false }) },
    bySlug: { useQuery: () => ({ data: mocks.article, isLoading: mocks.isLoading, isError: mocks.isError }) },
  },
  properties: { list: { useQuery: () => ({ data: [] }) } },
  inquiry: { submitCorporate: { useMutation: () => ({ mutate: vi.fn() }) } },
} }));

import Blog from "../pages/Blog";
import BlogDetail from "../pages/BlogDetail";
import CorporateStays from "../pages/CorporateStays";
import TylerGuide from "../pages/TylerGuide";

function fakeDocument() {
  const nodes: any[] = [];
  const createElement = (tag: string) => {
    const attrs: Record<string, string> = {};
    return {
      tag, attrs, id: "", textContent: "",
      setAttribute: (name: string, value: string) => { attrs[name] = value; },
      remove() { const index = nodes.indexOf(this); if (index >= 0) nodes.splice(index, 1); },
    };
  };
  const querySelectorAll = (selector: string) => nodes.filter(node => selector.split(", ").some(part => {
    if (part === 'link[rel="canonical"]') return node.tag === "link" && node.attrs.rel === "canonical";
    const match = part.match(/^meta\[(name|property)="([^"]+)"\]$/);
    return match && node.tag === "meta" && node.attrs[match[1]] === match[2];
  }));
  return {
    nodes, title: "", createElement, querySelectorAll,
    querySelector: (selector: string) => querySelectorAll(selector)[0] ?? null,
    getElementById: (id: string) => nodes.find(node => node.id === id) ?? null,
    head: { appendChild: (node: any) => { nodes.push(node); } },
  };
}

const article = (overrides: any = {}) => ({
  id: 1,
  slug: "tyler-weekend-guide",
  title: "A Weekend in Tyler",
  excerpt: "Ideas for a weekend visit to Tyler, Texas.",
  metaDescription: "Plan your Tyler weekend with local ideas from Rose City Stays.",
  featuredImage: "https://example.test/tyler.jpg",
  author: "Gustavo",
  published: 1,
  publishedAt: new Date("2026-11-20T12:00:00.000Z"),
  updatedAt: new Date("2026-11-21T12:00:00.000Z"),
  tags: ["Tyler"],
  category: "Tyler, TX",
  readTime: 5,
  aiGenerated: 0,
  content: "Published article content.",
  ...overrides,
});
const render = (Component: React.ComponentType) => renderToStaticMarkup(React.createElement(Component));
const flushEffects = () => mocks.effects.splice(0).map(effect => effect()).filter((cleanup): cleanup is () => void => typeof cleanup === "function");
let document: ReturnType<typeof fakeDocument>;
beforeEach(() => {
  document = fakeDocument();
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { scrollTo: vi.fn() });
  vi.stubGlobal("React", React);
  mocks.article = article();
  mocks.slug = "tyler-weekend-guide";
  mocks.isLoading = false;
  mocks.isError = false;
  mocks.seo.mockClear();
  mocks.effects = [];
});
afterEach(() => vi.unstubAllGlobals());

const schemaInHead = () => {
  const script = document.getElementById("rose-city-seo-schema");
  return script ? JSON.parse(script.textContent) : undefined;
};
const canonicalInHead = () => document.querySelector('link[rel="canonical"]')?.attrs.href;
const metaInHead = (name: string) => document.querySelector(`meta[name="${name}"], meta[property="${name}"]`)?.attrs.content;

describe("SEO accuracy", () => {
  it.each([undefined, 0, 1, 12])("does not invent organization ratings, address detail or coordinates (%s properties)", (count) => {
    const schema = generateOrganizationSchema(count);
    expect(schema.telephone).toBe("+19037144305");
    expect(schema.email).toBe("gustavo@rosecitystays.com");
    expect(schema).not.toHaveProperty("aggregateRating");
    expect(schema).not.toHaveProperty("geo");
    expect(schema.address).not.toHaveProperty("postalCode");
    expect(schema.address.addressLocality).toBe("Tyler");
    expect(JSON.stringify(schema)).not.toMatch(/4\.9|reviewCount|32\.3513|-95\.3011|75701|hello@|127000/);
    if (count !== undefined) expect(schema.description).toContain(`${count} designer ${count === 1 ? "property" : "properties"}`);
  });

  it("states direct platform fees accurately and asks guests to compare final totals", () => {
    const schema = generateFAQSchema();
    const answer = schema.mainEntity[0].acceptedAnswer.text;
    expect(answer).toContain("no third-party booking-platform fee");
    expect(answer).toContain("Compare final quoted totals");
    expect(answer).toContain("not guaranteed to be cheaper");
    expect(JSON.stringify(schema)).not.toMatch(/10[–-]15|4\.9|24 hours a day|flexible check-in/);
  });

  it("states self check-in starts at the listing's check-in time, with approval required for earlier arrival", () => {
    const answer = generateFAQSchema().mainEntity.find(question => question.name.includes("check-in process"))!.acceptedAnswer.text;
    expect(answer).toContain("starts at the check-in time stated in your listing");
    expect(answer).toContain("request approval");
    expect(answer).toContain("early check-in is not guaranteed");
  });

  it.each([
    { rating: undefined, reviewCount: undefined },
    { rating: 0, reviewCount: 0 },
    { rating: 5, reviewCount: 0 },
    { rating: NaN, reviewCount: 2 },
  ])("omits property ratings without actual positive rating and review count: %j", (ratings) => {
    const schema = generatePropertySchema({ name: "Test home", description: "Test listing", image: "", bedrooms: 3, bathrooms: 2, guests: 6, slug: "test-home", ...ratings });
    expect(schema).not.toHaveProperty("aggregateRating");
    expect(schema).not.toHaveProperty("geo");
    expect(schema.address).not.toHaveProperty("postalCode");
  });

  it("retains a property's real rating and review count", () => {
    const schema = generatePropertySchema({ name: "Test home", description: "Test listing", image: "", bedrooms: 3, bathrooms: 2, guests: 6, slug: "test-home", rating: 4.5, reviewCount: 2 });
    expect(schema.aggregateRating).toMatchObject({ ratingValue: "4.5", reviewCount: 2 });
  });
});

describe("metadata shortening and property copy", () => {
  it("normalizes whitespace and shortens at word boundaries within the requested budget", () => {
    expect(shortenSEOText("  Tyler\n  Texas\tguide  ", 60)).toBe("Tyler Texas guide");
    expect(shortenSEOText("One two three four", 12)).toBe("One two…");
    expect(shortenSEOText("x".repeat(100), 60)).toBe(`${"x".repeat(59)}…`);
    expect(shortenSEOText("Tyler", 1)).toBe("…");
    expect(shortenSEOText("Tyler", 0)).toBe("");
    expect(shortenSEOText("😀😀😀", 4)).toBe("😀…");
  });

  it("caps all description meta variants and clears empty prior metadata", () => {
    setSEOMeta({ title: "Test", description: "A long quoted description ".repeat(20), path: "/blog" });
    for (const name of ["description", "og:description", "twitter:description"]) {
      expect(metaInHead(name).length).toBeLessThanOrEqual(160);
    }
    setSEOMeta({ title: "Test", description: "", keywords: [], path: "/blog" });
    expect(metaInHead("description")).toBeUndefined();
    expect(metaInHead("og:description")).toBeUndefined();
    expect(metaInHead("twitter:description")).toBeUndefined();
    expect(defaultSEO.description.length).toBeLessThanOrEqual(160);
  });

  it.each(Object.entries(propertySEOMap))("keeps %s concise with neutral location copy", (_slug, meta) => {
    expect(meta.title.length).toBeLessThanOrEqual(60);
    expect(meta.description.length).toBeGreaterThanOrEqual(50);
    expect(meta.description.length).toBeLessThanOrEqual(160);
    expect(meta.keywords.length).toBeGreaterThanOrEqual(3);
    expect(meta.keywords.length).toBeLessThanOrEqual(8);
    expect(JSON.stringify(meta)).not.toMatch(/walk to|steps from|\bnear\b|minutes from|Christus|Trinity|UT Health|best rate|save on every stay|no extra fees|skip the fees/i);
  });

  it("preserves the approved bedroom and guest capacities", () => {
    const capacities: Record<string, [number, number]> = {
      "alamo-crossing-retreat": [3, 8], "the-briar": [3, 10], "hospital-district": [3, 8],
      "hollytree-golf-dining": [3, 6], "alamo-house": [4, 8], "green-acres": [3, 8],
      "legacy-house": [4, 8], "azalea-spring-cottage": [3, 6], "noir-hollytree": [3, 7],
      "hollytree-king-bed": [3, 6], "hollytree-townhouse": [3, 7],
      "cozy-3-bedrooms-walk-to-hospitals-downtown-stanleys": [3, 6],
    };
    expect(Object.keys(propertySEOMap).sort()).toEqual(Object.keys(capacities).sort());
    for (const [slug, [bedrooms, guests]] of Object.entries(capacities)) {
      const description = propertySEOMap[slug].description;
      expect(description).toMatch(new RegExp(`${bedrooms}(?:BR| bedrooms?|[- ]bedroom)`));
      expect(description).toMatch(new RegExp(`(?:[Ss]leeps|room for) ${guests}\\b`));
    }
  });
});

describe("blog and guide route metadata", () => {
  it.each([
    [Blog, "/blog"], [CorporateStays, "/corporate-stays"], [TylerGuide, "/tyler-guide"],
  ] as const)("uses the actual public path for %s", (Component, path) => {
    render(Component);
    const [config] = mocks.seo.mock.calls.at(-1)!;
    expect(config.path).toBe(path);
    expect(config.title.length).toBeLessThanOrEqual(60);
    expect(config.description.length).toBeLessThanOrEqual(160);
    flushEffects();
    expect(canonicalInHead()).toBe(`https://www.rosecitystays.com${path}`);
    expect(metaInHead("og:url")).toBe(canonicalInHead());
  });

  it("uses the published article's own title, excerpt, image, author and dates in JSON-LD", () => {
    render(BlogDetail);
    flushEffects();
    const schema = schemaInHead();
    expect(canonicalInHead()).toBe("https://www.rosecitystays.com/blog/tyler-weekend-guide");
    expect(metaInHead("og:url")).toBe(canonicalInHead());
    expect(metaInHead("og:type")).toBe("article");
    expect(schema).toMatchObject({
      "@type": "BlogPosting", headline: mocks.article.title, description: mocks.article.excerpt,
      image: mocks.article.featuredImage, author: { "@type": "Person", name: "Gustavo" },
      datePublished: "2026-11-20T12:00:00.000Z", dateModified: "2026-11-21T12:00:00.000Z",
      url: canonicalInHead(), mainEntityOfPage: { "@id": canonicalInHead() },
    });
  });

  it("caps article metadata without shortening or inventing the actual schema headline", () => {
    mocks.article = article({ title: "Published Tyler travel ideas ".repeat(10), excerpt: "Published excerpt text ".repeat(20), metaDescription: "Published description text ".repeat(20) });
    render(BlogDetail);
    flushEffects();
    expect(document.title.length).toBeLessThanOrEqual(60);
    expect(metaInHead("description").length).toBeLessThanOrEqual(160);
    expect(schemaInHead().description.length).toBeLessThanOrEqual(160);
    expect(schemaInHead().headline).toBe(mocks.article.title);
  });

  it.each(["loading", "error", "missing", "draft", "wrong-slug"])("clears prior article JSON-LD in %s state", (state) => {
    render(BlogDetail);
    const cleanups = flushEffects();
    expect(schemaInHead().headline).toBe("A Weekend in Tyler");
    mocks.slug = "another-article";
    if (state === "loading") mocks.isLoading = true;
    if (state === "error") mocks.isError = true;
    if (state === "missing") mocks.article = undefined;
    if (state === "draft") mocks.article = article({ slug: mocks.slug, published: 0 });
    render(BlogDetail);
    cleanups.forEach(cleanup => cleanup());
    flushEffects();
    expect(schemaInHead()).toBeUndefined();
    expect(canonicalInHead()).toBe("https://www.rosecitystays.com/blog/another-article");
    expect(document.title).not.toContain("A Weekend in Tyler");
    expect(metaInHead("og:image")).toBeUndefined();
    expect(metaInHead("twitter:image")).toBeUndefined();
    expect(metaInHead("keywords")).toBeUndefined();
  });

  it("clears a prior route's schema even when an article initially loads or fails", () => {
    injectSchema({ "@type": "BlogPosting", headline: "Old article" });
    mocks.isLoading = true;
    render(BlogDetail);
    flushEffects();
    expect(schemaInHead()).toBeUndefined();
  });

  it("clears article schema when leaving BlogDetail", () => {
    render(BlogDetail);
    const cleanups = flushEffects();
    render(Blog);
    cleanups.forEach(cleanup => cleanup());
    flushEffects();
    expect(schemaInHead()).toBeUndefined();
    expect(canonicalInHead()).toBe("https://www.rosecitystays.com/blog");
  });

  it("never substitutes a default photo or current date for absent or invalid article data", () => {
    mocks.article = article({ featuredImage: null, publishedAt: "invalid-date", updatedAt: null });
    render(BlogDetail);
    flushEffects();
    const schema = schemaInHead();
    expect(schema).not.toHaveProperty("image");
    expect(schema).not.toHaveProperty("datePublished");
    expect(schema).not.toHaveProperty("dateModified");
    expect(metaInHead("og:image")).toBeUndefined();
    const organizationArticle = generateArticleSchema({ title: "Published title", description: "Published excerpt", author: "Rose City Stays", url: canonicalInHead() });
    expect(organizationArticle.author).toMatchObject({ "@type": "Organization", name: "Rose City Stays" });
    expect(organizationArticle).not.toHaveProperty("datePublished");
  });

  it("removes unsupported corporate savings, deposit and early-arrival promises without changing the inquiry form", () => {
    const html = render(CorporateStays);
    expect(html).toContain("Extended-Stay Quotes");
    expect(html).toContain("Rates are quoted for your requested dates and duration");
    expect(html).toContain("deposit requirements are shown before payment");
    expect(html).toContain("Self check-in from listed check-in time");
    expect(html).not.toMatch(/20[–-]35%|no lease or deposits|Monthly Rate Discounts|Self Check-In 24\/7|hello@/);
    expect(html).toContain("Request Extended Stay Rates");
    expect(html).toContain("Submit Inquiry");
  });
});
