import { afterEach, describe, expect, it, vi } from "vitest";
import { getLoginUrl } from "../const";
import { readFileSync } from "node:fs";
afterEach(() => vi.unstubAllGlobals());
describe("runtime public configuration", () => {
  it("uses browser-safe runtime identity while preserving the existing origin and callback", () => {
    vi.stubGlobal("window", { location: { origin: "https://www.rosecitystays.com" }, __ROSE_CITY_PUBLIC_CONFIG__: { appId: "public-project-id", oauthPortalUrl: "https://login.example.test" } });
    const url = new URL(getLoginUrl());
    expect(url.origin).toBe("https://login.example.test");
    expect(url.pathname).toBe("/app-auth");
    expect(url.searchParams.get("appId")).toBe("public-project-id");
    expect(url.searchParams.get("redirectUri")).toBe("https://www.rosecitystays.com/api/oauth/callback");
    expect(atob(url.searchParams.get("state")!)).toBe("https://www.rosecitystays.com/api/oauth/callback");
  });
  it("loads runtime configuration before the client and limits the endpoint to two public values", () => {
    const html = readFileSync("client/index.html", "utf8");
    expect(html.indexOf('/api/public-config.js')).toBeLessThan(html.indexOf('/src/main.tsx'));
    const server = readFileSync("server/_core/index.ts", "utf8");
    const route = server.split('app.get("/api/public-config.js"')[1].split("// ── Stripe webhook")[0];
    expect(route).toContain('Cache-Control');
    expect(route).not.toMatch(/STRIPE_|DATABASE_URL|JWT_SECRET|API_KEY|API_SECRET/);
    expect(route).toContain("MANUS_PROJECT_ID"); expect(route).toContain("MANUS_OAUTH_PORTAL_URL");
  });
});
