import { createRouter } from '../../../utils/create-app.js';
import { adminListPendingListingPhotosRoute } from './list-pending.js';

const router = createRouter();
router.route('/', adminListPendingListingPhotosRoute);

/** Router mounted at `/api/v1/admin/listing-photos`. */
export { router as adminListingPhotoRoutes };
