import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { propertySEOMap } from "./propertySEO";
import { generatePropertySchema, injectSchema, setSEOMeta } from "./seo";

function fakeDocument() {
  const nodes: any[] = [];
  const createElement = (tag: string) => {
    const attrs: Record<string, string> = {};
    return { tag, attrs, id: "", textContent: "", setAttribute: (name: string, value: string) => { attrs[name] = value; },
      remove() { const index = nodes.indexOf(this); if (index >= 0) nodes.splice(index, 1); } };
  };
  const querySelectorAll = (selector: string) => nodes.filter(node => selector.split(", ").some(part => {
    if (part === 'link[rel="canonical"]') return node.tag === "link" && node.attrs.rel === "canonical";
    const match = part.match(/^meta\[(name|property)="([^"]+)"\]$/);
    return match && node.tag === "meta" && node.attrs[match[1]] === match[2];
  }));
  return { nodes, title: "", createElement, querySelectorAll,
    querySelector: (selector: string) => querySelectorAll(selector)[0] ?? null,
    getElementById: (id: string) => nodes.find(node => node.id === id) ?? null,
    head: { appendChild: (node: any) => { nodes.push(node); } } };
}
afterEach(() => vi.unstubAllGlobals());

describe("new public listing SEO", () => {
  it("has concise verified Alamo Crossing metadata and a single correct sitemap URL", () => {
    const meta = propertySEOMap["alamo-crossing-retreat"];
    expect(meta.title.length).toBeLessThanOrEqual(60);
    expect(meta.description.length).toBeGreaterThanOrEqual(50);
    expect(meta.description.length).toBeLessThanOrEqual(160);
    expect(meta.keywords.length).toBeGreaterThanOrEqual(3);
    expect(meta.keywords.length).toBeLessThanOrEqual(8);
    expect(meta.description).toContain("3 bedrooms, 2 bathrooms, sleeps 8");
    expect(meta.description).toContain("sleeper sofa");
    expect(JSON.stringify(meta)).not.toMatch(/walk|king bed|\d+ minutes|\d+ miles/i);
    const sitemap = readFileSync(new URL("../../public/sitemap.xml", import.meta.url), "utf8");
    expect(sitemap.match(/https:\/\/www\.rosecitystays\.com\/property\/alamo-crossing-retreat/g)).toHaveLength(1);
  });

  it("omits fabricated ratings, postal code, coordinates and missing photos from property schema", () => {
    const schema = generatePropertySchema({ name: "New Retreat", description: "Verified", image: "", bedrooms: 3,
      bathrooms: 2, guests: 8, slug: "alamo-crossing-retreat", rating: 5, reviewCount: 0 });
    expect(schema).not.toHaveProperty("aggregateRating");
    expect(schema).not.toHaveProperty("geo");
    expect(schema.address).not.toHaveProperty("postalCode");
    expect(schema).not.toHaveProperty("image");
    expect(schema.url).toBe("https://www.rosecitystays.com/property/alamo-crossing-retreat");
  });

  it("replaces old route schema so old property reviews cannot remain attached to a new listing", () => {
    const document = fakeDocument();
    vi.stubGlobal("document", document);
    injectSchema({ name: "Old House", aggregateRating: { ratingValue: 5, reviewCount: 24 } });
    injectSchema({ name: "New Retreat" });
    expect(document.nodes).toHaveLength(1);
    expect(JSON.parse(document.nodes[0].textContent)).toEqual({ name: "New Retreat" });
  });

  it("removes prior OG/Twitter imagery when a property has no verified image", () => {
    const document = fakeDocument();
    vi.stubGlobal("document", document);
    setSEOMeta({ title: "Old House", description: "Old description", path: "/property/old", ogImage: "https://example.test/old.jpg" });
    setSEOMeta({ title: "New Retreat", description: "Verified", path: "/property/alamo-crossing-retreat", ogImage: null });
    expect(document.querySelector('meta[property="og:image"]')).toBeNull();
    expect(document.querySelector('meta[property="twitter:image"]')).toBeNull();
    expect(document.querySelector('link[rel="canonical"]')?.attrs.href).toContain("/property/alamo-crossing-retreat");
  });
});
