import { afterEach, describe, expect, it, vi } from "vitest";
import {
  copyPropertyLink,
  getPropertyShareUrl,
  sharePropertyListing,
} from "./propertySharing";

const listing = { slug: "the-briar", name: "The Briar" };
const permalink = "https://www.rosecitystays.com/property/the-briar";

// Only browser APIs are mocked; all production helpers run unchanged.
afterEach(() => vi.unstubAllGlobals());

describe("getPropertyShareUrl", () => {
  it.each([
    ["the-briar", permalink],
    [
      "alamo-crossing-retreat",
      "https://www.rosecitystays.com/property/alamo-crossing-retreat",
    ],
    [
      "future-retreat-2040",
      "https://www.rosecitystays.com/property/future-retreat-2040",
    ],
    [
      "Future_2040.v2~retreat",
      "https://www.rosecitystays.com/property/Future_2040.v2~retreat",
    ],
    [
      "café cottage",
      "https://www.rosecitystays.com/property/caf%C3%A9%20cottage",
    ],
    [
      "guest's (new)!stay*",
      "https://www.rosecitystays.com/property/guest%27s%20%28new%29%21stay%2A",
    ],
  ])("builds the exact canonical permalink for %s", (slug, expected) => {
    expect(getPropertyShareUrl(slug)).toBe(expected);
  });

  it("never reads location, even on an admin/payment URL with secret query data", () => {
    const locationRead = vi.fn(() => {
      throw new Error("Must not read admin/payment/session URLs");
    });
    vi.stubGlobal(
      "window",
      Object.defineProperty({}, "location", { get: locationRead })
    );
    vi.stubGlobal("location", {
      href: "https://preview.example/admin/payment?token=private&session_id=secret#private",
    });

    expect(getPropertyShareUrl(listing.slug)).toBe(permalink);
    expect(locationRead).not.toHaveBeenCalled();
  });

  it.each([
    "",
    " the-briar",
    "the-briar ",
    ".",
    "..",
    "../admin",
    "/admin/payment?token=secret",
    "the-briar?token=secret&session_id=private",
    "the-briar#payment-secret",
    "https://evil.example/property/the-briar?token=secret",
    "//evil.example/the-briar",
    "https://www.rosecitystays.com/property/the-briar?token=secret",
    "the-briar/../../admin",
    "the-briar\\..\\payment",
    "the-briar%3Ftoken%3Dsecret",
    "%2e%2e",
    "the-briar\nsecret",
    "the-briar\u0000secret",
    "the-briar\u007fsecret",
    "\ud800",
  ])(
    "rejects invalid or URL-shaped input without returning any token: %j",
    slug => {
      expect(() => getPropertyShareUrl(slug)).toThrow();
    }
  );

  it("does not depend on navigator or window for SSR", () => {
    vi.stubGlobal("navigator", undefined);
    vi.stubGlobal("window", undefined);
    expect(getPropertyShareUrl("future-property")).toBe(
      "https://www.rosecitystays.com/property/future-property"
    );
  });
});

describe("copyPropertyLink", () => {
  it("writes the exact URL and reports success only once the write resolves", async () => {
    let resolveWrite!: () => void;
    const writeText = vi.fn(
      () =>
        new Promise<void>(resolve => {
          resolveWrite = resolve;
        })
    );
    const clipboard = { writeText };
    vi.stubGlobal("navigator", { clipboard });

    let settled = false;
    const result = copyPropertyLink(permalink).then(value => {
      settled = true;
      return value;
    });
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith(permalink);
    expect(writeText.mock.contexts[0]).toBe(clipboard);
    await Promise.resolve();
    expect(settled).toBe(false);
    resolveWrite();
    await expect(result).resolves.toBe(true);
  });

  it("returns false for a denied clipboard write", async () => {
    vi.stubGlobal("navigator", {
      clipboard: {
        writeText: vi.fn().mockRejectedValue({ name: "NotAllowedError" }),
      },
    });
    await expect(copyPropertyLink(permalink)).resolves.toBe(false);
  });

  it("returns false when writeText throws synchronously", async () => {
    vi.stubGlobal("navigator", {
      clipboard: {
        writeText: vi.fn(() => {
          throw new Error("denied");
        }),
      },
    });
    await expect(copyPropertyLink(permalink)).resolves.toBe(false);
  });

  it.each([{}, { clipboard: {} }, { clipboard: { writeText: null } }])(
    "returns false when clipboard support is missing: %j",
    browser => {
      vi.stubGlobal("navigator", browser);
      return expect(copyPropertyLink(permalink)).resolves.toBe(false);
    }
  );

  it("returns false when clipboard access itself is blocked", async () => {
    vi.stubGlobal(
      "navigator",
      Object.defineProperty({}, "clipboard", {
        get: () => {
          throw new Error("security restriction");
        },
      })
    );
    await expect(copyPropertyLink(permalink)).resolves.toBe(false);
  });

  it("returns false without navigator during SSR", async () => {
    vi.stubGlobal("navigator", undefined);
    await expect(copyPropertyLink(permalink)).resolves.toBe(false);
  });
});

