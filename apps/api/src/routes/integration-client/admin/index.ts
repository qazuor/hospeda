/**
 * Admin router of outbound integration clients (HOS-2780), mounted by
 * `routes/index.ts` at `/api/v1/admin/integrations/clients`.
 *
 * @module routes/integration-client/admin
 */

import { createRouter } from '../../../utils/create-app';
import {
    adminCreateIntegrationClientRoute,
    adminListIntegrationClientsRoute,
    adminRotateIntegrationClientKeyRoute,
    adminRotateIntegrationClientSecretRoute,
    adminUpdateIntegrationClientRoute
} from './clients';

/** `/api/v1/admin/integrations/clients`. */
export const adminIntegrationClientRoutes = createRouter()
    .route('/', adminListIntegrationClientsRoute)
    .route('/', adminCreateIntegrationClientRoute)
    .route('/', adminRotateIntegrationClientKeyRoute)
    .route('/', adminRotateIntegrationClientSecretRoute)
    .route('/', adminUpdateIntegrationClientRoute);
