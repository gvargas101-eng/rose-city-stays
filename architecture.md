# Rose City Stays architecture

The existing website uses React 19, TypeScript, Tailwind and Wouter in `client/`, with Express/tRPC and Drizzle/MySQL in `server/` and `drizzle/`. The managed server listens on port 3000. Hostaway and Stripe integrations, database schemas, authentication, and production configuration are unchanged by listing sharing.

Public property identity is the slug used by `/property/:id`; page loading maps database records back to that public identity. The active database collection remains authoritative. Existing property-specific SEO and social metadata are reused without modifying them.

## Listing sharing

`client/src/lib/propertySharing.ts` owns canonical public link generation and native-share/clipboard fallback behavior. `client/src/components/ShareListingButton.tsx` owns accessible button state, accurate success feedback and a selectable-link fallback dialog. `PropertyCard.tsx` renders the action outside its navigation link, and `PropertyDetail.tsx` presents the same control above the gallery beside the back navigation.

Reuse the current Rose City Luxe colors, typography, outlined buttons, Lucide icons and shared dialog primitives. No new visual assets or dependencies are required. Browser APIs are called only from explicit user interaction; server rendering must remain safe. Public sharing has no server or database write path.

Targeted tests cover native sharing, cancellation/fallback behavior, public URL identity and listing integration. Existing build and TypeScript checks remain the delivery gates. The canonical main push saves the checkpoint and uses the already-authorized automatic publication setting; the connected GitHub repository remains a mirror.
