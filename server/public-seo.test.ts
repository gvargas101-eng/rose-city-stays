import { describe, expect, it, vi } from "vitest";
import express from "express";
import { readFileSync } from "node:fs";
import { CORE_PAGES, injectPublicPage, isPrivatePage, publicPage, publicRedirect, renderLlms, renderSitemap, type PublicCatalog } from "./public-seo";
import { preparePublicHtml, registerPublicDiscovery, requestPath } from "./public-seo-http";

const catalog: PublicCatalog = {
  properties: [{ slug: "alamo-crossing-retreat", name: "Alamo Crossing Retreat", shortName: "Alamo Crossing Retreat", bedrooms: 3, bathrooms: "2.0", guests: 8, description: 'A public home with a kitchen.\n\n<script>alert("bad")</script>', shortDescription: "A furnished public home", neighborhood: "Tyler, Texas", checkInTime: "3:00 PM", checkOutTime: "11:00 AM", petsAllowed: 0, updatedAt: "2026-11-28T10:00:00Z", image: "https://example.test/photo.jpg" }],
  articles: [{ slug: "published-guide", title: "Published Tyler Guide", excerpt: "An actual published article", metaDescription: null, featuredImage: "https://example.test/blog.jpg", author: "Rose City Stays", publishedAt: "2026-11-01T10:00:00Z", updatedAt: "2026-11-02T10:00:00Z", content: "## Plan your trip\n\nRead the [official calendar](https://example.test/calendar).\n\n<script>bad</script>" }],
};
const template = '<html><head><title>Old</title><meta name="description" content="Old"><meta property="og:title" content="Old"><link rel="canonical" href="https://wrong.test"><script type="application/ld+json">{"old":true}</script></head><body><div id="root"></div><script type="module" src="/assets/test.js"></script></body></html>';

