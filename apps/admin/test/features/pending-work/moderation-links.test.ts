import { describe, expect, it } from 'vitest';
import { extractActiveFilters } from '@/components/entity-list/filters/filter-utils';
import { destinationsConfig } from '@/features/destinations/config/destinations.config';
import { eventsConfig } from '@/features/events/config/events.config';
import { postsConfig } from '@/features/posts/config/posts.config';

describe('Moderation list deep links', () => {
    it.each([
        destinationsConfig,
        postsConfig,
        eventsConfig
    ])('passes the pending filter to the $name list without narrowing it further', ({
        filterBarConfig
    }) => {
        if (!filterBarConfig) throw new Error('Expected list filters');
        expect(
            extractActiveFilters({ filterBarConfig, searchParams: { moderationState: 'PENDING' } })
        ).toEqual({ moderationState: 'PENDING' });
    });
});
