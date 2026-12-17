import type { Express } from "express";
import { injectPublicPage, isPrivatePage, loadPublicCatalog, publicPage, publicRedirect, renderLlms, renderSitemap, type PublicCatalog } from "./public-seo";

type CatalogLoader = (detailPath?: string) => Promise<PublicCatalog>;
export function requestPath(originalUrl: string): string {
  try { return new URL(originalUrl, "http://localhost").pathname.replace(/\/$/, "") || "/"; } catch { return "/404"; }
}
async function boundedCatalog(loader: CatalogLoader, path?: string): Promise<PublicCatalog> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([loader(path), new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("Public catalog timed out")), 5000); })]);
  } finally { if (timer) clearTimeout(timer); }
}
export async function preparePublicHtml(template: string, originalUrl: string, loader: CatalogLoader = loadPublicCatalog): Promise<{ html: string; status: number; redirect?: string; private?: boolean }> {
  const path = requestPath(originalUrl);
  const redirect = publicRedirect(path);
  if (redirect) return { html: "", status: 301, redirect };
  if (isPrivatePage(path)) {
    // Serve the existing client application; never fetch/render personalized data.
    const html = template.replace(/<meta\b[^>]*name=["']robots["'][^>]*>/gi, "").replace("</head>", '<meta name="robots" content="noindex, nofollow"></head>');
    return { html, status: 200, private: true };
  }
  try {
    const catalog = await boundedCatalog(loader, path);
    const page = publicPage(path, catalog);
    return { html: injectPublicPage(template, page), status: page.status };
  } catch {
    // A failing catalog is not proof that a real property was deleted. Keep the
    // client app usable while returning an honest temporary failure to crawlers.
    const html = template.replace("</head>", '<meta name="robots" content="noindex, nofollow"></head>');
    return { html, status: 503 };
  }
}
export function registerPublicDiscovery(app: Express, loader: CatalogLoader = loadPublicCatalog): void {
  for (const [path, type, render] of [["/sitemap.xml", "application/xml", renderSitemap], ["/llms.txt", "text/plain", renderLlms]] as const) {
    app.get(path, async (_req, res) => {
      try {
        const catalog = await boundedCatalog(loader);
        res.type(type).set("Cache-Control", "no-cache").send(render(catalog));
      } catch {
        res.status(503).type("text/plain").set({ "Retry-After": "60", "Cache-Control": "no-store" }).send("Public catalog temporarily unavailable. Please retry later.");
      }
    });
  }
}
