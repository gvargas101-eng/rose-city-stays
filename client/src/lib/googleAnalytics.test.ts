import { afterEach, describe, expect, it, vi } from "vitest";
import { trackGoogleAnalyticsEvent, trackGoogleAnalyticsPageView } from "./googleAnalytics";

describe("trackGoogleAnalyticsEvent", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("sends a non-personalized event through GA4 when gtag is available", () => {
    const gtag = vi.fn();
    vi.stubGlobal("window", { gtag });

    const sent = trackGoogleAnalyticsEvent("begin_checkout", { value: 425, currency: "USD" });

    expect(sent).toBe(true);
    expect(gtag).toHaveBeenCalledWith("event", "begin_checkout", { value: 425, currency: "USD" });
  });

  it("does not throw when GA4 has not loaded yet", () => {
    vi.stubGlobal("window", {});

    expect(trackGoogleAnalyticsEvent("page_view")).toBe(false);
  });

  it("records public pages without query tokens or email addresses", () => {
    const gtag = vi.fn();
    vi.stubGlobal("window", { gtag, location: { href: "https://www.rosecitystays.com/property/the-briar?email=guest@example.test&token=private" } });
    expect(trackGoogleAnalyticsPageView("/property/the-briar?email=guest@example.test&token=private")).toBe(true);
    const parameters = gtag.mock.calls[0][2];
    expect(parameters.page_path).toBe("/property/the-briar");
    expect(parameters.page_location).toBe("https://www.rosecitystays.com/property/the-briar");
    expect(JSON.stringify(parameters)).not.toMatch(/guest@|token/);
  });

  it.each(["/admin", "/admin/bookings", "/booking/pay/private-token", "/my-bookings", "/request-cancellation", "/leave-a-review"])("skips private page-view path %s", (path) => {
    const gtag = vi.fn(); vi.stubGlobal("window", { gtag });
    expect(trackGoogleAnalyticsPageView(path)).toBe(false); expect(gtag).not.toHaveBeenCalled();
  });
});
