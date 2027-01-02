/**
 * A refund typed by id that is not stuck answers 409. The form explains it, and nothing else
 * may claim «Ese recurso ya existe» (smoke of 2027-01-01).
 */
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { RefundProviderCallRetryForm } from '@/features/billing-refunds/components/RefundProviderCallRetryForm';
import { fetchApi } from '@/lib/api/client';
import { createAdminQueryClient } from '@/lib/api/query-client';
import { ApiError, showErrorToast } from '@/lib/errors';

vi.unmock('@/hooks/use-translations');
vi.mock('@/lib/api/client', async (original) => ({
    ...(await original<typeof import('@/lib/api/client')>()),
    fetchApi: vi.fn()
}));
vi.mock('@/lib/errors', async (original) => ({
    ...(await original<typeof import('@/lib/errors')>()),
    showErrorToast: vi.fn()
}));

beforeEach(() => {
    vi.mocked(fetchApi).mockReset();
    vi.mocked(showErrorToast).mockReset();
});

it('explains the refusal once, in the form', async () => {
    vi.mocked(fetchApi).mockRejectedValue(
        new ApiError('Conflict', {
            status: 409,
            body: {
                success: false,
                error: { code: 'ALREADY_EXISTS', reason: 'REFUND_NOT_STUCK' }
            }
        })
    );
    render(
        <QueryClientProvider client={createAdminQueryClient()}>
            <RefundProviderCallRetryForm />
        </QueryClientProvider>
    );
    fireEvent.change(screen.getByRole('textbox'), {
        target: { value: '10000000-0000-4000-8000-000000000001' }
    });
    fireEvent.click(screen.getByRole('button', { name: /Revisar/ }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Esta devolución no está trabada');
    expect(showErrorToast).not.toHaveBeenCalled();
});
