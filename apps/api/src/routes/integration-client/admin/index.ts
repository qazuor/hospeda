/**
 * Admin routers of outbound integrations (HOS-2780), mounted by `routes/index.ts` at
 * `/api/v1/admin/integrations/clients`, `/deliveries` and `/events`.
 *
 * @module routes/integration-client/admin
 */

import { createRouter } from '../../../utils/create-app';
import {
    adminBackfillIntegrationClientRoute,
    adminCreateIntegrationClientRoute,
    adminListIntegrationClientsRoute,
    adminRotateIntegrationClientKeyRoute,
    adminRotateIntegrationClientSecretRoute,
    adminUpdateIntegrationClientRoute
} from './clients';
import {
    adminListIntegrationDeliveriesRoute,
    adminRequeueIntegrationDeliveriesRoute
} from './deliveries';
import { adminListQuarantinedIntegrationEventsRoute } from './events';

/** `/api/v1/admin/integrations/clients`. */
export const adminIntegrationClientRoutes = createRouter()
    .route('/', adminListIntegrationClientsRoute)
    .route('/', adminCreateIntegrationClientRoute)
    .route('/', adminRotateIntegrationClientKeyRoute)
    .route('/', adminRotateIntegrationClientSecretRoute)
    .route('/', adminUpdateIntegrationClientRoute)
    .route('/', adminBackfillIntegrationClientRoute);

/** `/api/v1/admin/integrations/deliveries`. */
export const adminIntegrationDeliveryRoutes = createRouter()
    .route('/', adminListIntegrationDeliveriesRoute)
    .route('/', adminRequeueIntegrationDeliveriesRoute);

/** `/api/v1/admin/integrations/events`. */
export const adminIntegrationEventRoutes = createRouter().route(
    '/',
    adminListQuarantinedIntegrationEventsRoute
);
