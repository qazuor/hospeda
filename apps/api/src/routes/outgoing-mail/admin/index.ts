import { createRouter } from '../../../utils/create-app';
import { outgoingMailDetailRoute, outgoingMailListRoute } from './list';

/** Administrative outgoing-mail reads. */
export const adminOutgoingMailRoutes = createRouter();
adminOutgoingMailRoutes.route('/', outgoingMailListRoute);
adminOutgoingMailRoutes.route('/', outgoingMailDetailRoute);
