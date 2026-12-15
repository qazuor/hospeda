/**
 * HOS-1188: `useViewsBatch` accepts and sends EVERY trackable entity type, not
 * only the accommodation/post/event trio it was first written for.
 *
 * Two layers:
 * - runtime: each type reaches the batch endpoint as the `entityType` query param;
 * - type level: `ViewsBatchEntityType` must stay assignable from every
 *   `TrackableEntityType` (`expectTypeOf`), so a narrowed union fails typecheck.
 */

import { TRACKABLE_ENTITY_TYPES, type TrackableEntityType } from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import * as React from 'react';
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { useViewsBatch, type ViewsBatchEntityType } from '@/hooks/use-views-batch';
import { fetchApi } from '@/lib/api/client';

vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));
const mockedFetchApi = vi.mocked(fetchApi);

afterEach(() => {
    vi.clearAllMocks();
});

function createWrapper() {
    const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
    });
    return function Wrapper({ children }: { readonly children: React.ReactNode }) {
        return React.createElement(QueryClientProvider, { client: queryClient }, children);
    };
}

describe('useViewsBatch accepts every trackable entity type (HOS-1188)', () => {
    it.each([
        ...TRACKABLE_ENTITY_TYPES
    ])('should send entityType=%s to the batch endpoint and map totals', async (entityType) => {
        // Arrange
        mockedFetchApi.mockResolvedValue({
            data: { success: true, data: [{ entityId: 'e-1', unique: 2, total: 9 }] },
            status: 200
        });

        // Act
        const { result } = renderHook(() => useViewsBatch({ entityType, entityIds: ['e-1'] }), {
            wrapper: createWrapper()
        });
        await waitFor(() => expect(result.current.isLoading).toBe(false));

        // Assert
        const path = (mockedFetchApi.mock.calls[0]?.[0] as { path: string }).path;
        expect(path).toContain(`entityType=${entityType}`);
        expect(result.current.viewsMap.get('e-1')).toBe(9);
    });

    it('should keep ViewsBatchEntityType equal to the schema list at type level', () => {
        // Assert — a union narrowed to a subset fails this at typecheck time.
        expectTypeOf<`${TrackableEntityType}`>().toEqualTypeOf<ViewsBatchEntityType>();
        expectTypeOf<'VENUE'>().toExtend<ViewsBatchEntityType>();
        expectTypeOf<'EXPERIENCE'>().toExtend<ViewsBatchEntityType>();
        expectTypeOf<'PARTNER'>().toExtend<ViewsBatchEntityType>();
    });
});
