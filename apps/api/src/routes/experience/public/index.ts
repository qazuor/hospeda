/**
 * Public experience routes (T-019)
 * Routes that do not require authentication.
 *
 * NOTE: Routes with path params that could conflict with named sub-paths (e.g.
 * /slug/:slug, /destination/:id) are registered BEFORE the /:id catch-all to
 * ensure Hono resolves them correctly.
 */
import { ExperiencePublicListItemSchema } from '@repo/schemas';
import { createRouter } from '../../../utils/create-app';
import { createListingDiscoveryRoutes } from '../../listing-discovery';
import { publicListDeparturesRoute } from './departures';
import { publicGetExperiencesByDestinationRoute } from './getByDestination';
import { publicGetExperienceByIdRoute } from './getById';
import { publicGetExperienceBySlugRoute } from './getBySlug';
import { publicGetExperienceFaqsRoute } from './getFaqs';
import { publicGetExperienceFilterOptionsRoute } from './getFilterOptions';
import { publicGetExperiencePromotionsRoute } from './getPromotions';
import { publicListExperienceReviewsRoute } from './getReviews';
import { publicListExperiencesRoute } from './list';

const app = createRouter();
app.route('/', publicListDeparturesRoute);
const discovery = createListingDiscoveryRoutes({
    vertical: 'experience',
    cardSchema: ExperiencePublicListItemSchema
});

app.route('/', discovery.similar);
app.route('/', discovery.nearbyPois);
app.route('/', discovery.topRated);

// GET /slug/:slug — Must be before /:id to avoid /:id catching "slug" as a UUID.
app.route('/', publicGetExperienceBySlugRoute);

// GET /destination/:destinationId — Must be before /:id.
app.route('/', publicGetExperiencesByDestinationRoute);

// GET / — List experience listings.
app.route('/', publicListExperiencesRoute);

// GET /filter-options — Must be before /:id.
app.route('/', publicGetExperienceFilterOptionsRoute);

// GET /:id — Get by ID (catch-all param route).
app.route('/', publicGetExperienceByIdRoute);

// GET /:experienceId/reviews — List approved reviews.
app.route('/', publicListExperienceReviewsRoute);

// GET /:experienceId/faqs — List FAQs.
app.route('/', publicGetExperienceFaqsRoute);

// GET /:experienceId/promotions — Current promotions of a published experience (HOS-2705).
app.route('/', publicGetExperiencePromotionsRoute);

export { app as publicExperienceRoutes };
