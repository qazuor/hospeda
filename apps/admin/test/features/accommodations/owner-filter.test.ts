/**
 * AC-F2-7.1 (HOS-4164): the accommodation list opens with the ones of a single owner.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createEntityApi } from '@/components/entity-list/api/createEntityApi';
import {
    buildFilterChips,
    buildFilterParamUpdate,
    extractActiveFilters
} from '@/components/entity-list/filters/filter-utils';
import { accommodationsConfig } from '@/features/accommodations/config/accommodations.config';

const { fetchApi } = vi.hoisted(() => ({ fetchApi: vi.fn() }));
vi.mock('@/lib/api/client', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/lib/api/client')>()),
    fetchApi
}));

const OWNER_ID = '550e8400-e29b-41d4-a716-446655440000';
const { apiEndpoint, filterBarConfig, listItemSchema } = accommodationsConfig;

/** The query string the list sends to the API for the params of the address. */
async function requestFor(searchParams: Record<string, unknown>): Promise<URLSearchParams> {
    if (!filterBarConfig) throw new Error('The accommodation list must declare filters');
    const api = createEntityApi({
        endpoint: apiEndpoint,
        itemSchema: listItemSchema,
        filterBarConfig
    });
    await api.getEntities({
        page: 1,
        pageSize: 20,
        filters: extractActiveFilters({ searchParams, filterBarConfig })
    });
    return new URL(`http://localhost${fetchApi.mock.calls.at(-1)?.[0].path}`).searchParams;
}

describe('owner filter of the accommodation list (AC-F2-7.1)', () => {
    beforeEach(() => {
        fetchApi.mockReset().mockResolvedValue({
            data: {
                success: true,
                data: {
                    items: [],
                    pagination: {
                        page: 1,
                        pageSize: 20,
                        total: 0,
                        totalPages: 0,
                        hasNextPage: false,
                        hasPreviousPage: false
                    }
                }
            }
        });
    });

    it('should send the owner of the address to the API', async () => {
        const query = await requestFor({ ownerId: OWNER_ID });

        expect(query.get('ownerId')).toBe(OWNER_ID);
    });

    it('should show it as a filter that can be removed', async () => {
        if (!filterBarConfig) throw new Error('The accommodation list must declare filters');
        const chips = buildFilterChips({
            activeFilters: { ownerId: OWNER_ID },
            filterBarConfig,
            defaultFilters: {},
            t: (key) => key
        });
        expect(chips).toEqual([
            expect.objectContaining({ paramKey: 'ownerId', value: OWNER_ID, isDefault: false })
        ]);

        const removed = buildFilterParamUpdate({
            paramKey: 'ownerId',
            value: undefined,
            hasDefault: false
        });
        const query = await requestFor({ ownerId: OWNER_ID, ...removed });

        expect(query.has('ownerId')).toBe(false);
    });
});
