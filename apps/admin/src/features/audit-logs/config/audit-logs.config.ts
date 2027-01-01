/**
 * Entity list configuration for the security log viewer (SPEC-162).
 *
 * Admin-change auditing uses an enriched response and its own screen. The
 * security viewer keeps its existing filters and security-event columns.
 *
 * Only `loggedAt` and `severity` are sortable — those are the only fields
 * whitelisted by the API routes. Search is disabled (entries are not
 * text-searchable via the API). Grid view is disabled (dense tabular data).
 */

import { AuditLogEntrySchema } from '@repo/schemas';
import type { z } from 'zod';
import { createEntityListPage } from '@/components/entity-list';
import type { EntityConfig } from '@/components/entity-list/types';
import { EntityType } from '@/components/table/DataTable';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';
import { AuditReferences } from '../components/AuditReferences';
import { createAuditLogsColumns } from './audit-logs.columns';

/** Inferred item type from the canonical schema. */
export type AuditLogItem = z.infer<typeof AuditLogEntrySchema>;

/** Parameters that differentiate the two log viewers. */
interface AuditLogsConfigInput {
    /** Unique entity-list name. */
    name: string;
    /** i18n entity key (`admin-entities.entities.<entityKey>`). */
    entityKey: string;
    /** API endpoint backing the list. */
    apiEndpoint: string;
    /** Route base path. */
    basePath: string;
}

/**
 * Builds an EntityConfig for an audit/security log viewer.
 *
 * @param input - The differentiating parameters (name, entityKey, endpoint, path).
 * @returns A fully configured EntityConfig.
 */
function makeAuditLogsConfig(input: AuditLogsConfigInput): EntityConfig<AuditLogItem> {
    return {
        name: input.name,
        entityKey: input.entityKey,
        entityType: EntityType.TAG, // Closest available generic type; no LOG type exists

        apiEndpoint: input.apiEndpoint,
        basePath: input.basePath,

        // TYPE-WORKAROUND: AuditLogEntrySchema carries Zod-branded effects; the structural
        // shape is fully compatible with EntityConfig<AuditLogItem>.
        listItemSchema: AuditLogEntrySchema as unknown as z.ZodSchema<AuditLogItem>,

        // Disable search — the API does not support free-text search
        searchConfig: {
            enabled: false,
            minChars: 99,
            debounceMs: 0
        },

        // Table-only view
        viewConfig: {
            defaultView: 'table',
            allowViewToggle: false
        },

        paginationConfig: {
            defaultPageSize: 50,
            // A row can resolve both an actor and a target in the 100-reference batch.
            allowedPageSizes: [20, 50]
        },

        // Default sort: newest first
        defaultSort: { id: 'loggedAt', desc: true },

        // Read-only list — no create button
        layoutConfig: {
            showBreadcrumbs: true,
            showCreateButton: false
        },

        filterBarConfig: {
            filters: [
                {
                    type: 'select',
                    paramKey: 'severity',
                    labelKey: 'admin-filters.auditLog.severity.label',
                    options: [
                        { value: 'critical', labelKey: 'admin-filters.auditLog.severity.critical' },
                        { value: 'info', labelKey: 'admin-filters.auditLog.severity.info' }
                    ]
                },
                {
                    type: 'text',
                    paramKey: 'eventType',
                    labelKey: 'admin-filters.auditLog.eventType.label',
                    placeholderKey: 'admin-filters.auditLog.eventType.placeholder',
                    debounceMs: 400,
                    maxLength: 50
                },
                {
                    type: 'text',
                    paramKey: 'actorId',
                    labelKey: 'admin-filters.auditLog.actorId.label',
                    placeholderKey: 'admin-filters.auditLog.actorId.placeholder',
                    debounceMs: 400
                },
                {
                    type: 'date-range',
                    paramKey: 'loggedAt',
                    labelKey: 'admin-filters.auditLog.loggedAt.label',
                    paramKeyFrom: 'fromDate',
                    paramKeyTo: 'toDate'
                }
            ]
        },

        createColumns: createAuditLogsColumns,
        ResultsScope: AuditReferences
    };
}

/** EntityConfig for the security-log viewer (auth events). */
export const securityLogsConfig: EntityConfig<AuditLogItem> = makeAuditLogsConfig({
    name: 'securityLogs',
    entityKey: 'securityLog',
    apiEndpoint: '/api/v1/admin/security-logs',
    basePath: ADMIN_ROUTES.securityLogs.list
});

const securityPage = createEntityListPage(securityLogsConfig);

export const SecurityLogsPageComponent = securityPage.component;
export const SecurityLogsRoute = securityPage.route;
