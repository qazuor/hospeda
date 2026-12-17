import { createRouter } from '../../utils/create-app';
import { createDisableReputationRoute } from './admin/disable-reputation';
import { createAddExternalListingRoute } from './protected/addListing';
import { createListExternalListingsRoute } from './protected/listListings';
import { createMasterToggleRoute } from './protected/masterToggle';
import { createRefreshReputationRoute } from './protected/refresh';
import { createRemoveExternalListingRoute } from './protected/removeListing';
import { createReputationStatusRoute } from './protected/reputation-status';
import { createUpdateExternalListingRoute } from './protected/updateListing';
import { createGetExternalReputationRoute } from './public/get-external-reputation';
import { googleReputationRoutes } from './vertical';

/** Compose the three tiers using the accommodation route factories. */
function createGoogleRouters(vertical: keyof typeof googleReputationRoutes) {
    const config = googleReputationRoutes[vertical];
    const owner = createRouter();
    owner.route('/', createListExternalListingsRoute(config));
    owner.route('/', createAddExternalListingRoute(config));
    owner.route('/', createUpdateExternalListingRoute(config));
    owner.route('/', createRemoveExternalListingRoute(config));
    owner.route('/', createRefreshReputationRoute(config));
    owner.route('/', createMasterToggleRoute(config));
    owner.route('/', createReputationStatusRoute(config));
    return {
        owner,
        public: createGetExternalReputationRoute(config),
        admin: createDisableReputationRoute(config)
    };
}

export const venueReputation = createGoogleRouters('venue');
export const experienceReputation = createGoogleRouters('experience');
