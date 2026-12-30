import { createRouter } from '../../../utils/create-app';
import { outgoingMailDetailRoute, outgoingMailListRoute } from './list';
import { outgoingMailSummaryRoute } from './summary';

/** Administrative outgoing-mail reads. */
export const adminOutgoingMailRoutes = createRouter();
adminOutgoingMailRoutes.route('/', outgoingMailListRoute);
adminOutgoingMailRoutes.route('/', outgoingMailSummaryRoute);
adminOutgoingMailRoutes.route('/', outgoingMailDetailRoute);
