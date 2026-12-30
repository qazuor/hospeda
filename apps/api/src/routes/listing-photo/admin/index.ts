import { createRouter } from '../../../utils/create-app.js';
import { adminListPendingListingPhotosRoute } from './list-pending.js';
import { adminModerateListingPhotoRoute } from './moderate.js';

const router = createRouter();
router.route('/', adminListPendingListingPhotosRoute);
router.route('/', adminModerateListingPhotoRoute);

/** Router mounted at `/api/v1/admin/listing-photos`. */
export { router as adminListingPhotoRoutes };
