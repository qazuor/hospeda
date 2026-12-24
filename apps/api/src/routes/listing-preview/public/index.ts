import { createRouter } from '../../../utils/create-app';
import { publicListingPreviewViewRoute } from './view';

const app = createRouter();

app.route('/', publicListingPreviewViewRoute);

export { app as publicListingPreviewRoutes };
