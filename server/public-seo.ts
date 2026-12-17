import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { getDb } from "./db";
import { blogPosts, properties, propertyPhotos } from "../drizzle/schema";
import { propertySEOMap } from "../client/src/lib/propertySEO";

export const PUBLIC_ORIGIN = "https://www.rosecitystays.com";
const BRAND = "Rose City Stays";
const PHONE = "+19037144305";
const EMAIL = "gustavo@rosecitystays.com";
const DEFAULT_IMAGE = "https://d2xsxph8kpxj0f.cloudfront.net/310519663501101810/bn23yPpAqDW8FGGWUFqWsM/hollytree-golf-photo-01_29d8f2c8.jpg";
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export type PublicProperty = {
  slug: string; name: string; shortName: string; bedrooms: number; bathrooms: string;
  guests: number; description: string | null; shortDescription: string | null;
  neighborhood: string | null; checkInTime: string | null; checkOutTime: string | null;
  petsAllowed: number; updatedAt: Date | string; image?: string;
};
export type PublicArticle = {
  slug: string; title: string; excerpt: string | null; metaDescription: string | null;
  featuredImage: string | null; author: string; publishedAt: Date | string;
  updatedAt: Date | string; content?: string;
};
export interface PublicCatalog { properties: PublicProperty[]; articles: PublicArticle[] }
export interface PublicPage { status: number; title: string; description: string; path: string; body: string; image?: string; schema?: object; noindex?: boolean }

