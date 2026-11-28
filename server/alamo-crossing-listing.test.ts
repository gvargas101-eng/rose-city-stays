import { describe, expect, it } from "vitest";
import { alamoCrossingProperty } from "../client/src/lib/alamoCrossing";
import { properties, getPropertyById } from "../client/src/lib/properties";
import { PROPERTY_TO_HOSTAWAY_ID } from "./hostaway";
import { FUTURE_DIRECT_CANCELLATION_POLICY_TEXT } from "../shared/cancellationPolicy";

const listing = alamoCrossingProperty;

describe("owner-approved Alamo Crossing listing", () => {
  it("uses its existing stable slug and correct Hostaway identity", () => {
    expect(getPropertyById("alamo-crossing-retreat")).toBe(listing);
    expect(properties.filter(p => p.id === listing.id)).toHaveLength(1);
    expect(PROPERTY_TO_HOSTAWAY_ID[listing.id]).toBe(630308);
    expect(PROPERTY_TO_HOSTAWAY_ID["alamo-house"]).toBe(329644);
  });
  it("preserves verified capacity and clearly discloses sleeper sofa occupancy", () => {
    expect([listing.bedrooms, listing.bathrooms, listing.guests]).toEqual([3, 2, 8]);
    expect(listing.description).toContain("2 in sleeper sofa");
    expect(listing.shortDescription).toContain("including a sleeper sofa");
    expect(listing.shortDescription.length).toBeLessThanOrEqual(512);
  });
  it("uses all 15 original ordered photos from the correct listing, never another home", () => {
    expect(listing.images).toHaveLength(15);
    expect(new Set(listing.images).size).toBe(15);
    expect(listing.image).toBe(listing.images[0]);
    for (const url of listing.images) {
      expect(new URL(url).protocol).toBe("https:");
      expect(url).toContain("127000-630308-");
    }
  });
  it("does not fabricate reviews or a five-star rating for the new listing", () => {
    expect(listing.rating).toBe(0);
    expect(listing.reviewCount).toBe(0);
  });
  it("retains the approved future direct policy and verified check-in/out times", () => {
    expect(listing.cancellationPolicy).toBe(FUTURE_DIRECT_CANCELLATION_POLICY_TEXT);
    expect(listing.checkIn).toBe("3:00 PM");
    expect(listing.checkOut).toBe("11:00 AM");
  });
  it("does not hardcode a nightly rate or promise unverified walking distances", () => {
    expect(listing.priceNote).toBe("Nightly rates vary by date");
    expect(JSON.stringify(listing)).not.toMatch(/\$185|walk to hospitals|minutes away|1 Gig/i);
  });
});
