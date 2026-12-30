/**
 * Factory functions for creating reusable entity components, hooks, and utilities
 *
 * These factories follow the pattern used throughout the admin app to reduce
 * boilerplate and ensure consistency across entity management.
 */

export { createEntityApi } from '@/components/entity-list/api/createEntityApi';
export { createEntityListPage } from '@/components/entity-list/EntityListPage';
// Re-export existing factories from other locations for convenience
export { createEntityQueryKeys } from '@/lib/query-keys/factory';
// Entity Hooks Factory
export {
    createEntityHooks,
    type EntityHooks,
    type EntityHooksConfig
} from './createEntityHooks';
// Entity Routes Factory
export {
    type CreateEntityPageHook,
    createEntityLoader,
    createErrorComponent,
    createPendingComponent,
    createRouteComponents,
    type EntityPageHookConfig,
    RouteComponents
} from './createEntityRoutes.tsx';
