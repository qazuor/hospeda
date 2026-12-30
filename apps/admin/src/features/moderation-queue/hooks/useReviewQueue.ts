import { ModerationStatusEnumSchema, PermissionEnum } from '@repo/schemas';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { fetchApi, paginatedSchema } from '@/lib/api/client';
import type { ModerationDecisionInput } from '../types';
import { keepPreviousPage } from '../utils/keep-previous-page';
import { useModerationDecision } from './useModerationDecision';

/** URL filters for the implemented review types. */
export const reviewQueueSearch = z.object({
    tipo: z.enum(['destinos', 'alojamientos']).catch('destinos'),
    estado: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'todas']).catch('PENDING'),
    destinationId: z.uuid().optional().catch(undefined),
    accommodationId: z.uuid().optional().catch(undefined),
    page: z.number().int().positive().catch(1)
});

/** Endpoints, permissions and target links by supported review type. */
export const reviewTypes = {
    destinos: {
        collection: 'destinations',
        filter: 'destinationId',
        name: 'destination',
        targetPath: '/catalogo/destinos',
        view: PermissionEnum.DESTINATION_REVIEW_VIEW,
        moderate: PermissionEnum.DESTINATION_REVIEW_MODERATE
    },
    alojamientos: {
        collection: 'accommodations',
        filter: 'accommodationId',
        name: 'accommodation',
        targetPath: '/accommodations',
        view: PermissionEnum.ACCOMMODATION_REVIEW_VIEW,
        moderate: PermissionEnum.ACCOMMODATION_REVIEW_MODERATE
    }
} as const;

const decisionResult = z.object({ id: z.uuid(), moderationState: ModerationStatusEnumSchema });
const target = z.object({ name: z.string() }).nullish();
const row = decisionResult.extend({
    title: z.string().nullish(),
    content: z.string().nullish(),
    averageRating: z.number(),
    createdAt: z.string(),
    user: z.object({ displayName: z.string().nullish() }).nullish()
});
const lists = {
    destinos: paginatedSchema(row.extend({ destinationId: z.uuid(), destination: target })),
    alojamientos: paginatedSchema(row.extend({ accommodationId: z.uuid(), accommodation: target }))
};

/** Generic presentation shared by destination and accommodation reviews. */
export interface ReviewQueueItem {
    readonly id: string;
    readonly title: string | null | undefined;
    readonly content: string | null | undefined;
    readonly rating: number;
    readonly authorName: string | null | undefined;
    readonly createdAt: string;
    readonly moderationState: z.infer<typeof ModerationStatusEnumSchema>;
    readonly target: { readonly label: string | undefined; readonly href: string };
}

/** The filter names are literal in each function: `check:admin-api-contracts` reads them. */
interface ListRequest {
    readonly page: number;
    readonly state: string | undefined;
    readonly targetId: string | undefined;
    readonly signal: AbortSignal;
}

function fetchDestinationReviews({ page, state, targetId, signal }: ListRequest) {
    const params = new URLSearchParams({
        page: String(page),
        pageSize: '20',
        sort: 'createdAt:asc'
    });
    if (state) params.set('moderationState', state);
    if (targetId) params.set('destinationId', targetId);
    return fetchApi({
        path: `/api/v1/admin/destinations/reviews?${params}`,
        signal,
        schema: lists.destinos
    });
}

function fetchAccommodationReviews({ page, state, targetId, signal }: ListRequest) {
    const params = new URLSearchParams({
        page: String(page),
        pageSize: '20',
        sort: 'createdAt:asc'
    });
    if (state) params.set('moderationState', state);
    if (targetId) params.set('accommodationId', targetId);
    return fetchApi({
        path: `/api/v1/admin/accommodations/reviews?${params}`,
        signal,
        schema: lists.alojamientos
    });
}

/** Fetches reviews and refreshes the queue after a decision or a concurrent edit. */
export function useReviewQueue({
    search,
    enabled
}: {
    readonly search: z.infer<typeof reviewQueueSearch>;
    readonly enabled: boolean;
}) {
    const { tipo, estado, page } = search;
    const config = reviewTypes[tipo];
    const targetId = search[config.filter];
    const queryKey = ['review-queue', tipo, estado, targetId] as const;
    const base = `/api/v1/admin/${config.collection}/reviews`;
    const query = useQuery({
        queryKey: [...queryKey, page],
        enabled,
        placeholderData: keepPreviousPage({ queryKey }),
        queryFn: async ({ signal }) => {
            const state = estado === 'todas' ? undefined : estado;
            const request = { page, state, targetId, signal };
            const { data } =
                tipo === 'destinos'
                    ? await fetchDestinationReviews(request)
                    : await fetchAccommodationReviews(request);
            const items: ReviewQueueItem[] = data.items.map((item) => {
                const [id, label] =
                    'destinationId' in item
                        ? [item.destinationId, item.destination?.name]
                        : [item.accommodationId, item.accommodation?.name];
                return {
                    id: item.id,
                    title: item.title,
                    content: item.content,
                    rating: item.averageRating,
                    authorName: item.user?.displayName,
                    createdAt: item.createdAt,
                    moderationState: item.moderationState,
                    target: { label, href: `${config.targetPath}/${id}` }
                };
            });
            return { items, pagination: data.pagination };
        }
    });
    const decisions = useModerationDecision({
        queryKey: ['review-queue', tipo],
        mutationFn: ({ item, decision, reason }: ModerationDecisionInput<ReviewQueueItem>) =>
            fetchApi({
                path: `${base}/${item.id}/moderate`,
                method: 'POST',
                body: { decision, reason, expectedState: item.moderationState },
                schema: decisionResult
            })
    });
    return { query, decisions };
}
