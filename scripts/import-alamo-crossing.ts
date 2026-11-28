import "dotenv/config";
import { readFileSync } from "node:fs";
import { and, eq } from "drizzle-orm";
import { getDb } from "../server/db";
import { properties, propertyPhotos, propertyAmenities } from "../drizzle/schema";
import { alamoCrossingProperty as content } from "../client/src/lib/alamoCrossing";

// Owner-authorized listing-content update only. No bookings, payments or provider writes.
// Stage: pnpm exec tsx scripts/import-alamo-crossing.ts --apply /path/to/verified-source.json
// Activate after publishing the tested website: same command with --activate.
async function main() {
  const apply = process.argv.includes("--apply");
  const activate = process.argv.includes("--activate");
  const sourcePath = process.argv.find(arg => arg.endsWith(".json"));
  if (!apply || !sourcePath) throw new Error("Requires --apply and a verified Hostaway source JSON path.");
  const source = JSON.parse(readFileSync(sourcePath, "utf8"));
  if (source.id !== 630308 || source.personCapacity !== 8 || source.bedroomsNumber !== 3 || source.bathroomsNumber !== 2 || source.cleaningFee !== 125) {
    throw new Error("Verified source identity/capacity/fee changed; review it before importing.");
  }
  const sourcePhotos = [...source.listingImages].sort((a, b) => a.sortOrder - b.sortOrder).map(p => p.url);
  if (JSON.stringify(sourcePhotos) !== JSON.stringify(content.images) || sourcePhotos.length !== 15 || source.description !== content.description || source.name !== content.name) {
    throw new Error("Prepared public content no longer matches verified Hostaway source.");
  }
  for (const url of sourcePhotos) {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" || parsed.hostname !== "hostaway-platform.s3.us-west-2.amazonaws.com" || !parsed.pathname.includes("127000-630308-")) {
      throw new Error("Unexpected photo source; do not publish.");
    }
  }
  const amenities = [...new Set<string>(source.listingAmenities.filter((a: { isPresent: number; amenityName: string }) => a.isPresent === 1).map((a: { amenityName: string }) => a.amenityName.trim()))];
  if (amenities.some(a => !a || a.length > 128)) throw new Error("Invalid amenity labels.");
  const db = await getDb();
  if (!db) throw new Error("Database unavailable.");
  await db.transaction(async tx => {
    const [property] = await tx.select().from(properties).where(and(eq(properties.id, 90001), eq(properties.hostawayListingId, 630308), eq(properties.slug, content.id))).for("update");
    if (!property) throw new Error("Expected existing property identity not found; nothing changed.");
    if (activate) {
      const photos = await tx.select().from(propertyPhotos).where(eq(propertyPhotos.propertyId, property.id));
      const amenityRows = await tx.select().from(propertyAmenities).where(eq(propertyAmenities.propertyId, property.id));
      const urls = photos.sort((a, b) => a.sortOrder - b.sortOrder).map(p => p.url);
      if (property.name !== content.name || property.description !== content.description || JSON.stringify(urls) !== JSON.stringify(content.images) || amenityRows.length !== amenities.length) {
        throw new Error("Staged listing changed or is incomplete; activation blocked.");
      }
      await tx.update(properties).set({ active: 1 }).where(eq(properties.id, property.id));
      console.log("Activated Alamo Crossing Retreat only; existing reservations and all other listings untouched.");
      return;
    }
    await tx.update(properties).set({
      name: content.name,
      shortName: content.shortName,
      description: content.description,
      shortDescription: content.shortDescription,
      type: content.type,
      guests: content.guests,
      bedrooms: content.bedrooms,
      bathrooms: String(content.bathrooms),
      neighborhood: content.neighborhood,
      checkInTime: content.checkIn,
      checkOutTime: content.checkOut,
      cleaningFee: String(source.cleaningFee),
      // Preserve active flag, slug, policy, owner-controlled pet setting and sort order.
    }).where(eq(properties.id, property.id));
    await tx.delete(propertyPhotos).where(eq(propertyPhotos.propertyId, property.id));
    await tx.insert(propertyPhotos).values(content.images.map((url, sortOrder) => ({ propertyId: property.id, url, sortOrder })));
    await tx.delete(propertyAmenities).where(eq(propertyAmenities.propertyId, property.id));
    if (amenities.length) await tx.insert(propertyAmenities).values(amenities.map((amenity, sortOrder) => ({ propertyId: property.id, amenity, sortOrder })));
    console.log(`Staged Alamo Crossing Retreat: ${content.images.length} photos, ${amenities.length} verified amenities. Public visibility preserved (${property.active}).`);
  });
}
main().then(() => process.exit(0)).catch(error => { console.error(error.message); process.exit(1); });
