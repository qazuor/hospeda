import { VerticalEnum } from '@repo/schemas';
import { createRouter } from '../../../utils/create-app';
import { createListingPreviewLinkRoutes } from './preview-link';

const createPreviewLinkRouter = (args: Parameters<typeof createListingPreviewLinkRoutes>[0]) => {
    const app = createRouter();
    const routes = createListingPreviewLinkRoutes(args);
    app.route('/', routes.status);
    app.route('/', routes.issue);
    app.route('/', routes.revoke);
    return app;
};

/** Preview link of an accommodation (HOS-354). */
export const ownerAccommodationPreviewLinkRoutes = createPreviewLinkRouter({
    vertical: VerticalEnum.ACCOMMODATION,
    tag: 'Accommodations'
});

/** Preview link of a venue (HOS-354). */
export const ownerVenuePreviewLinkRoutes = createPreviewLinkRouter({
    vertical: VerticalEnum.VENUE,
    tag: 'Venues'
});

/** Preview link of an experience (HOS-354). */
export const ownerExperiencePreviewLinkRoutes = createPreviewLinkRouter({
    vertical: VerticalEnum.EXPERIENCE,
    tag: 'Experiences'
});