describe("sharePropertyListing", () => {
  it("invokes native share synchronously with the exact public payload and keeps its receiver", async () => {
    let resolveShare!: () => void;
    const share = vi.fn(
      () =>
        new Promise<void>(resolve => {
          resolveShare = resolve;
        })
    );
    const writeText = vi.fn().mockResolvedValue(undefined);
    const browser = { share, clipboard: { writeText } };
    vi.stubGlobal("navigator", browser);

    const result = sharePropertyListing(listing);
    // Checked before yielding: no preliminary await may consume user activation.
    expect(share).toHaveBeenCalledTimes(1);
    expect(share).toHaveBeenCalledWith({
      title: "The Briar | Rose City Stays",
      text: "Stay at The Briar. Book direct with Rose City Stays.",
      url: permalink,
    });
    expect(share.mock.contexts[0]).toBe(browser);
    expect(writeText).not.toHaveBeenCalled();
    resolveShare();
    await expect(result).resolves.toBe("shared");
    expect(writeText).not.toHaveBeenCalled();
  });

  it("uses a future property's slug and name without an allowlist", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { share });
    await expect(
      sharePropertyListing({
        slug: "future-lake-retreat",
        name: "Future Lake Retreat",
      })
    ).resolves.toBe("shared");
    expect(share).toHaveBeenCalledWith({
      title: "Future Lake Retreat | Rose City Stays",
      text: "Stay at Future Lake Retreat. Book direct with Rose City Stays.",
      url: "https://www.rosecitystays.com/property/future-lake-retreat",
    });
  });

  it.each([false, true])(
    "treats AbortError as cancellation without clipboard fallback (sync=%s)",
    async synchronous => {
      const abort = { name: "AbortError", message: "User dismissed share" };
      const share = synchronous
        ? vi.fn(() => {
            throw abort;
          })
        : vi.fn().mockRejectedValue(abort);
      const writeText = vi.fn().mockResolvedValue(undefined);
      vi.stubGlobal("navigator", { share, clipboard: { writeText } });
      await expect(sharePropertyListing(listing)).resolves.toBe("canceled");
      expect(writeText).not.toHaveBeenCalled();
    }
  );

  it.each([
    { name: "NotAllowedError" },
    new Error("native failure"),
    null,
    "failure",
  ])(
    "copies the canonical link after a non-abort native rejection: %j",
    async error => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      vi.stubGlobal("navigator", {
        share: vi.fn().mockRejectedValue(error),
        clipboard: { writeText },
      });
      await expect(sharePropertyListing(listing)).resolves.toBe("copied");
      expect(writeText).toHaveBeenCalledTimes(1);
      expect(writeText).toHaveBeenCalledWith(permalink);
    }
  );

  it("copies after a synchronous native failure", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", {
      share: vi.fn(() => {
        throw new Error("native failure");
      }),
      clipboard: { writeText },
    });
    await expect(sharePropertyListing(listing)).resolves.toBe("copied");
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith(permalink);
  });

  it("copies when native share is unsupported", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    await expect(sharePropertyListing(listing)).resolves.toBe("copied");
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith(permalink);
  });

  it.each([false, true])(
    "returns manual if copying is denied (native failure=%s)",
    async nativeFailure => {
      const writeText = vi
        .fn()
        .mockRejectedValue(new Error("clipboard denied"));
      vi.stubGlobal("navigator", {
        ...(nativeFailure
          ? { share: vi.fn().mockRejectedValue(new Error("native denied")) }
          : {}),
        clipboard: { writeText },
      });
      await expect(sharePropertyListing(listing)).resolves.toBe("manual");
      expect(writeText).toHaveBeenCalledTimes(1);
      expect(writeText).toHaveBeenCalledWith(permalink);
    }
  );

  it.each([
    {},
    { share: vi.fn().mockRejectedValue(new Error("native failed")) },
  ])("returns manual when clipboard is missing: %j", async browser => {
    vi.stubGlobal("navigator", browser);
    await expect(sharePropertyListing(listing)).resolves.toBe("manual");
  });

  it("returns manual without navigator during SSR", async () => {
    vi.stubGlobal("navigator", undefined);
    await expect(sharePropertyListing(listing)).resolves.toBe("manual");
  });

  it("never sends invalid input to either native share or clipboard", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { share, clipboard: { writeText } });
    await expect(
      sharePropertyListing({
        ...listing,
        slug: "https://evil.example/admin/payment?token=private",
      })
    ).resolves.toBe("manual");
    expect(share).not.toHaveBeenCalled();
    expect(writeText).not.toHaveBeenCalled();
  });
});
