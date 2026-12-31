import { expect, it } from 'vitest';
import { extractActiveFilters } from '@/components/entity-list/filters/filter-utils';
import { partnersConfig } from '@/features/partners/config/partners.config';

it('reads the pending content filter from the partner list URL', () => {
    const search = Object.fromEntries(new URLSearchParams('contentReviewState=pending'));
    expect(
        extractActiveFilters({
            searchParams: search,
            filterBarConfig: partnersConfig.filterBarConfig ?? { filters: [] }
        })
    ).toMatchObject({ contentReviewState: 'pending' });
});
