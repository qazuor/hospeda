/**
 * The flag edit screen shows the key but never sends it (HOS-3687): the API
 * refuses a key change with 400, so sending it back would block every save.
 */
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { type ComponentType, Suspense } from 'react';
import { expect, it, vi } from 'vitest';
import { createTestQueryClient } from '../helpers/create-test-query-client';

const { fetchApi } = vi.hoisted(() => ({ fetchApi: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ fetchApi }));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ addToast: vi.fn() }) }));
vi.mock('@tanstack/react-router', () => ({
    createFileRoute: () => (options: Record<string, unknown>) => ({
        options,
        useParams: () => ({ id: 'flag-1' })
    }),
    useNavigate: () => vi.fn()
}));

import { Route } from '../../src/routes/_authed/plataforma/flags/$id_.edit';

it('saves without the key, which is shown read-only', async () => {
    // Arrange
    fetchApi.mockResolvedValue({
        data: { id: 'flag-1', key: 'feedback-widget', description: 'Reportes', enabled: true }
    });
    const Page = (Route as unknown as { options: { component: ComponentType } }).options.component;
    render(
        <QueryClientProvider client={createTestQueryClient()}>
            <Suspense fallback={null}>
                <Page />
            </Suspense>
        </QueryClientProvider>
    );
    expect(await screen.findByLabelText('Key')).toBeDisabled();

    // Act
    fireEvent.submit(document.querySelector('form') as HTMLFormElement);

    // Assert
    await waitFor(() =>
        expect(fetchApi).toHaveBeenCalledWith(expect.objectContaining({ method: 'PATCH' }))
    );
    const patch = fetchApi.mock.calls.map(([request]) => request).find((r) => r.method === 'PATCH');
    expect(patch.body).toMatchObject({ description: 'Reportes' });
    expect(patch.body).not.toHaveProperty('key');
});
