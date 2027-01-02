import { type EntityRef, ResolveEntityRefsOutputSchema } from '@repo/schemas';
import { useQuery } from '@tanstack/react-query';
import { fetchApi } from '@/lib/api/client';

type Identity = Pick<EntityRef, 'type' | 'id'>;
const keyOf = ({ type, id }: Identity) => `${type}:${id.toLowerCase()}`;

/** Resolve up to 100 distinct identities once at the screen level, not from individual cells. */
export function useEntityRefs({ refs }: { readonly refs: readonly Identity[] }) {
    const distinct = new Map(
        refs.map(({ type, id }) => [keyOf({ type, id }), { type, id: id.toLowerCase() }])
    );
    const batch = [...distinct.keys()].sort().flatMap((key) => distinct.get(key) ?? []);

    const query = useQuery({
        queryKey: ['entity-refs', 'resolve', batch],
        enabled: batch.length > 0,
        queryFn: async () => {
            const { data } = await fetchApi({
                path: '/api/v1/admin/entity-refs/resolve',
                method: 'POST',
                body: { refs: batch },
                schema: ResolveEntityRefsOutputSchema
            });
            const byKey = new Map(data.refs.map((ref) => [keyOf(ref), ref]));
            if (byKey.size !== batch.length || batch.some((ref) => !byKey.has(keyOf(ref)))) {
                throw new Error('Incomplete entity reference batch');
            }
            return byKey;
        }
    });

    return {
        refFor: (ref: Identity) => (query.isError ? undefined : query.data?.get(keyOf(ref))),
        isLoading: query.isLoading,
        loadError: query.isError ? { onRetry: () => void query.refetch() } : undefined
    };
}
