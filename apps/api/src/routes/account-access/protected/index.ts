import { createRouter } from '../../../utils/create-app';
import { accountAccessHistoryRoute, revokeOwnAccountAccessRoute } from './history';
import {
    approveAccountAccessRoute,
    assignAccountAccessRoute,
    listAccountAccessRoute,
    rejectAccountAccessRoute,
    revokeAccountAccessRoute
} from './manager';
import { enterAccountRoute, listMyAccountAccessRoute, requestAccountAccessRoute } from './operator';

const app = createRouter();
app.route('/', accountAccessHistoryRoute);
app.route('/', revokeOwnAccountAccessRoute);
app.route('/', approveAccountAccessRoute);
app.route('/', assignAccountAccessRoute);
app.route('/', listAccountAccessRoute);
app.route('/', rejectAccountAccessRoute);
app.route('/', revokeAccountAccessRoute);
app.route('/', enterAccountRoute);
app.route('/', listMyAccountAccessRoute);
app.route('/', requestAccountAccessRoute);

/** Access to customers' accounts (HOS-354): `/api/v1/protected/account-access`. */
export const protectedAccountAccessRoutes = app;
