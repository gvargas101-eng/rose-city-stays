// SEO / AEO / GEO utilities for Rose City Stays
// Covers: meta tags, Open Graph, Twitter Cards, JSON-LD structured data, speakable, breadcrumbs

const SITE_URL = "https://www.rosecitystays.com";
const SITE_NAME = "Rose City Stays";
const DEFAULT_OG_IMAGE = "https://d2xsxph8kpxj0f.cloudfront.net/310519663501101810/bn23yPpAqDW8FGGWUFqWsM/hollytree-golf-photo-01_29d8f2c8.jpg";

/** Normalize whitespace and shorten metadata at a word boundary when possible. */
export const shortenSEOText = (text: string, maxLength: number): string => {
  const normalized = text.replace(/\s+/g, " ").trim();
  const limit = Number.isFinite(maxLength) ? Math.max(0, Math.floor(maxLength)) : 0;
  if (normalized.length <= limit) return normalized;
  if (limit === 0) return "";
  if (limit === 1) return "…";
  // Reserve space for the ellipsis and avoid a dangling UTF-16 surrogate.
  const candidate = normalized.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/, "");
  const boundary = candidate.lastIndexOf(" ");
  const shortened = boundary > 0 ? candidate.slice(0, boundary) : candidate;
  return `${shortened.trimEnd()}…`;
};

export interface SEOConfig {
  title: string;
  description: string;
  canonical?: string;
  ogImage?: string | null; // null explicitly omits imagery when a property has no verified photo
  ogType?: string;
  twitterCard?: string;
  keywords?: string[];
  path?: string; // e.g. "/property/the-briar" — used to build og:url and canonical
}

export const defaultSEO: SEOConfig = {
  title: "Rose City Stays | Luxury Short-Term Rentals in Tyler, TX",
  description:
    "Explore vacation rentals and corporate housing in Tyler, Texas with Rose City Stays. Book directly with your host and compare final quoted totals.",
  ogImage: DEFAULT_OG_IMAGE,
  ogType: "website",
  keywords: [
    "vacation rentals Tyler TX",
    "corporate housing Tyler",
    "short-term rentals Tyler",
    "medical housing Tyler",
    "traveling nurse housing",
    "Rose City Stays",
  ],
};

export const setSEOMeta = (config: SEOConfig) => {
  // Title
  document.title = config.title;
  const description = shortenSEOText(config.description, 160);

  // Standard meta
  setMetaTag("description", description);
  setMetaTag("keywords", config.keywords?.join(", ") || "");

  // Open Graph
  setMetaTag("og:title", config.title);
  setMetaTag("og:description", description);
  setMetaTag("og:type", config.ogType || "website");
  setMetaTag("og:site_name", SITE_NAME);
  setMetaTag("og:locale", "en_US");

  const resolvedImage = config.ogImage === null ? null : config.ogImage || DEFAULT_OG_IMAGE;
  if (resolvedImage) {
    setMetaTag("og:image", resolvedImage);
    setMetaTag("og:image:width", "1200");
    setMetaTag("og:image:height", "630");
    setMetaTag("og:image:alt", config.title);
  } else {
    ["og:image", "og:image:width", "og:image:height", "og:image:alt", "twitter:image"].forEach((name) => {
      document.querySelectorAll(`meta[name="${name}"], meta[property="${name}"]`).forEach((element) => element.remove());
    });
  }

  const resolvedUrl = config.path ? `${SITE_URL}${config.path}` : config.canonical || SITE_URL;
  setMetaTag("og:url", resolvedUrl);

  // Twitter / X Cards
  setMetaTag("twitter:card", config.twitterCard || "summary_large_image");
  setMetaTag("twitter:site", "@rosecitystays");
  setMetaTag("twitter:title", config.title);
  setMetaTag("twitter:description", description);
  if (resolvedImage) setMetaTag("twitter:image", resolvedImage);

  // Canonical
  if (config.canonical || config.path) {
    setCanonicalURL(config.canonical || resolvedUrl);
  }
};

