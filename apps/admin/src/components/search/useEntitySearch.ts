import {
    AccommodationAdminSchema,
    ExperienceAdminListItemSchema,
    PermissionEnum,
    UserAdminSchema,
    VenueAdminListItemSchema
} from '@repo/schemas';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useDebounce } from '@/hooks/use-debounce';
import { fetchApi, paginatedSchema } from '@/lib/api/client';

const cacheKey = ['command-palette-entities'] as const;
const cacheTime = 5 * 60 * 1000;
const pageSize = 5;
// Project the route contracts to the fields consumed here; domain Date fields
// outside the projection arrive as strings over HTTP.
const usersPage = paginatedSchema(
    UserAdminSchema.pick({
        id: true,
        displayName: true,
        firstName: true,
        lastName: true,
        email: true,
        slug: true
    })
);
const accommodationPage = paginatedSchema(AccommodationAdminSchema.pick({ id: true, name: true }));
const venuesPage = paginatedSchema(VenueAdminListItemSchema.pick({ id: true, name: true }));
const experiencesPage = paginatedSchema(
    ExperienceAdminListItemSchema.pick({ id: true, name: true })
);

interface SearchRequest {
    readonly term: string;
    readonly signal: AbortSignal;
}

interface SearchItem {
    readonly id: string;
    readonly label: string;
}

async function searchUsers({ term, signal }: SearchRequest) {
    const params = new URLSearchParams();
    params.set('search', term);
    params.set('pageSize', String(pageSize));
    const { data } = await fetchApi({
        path: `/api/v1/admin/users?${params}`,
        signal,
        schema: usersPage
    });
    return data.items
        .slice(0, pageSize)
        .map(({ id, displayName, firstName, lastName, email, slug }) => ({
            id,
            label: displayName || [firstName, lastName].filter(Boolean).join(' ') || email || slug
        }));
}

async function searchAccommodations({ term, signal }: SearchRequest) {
    const params = new URLSearchParams();
    params.set('search', term);
    params.set('pageSize', String(pageSize));
    const { data } = await fetchApi({
        path: `/api/v1/admin/accommodations?${params}`,
        signal,
        schema: accommodationPage
    });
    return listingItems({ items: data.items });
}

async function searchVenues({ term, signal }: SearchRequest) {
    const params = new URLSearchParams();
    params.set('search', term);
    params.set('pageSize', String(pageSize));
    const { data } = await fetchApi({
        path: `/api/v1/admin/venues?${params}`,
        signal,
        schema: venuesPage
    });
    return listingItems({ items: data.items });
}

async function searchExperiences({ term, signal }: SearchRequest) {
    const params = new URLSearchParams();
    params.set('search', term);
    params.set('pageSize', String(pageSize));
    const { data } = await fetchApi({
        path: `/api/v1/admin/experiences?${params}`,
        signal,
        schema: experiencesPage
    });
    return listingItems({ items: data.items });
}

function listingItems({ items }: { readonly items: readonly { id: string; name: string }[] }) {
    return items.slice(0, pageSize).map(({ id, name }) => ({ id, label: name }));
}

const sources = {
    users: { fetch: searchUsers, permissions: [PermissionEnum.USER_READ_ALL] },
    accommodations: {
        fetch: searchAccommodations,
        permissions: [PermissionEnum.ACCOMMODATION_VIEW_ALL, PermissionEnum.ACCOMMODATION_VIEW_OWN]
    },
    venues: { fetch: searchVenues, permissions: [PermissionEnum.VENUE_VIEW_ALL] },
    experiences: { fetch: searchExperiences, permissions: [PermissionEnum.EXPERIENCE_VIEW_ALL] }
};

function useSearchSource({
    kind,
    permissions,
    active,
    term
}: {
    readonly kind: keyof typeof sources;
    readonly permissions: readonly PermissionEnum[];
    readonly active: boolean;
    readonly term: string;
}) {
    const source = sources[kind];
    const available =
        active &&
        permissions.includes(PermissionEnum.ACCESS_API_ADMIN) &&
        source.permissions.some((permission) => permissions.includes(permission));
    const query = useQuery({
        queryKey: [...cacheKey, kind, available ? term : ''],
        queryFn: ({ signal }): Promise<SearchItem[]> => source.fetch({ term, signal }),
        enabled: available && term.length >= 2,
        placeholderData: keepPreviousData,
        staleTime: cacheTime,
        gcTime: cacheTime,
        retry: false
    });
    return {
        items: available ? (query.data ?? []) : [],
        loading: available && (term.length < 2 || query.isFetching),
        failed: available && query.isError
    };
}

/** Searches each permitted list independently; the authenticated palette owns the in-memory cache. */
export function useEntitySearch({
    text,
    open,
    permissions
}: {
    readonly text: string;
    readonly open: boolean;
    readonly permissions: readonly PermissionEnum[];
}) {
    const trimmed = text.trim();
    const active = open && trimmed.length >= 2;
    const term = useDebounce(active ? trimmed : '', 250);
    const client = useQueryClient();
    useEffect(() => () => client.removeQueries({ queryKey: cacheKey }), [client]);

    const options = { term, active, permissions };
    return {
        users: useSearchSource({ ...options, kind: 'users' }),
        accommodations: useSearchSource({ ...options, kind: 'accommodations' }),
        venues: useSearchSource({ ...options, kind: 'venues' }),
        experiences: useSearchSource({ ...options, kind: 'experiences' })
    };
}
