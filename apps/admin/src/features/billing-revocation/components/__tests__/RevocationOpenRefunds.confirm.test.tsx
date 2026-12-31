/**
 * HOS-2786: a REQUESTED refund opened by a revocation (any reason) can be confirmed from the
 * subscription's revocation screen, with the same dialog the proposed refunds screen uses.
 */
import es from '@repo/i18n/locales/es/admin-billing.json';
import { PermissionEnum, type SubscriptionOpenRefund } from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/errors';
import {
    PAYMENT_ENTITY_REF,
    plainText,
    VISIBLE_UUID
} from '../../../../../test/helpers/payment-entity-ref';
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
const confirmPath = `/api/v1/admin/billing-refunds/${REFUND_ID}/confirm`;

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

describe('HOS-2786 RevocationOpenRefunds confirm', () => {
    it.each([
        'REVOCATION',
        'ONE_TIME_ADDON_REVOCATION'
    ])('confirms a REQUESTED %s refund through the shared dialog and refreshes the list', async (reason) => {
        // Arrange
        let listReads = 0;
        state.fetchApi.mockImplementation((input: { path: string; method?: string }) => {
            if (input.method === 'POST')
                return Promise.resolve({
                    data: {
                        data: {
                            refundId: REFUND_ID,
                            status: 'CONFIRMED',
                            outcome: 'SENT',
                            calls: []
                        }
                    },
                    status: 200
                });
            listReads += 1;
            return Promise.resolve(listOf(listReads === 1 ? [{ ...baseItem, reason }] : []));
        });
        renderList();
        const row = await screen.findByTestId('subscription-revocation-open-refund');

        // Act
        fireEvent.click(within(row).getByTestId('proposed-refund-confirm'));
        const dialog = await screen.findByTestId('proposed-refund-confirm-dialog');
        expect(dialog).toHaveTextContent(es.proposedRefunds.confirm.title);
        expect(plainText(within(dialog).getByTestId('refund-payment-text'))).toContain(
            'Ana Pérez · ana@example.test · Profesional'
        );
        expect(plainText(dialog)).not.toMatch(VISIBLE_UUID);
        fireEvent.click(within(dialog).getByTestId('proposed-refund-confirm-submit'));

        // Assert
        await waitFor(() =>
            expect(state.fetchApi).toHaveBeenCalledWith({
                path: confirmPath,
                method: 'POST',
                body: { confirmed: true }
            })
        );
        await waitFor(() => expect(listReads).toBe(2));
        await waitFor(() =>
            expect(state.addToast).toHaveBeenCalledWith({
                message: es.proposedRefunds.confirm.success,
                variant: 'success'
            })
        );
        await waitFor(() =>
            expect(screen.queryByTestId('subscription-revocation-open-refund')).toBeNull()
        );
    });

    it('does not offer decline from the revocation screen', async () => {
        state.fetchApi.mockResolvedValue(listOf([baseItem]));
        renderList();
        const row = await screen.findByTestId('subscription-revocation-open-refund');
        expect(within(row).getByTestId('proposed-refund-confirm')).toBeInTheDocument();
        expect(within(row).queryByTestId('proposed-refund-decline')).toBeNull();
    });

    it('does not offer confirm for a provider-rejected FAILED refund', async () => {
        state.fetchApi.mockResolvedValue(
            listOf([
                {
                    ...baseItem,
                    status: 'FAILED',
                    providerRejection: {
                        code: 'REJECTED',
                        message: 'rejected',
                        detail: null,
                        rejectedAt: '2026-10-05T12:00:00.000Z'
                    }
                }
            ])
        );
        renderList();
        const row = await screen.findByTestId('subscription-revocation-open-refund');
        expect(within(row).queryByTestId('proposed-refund-confirm')).toBeNull();
    });

    it('does not offer confirm for a refund of a MANUAL payment, only the settle form (HOS-2893)', async () => {
        state.fetchApi.mockResolvedValue(
            listOf([
                {
                    ...baseItem,
                    payment: { source: 'MANUAL_PAYMENT', id: PAYMENT_ID, ref: PAYMENT_ENTITY_REF }
                }
            ])
        );
        renderList();
        const row = await screen.findByTestId('subscription-revocation-open-refund');
        expect(within(row).queryByTestId('proposed-refund-confirm')).toBeNull();
        expect(
            within(row).getByTestId('subscription-revocation-confirm-manual-payment')
        ).toHaveTextContent(es.subscriptionRevocation.openRefunds.confirm.manualPayment);
        expect(within(row).getByTestId('subscription-revocation-settlement')).toBeInTheDocument();
    });

    it('keeps the confirm button for a refund of a provider payment (HOS-2893)', async () => {
        state.fetchApi.mockResolvedValue(listOf([baseItem]));
        renderList();
        const row = await screen.findByTestId('subscription-revocation-open-refund');
        expect(within(row).getByTestId('proposed-refund-confirm')).toBeInTheDocument();
        expect(
            within(row).queryByTestId('subscription-revocation-confirm-manual-payment')
        ).toBeNull();
    });

    it('closes the dialog and points to the settle form on a 409 REFUND_SOURCE_NOT_PROVIDER_REFUNDABLE (HOS-2893)', async () => {
        state.fetchApi.mockImplementation((input: { path: string; method?: string }) => {
            if (input.method === 'POST')
                return Promise.reject(
                    new ApiError('conflict', {
                        status: 409,
                        body: { error: { reason: 'REFUND_SOURCE_NOT_PROVIDER_REFUNDABLE' } }
                    })
                );
            return Promise.resolve(listOf([baseItem]));
        });
        renderList();
        const row = await screen.findByTestId('subscription-revocation-open-refund');
        fireEvent.click(within(row).getByTestId('proposed-refund-confirm'));
        const dialog = await screen.findByTestId('proposed-refund-confirm-dialog');
        fireEvent.click(within(dialog).getByTestId('proposed-refund-confirm-submit'));

        await waitFor(() =>
            expect(screen.queryByTestId('proposed-refund-confirm-dialog')).toBeNull()
        );
        expect(within(row).queryByTestId('proposed-refund-confirm')).toBeNull();
        expect(
            within(row).getByTestId('subscription-revocation-confirm-manual-payment')
        ).toBeInTheDocument();
    });

    it('explains who can confirm when the actor lacks BILLING_REFUND', async () => {
        state.permissions = [
            PermissionEnum.BILLING_SUBSCRIPTION_INSPECT,
            PermissionEnum.BILLING_SETTLE_EXTERNAL
        ];
        state.fetchApi.mockResolvedValue(listOf([baseItem]));
        renderList();
        const row = await screen.findByTestId('subscription-revocation-open-refund');
        expect(within(row).queryByTestId('proposed-refund-confirm')).toBeNull();
        expect(
            within(row).getByTestId('subscription-revocation-confirm-forbidden')
        ).toHaveTextContent(es.subscriptionRevocation.openRefunds.confirm.noPermission);
    });
});
