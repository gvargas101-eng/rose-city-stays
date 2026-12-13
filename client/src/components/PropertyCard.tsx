// Rose City Stays — PropertyCard
// Design: Rose City Luxe — clean card with hover lift, mauve rating badge

import { Link } from "wouter";
import { Star, Users, BedDouble, Bath, PawPrint } from "lucide-react";
import type { Property } from "@/lib/properties";
import ShareListingButton from "@/components/ShareListingButton";

interface PropertyCardProps {
  property: Property;
  index?: number;
  nightlyPrice?: number | null;
}

export default function PropertyCard({
  property,
  index = 0,
  nightlyPrice,
}: PropertyCardProps) {
  const hasReviews =
    Number.isFinite(Number(property.rating)) &&
    Number(property.rating) > 0 &&
    Number(property.reviewCount) > 0;
  const propertySlug = property.slug || String(property.id);

  return (
    <div className="group property-card bg-card rounded-lg overflow-hidden border border-border">
      <Link href={`/property/${propertySlug}`} className="block">
        <div className="cursor-pointer">
          {/* Image */}
          <div className="relative overflow-hidden aspect-[4/3]">
            {property.image ? (
              <img
                src={property.image}
                alt={property.shortName}
                className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105"
                loading="lazy"
              />
            ) : (
              <div className="w-full h-full bg-muted flex items-center justify-center">
                <span className="text-muted-foreground text-sm">No photo</span>
              </div>
            )}
            {/* Rating badge */}
            <div className="absolute top-3 right-3 flex items-center gap-1 bg-white/95 backdrop-blur-sm rounded-full px-2.5 py-1 shadow-sm">
              {hasReviews && (
                <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
              )}
              <span
                className="text-xs font-semibold text-foreground"
                style={{ fontFamily: "var(--font-body)" }}
              >
                {hasReviews
                  ? Number(property.rating).toFixed(2)
                  : "New listing"}
              </span>
            </div>
            {/* Type badge */}
            <div className="absolute top-3 left-3">
              <span className="badge-mauve text-[10px]">{property.type}</span>
            </div>
          </div>

          {/* Content */}
          <div className="p-5">
            <h3
              className="text-xl font-medium text-foreground mb-1 leading-tight group-hover:text-primary transition-colors"
              style={{ fontFamily: "var(--font-display)" }}
            >
              {property.shortName}
            </h3>
            <p
              className="text-xs text-muted-foreground mb-3 tracking-wide"
              style={{ fontFamily: "var(--font-body)" }}
            >
              {property.neighborhood} · Tyler, TX
            </p>

            {/* Stats */}
            <div
              className="flex items-center gap-4 text-sm text-muted-foreground mb-4"
              style={{ fontFamily: "var(--font-body)" }}
            >
              <span className="flex items-center gap-1">
                <Users className="w-3.5 h-3.5" />
                {property.guests}
              </span>
              <span className="flex items-center gap-1">
                <BedDouble className="w-3.5 h-3.5" />
                {property.bedrooms} BR
              </span>
              <span className="flex items-center gap-1">
                <Bath className="w-3.5 h-3.5" />
                {property.bathrooms} BA
              </span>
            </div>

            {/* Amenity pills + pets badge */}
            <div className="flex flex-wrap gap-1.5 mb-4">
              {property.amenities.slice(0, 3).map(amenity => (
                <span
                  key={amenity}
                  className="text-[11px] bg-muted text-muted-foreground px-2 py-0.5 rounded-full"
                  style={{ fontFamily: "var(--font-body)" }}
                >
                  {amenity}
                </span>
              ))}
              {/* Pets badge — derived from DB petsAllowed field */}
              {(property as any).petsAllowed === 1 ? (
                <span
                  className="text-[11px] bg-green-100 text-green-700 px-2 py-0.5 rounded-full flex items-center gap-1"
                  style={{ fontFamily: "var(--font-body)" }}
                >
                  <PawPrint className="w-2.5 h-2.5" />
                  Pets OK
                </span>
              ) : (property as any).petsAllowed === 0 &&
                (property as any).petsAllowed !== undefined &&
                (property as any).petsAllowed !== null ? (
                <span
                  className="text-[11px] bg-muted text-muted-foreground px-2 py-0.5 rounded-full flex items-center gap-1"
                  style={{ fontFamily: "var(--font-body)" }}
                >
                  <PawPrint className="w-2.5 h-2.5 opacity-40" />
                  No Pets
                </span>
              ) : null}
            </div>

            {/* CTA */}
            <div className="flex items-center justify-between pt-3 border-t border-border">
              <div style={{ fontFamily: "var(--font-body)" }}>
                {nightlyPrice != null ? (
                  <span className="text-sm font-semibold text-foreground">
                    From ${Math.round(nightlyPrice)}
                    <span className="text-xs font-normal text-muted-foreground">
                      /night
                    </span>
                  </span>
                ) : (
                  <span className="text-xs text-muted-foreground">
                    {hasReviews
                      ? `${property.reviewCount} reviews`
                      : "New listing"}
                  </span>
                )}
              </div>
              <span
                className="text-sm font-medium text-primary group-hover:underline"
                style={{ fontFamily: "var(--font-body)" }}
              >
                View Details →
              </span>
            </div>
          </div>
        </div>
      </Link>
      <div className="px-5 pb-5">
        <ShareListingButton
          slug={propertySlug}
          name={property.shortName || property.name}
          className="w-full whitespace-normal"
        />
      </div>
    </div>
  );
}
