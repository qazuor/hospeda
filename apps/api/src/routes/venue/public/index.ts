/**
 * Public venue routes (T-042)
 * Routes that do not require authentication.
 *
 * NOTE: Routes with path params that could conflict with named sub-paths (e.g.
 * /slug/:slug, /destination/:id) are registered BEFORE the /:id catch-all to
 * ensure Hono resolves them correctly.
 */
import { VenuePublicListItemSchema } from '@repo/schemas';
import { createRouter } from '../../../utils/create-app';
import { createListingDiscoveryRoutes } from '../../listing-discovery';
import { publicGetVenuesByDestinationRoute } from './getByDestination';
import { publicGetVenueByIdRoute } from './getById';
import { publicGetVenueBySlugRoute } from './getBySlug';
import { publicGetVenueFaqsRoute } from './getFaqs';
import { publicGetVenueFilterOptionsRoute } from './getFilterOptions';
import { publicGetVenuePromotionsRoute } from './getPromotions';
import { publicGetVenueReservationAvailabilityRoute } from './getReservationAvailability';
import { publicListVenueReviewsRoute } from './getReviews';
import { publicListVenuesRoute } from './list';

const app = createRouter();
const discovery = createListingDiscoveryRoutes({
    vertical: 'venue',
    cardSchema: VenuePublicListItemSchema
});

app.route('/', discovery.similar);
app.route('/', discovery.nearbyPois);
app.route('/', discovery.topRated);

// GET /slug/:slug — Must be before /:id to avoid /:id catching "slug" as a UUID.
app.route('/', publicGetVenueBySlugRoute);

// GET /destination/:destinationId — Must be before /:id.
app.route('/', publicGetVenuesByDestinationRoute);

// GET / — List venue listings.
app.route('/', publicListVenuesRoute);

// GET /filter-options — Must be before /:id.
app.route('/', publicGetVenueFilterOptionsRoute);

// GET /:id — Get by ID (catch-all param route).
app.route('/', publicGetVenueByIdRoute);

// List approved reviews for a venue.
app.route('/', publicListVenueReviewsRoute);

// List FAQs for a venue.
app.route('/', publicGetVenueFaqsRoute);

// Venue promotions must be registered before the `/{id}` catch-all.
app.route('/', publicGetVenuePromotionsRoute);

// Table / VIP availability (HOS-2275): `{ date, available }` only.
app.route('/', publicGetVenueReservationAvailabilityRoute);

export { app as publicVenueRoutes };
