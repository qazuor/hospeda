/**
 * Admin commercial proposal router (HOS-3284), mounted at
 * `/api/v1/admin/commercial-proposals`. Fixed paths such as `/options` are
 * mounted before `/{id}`, so they are never read as an id.
 *
 * @module routes/commercial-proposals/admin
 */

import { createRouter } from '../../../utils/create-app';
import {
    adminCreateProposalRoute,
    adminDiscardProposalDraftRoute,
    adminSaveProposalDraftRoute
} from './drafts';
import { adminProposalOptionsRoute } from './options';

/** `/api/v1/admin/commercial-proposals`. */
export const commercialProposalAdminRoutes = createRouter()
    .route('/', adminProposalOptionsRoute)
    .route('/', adminCreateProposalRoute)
    .route('/', adminSaveProposalDraftRoute)
    .route('/', adminDiscardProposalDraftRoute);
