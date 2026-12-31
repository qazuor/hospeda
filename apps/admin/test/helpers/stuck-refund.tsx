import type { StuckRefund } from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { PAYMENT_ENTITY_REF } from './payment-entity-ref';

/** A stuck refund as the API answers it. */
export function stuckRefund(overrides: Partial<StuckRefund> = {}): StuckRefund {
    return {
        refundId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        amountMinor: 10000,
        currency: 'ARS',
        createdAt: '2026-12-05T15:00:00.000Z',
        payment: { source: 'PAYMENT', id: PAYMENT_ENTITY_REF.id, ref: PAYMENT_ENTITY_REF },
        providerCallCount: 1,
        unansweredCallCount: 1,
        oldestUnansweredAt: '2026-12-05T15:00:00.000Z',
        acceptedAmountMinor: 0,
        suggestedAction: 'RETRY',
        ...overrides
    };
}

/** Renders with a query client that never retries. */
export function renderWithQueries(ui: ReactElement) {
    const client = new QueryClient({
        defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
    });
    return render(ui, {
        wrapper: ({ children }) => (
            <QueryClientProvider client={client}>{children}</QueryClientProvider>
        )
    });
}