const setMetaTag = (name: string, content: string) => {
  if (!content) {
    document.querySelectorAll(`meta[name="${name}"], meta[property="${name}"]`).forEach((element) => element.remove());
    return;
  }
  let element = document.querySelector(`meta[name="${name}"], meta[property="${name}"]`);
  if (!element) {
    element = document.createElement("meta");
    if (name.startsWith("og:") || name.startsWith("twitter:")) {
      element.setAttribute("property", name);
    } else {
      element.setAttribute("name", name);
    }
    document.head.appendChild(element);
  }
  element.setAttribute("content", content);
};

const setCanonicalURL = (url: string) => {
  let canonical = document.querySelector('link[rel="canonical"]');
  if (!canonical) {
    canonical = document.createElement("link");
    canonical.setAttribute("rel", "canonical");
    document.head.appendChild(canonical);
  }
  canonical.setAttribute("href", url);
};

// ─── JSON-LD Schema Generators ───────────────────────────────────────────────

/** Organization / LocalBusiness — inject once on the homepage */
export const generateOrganizationSchema = (propertyCount?: number) => {
  return {
    "@context": "https://schema.org",
    "@type": ["LodgingBusiness", "LocalBusiness"],
    "@id": `${SITE_URL}/#organization`,
    name: SITE_NAME,
    description:
      `Rose City Stays offers luxury short-term and corporate vacation rentals in Tyler, Texas. ${propertyCount === undefined ? "Designer properties" : `${propertyCount} designer ${propertyCount === 1 ? "property" : "properties"}`} with self check-in.`,
    url: SITE_URL,
    telephone: "+19037144305",
    email: "gustavo@rosecitystays.com",
    logo: {
      "@type": "ImageObject",
      url: "https://d2xsxph8kpxj0f.cloudfront.net/310519663501101810/bn23yPpAqDW8FGGWUFqWsM/favicon-rc-bMVLL25jFj5tvpw9ijWyzd.png",
    },
    image: DEFAULT_OG_IMAGE,
    address: {
      "@type": "PostalAddress",
      addressLocality: "Tyler",
      addressRegion: "TX",
      addressCountry: "US",
    },
    areaServed: {
      "@type": "City",
      name: "Tyler",
      sameAs: "https://en.wikipedia.org/wiki/Tyler,_Texas",
    },
    priceRange: "$$",
    sameAs: [
      "https://www.instagram.com/rosecitystays",
      "https://www.facebook.com/rosecitystays",
    ],
  };
};

/** FAQPage schema — for the homepage "Why Book Direct" section */
export const generateFAQSchema = (propertyCount?: number) => {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: [
      {
        "@type": "Question",
        name: "Why should I book directly with Rose City Stays instead of Airbnb or VRBO?",
        acceptedAnswer: {
          "@type": "Answer",
          text: "There is no third-party booking-platform fee on the Rose City Stays direct site. You communicate directly with your host. Compare final quoted totals for the same property, dates, guest count, taxes, fees, and cancellation terms; direct booking is not guaranteed to be cheaper than every platform quote.",
        },
      },
      {
        "@type": "Question",
        name: "Where are Rose City Stays properties located?",
        acceptedAnswer: {
          "@type": "Answer",
          text: `${propertyCount === undefined ? "Rose City Stays properties are" : `The ${propertyCount} Rose City Stays ${propertyCount === 1 ? "property is" : "properties are"}`} located in Tyler, Texas. Review each listing's location and amenities to choose a home that suits your visit.`,
        },
      },
      {
        "@type": "Question",
        name: "Does Rose City Stays offer corporate or extended-stay housing?",
        acceptedAnswer: {
          "@type": "Answer",
          text: "Yes. Rose City Stays offers corporate housing and extended stays for traveling nurses, medical professionals, and business travelers. Review each listing's amenities, availability, check-in time, and final quote before booking.",
        },
      },
      {
        "@type": "Question",
        name: "What is the check-in process at Rose City Stays?",
        acceptedAnswer: {
          "@type": "Answer",
          text: "Self check-in starts at the check-in time stated in your listing and booking confirmation. You'll receive access instructions before arrival. For an earlier arrival, contact your host to request approval; early check-in is not guaranteed.",
        },
      },
      {
        "@type": "Question",
        name: "Are Rose City Stays properties pet-friendly?",
        acceptedAnswer: {
          "@type": "Answer",
          text: "Some Rose City Stays properties are pet-friendly. You can filter by 'Pets OK' on the properties page to find pet-friendly options.",
        },
      },
    ],
  };
};

