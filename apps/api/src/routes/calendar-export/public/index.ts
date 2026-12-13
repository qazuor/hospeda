import { createRouter } from '../../../utils/create-app';
import { publicCalendarExportFeedRoute, publicCalendarExportMissingTokenRoute } from './feed';

const app = createRouter();

app.route('/', publicCalendarExportMissingTokenRoute);
app.route('/', publicCalendarExportFeedRoute);

export { app as publicCalendarExportRoutes };