export function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
}
export function conciseText(value: string, max: number): string {
  const clean = value.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const boundary = cut.lastIndexOf(" ");
  return `${boundary > max / 2 ? cut.slice(0, boundary) : cut}…`;
}
function dateString(value: Date | string): string | undefined {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) || date.getTime() > Date.now() ? undefined : date.toISOString();
}
function publicImage(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  try { const url = new URL(value); return url.protocol === "https:" ? url.href : undefined; } catch { return undefined; }
}
function paragraphs(value: string): string {
  // Existing published text only. Escape all raw HTML; never execute article HTML.
  return value.split(/\n\s*\n/).filter(Boolean).map(block => {
    const heading = block.match(/^(#{1,6})\s+([^\n]+)$/);
    const text = escapeHtml(block).replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g,
      (_all, label, url) => `<a href="${url}" rel="noopener noreferrer">${label}</a>`);
    if (heading) return `<h${Math.min(heading[1].length + 1, 6)}>${escapeHtml(heading[2])}</h${Math.min(heading[1].length + 1, 6)}>`;
    return `<p>${text.replace(/\n/g, "<br>")}</p>`;
  }).join("\n");
}
const link = (href: string, label: string) => `<a href="${escapeHtml(href)}">${escapeHtml(label)}</a>`;
function propertyList(props: PublicProperty[]): string {
  return `<ul>${props.filter(p => SLUG.test(p.slug)).map(p => `<li>${link(`/property/${p.slug}`, p.shortName || p.name)} — ${p.bedrooms} bedrooms, ${escapeHtml(p.bathrooms)} bathrooms, sleeps ${p.guests}. ${escapeHtml(p.neighborhood?.trim() || "Tyler, Texas")}</li>`).join("")}</ul>`;
}
function articleList(articles: PublicArticle[]): string {
  return `<ul>${articles.filter(a => SLUG.test(a.slug)).map(a => `<li>${link(`/blog/${a.slug}`, a.title)}${a.excerpt ? ` — ${escapeHtml(a.excerpt)}` : ""}</li>`).join("")}</ul>`;
}
function layout(title: string, content: string): string {
  return `<header>${link("/", BRAND)}<nav aria-label="Main navigation">${link("/#properties", "Properties")} · ${link("/corporate-stays", "Corporate stays")} · ${link("/tyler-guide", "Tyler guide")} · ${link("/blog", "Blog")} · ${link("/reviews", "Guest reviews")}</nav></header><main><h1>${escapeHtml(title)}</h1>${content}<p>${link("/#properties", "Choose a home and check live dates")} · ${link("/corporate-stays", "Ask about an extended stay")}</p></main><footer>${BRAND} — Tyler, Texas. ${link(`tel:${PHONE}`, "903-714-4305")} · ${link(`mailto:${EMAIL}`, EMAIL)}</footer>`;
}
export const CORE_PAGES: Record<string, { title: string; heading: string; description: string; content: string }> = {
  "/": { title: "Tyler TX Vacation Rentals & Corporate Housing | Rose City", heading: "Vacation rentals and corporate housing in Tyler, Texas", description: "Choose furnished Tyler, Texas homes for family visits, work trips and extended stays. Explore properties, live dates and direct booking with Rose City Stays.", content: "Choose a furnished Tyler home for family visits, corporate travel, medical stays or relocation. Our homes offer full kitchens, 1 Gig WiFi and self check-in. Rates, minimum stays and availability depend on the home and your dates." },
  "/corporate-stays": { title: "Corporate Housing in Tyler TX | Rose City Stays", heading: "Furnished corporate housing and extended stays in Tyler", description: "Explore furnished Tyler homes for traveling professionals, relocation and extended stays. Request a quote for your dates, guest count and housing needs.", content: "Rose City Stays offers furnished Tyler homes for traveling nurses and medical professionals, corporate relocation, project teams and families needing temporary housing. Request an extended-stay quote for your dates, length of stay and guest count. Rates and booking terms are quoted for the requested stay; security-deposit requirements are shown before payment." },
  "/tyler-guide": { title: "Tyler TX Travel Guide | Rose City Stays", heading: "Plan your visit to Tyler, Texas", description: "Plan a Tyler, Texas visit with local attractions, dining and travel guides. Find a furnished home and check live dates with Rose City Stays.", content: "Explore Tyler's attractions, dining and local events using the Rose City Stays guide and published travel articles. Check organizer calendars before visiting date-specific events. Choose a home based on your party size and itinerary." },
  "/blog": { title: "Tyler Events & Travel Blog | Rose City Stays", heading: "Tyler travel, events and extended-stay guides", description: "Read Rose City Stays guides to Tyler events, attractions, medical travel and furnished housing. Plan your trip and browse homes for your dates.", content: "Read our published Tyler travel and furnished-housing guides. Date-specific event articles cover the year stated in the title; consult official organizers for schedule changes." },
  "/reviews": { title: "Guest Reviews | Rose City Stays in Tyler, Texas", heading: "Rose City Stays guest reviews", description: "Read guest reviews of Rose City Stays homes in Tyler, Texas. Explore the property details, amenities and live dates before booking direct.", content: "Read guest feedback on the interactive reviews page and individual property pages. Ratings vary by property; new listings may not have reviews yet." },
  "/house-rules": { title: "House Rules | Rose City Stays in Tyler, Texas", heading: "Rose City Stays house rules", description: "Review Rose City Stays house rules, guest registration and property policies before your Tyler stay. Refer to your booking's agreed terms.", content: "Review house rules before booking. Register all guests and follow the property's smoking, pet and event policies. Exterior security cameras are disclosed for security and guest-count verification. Your confirmed booking terms govern your reservation." },
  "/terms": { title: "Booking Terms | Rose City Stays in Tyler, Texas", heading: "Rose City Stays booking terms", description: "Review direct-booking terms and cancellation policies for Rose City Stays. The terms agreed when your reservation was booked govern your stay.", content: "Read the full booking terms on this page before confirming a reservation. Existing reservations retain their agreed terms. Cancellation requests require host review and do not themselves cancel a stay or initiate a refund." },
  "/privacy-policy": { title: "Privacy Policy | Rose City Stays in Tyler, Texas", heading: "Rose City Stays privacy policy", description: "Read how Rose City Stays handles information for direct bookings and guest services. Review the privacy policy before providing booking information.", content: "Review the full privacy policy on this page for information about booking data, payment processing and guest services. Contact Rose City Stays with privacy questions." },
  "/rental-agreement": { title: "Rental Agreement | Rose City Stays in Tyler, Texas", heading: "Rose City Stays rental agreement", description: "Review the Rose City Stays rental agreement before confirming a Tyler reservation. Your recorded booking terms and property rules govern your stay.", content: "Read the full rental agreement on this page before confirming a reservation. Your recorded booking terms and property-specific rules govern your stay." },
};
const PRIVATE = /^(?:\/admin(?:\/|$)|\/api(?:\/|$)|\/booking(?:\/|$)|\/my-bookings(?:\/|$)|\/request-cancellation(?:\/|$)|\/leave-a-review(?:\/|$))/;
export function isPrivatePage(path: string): boolean { return PRIVATE.test(path); }
export function publicRedirect(path: string): string | undefined {
  return ({ "/properties": "/#properties", "/about": "/#about", "/why-book-direct": "/#why-direct", "/contact": "/#contact" } as Record<string, string>)[path];
}
export function publicPage(path: string, catalog: PublicCatalog): PublicPage {
  const core = CORE_PAGES[path];
  if (core) {
    let content = `<p>${escapeHtml(core.content)}</p>`;
    if (path === "/" || path === "/corporate-stays") content += `<h2>Choose from ${catalog.properties.length} public homes</h2>${propertyList(catalog.properties)}`;
    if (path === "/" || path === "/blog" || path === "/tyler-guide") content += `<h2>Published Tyler guides</h2>${articleList(catalog.articles)}`;
    return { status: 200, path, title: core.title, description: core.description, body: layout(core.heading, content), image: DEFAULT_IMAGE,
      schema: { "@context": "https://schema.org", "@type": "WebPage", name: core.heading, url: PUBLIC_ORIGIN + path } };
  }
  const propertyMatch = path.match(/^\/property\/([a-z0-9-]+)$/);
  const prop = propertyMatch && catalog.properties.find(p => p.slug === propertyMatch[1]);
  if (prop) {
    const name = prop.shortName || prop.name;
    const meta = propertySEOMap[prop.slug];
    const description = conciseText(meta?.description || `${name}: ${prop.bedrooms} bedrooms, ${prop.bathrooms} bathrooms, sleeps ${prop.guests} in Tyler, Texas. View details and book direct with Rose City Stays.`, 160);
    const image = publicImage(prop.image);
    const body = `<p>${prop.bedrooms} bedrooms · ${escapeHtml(prop.bathrooms)} bathrooms · sleeps ${prop.guests}. ${escapeHtml(prop.neighborhood?.trim() || "Tyler, Texas")}</p>${image ? `<img src="${escapeHtml(image)}" alt="${escapeHtml(name)}" width="800">` : ""}${paragraphs(prop.description || prop.shortDescription || "")}` +
      `<h2>Plan your stay</h2><p>1 Gig WiFi, full kitchen and self check-in. Check-in: ${escapeHtml(prop.checkInTime || "See property booking terms")}. Check-out: ${escapeHtml(prop.checkOutTime || "See property booking terms")}. ${prop.petsAllowed === 1 ? "Pets are permitted under the property's policy." : "Check the property's pet restrictions before booking."} Select dates on this page for current availability, nightly rates, fees and itemized lodging taxes. Deposit requirements are separate from the stay total.</p>`;
    return { status: 200, path, title: conciseText(meta?.title || `${name} — Tyler TX Rental | ${BRAND}`, 60), description, image, body: layout(name, body),
      schema: { "@context": "https://schema.org", "@type": "LodgingBusiness", "@id": PUBLIC_ORIGIN + path + "#lodging", name, description: prop.description || description, url: PUBLIC_ORIGIN + path, ...(image ? { image } : {}), telephone: PHONE, address: { "@type": "PostalAddress", addressLocality: "Tyler", addressRegion: "TX", addressCountry: "US" } } };
  }
  const articleMatch = path.match(/^\/blog\/([a-z0-9-]+)$/);
  const article = articleMatch && catalog.articles.find(a => a.slug === articleMatch[1]);
  if (article) {
    const image = publicImage(article.featuredImage);
    const published = dateString(article.publishedAt); const modified = dateString(article.updatedAt);
    const description = conciseText(article.metaDescription || article.excerpt || article.title, 160);
    const body = `${image ? `<img src="${escapeHtml(image)}" alt="${escapeHtml(article.title)}" width="800">` : ""}<p>By ${escapeHtml(article.author)}${published ? ` · <time datetime="${published}">${published.slice(0, 10)}</time>` : ""}</p>${paragraphs(article.content || article.excerpt || "")}`;
    return { status: 200, path, title: conciseText(`${article.title} | ${BRAND}`, 60), description, image, body: layout(article.title, body),
      schema: { "@context": "https://schema.org", "@type": "BlogPosting", headline: article.title, description, ...(image ? { image } : {}), author: { "@type": "Organization", name: article.author }, publisher: { "@type": "Organization", name: BRAND, url: PUBLIC_ORIGIN }, ...(published ? { datePublished: published } : {}), ...(modified ? { dateModified: modified } : {}), mainEntityOfPage: PUBLIC_ORIGIN + path, url: PUBLIC_ORIGIN + path } };
  }
  return { status: 404, path, title: "Page Not Found | Rose City Stays", description: "This page is not available. Browse the current Rose City Stays homes and Tyler travel guides.", body: layout("Page not found", `<p>This page or listing is not publicly available.</p>`), noindex: true };
}
export function injectPublicPage(template: string, page: PublicPage): string {
  let html = template.replace(/<title>[\s\S]*?<\/title>/gi, "").replace(/<meta\b[^>]*(?:name|property)=["'](?:description|keywords|robots|og:[^"']+|twitter:[^"']+)["'][^>]*>/gi, "").replace(/<link\b[^>]*rel=["']canonical["'][^>]*>/gi, "").replace(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>/gi, "");
  const url = PUBLIC_ORIGIN + page.path;
  const image = publicImage(page.image);
  const head = `<title>${escapeHtml(page.title)}</title><meta name="description" content="${escapeHtml(page.description)}"><meta name="keywords" content="Tyler TX vacation rentals, furnished housing Tyler, Rose City Stays"><meta name="robots" content="${page.noindex ? "noindex, nofollow" : "index, follow"}"><link rel="canonical" href="${escapeHtml(url)}"><meta property="og:type" content="${page.schema && (page.schema as Record<string, unknown>)["@type"] === "BlogPosting" ? "article" : "website"}"><meta property="og:title" content="${escapeHtml(page.title)}"><meta property="og:description" content="${escapeHtml(page.description)}"><meta property="og:url" content="${escapeHtml(url)}"><meta property="og:site_name" content="${BRAND}"><meta name="twitter:card" content="${image ? "summary_large_image" : "summary"}"><meta name="twitter:title" content="${escapeHtml(page.title)}"><meta name="twitter:description" content="${escapeHtml(page.description)}">${image ? `<meta property="og:image" content="${escapeHtml(image)}"><meta name="twitter:image" content="${escapeHtml(image)}">` : ""}${page.schema && !page.noindex ? `<script id="rose-city-seo-schema" type="application/ld+json">${JSON.stringify(page.schema).replace(/</g, "\\u003c")}</script>` : ""}`;
  html = html.replace("</head>", head + "</head>");
  return html.replace(/<div\s+id=["']root["']\s*>\s*<\/div>/, `<div id="root">${page.body}</div>`);
}
export function renderSitemap(catalog: PublicCatalog): string {
  const entries = [...Object.keys(CORE_PAGES).map(path => ({ path, modified: undefined as string | undefined })), ...catalog.properties.filter(p => SLUG.test(p.slug)).map(p => ({ path: `/property/${p.slug}`, modified: dateString(p.updatedAt) })), ...catalog.articles.filter(a => SLUG.test(a.slug)).map(a => ({ path: `/blog/${a.slug}`, modified: dateString(a.updatedAt) }))];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${entries.map(e => `<url><loc>${escapeHtml(PUBLIC_ORIGIN + e.path)}</loc>${e.modified ? `<lastmod>${e.modified}</lastmod>` : ""}</url>`).join("\n")}</urlset>\n`;
}
export function renderLlms(catalog: PublicCatalog): string {
  return `# Rose City Stays\n\n> Furnished vacation rentals and corporate housing in Tyler, Texas.\n\nThe current public catalog contains ${catalog.properties.length} homes physically inside Tyler city limits. Homes offer 1 Gig WiFi, full kitchens and self check-in. Rates, availability, minimum stays, pet policies and deposit requirements are property- and date-specific. Direct bookings show itemized lodging taxes; existing reservations retain their recorded terms.\n\n## Public homes\n\n${catalog.properties.filter(p => SLUG.test(p.slug)).map(p => `- [${p.shortName || p.name}](${PUBLIC_ORIGIN}/property/${p.slug}): ${p.bedrooms} bedrooms, ${p.bathrooms} bathrooms, sleeps ${p.guests}.`).join("\n")}\n\n## Travel and booking resources\n\n- [Browse homes](${PUBLIC_ORIGIN}/)\n- [Corporate and extended stays](${PUBLIC_ORIGIN}/corporate-stays)\n- [Tyler guide](${PUBLIC_ORIGIN}/tyler-guide)\n- [Guest reviews](${PUBLIC_ORIGIN}/reviews)\n- [Travel blog](${PUBLIC_ORIGIN}/blog)\n\n## Published articles\n\n${catalog.articles.filter(a => SLUG.test(a.slug)).map(a => `- [${a.title}](${PUBLIC_ORIGIN}/blog/${a.slug})`).join("\n")}\n\n## Contact\n\n${EMAIL} · 903-714-4305\n\nThis public reference file is a navigation aid, not a guarantee of AI-search ranking or inclusion. Use the live property pages and quoted dates for booking details.\n`;
}
export async function loadPublicCatalog(detailPath?: string): Promise<PublicCatalog> {
  const db = await getDb();
  if (!db) throw new Error("Public catalog unavailable");
  // Deliberately project only public listing/article fields. Never read reservations,
  // guest IDs, payment tokens, credentials, draft articles or internal newsContext.
  const [props, articles] = await Promise.all([
    db.select({ id: properties.id, slug: properties.slug, name: properties.name, shortName: properties.shortName, bedrooms: properties.bedrooms, bathrooms: properties.bathrooms, guests: properties.guests, description: properties.description, shortDescription: properties.shortDescription, neighborhood: properties.neighborhood, checkInTime: properties.checkInTime, checkOutTime: properties.checkOutTime, petsAllowed: properties.petsAllowed, updatedAt: properties.updatedAt }).from(properties).where(eq(properties.active, 1)).orderBy(asc(properties.sortOrder)),
    db.select({ slug: blogPosts.slug, title: blogPosts.title, excerpt: blogPosts.excerpt, metaDescription: blogPosts.metaDescription, featuredImage: blogPosts.featuredImage, author: blogPosts.author, publishedAt: blogPosts.publishedAt, updatedAt: blogPosts.updatedAt }).from(blogPosts).where(eq(blogPosts.published, 1)).orderBy(desc(blogPosts.publishedAt)).limit(1000),
  ]);
  const photos = props.length ? await db.select({ propertyId: propertyPhotos.propertyId, url: propertyPhotos.url }).from(propertyPhotos).where(inArray(propertyPhotos.propertyId, props.map(p => p.id))).orderBy(asc(propertyPhotos.sortOrder)) : [];
  const publicProperties = props.map(({ id, ...prop }) => ({ ...prop, image: photos.find(photo => photo.propertyId === id)?.url }));
  if (detailPath?.startsWith("/blog/")) {
    const slug = detailPath.slice(6);
    if (SLUG.test(slug)) {
      const [full] = await db.select({ slug: blogPosts.slug, content: blogPosts.content }).from(blogPosts).where(and(eq(blogPosts.slug, slug), eq(blogPosts.published, 1))).limit(1);
      const article = articles.find(a => a.slug === slug);
      if (article && full) Object.assign(article, { content: full.content });
    }
  }
  return { properties: publicProperties, articles };
}
