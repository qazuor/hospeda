import { expect, it } from 'vitest';
import { extractActiveFilters } from '@/components/entity-list/filters/filter-utils';
import { destinationsConfig } from '@/features/destinations/config/destinations.config';
import { eventsConfig } from '@/features/events/config/events.config';
import { postsConfig } from '@/features/posts/config/posts.config';

it.each([
    destinationsConfig,
    eventsConfig,
    postsConfig
])('reads the moderation deep link for $entityKey', ({ filterBarConfig }) => {
    if (!filterBarConfig) throw new Error('Missing filters');
    const searchParams = Object.fromEntries(new URLSearchParams('moderationState=PENDING'));
    expect(extractActiveFilters({ searchParams, filterBarConfig })).toMatchObject({
        moderationState: 'PENDING'
    });
});
