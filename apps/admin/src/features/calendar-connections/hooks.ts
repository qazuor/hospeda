import {
    AdminCalendarRetryResultSchema,
    CalendarConnectionAdminFilterSchema,
    CalendarConnectionAdminSchema,
    type CalendarProviderToken,
    CalendarSyncStatusEnum,
    createPaginatedResponseSchema
} from '@repo/schemas';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { fetchApi } from '@/lib/api/client';

const rowSchema = CalendarConnectionAdminSchema.extend({ lastSyncAt: z.iso.datetime().nullable() });
const pageSchema = createPaginatedResponseSchema(rowSchema).shape.data;

/** The safe calendar metadata returned over HTTP. */
export type CalendarRow = z.output<typeof rowSchema>;

/** URL filters; `all` distinguishes explicitly unfiltered from opening the screen. */
export const calendarSearchSchema = CalendarConnectionAdminFilterSchema.pick({
    provider: true,
    isActive: true
}).extend({
    status: z
        .union([z.enum(CalendarSyncStatusEnum), z.literal('all')])
        .default(CalendarSyncStatusEnum.ERROR),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25)
});

/** Search defaults for navigation and filter reset. */
export const calendarSearchDefaults = calendarSearchSchema.parse({});

/** Lists connections in the server's failure-first order. */
export function useCalendarConnections({
    search
}: {
    readonly search: z.output<typeof calendarSearchSchema>;
}) {
    return useQuery({
        queryKey: ['calendar-connections', 'list', search],
        placeholderData: keepPreviousData,
        queryFn: async ({ signal }) => {
            const params = new URLSearchParams({
                page: String(search.page),
                pageSize: String(search.pageSize)
            });
            if (search.status !== 'all') params.set('status', search.status);
            if (search.provider) params.set('provider', search.provider);
            if (search.isActive !== undefined) params.set('isActive', String(search.isActive));
            return (
                await fetchApi({
                    path: `/api/v1/admin/accommodation-calendars?${params}`,
                    signal,
                    schema: pageSchema
                })
            ).data;
        }
    });
}

/** Retries exactly one provider connection and rereads the server-owned row data. */
export function useRetryCalendarConnection() {
    const client = useQueryClient();
    return useMutation({
        meta: { errorNotice: 'silent' },
        mutationFn: async ({
            accommodationId,
            provider
        }: {
            readonly accommodationId: string;
            readonly provider: CalendarProviderToken;
        }) =>
            (
                await fetchApi({
                    path: `/api/v1/admin/accommodation-calendars/${encodeURIComponent(accommodationId)}/sync`,
                    method: 'POST',
                    body: { provider },
                    schema: AdminCalendarRetryResultSchema
                })
            ).data,
        onSuccess: () => client.invalidateQueries({ queryKey: ['calendar-connections', 'list'] })
    });
}
