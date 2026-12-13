const PROPERTY_SHARE_BASE_URL = "https://www.rosecitystays.com/property/";

/** Build a public permalink from a raw slug, never from the current page URL. */
export function getPropertyShareUrl(slug: string): string {
  // Accept a single raw path segment, not a URL, route, encoded input, or query.
  // Reject dot segments as URL parsers normalize them outside /property/.
  if (
    typeof slug !== "string" ||
    !slug ||
    slug.trim() !== slug ||
    slug === "." ||
    slug === ".." ||
    /[\u0000-\u001f\u007f-\u009f:/\\?#%]/.test(slug)
  ) {
    throw new TypeError("A valid public property slug is required.");
  }

  // Encode as one segment, including punctuation encodeURIComponent leaves raw.
  const encodedSlug = encodeURIComponent(slug).replace(
    /[!'()*]/g,
    character => `%${character.charCodeAt(0).toString(16).toUpperCase()}`
  );
  return `${PROPERTY_SHARE_BASE_URL}${encodedSlug}`;
}

/** A true result means the browser's clipboard write actually completed. */
export async function copyPropertyLink(url: string): Promise<boolean> {
  try {
    if (
      typeof navigator === "undefined" ||
      typeof navigator.clipboard?.writeText !== "function"
    ) {
      return false;
    }

    await navigator.clipboard.writeText(url);
    return true;
  } catch {
    return false;
  }
}

export async function sharePropertyListing({
  slug,
  name,
}: {
  slug: string;
  name: string;
}): Promise<"shared" | "copied" | "canceled" | "manual"> {
  let url: string;
  try {
    url = getPropertyShareUrl(slug);
  } catch {
    // Invalid input must never reach either browser sharing API.
    return "manual";
  }

  try {
    if (
      typeof navigator !== "undefined" &&
      typeof navigator.share === "function"
    ) {
      // Invoke immediately, before any async boundary, to retain user activation.
      await navigator.share({
        title: `${name} | Rose City Stays`,
        text: `Stay at ${name}. Book direct with Rose City Stays.`,
        url,
      });
      return "shared";
    }
  } catch (error) {
    if (
      error !== null &&
      typeof error === "object" &&
      "name" in error &&
      error.name === "AbortError"
    ) {
      return "canceled";
    }
  }

  return (await copyPropertyLink(url)) ? "copied" : "manual";
}
