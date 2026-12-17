/**
 * Tests for `createListingEntityHooks().useVerifyMutation` and the per-entity
 * wrappers the inline verified cell uses (HOS-3048).
 *
 * A wrong path verifies ANOTHER vertical's listing, and a body with the flag
 * dropped answers 400, so both are asserted on the exact `fetchApi` call.
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchApi } from '@/lib/api/client';
import { useVerifyExperienceMutation } from '../../../experience/hooks/useExperienceQuery';
import { useVerifyVenueMutation } from '../../../venue/hooks/useVenueQuery';

vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));

const mockedFetchApi = vi.mocked(fetchApi);
const LISTING_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function createWrapper(queryClient: QueryClient) {
    return function Wrapper({ children }: { readonly children: React.ReactNode }) {
        return React.createElement(QueryClientProvider, { client: queryClient }, children);
    };
}

const CASES = [
    ['venue', '/api/v1/admin/venues', useVerifyVenueMutation],
    ['experience', '/api/v1/admin/experiences', useVerifyExperienceMutation]
] as const;

describe.each(CASES)('useVerify%sMutation', (_name, endpoint, useVerify) => {
    afterEach(() => {
        vi.clearAllMocks();
    });

    it.each([
        true,
        false
    ])('POSTs { isVerified: %s } to the vertical verify endpoint', async (flag) => {
        // Arrange
        mockedFetchApi.mockResolvedValue({
            data: { success: true, data: { id: LISTING_ID, isVerified: flag } },
            status: 201
        });
        const queryClient = new QueryClient({
            defaultOptions: { mutations: { retry: false } }
        });
        const { result } = renderHook(() => useVerify(LISTING_ID), {
            wrapper: createWrapper(queryClient)
        });

        // Act
        await result.current.mutateAsync({ isVerified: flag });

        // Assert
        await waitFor(() => expect(mockedFetchApi).toHaveBeenCalledTimes(1));
        expect(mockedFetchApi).toHaveBeenCalledWith({
            path: `${endpoint}/${LISTING_ID}/verify`,
            method: 'POST',
            body: { isVerified: flag }
        });
    });
});
