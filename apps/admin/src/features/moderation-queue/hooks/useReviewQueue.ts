import { ModerationStatusEnumSchema, PermissionEnum } from '@repo/schemas';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { fetchApi, paginatedSchema } from '@/lib/api/client';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';
import type { ModerationDecisionInput } from '../types';
import { keepPreviousPage } from '../utils/keep-previous-page';
import { useModerationDecision } from './useModerationDecision';

/** URL filters for the implemented review types. */
export const reviewQueueSearch = z.object({
    vista: z.enum(['resenas', 'respuestas']).optional().catch(undefined),
    tipo: z.enum(['destinos', 'alojamientos', 'locales', 'experiencias']).catch('destinos'),
    estado: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'todas']).catch('PENDING'),
    destinationId: z.uuid().optional().catch(undefined),
    accommodationId: z.uuid().optional().catch(undefined),
    venueId: z.uuid().optional().catch(undefined),
    experienceId: z.uuid().optional().catch(undefined),
    page: z.number().int().positive().catch(1)
});

/** Endpoints, permissions and target links by supported review type. */
export const reviewTypes = {
    destinos: {
        collection: 'destinations',
        filter: 'destinationId',
        targetView: PermissionEnum.DESTINATION_VIEW_ALL,
        targetPath: '/catalogo/destinos',
        view: PermissionEnum.DESTINATION_REVIEW_VIEW,
        moderate: PermissionEnum.DESTINATION_REVIEW_MODERATE
    },
    alojamientos: {
        collection: 'accommodations',
        filter: 'accommodationId',
        targetView: PermissionEnum.ACCOMMODATION_VIEW_ALL,
        targetPath: ADMIN_ROUTES.accommodations.list,
        view: PermissionEnum.ACCOMMODATION_REVIEW_VIEW,
        moderate: PermissionEnum.ACCOMMODATION_REVIEW_MODERATE
    },
    locales: {
        collection: 'venues',
        filter: 'venueId',
        targetPath: '/catalogo/comer-y-salir',
        targetView: PermissionEnum.VENUE_VIEW_ALL,
        view: PermissionEnum.VENUE_MODERATE_REVIEW,
        moderate: PermissionEnum.VENUE_MODERATE_REVIEW
    },
    experiencias: {
        collection: 'experiences',
        filter: 'experienceId',
        targetPath: '/catalogo/experiencias',
        targetView: PermissionEnum.EXPERIENCE_VIEW_ALL,
        view: PermissionEnum.EXPERIENCE_MODERATE_REVIEW,
        moderate: PermissionEnum.EXPERIENCE_MODERATE_REVIEW
    }
} as const;

const decisionResult = z.object({ id: z.uuid(), moderationState: ModerationStatusEnumSchema });
const target = z.object({ name: z.string() }).nullish();
const row = decisionResult.extend({
    title: z.string().nullish(),
    content: z.string().nullish(),
    averageRating: z.number(),
    createdAt: z.string(),
    reviewerName: z.string().nullish(),
    user: z.object({ displayName: z.string().nullish() }).nullish()
});
const lists = {
    destinos: paginatedSchema(row.extend({ destinationId: z.uuid(), destination: target })),
    alojamientos: paginatedSchema(row.extend({ accommodationId: z.uuid(), accommodation: target })),
    locales: paginatedSchema(row.extend({ venueId: z.uuid(), venue: target })),
    experiencias: paginatedSchema(row.extend({ experienceId: z.uuid(), experience: target }))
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

function fetchVenueReviews({ page, state, targetId, signal }: ListRequest) {
    const params = new URLSearchParams({
        page: String(page),
        pageSize: '20',
        sort: 'createdAt:asc'
    });
    if (state) params.set('status', state);
    if (targetId) params.set('venueId', targetId);
    return fetchApi({
        path: `/api/v1/admin/venues/reviews?${params}`,
        signal,
        schema: lists.locales
    });
}

function fetchExperienceReviews({ page, state, targetId, signal }: ListRequest) {
    const params = new URLSearchParams({
        page: String(page),
        pageSize: '20',
        sort: 'createdAt:asc'
    });
    if (state) params.set('status', state);
    if (targetId) params.set('experienceId', targetId);
    return fetchApi({
        path: `/api/v1/admin/experiences/reviews?${params}`,
        signal,
        schema: lists.experiencias
    });
}

const fetchReviews = {
    destinos: fetchDestinationReviews,
    alojamientos: fetchAccommodationReviews,
    locales: fetchVenueReviews,
    experiencias: fetchExperienceReviews
};

function getTarget(
    item: z.infer<typeof row> &
        (
            | { destinationId: string; destination?: z.infer<typeof target> }
            | { accommodationId: string; accommodation?: z.infer<typeof target> }
            | { venueId: string; venue?: z.infer<typeof target> }
            | { experienceId: string; experience?: z.infer<typeof target> }
        )
) {
    if ('destinationId' in item) return { id: item.destinationId, label: item.destination?.name };
    if ('accommodationId' in item)
        return { id: item.accommodationId, label: item.accommodation?.name };
    if ('venueId' in item) return { id: item.venueId, label: item.venue?.name };
    return { id: item.experienceId, label: item.experience?.name };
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
            const { data } = await fetchReviews[tipo](request);
            const items: ReviewQueueItem[] = data.items.map((item) => {
                const { id, label } = getTarget(item);
                return {
                    id: item.id,
                    title: item.title,
                    content: item.content,
                    rating: item.averageRating,
                    authorName: item.reviewerName ?? item.user?.displayName,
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
