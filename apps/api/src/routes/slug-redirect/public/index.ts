/**
 * Public retired-slug redirect routes (HOS-3080).
 */
import { createRouter } from '../../../utils/create-app';
import { publicResolveSlugRedirectRoute } from './resolve';

const publicRouter = createRouter();

publicRouter.route('/', publicResolveSlugRedirectRoute);

export { publicRouter as publicSlugRedirectRoutes };
