import { createRouter } from '../../../utils/create-app';
import { publicCalendarExportFeedRoute } from './feed';

const app = createRouter();

app.route('/', publicCalendarExportFeedRoute);

export { app as publicCalendarExportRoutes };
