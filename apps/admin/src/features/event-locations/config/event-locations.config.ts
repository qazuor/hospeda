import type { z } from 'zod';
import { createEntityListPage } from '@/components/entity-list';
import type { EntityConfig } from '@/components/entity-list/types';
import { EntityType } from '@/components/table/DataTable';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';
import {
    type EventLocation,
    EventLocationListItemSchema
} from '../schemas/event-locations.schemas';
import { createEventLocationsColumns } from './event-locations.columns';

export const eventLocationsConfig: EntityConfig<EventLocation> = {
    name: 'event-locations',
    entityKey: 'eventLocation',
    entityType: EntityType.EVENT_LOCATION,

    // API
    apiEndpoint: '/api/v1/admin/event-locations',

    // Filter bar configuration
    filterBarConfig: {
        filters: [
            {
                paramKey: 'includeDeleted',
                labelKey: 'admin-filters.includeDeleted.label',
                type: 'boolean',
                order: 99
            }
        ]
    },

    // Routes
    basePath: ADMIN_ROUTES.eventLocations.list,
    detailPath: '/contenido/lugares/[id]',

    // Schemas - Use type assertion for Zod version compatibility
    // TYPE-WORKAROUND: EntityConfig generic narrows the schema to z.ZodSchema<EventLocation>, but EventLocationListItemSchema carries branded effects from @repo/schemas; structurally compatible, brand-only mismatch.
    listItemSchema: EventLocationListItemSchema as unknown as z.ZodSchema<EventLocation>,

    // Search configuration
    searchConfig: {
        minChars: 2,
        debounceMs: 300,
        enabled: true
    },

    // View configuration
    viewConfig: {
        defaultView: 'table',
        allowViewToggle: true,
        gridConfig: {
            maxFields: 8,
            columns: {
                mobile: 1,
                tablet: 2,
                desktop: 3
            }
        }
    },

    // Pagination configuration
    paginationConfig: {
        defaultPageSize: 25,
        allowedPageSizes: [10, 25, 50, 100]
    },

    // Layout configuration
    layoutConfig: {
        showBreadcrumbs: true,
        showCreateButton: true,
        createButtonPath: ADMIN_ROUTES.eventLocations.create
    },

    // Columns
    createColumns: createEventLocationsColumns
};

const { component, route } = createEntityListPage(eventLocationsConfig);

export { component as EventLocationsPageComponent, route as EventLocationsRoute };