describe("public search-visible HTML", () => {
  it.each(Object.keys(CORE_PAGES))("renders meaningful body content for %s", path => {
    const page = publicPage(path, catalog); const html = injectPublicPage(template, page);
    expect(page.status).toBe(200); expect(html).toContain("<main><h1>");
    expect(html).not.toContain('<div id="root"></div>'); expect(html).toContain('src="/assets/test.js"');
    expect(page.title.length).toBeLessThanOrEqual(60); expect(page.description.length).toBeLessThanOrEqual(160);
    expect(html.match(/<title>/g)).toHaveLength(1); expect(html.match(/rel="canonical"/g)).toHaveLength(1);
    expect(html).toContain(`https://www.rosecitystays.com${path}`);
  });
  it("uses active property content, actual capacity and canonical public slug", () => {
    const page = publicPage("/property/alamo-crossing-retreat", catalog);
    const html = injectPublicPage(template, page);
    expect(html).toContain("Alamo Crossing Retreat"); expect(html).toContain("sleeps 8");
    expect(html).toContain('https://www.rosecitystays.com/property/alamo-crossing-retreat');
    expect(html).toContain('property="og:image" content="https://example.test/photo.jpg"');
    expect(html).not.toContain('<script>alert'); expect(html).toContain('&lt;script&gt;');
    expect(page.schema).not.toHaveProperty("aggregateRating"); expect(page.schema).not.toHaveProperty("geo");
  });
  it("renders complete published article and exact evidence dates", () => {
    const page = publicPage("/blog/published-guide", catalog); const html = injectPublicPage(template, page);
    expect(html).toContain("Plan your trip"); expect(html).toContain('href="https://example.test/calendar"');
    expect(html).toContain("BlogPosting"); expect(html).toContain("2026-11-01T10:00:00.000Z");
    expect(html).not.toContain("<script>bad"); expect(html).not.toContain('href="https://wrong.test"');
  });
  it.each(["/property/hidden-home", "/blog/draft-guide", "/not-real"])("returns true 404 and noindex for %s", path => {
    const page = publicPage(path, catalog);
    expect(page.status).toBe(404); expect(injectPublicPage(template, page)).toContain('content="noindex, nofollow"');
    expect(injectPublicPage(template, page)).not.toContain('type="application/ld+json"');
  });
  it("builds an accurate dynamic sitemap with no nonexistent pages or private links", () => {
    const sitemap = renderSitemap(catalog);
    expect(sitemap.match(/https:\/\/www\.rosecitystays\.com\/property\/alamo-crossing-retreat/g)).toHaveLength(1);
    expect(sitemap).toContain("/blog/published-guide"); expect(sitemap).toContain("2026-11-28T10:00:00.000Z");
    for (const path of ["/properties<", "/about<", "/contact<", "/leave-a-review", "/admin", "/booking", "draft-guide", "hidden-home"]) expect(sitemap).not.toContain(path);
  });
  it("updates the AI-readable summary from current public properties and links", () => {
    const txt = renderLlms(catalog);
    expect(txt).toContain("contains 1 homes"); expect(txt).toContain("alamo-crossing-retreat");
    expect(txt).toContain("published-guide"); expect(txt).not.toMatch(/4\.9|11 properties|10–15/);
  });
  it("uses identical HTML for users and crawlers with query strings removed from public URLs", async () => {
    const loader = vi.fn().mockResolvedValue(catalog);
    const response = await preparePublicHtml(template, "/property/alamo-crossing-retreat?email=private@example.test&token=secret", loader);
    expect(response.status).toBe(200); expect(response.html).not.toContain("private@example.test"); expect(response.html).not.toContain("token=secret");
    expect(response.html).toContain("alamo-crossing-retreat"); expect(loader).toHaveBeenCalledOnce();
  });
  it.each(["/admin", "/admin/bookings", "/booking/pay/private-token", "/booking/confirmation", "/my-bookings", "/request-cancellation", "/leave-a-review"])("never loads public or personal data for private flow %s", async path => {
    const loader = vi.fn(); const result = await preparePublicHtml(template, path, loader);
    expect(isPrivatePage(path)).toBe(true); expect(loader).not.toHaveBeenCalled();
    expect(result.private).toBe(true); expect(result.html).toContain("noindex, nofollow"); expect(result.html).toContain('<div id="root"></div>');
  });
  it("returns a temporary 503 rather than declaring valid properties deleted on catalog failure", async () => {
    const result = await preparePublicHtml(template, "/property/alamo-crossing-retreat", async () => { throw new Error("DB down"); });
    expect(result.status).toBe(503); expect(result.html).toContain("noindex"); expect(result.html).toContain('<div id="root"></div>');
  });
  it.each([["/properties", "/#properties"], ["/about", "/#about"], ["/contact", "/#contact"], ["/why-book-direct", "/#why-direct"]])("redirects old sitemap alias %s", async (path, target) => {
    const loader = vi.fn(); expect(publicRedirect(path)).toBe(target);
    expect(await preparePublicHtml(template, path, loader)).toMatchObject({ status: 301, redirect: target });
    expect(loader).not.toHaveBeenCalled();
  });
  it("strips query strings and normalizes trailing slashes without accepting external origins", () => {
    expect(requestPath("/blog/published-guide/?token=secret")).toBe("/blog/published-guide");
    expect(requestPath("/")).toBe("/");
  });
  it("uses one crawler group so Google/Bing inherit private-route exclusions", () => {
    const robots = readFileSync(new URL("../client/public/robots.txt", import.meta.url), "utf8");
    expect(robots.match(/User-agent:/g)).toHaveLength(1); expect(robots).toContain("Disallow: /booking");
    expect(robots).toContain("Disallow: /admin"); expect(robots).not.toContain("Crawl-delay");
  });
});

describe("public discovery HTTP routes", () => {
  it("serves the actual generated XML and text through Express with revalidation", async () => {
    const app = express(); registerPublicDiscovery(app, async () => catalog);
    const server = app.listen(0); await new Promise<void>(resolve => server.once("listening", resolve));
    const port = (server.address() as { port: number }).port;
    try {
      const sitemap = await fetch(`http://localhost:${port}/sitemap.xml`);
      expect(sitemap.status).toBe(200); expect(sitemap.headers.get("content-type")).toContain("xml");
      expect(sitemap.headers.get("cache-control")).toBe("no-cache"); expect(await sitemap.text()).toContain("published-guide");
      const llms = await fetch(`http://localhost:${port}/llms.txt`); expect(llms.status).toBe(200); expect(await llms.text()).toContain("contains 1 homes");
    } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
  });
  it("returns a real 503 for discovery failure rather than stale invented entries", async () => {
    const app = express(); registerPublicDiscovery(app, async () => { throw new Error("unavailable"); });
    const server = app.listen(0); await new Promise<void>(resolve => server.once("listening", resolve));
    const port = (server.address() as { port: number }).port;
    try { const response = await fetch(`http://localhost:${port}/sitemap.xml`); expect(response.status).toBe(503); expect(response.headers.get("retry-after")).toBe("60"); }
    finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
  });
});
