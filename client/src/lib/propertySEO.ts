/**
 * Per-property SEO override map.
 *
 * Each key is the property slug (matches the `slug` column in the DB).
 * Values provide hand-crafted, keyword-optimised meta tags that override
 * the generic dynamic generation in PropertyDetail.tsx.
 *
 * Title:       ≤ 60 characters
 * Description: 50–160 characters
 * Keywords:    3–8 focused terms
 * Location copy stays neutral until specific proximity claims are verified.
 */

export interface PropertySEOMeta {
  title: string;
  description: string;
  keywords: string[];
}

export const propertySEOMap: Record<string, PropertySEOMeta> = {
  "alamo-crossing-retreat": {
    title: "Alamo Crossing Retreat — 3BR Tyler TX | Rose City Stays",
    description:
      "Stay at Alamo Crossing Retreat in Tyler, TX: 3 bedrooms, 2 bathrooms, sleeps 8 including a sleeper sofa. Book direct with Rose City Stays.",
    keywords: [
      "Alamo Crossing Retreat Tyler TX",
      "3 bedroom rental Tyler Texas",
      "Tyler TX vacation rental",
      "sleeps 8 Tyler TX",
      "book direct Tyler Texas",
      "Rose City Stays",
    ],
  },

  // ── 1. The Briar ──────────────────────────────────────────────────────────
  "the-briar": {
    title: "The Briar — 3BR Tyler TX Rental | Rose City Stays",
    description:
      "Spacious 3-bedroom, 2-bath Tyler home with two living areas. Sleeps 10. Review amenities and your final quote, then book direct with Rose City Stays.",
    keywords: [
      "The Briar Tyler TX rental",
      "Tyler TX vacation rental",
      "sleeps 10 Tyler Texas",
      "large group rental Tyler TX",
      "3 bedroom rental Tyler TX",
      "book direct Tyler Texas",
      "Rose City Stays",
    ],
  },

  // ── 2. Hospital District ──────────────────────────────────────────────────
  "hospital-district": {
    title: "Hospital District Retreat — Tyler TX | Rose City Stays",
    description:
      "Stay at Hospital District Retreat, a 3BR Midtown Tyler home that sleeps 8. Explore amenities and availability for your medical, business or family visit.",
    keywords: [
      "Hospital District Retreat Tyler TX",
      "travel nurse housing Tyler TX",
      "Tyler Texas furnished rental",
      "Midtown Tyler short-term rental",
      "medical stay Tyler Texas",
      "3 bedroom Tyler TX",
      "Rose City Stays",
    ],
  },

  // ── 3. Hollytree Golf & Dining ────────────────────────────────────────────
  "hollytree-golf-dining": {
    title: "Hollytree Golf & Dining Townhouse | Rose City Stays",
    description:
      "Stay at Hollytree Golf & Dining, a stylish 3BR townhouse in Tyler, TX. Sleeps 6. Review the listing and final quote, then book direct with Rose City Stays.",
    keywords: [
      "Hollytree Golf Dining Tyler TX",
      "Tyler TX townhouse rental",
      "furnished townhouse Tyler Texas",
      "sleeps 6 Tyler TX",
      "3 bedroom townhouse Tyler TX",
      "book direct Tyler Texas",
      "Rose City Stays Hollytree",
    ],
  },

  // ── 4. Alamo House ────────────────────────────────────────────────────────
  "alamo-house": {
    title: "The Alamo House — 4BR Tyler TX | Rose City Stays",
    description:
      "Family-friendly 4-bedroom, 2-bath Tyler home with a king bed, fast internet and room for 8. Explore availability and book direct with Rose City Stays.",
    keywords: [
      "Alamo House Tyler TX",
      "4 bedroom rental Tyler Texas",
      "Tyler TX vacation rental",
      "family rental Tyler TX",
      "king bed rental Tyler Texas",
      "fast WiFi rental Tyler TX",
      "book direct Tyler Texas",
    ],
  },

  // ── 5. Green Acres ────────────────────────────────────────────────────────
  "green-acres": {
    title: "Green Acres — 3BR Tyler TX Rental | Rose City Stays",
    description:
      "Stay at Green Acres, an updated 3BR Tyler home with king and queen beds. Sleeps 8. Review amenities and availability, then book direct with Rose City Stays.",
    keywords: [
      "Green Acres Tyler TX rental",
      "Tyler TX vacation rental",
      "sleeps 8 Tyler Texas",
      "king queen bed rental Tyler",
      "family rental Tyler TX",
      "3 bedroom Tyler TX",
      "Rose City Stays",
    ],
  },

  // ── 6. Legacy House ───────────────────────────────────────────────────────
  "legacy-house": {
    title: "The Legacy House — 4BR Tyler TX | Rose City Stays",
    description:
      "Bring the crew to The Legacy House, a spacious 4BR Tyler home with a king bed and fast internet. Sleeps 8. Explore availability and book direct.",
    keywords: [
      "Legacy House Tyler TX",
      "4 bedroom Tyler TX rental",
      "large group rental Tyler TX",
      "fast internet rental Tyler",
      "family vacation rental Tyler TX",
      "book direct Tyler Texas",
      "Rose City Stays",
    ],
  },

  // ── 7. Azalea Spring Cottage ──────────────────────────────────────────────
  "azalea-spring-cottage": {
    title: "Azalea Spring Cottage — Midtown Tyler | Rose City Stays",
    description:
      "Stay at Azalea Spring Cottage, a remodeled 3BR cottage in Midtown Tyler. Sleeps 6. Explore listing amenities and book direct with Rose City Stays.",
    keywords: [
      "Azalea Spring Cottage Tyler TX",
      "Tyler Texas cottage rental",
      "Midtown Tyler cottage rental",
      "sleeps 6 Tyler TX",
      "furnished cottage Tyler Texas",
      "3 bedroom Midtown Tyler",
      "Rose City Stays",
    ],
  },

  // ── 8. Noir at Hollytree ──────────────────────────────────────────────────
  "noir-hollytree": {
    title: "Noir at Hollytree — Stylish Tyler TX Townhome",
    description:
      "Stay at Noir at Hollytree, a modern 3BR townhome in Tyler, TX. Sleeps 7. Explore listing amenities and availability, then book direct with Rose City Stays.",
    keywords: [
      "Noir Hollytree Tyler TX",
      "stylish townhome Tyler Texas",
      "Hollytree rental Tyler TX",
      "modern short-term rental Tyler",
      "3 bedroom townhome Tyler TX",
      "sleeps 7 Tyler TX",
      "Rose City Stays",
    ],
  },

  // ── 9. Azul at Hollytree (King Bed) ──────────────────────────────────────
  "hollytree-king-bed": {
    title: "Azul at Hollytree — King Bed Townhouse | Tyler TX",
    description:
      "Stay at Azul at Hollytree, a bright 3BR Tyler townhouse with a king bed. Sleeps 6. Review listing amenities and book direct with Rose City Stays.",
    keywords: [
      "Hollytree king bed rental Tyler",
      "Azul Hollytree Tyler TX",
      "townhouse rental Tyler TX",
      "king bed short-term rental Tyler",
      "3 bedroom Hollytree Tyler",
      "book direct Tyler Texas",
      "Rose City Stays",
    ],
  },

  // ── 10. Hollytree Townhouse ───────────────────────────────────────────────
  "hollytree-townhouse": {
    title: "Hollytree Townhouse — King Bed Tyler TX Rental",
    description:
      "Stay at Hollytree Townhouse, a refined 3BR Tyler townhouse with a king bed and elegant decor. Sleeps 7. Review your final quote and book direct.",
    keywords: [
      "Hollytree Townhouse Tyler TX",
      "king bed townhouse Tyler Texas",
      "furnished rental Tyler TX",
      "Hollytree short-term rental",
      "3 bedroom Tyler TX townhouse",
      "book direct Tyler Texas",
      "Rose City Stays",
    ],
  },

  // ── 11. Cozy 3BR ──────────────────────────────────────────────────────────
  "cozy-3-bedrooms-walk-to-hospitals-downtown-stanleys": {
    title: "Cozy 3BR in Midtown Tyler | Rose City Stays",
    description:
      "Stay in a cozy 3BR Midtown Tyler home with 3 king beds. Sleeps 6. Review amenities and availability for your medical, business or family stay. Book direct.",
    keywords: [
      "Tyler TX furnished rental",
      "Tyler Texas vacation rental",
      "3 king beds Tyler TX",
      "Midtown Tyler short-term rental",
      "travel nurse housing Tyler TX",
      "3 bedroom Tyler TX",
      "Rose City Stays",
    ],
  },
};
