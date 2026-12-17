import express, { type Express } from "express";
import fs from "fs";
import { type Server } from "http";
import { nanoid } from "nanoid";
import path from "path";
import { createServer as createViteServer } from "vite";
import viteConfig from "../../vite.config";
import { preparePublicHtml } from "../public-seo-http";

export async function setupVite(app: Express, server: Server) {
  const serverOptions = {
    middlewareMode: true,
    hmr: { server },
    allowedHosts: true as const,
  };

  const vite = await createViteServer({
    ...viteConfig,
    configFile: false,
    server: serverOptions,
    appType: "custom",
  });

  app.use(vite.middlewares);
  app.use("*", async (req, res, next) => {
    const url = req.originalUrl;

    try {
      const clientTemplate = path.resolve(
        import.meta.dirname,
        "../..",
        "client",
        "index.html"
      );

      // always reload the index.html file from disk incase it changes
      let template = await fs.promises.readFile(clientTemplate, "utf-8");
      template = template.replace(
        `src="/src/main.tsx"`,
        `src="/src/main.tsx?v=${nanoid()}"`
      );
      const page = await vite.transformIndexHtml(url, template);
      const prepared = await preparePublicHtml(page, url);
      if (prepared.redirect) return res.redirect(prepared.status, prepared.redirect);
      if (prepared.private) res.set("X-Robots-Tag", "noindex, nofollow");
      if (prepared.status === 503) res.set("Retry-After", "60");
      res.status(prepared.status).set({ "Content-Type": "text/html", "Cache-Control": "no-store" }).end(prepared.html);
    } catch (e) {
      vite.ssrFixStacktrace(e as Error);
      next(e);
    }
  });
}

export function serveStatic(app: Express) {
  const distPath =
    process.env.NODE_ENV === "development"
      ? path.resolve(import.meta.dirname, "../..", "dist", "public")
      : path.resolve(import.meta.dirname, "public");
  if (!fs.existsSync(distPath)) {
    console.error(
      `Could not find the build directory: ${distPath}, make sure to build the client first`
    );
  }

  app.use(express.static(distPath, { index: false }));

  // Public content is present for every visitor before JS, not a bot-only version.
  // React's existing createRoot replaces this public initial view on startup.
  app.use("*", async (req, res, next) => {
    try {
      const template = await fs.promises.readFile(path.resolve(distPath, "index.html"), "utf-8");
      const prepared = await preparePublicHtml(template, req.originalUrl);
      if (prepared.redirect) return res.redirect(prepared.status, prepared.redirect);
      if (prepared.private) res.set("X-Robots-Tag", "noindex, nofollow");
      if (prepared.status === 503) res.set("Retry-After", "60");
      res.status(prepared.status).type("html").set("Cache-Control", "no-store").send(prepared.html);
    } catch (error) {
      next(error);
    }
  });
}
