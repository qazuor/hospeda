import {
    createPaginatedResponseSchema,
    OutgoingMailFilterSchema,
    OutgoingMailSchema,
    OutgoingMailTimelineItemSchema
} from '@repo/schemas';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { fetchApi } from '@/lib/api/client';

const mailSchema = OutgoingMailSchema.omit({ providerMessageId: true }).extend({
    createdAt: z.iso.datetime(),
    sentAt: z.iso.datetime().nullable(),
    deliveryAt: z.iso.datetime().nullable(),
    templateName: z.string()
});
const pageSchema = createPaginatedResponseSchema(mailSchema).shape.data;
const detailSchema = mailSchema.extend({
    timeline: z.array(OutgoingMailTimelineItemSchema.extend({ at: z.iso.datetime() }))
});

/** Optional deep link to a single mail. */
export const mailDetailSearchSchema = z.object({ mail: OutgoingMailSchema.shape.id.optional() });

/** Reads only the selected message's safe metadata and timeline. */
export function useOutgoingMailDetail({ id }: { readonly id: string }) {
    return useQuery({
        queryKey: ['outgoing-mail', 'detail', id],
        queryFn: async ({ signal }) =>
            (
                await fetchApi({
                    path: `/api/v1/admin/outgoing-mail/${encodeURIComponent(id)}`,
                    signal,
                    schema: detailSchema
                })
            ).data
    });
}

/** Mail metadata as serialized by the admin endpoint. */
export type MailRow = z.output<typeof mailSchema>;

/** Validated list search with calendar dates kept as strings in the URL. */
export const mailSearchSchema = OutgoingMailFilterSchema.extend({
    fromDate: z.iso.date().optional(),
    toDate: z.iso.date().optional()
});

/** Search accepted by the outgoing mail list. */
export type MailSearch = z.output<typeof mailSearchSchema>;

/** Defaults for paging and filter reset. */
export const mailSearchDefaults = mailSearchSchema.parse({});

/** Reads one page in the API's newest-first order. */
export function useOutgoingMail({ search }: { readonly search: MailSearch }) {
    return useQuery({
        queryKey: ['outgoing-mail', 'list', search],
        placeholderData: keepPreviousData,
        queryFn: async ({ signal }) => {
            const params = new URLSearchParams();
            if (search.recipient) params.set('recipient', search.recipient.trim().toLowerCase());
            if (search.recipientUserId) params.set('recipientUserId', search.recipientUserId);
            if (search.templateId) params.set('templateId', search.templateId);
            if (search.status) params.set('status', search.status);
            if (search.source) params.set('source', search.source);
            if (search.fromDate) params.set('fromDate', `${search.fromDate}T00:00:00.000-03:00`);
            if (search.toDate) params.set('toDate', `${search.toDate}T23:59:59.999-03:00`);
            params.set('page', String(search.page));
            params.set('pageSize', String(search.pageSize));
            return (
                await fetchApi({
                    path: `/api/v1/admin/outgoing-mail?${params}`,
                    signal,
                    schema: pageSchema
                })
            ).data;
        }
    });
}