/** Speakable schema — marks key content for voice assistants and AI (GEO) */
export const generateSpeakableSchema = () => {
  return {
    "@context": "https://schema.org",
    "@type": "WebPage",
    "@id": `${SITE_URL}/#webpage`,
    url: SITE_URL,
    name: "Rose City Stays — Luxury Short-Term Rentals in Tyler, TX",
    speakable: {
      "@type": "SpeakableSpecification",
      cssSelector: ["h1", "h2", ".speakable"],
    },
    breadcrumb: {
      "@type": "BreadcrumbList",
      itemListElement: [
        {
          "@type": "ListItem",
          position: 1,
          name: "Home",
          item: SITE_URL,
        },
      ],
    },
  };
};

/** LodgingBusiness schema for individual property pages */
export const generatePropertySchema = (property: {
  name: string;
  description: string;
  image: string;
  bedrooms: number;
  bathrooms: number;
  guests: number;
  price?: number;
  rating?: number;
  reviewCount?: number;
  slug: string;
  amenities?: string[];
}) => {
  const url = `${SITE_URL}/property/${property.slug}`;
  return {
    "@context": "https://schema.org",
    "@type": "LodgingBusiness",
    "@id": `${url}#lodging`,
    name: property.name,
    description: property.description,
    ...(property.image ? { image: property.image } : {}),
    url,
    telephone: "+19037144305",
    address: {
      "@type": "PostalAddress",
      addressLocality: "Tyler",
      addressRegion: "TX",
      addressCountry: "US",
    },
    numberOfRooms: property.bedrooms,
    amenityFeature: (property.amenities ?? []).map((a) => ({
      "@type": "LocationFeatureSpecification",
      name: a,
      value: true,
    })),
    ...(Number.isFinite(property.rating) && Number(property.rating) > 0 && Number(property.reviewCount) > 0
      ? {
          aggregateRating: {
            "@type": "AggregateRating",
            ratingValue: Number(property.rating).toFixed(1),
            reviewCount: property.reviewCount,
            bestRating: "5",
            worstRating: "1",
          },
        }
      : {}),
    ...(property.price
      ? {
          priceRange: `From $${property.price}/night`,
        }
      : {}),
  };
};

/** BreadcrumbList schema */
export const generateBreadcrumbSchema = (
  crumbs: { name: string; path: string }[]
) => {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: crumbs.map((crumb, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: crumb.name,
      item: `${SITE_URL}${crumb.path}`,
    })),
  };
};

/** BlogPosting schema */
export const generateArticleSchema = (article: {
  title: string;
  description: string;
  image?: string | null;
  author: string;
  datePublished?: string;
  dateModified?: string;
  url: string;
}) => {
  return {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: article.title,
    description: article.description,
    ...(article.image ? { image: article.image } : {}),
    author: {
      "@type": article.author === SITE_NAME ? "Organization" : "Person",
      name: article.author,
      ...(article.author === SITE_NAME ? { url: SITE_URL } : {}),
    },
    publisher: {
      "@type": "Organization",
      name: SITE_NAME,
      logo: {
        "@type": "ImageObject",
        url: "https://d2xsxph8kpxj0f.cloudfront.net/310519663501101810/bn23yPpAqDW8FGGWUFqWsM/favicon-rc-bMVLL25jFj5tvpw9ijWyzd.png",
      },
    },
    ...(article.datePublished ? { datePublished: article.datePublished } : {}),
    ...(article.dateModified ? { dateModified: article.dateModified } : {}),
    url: article.url,
    mainEntityOfPage: {
      "@type": "WebPage",
      "@id": article.url,
    },
  };
};

/** Inject a JSON-LD script tag into <head> */
export const injectSchema = (schema: Record<string, unknown>) => {
  // Replace the current route's schema instead of retaining old property reviews and URLs.
  const existing = document.getElementById("rose-city-seo-schema");
  const script = existing ?? document.createElement("script");
  script.id = "rose-city-seo-schema";
  script.setAttribute("type", "application/ld+json");
  script.textContent = JSON.stringify(schema);
  if (!existing) document.head.appendChild(script);
};
