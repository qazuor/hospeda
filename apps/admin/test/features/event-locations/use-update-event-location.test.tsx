/**
 * HOS-3875: the detail page shows the city of the destination, which the PATCH
 * answer does not carry.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';

const fetchApi = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ fetchApi }));

import {
    useEventLocationQuery,
    useUpdateEventLocationMutation
} from '@/features/event-locations/hooks/useEventLocationQuery';

it('reads the location again after an edit, so the city stays on screen', async () => {
    // Arrange
    const row = { id: 'loc-1', placeName: 'Teatro' };
    fetchApi.mockImplementation(async ({ method }: { method?: string }) => ({
        data: {
            data: method === 'PATCH' ? row : { ...row, cityDestination: { name: 'Colón' } }
        }
    }));
    const client = new QueryClient();
    const wrapper = ({ children }: { readonly children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(
        () => ({
            query: useEventLocationQuery('loc-1'),
            update: useUpdateEventLocationMutation('loc-1')
        }),
        { wrapper }
    );
    await waitFor(() => expect(result.current.query.isSuccess).toBe(true));

    // Act
    await result.current.update.mutateAsync({ placeName: 'Teatro' });

    // Assert
    await waitFor(() => expect(fetchApi).toHaveBeenCalledTimes(3));
    await waitFor(() =>
        expect(result.current.query.data).toMatchObject({ cityDestination: { name: 'Colón' } })
    );
});
