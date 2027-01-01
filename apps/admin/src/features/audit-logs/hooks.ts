import {
    AuditLogEntryFilterSchema,
    AuditLogFacetsSchema,
    AuditLogListItemSchema,
    createPaginatedResponseSchema
} from '@repo/schemas';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { fetchApi } from '@/lib/api/client';

/** Keeps dates as calendar dates in shared URLs. */
export const auditSearchSchema = AuditLogEntryFilterSchema.extend({
    fromDate: z.iso.date().optional(),
    toDate: z.iso.date().optional()
});
/** Defaults for the admin change list. */
export const auditSearchDefaults = auditSearchSchema.parse({});
type AuditSearch = z.output<typeof auditSearchSchema>;
const pageSchema = createPaginatedResponseSchema(AuditLogListItemSchema).shape.data;

/** Loads one server-filtered page of enriched audit records. */
export function useAuditChanges({ search }: { readonly search: AuditSearch }) {
    return useQuery({
        queryKey: ['audit-logs', search],
        placeholderData: keepPreviousData,
        queryFn: async ({ signal }) => {
            const params = new URLSearchParams();
            if (search.eventType) params.set('eventType', search.eventType);
            if (search.severity) params.set('severity', search.severity);
            if (search.actorId) params.set('actorId', search.actorId);
            if (search.entity) params.set('entity', search.entity);
            if (search.action) params.set('action', search.action);
            if (search.targetId) params.set('targetId', search.targetId);
            if (search.subjectId) params.set('subjectId', search.subjectId);
            if (search.fromDate) params.set('fromDate', `${search.fromDate}T00:00:00.000-03:00`);
            if (search.toDate) params.set('toDate', `${search.toDate}T23:59:59.999-03:00`);
            if (search.sort) params.set('sort', search.sort);
            params.set('page', String(search.page));
            params.set('pageSize', String(search.pageSize));
            return (
                await fetchApi({
                    path: `/api/v1/admin/audit-logs?${params}`,
                    schema: pageSchema,
                    signal
                })
            ).data;
        }
    });
}

/** Reads actual recorded action and entity filter options. */
export function useAuditFacets() {
    return useQuery({
        queryKey: ['audit-logs', 'facets'],
        queryFn: async ({ signal }) =>
            (
                await fetchApi({
                    path: '/api/v1/admin/audit-logs/facets',
                    schema: AuditLogFacetsSchema,
                    signal
                })
            ).data
    });
}
