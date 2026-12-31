/**
 * HOS-2788 (3): after action 14 settles a refund, the open refunds are read again, so the
 * provider-rejection notice of the settled refund does not stay next to the success message.
 */
import es from '@repo/i18n/locales/es/admin-billing.json';
import { PermissionEnum, type SubscriptionOpenRefund } from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PAYMENT_ENTITY_REF } from '../../../../../test/helpers/payment-entity-ref';
import { RevocationOpenRefunds } from '../RevocationOpenRefunds';

const state = vi.hoisted(() => ({
    permissions: [] as string[],
    fetchApi: vi.fn(),
    addToast: vi.fn()
}));
type TranslationTree = string | { readonly [key: string]: TranslationTree };
const readTranslation = (root: TranslationTree, path: string): TranslationTree | undefined =>
    path
        .split('.')
        .reduce<TranslationTree | undefined>(
            (node, part) =>
                node === undefined || typeof node === 'string' ? undefined : node[part],
            root
        );

vi.mock('@/hooks/use-user-permissions', () => ({
    useUserPermissions: () => state.permissions,
    useHasPermission: (permission: string) => state.permissions.includes(permission),
    useHasAllPermissions: (required: string[]) =>
        required.every((permission) => state.permissions.includes(permission))
}));
vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({
        locale: 'es',
        t: (key: string, values?: Record<string, string>) => {
            const value = readTranslation(es, key.replace(/^admin-billing\./, ''));
            return typeof value === 'string'
                ? value.replace(
                      /\{\{?(\w+)\}?\}/g,
                      (_match, name: string) => values?.[name] ?? `{${name}}`
                  )
                : key;
        }
    })
}));
vi.mock('@/components/ui/ToastProvider', () => ({
    useToast: () => ({ addToast: state.addToast })
}));
vi.mock('@/lib/api/client', () => ({ fetchApi: state.fetchApi }));

const SUBSCRIPTION_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PAYMENT_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const REFUND_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const baseItem: SubscriptionOpenRefund = {
    refundId: REFUND_ID,
    refundAmount: 1800000,
    status: 'REQUESTED',
    providerRejection: null,
    reason: 'REVOCATION',
    requestedAt: '2026-10-05T12:00:00.000Z',
    payment: { source: 'PAYMENT', id: PAYMENT_ID, ref: PAYMENT_ENTITY_REF },
    providerRefundWindow: { open: true, closesAt: '2027-04-03T12:00:00.000Z' }
};
const listOf = (items: readonly SubscriptionOpenRefund[]) => ({
    data: { data: { items } },
    status: 200
});
const failedItem: SubscriptionOpenRefund = {
    ...baseItem,
    status: 'FAILED',
    providerRejection: {
        code: 'REJECTED',
        message: 'Mercado Pago request failed (401)',
        detail: 'Unauthorized use of live credentials',
        rejectedAt: '2026-10-05T12:00:00.000Z'
    }
};
const settlementResponse = {
    data: {
        data: {
            refundId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
            status: 'EXECUTED',
            closedRequestedRefund: false,
            paymentOutcome: 'P3',
            coverageReleased: true
        }
    },
    status: 200
};
const settleRejectedRefund = () => {
    const settlement = screen.getByTestId('subscription-revocation-settlement');
    fireEvent.change(within(settlement).getByLabelText('Comprobante o referencia'), {
        target: { value: 'provider-ref-failed' }
    });
    fireEvent.click(within(settlement).getByRole('button', { name: /revisar/i }));
    fireEvent.click(within(settlement).getByRole('button', { name: /asentar/i }));
};

const renderList = () => {
    const client = new QueryClient({
        defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
    });
    return render(
        <QueryClientProvider client={client}>
            <RevocationOpenRefunds subscriptionId={SUBSCRIPTION_ID} />
        </QueryClientProvider>
    );
};

beforeEach(() => {
    state.permissions = [
        PermissionEnum.BILLING_SUBSCRIPTION_INSPECT,
        PermissionEnum.BILLING_SETTLE_EXTERNAL,
        PermissionEnum.BILLING_REFUND
    ];
    state.fetchApi.mockReset();
    state.addToast.mockReset();
});

describe('HOS-2788 RevocationOpenRefunds refresh after settling', () => {
    it('hides the rejection notice while the list is read again and keeps the success once it is gone', async () => {
        // Arrange
        let listReads = 0;
        let releaseRefresh: (value: ReturnType<typeof listOf>) => void = () => undefined;
        state.fetchApi.mockImplementation((input: { method?: string }) => {
            if (input.method === 'POST') return Promise.resolve(settlementResponse);
            listReads += 1;
            if (listReads === 1) return Promise.resolve(listOf([failedItem]));
            return new Promise((resolve) => {
                releaseRefresh = resolve;
            });
        });
        renderList();
        expect(
            await screen.findByTestId('subscription-revocation-failed-refund')
        ).toBeInTheDocument();

        // Act
        settleRejectedRefund();

        // Assert: the refresh was requested and, while it runs, the notice is already gone
        await waitFor(() => expect(listReads).toBe(2));
        await waitFor(() =>
            expect(screen.getByTestId('subscription-revocation-settled-refund')).toHaveTextContent(
                'asentada, en respuesta al pedido rechazado.'
            )
        );
        expect(screen.queryByTestId('subscription-revocation-failed-refund')).toBeNull();

        // Assert: once the refreshed list no longer holds the refund, the success stays
        releaseRefresh(listOf([]));
        await waitFor(() => expect(screen.getAllByRole('status')).toHaveLength(1));
        // Contract (the E2E relies on it): the success stays inside the `settlement` section of the
        // row of that refund, even though the refreshed list no longer holds the refund.
        const row = screen
            .getAllByTestId('subscription-revocation-open-refund')
            .find((candidate) => candidate.getAttribute('data-refund-id') === failedItem.refundId);
        expect(row).toBeDefined();
        const settlement = within(row as HTMLElement).getByTestId(
            'subscription-revocation-settlement'
        );
        expect(within(settlement).getByRole('status')).toHaveTextContent(
            'asentada, en respuesta al pedido rechazado.'
        );
        expect(screen.queryByTestId('subscription-revocation-failed-refund')).toBeNull();
        expect(screen.queryByTestId('subscription-revocation-open-refunds-empty')).toBeNull();
    });

    it('shows a refund that stays open after a separate settlement, next to the success', async () => {
        // Arrange
        let listReads = 0;
        state.fetchApi.mockImplementation((input: { method?: string }) => {
            if (input.method === 'POST') return Promise.resolve(settlementResponse);
            listReads += 1;
            return Promise.resolve(listOf([baseItem]));
        });
        renderList();
        expect(await screen.findByTestId('subscription-revocation-settlement')).toBeInTheDocument();

        // Act
        settleRejectedRefund();

        // Assert
        await waitFor(() => expect(listReads).toBe(2));
        await waitFor(() =>
            expect(screen.getByTestId('subscription-revocation-settled-refund')).toBeInTheDocument()
        );
        await waitFor(() =>
            expect(screen.getByTestId('subscription-revocation-settlement')).toBeInTheDocument()
        );
        expect(screen.getAllByTestId('subscription-revocation-open-refund')).toHaveLength(1);
    });
});
