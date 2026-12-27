/**
 * Admin commercial proposal router (HOS-3284), mounted at
 * `/api/v1/admin/commercial-proposals`. Fixed paths such as `/options` are
 * mounted before `/{id}`, so they are never read as an id.
 *
 * @module routes/commercial-proposals/admin
 */

import { createRouter } from '../../../utils/create-app';
import { adminGetProposalConversionRoute } from './conversion';
import { adminProposalDetailRoute } from './detail';
import {
    adminCreateProposalRoute,
    adminDiscardProposalDraftRoute,
    adminSaveProposalDraftRoute
} from './drafts';
import { adminPreviewProposalEmailRoute } from './email-preview';
import { adminIssueProposalRoute } from './issue';
import { adminSetProposalLinkedUserRoute } from './linked-user';
import { adminListProposalsRoute } from './list';
import { adminProposalOptionsRoute } from './options';
import { adminClearProposalOutcomeRoute, adminSetProposalOutcomeRoute } from './outcome';
import { adminGetProposalPdfRoute } from './pdf';
import { adminSendProposalRoute } from './send';
import { adminCreateProposalVersionRoute } from './versions';

/** `/api/v1/admin/commercial-proposals`. */
export const commercialProposalAdminRoutes = createRouter()
    .route('/', adminProposalOptionsRoute)
    .route('/', adminListProposalsRoute)
    .route('/', adminCreateProposalRoute)
    .route('/', adminSaveProposalDraftRoute)
    .route('/', adminDiscardProposalDraftRoute)
    .route('/', adminIssueProposalRoute)
    .route('/', adminCreateProposalVersionRoute)
    .route('/', adminSetProposalOutcomeRoute)
    .route('/', adminClearProposalOutcomeRoute)
    .route('/', adminSetProposalLinkedUserRoute)
    .route('/', adminGetProposalPdfRoute)
    .route('/', adminPreviewProposalEmailRoute)
    .route('/', adminSendProposalRoute)
    .route('/', adminGetProposalConversionRoute)
    .route('/', adminProposalDetailRoute);
