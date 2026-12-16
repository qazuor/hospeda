import { buildEntityCacheTags } from '@repo/cache-tags';

/**
 * Let writes to the event or to its displayed stays purge this detail page.
 * Collection tags would also evict it on unrelated writes.
 *
 * @param input.slug - The event's route slug.
 * @param input.eventId - The event's stable ID.
 * @param input.cards - The nearby accommodation cards actually rendered.
 * @returns The cache gate and tags to pass to `applyCacheHeaders`.
 */
export function buildEventDetailCachePolicy({
    slug,
    eventId,
    cards
}: {
    readonly slug: string;
    readonly eventId: string;
    readonly cards: readonly { readonly id: string }[];
}): { readonly cacheable: boolean; readonly tags: readonly [string, ...string[]] } {
    const [primaryEventTag, ...extraEventTags] = buildEntityCacheTags({
        entity: 'event',
        slug,
        id: eventId
    });
    if (primaryEventTag === undefined) {
        // This fallback satisfies the tuple type but is never emitted.
        return { cacheable: false, tags: [`event-${eventId}`] };
    }

    return {
        cacheable: true,
        tags: [
            primaryEventTag,
            ...extraEventTags,
            ...cards.flatMap(({ id }) => buildEntityCacheTags({ entity: 'accommodation', id }))
        ]
    };
}
