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

const state = vi.hoisted(() => ({ permissions: [] as PermissionEnum[], fetchApi: vi.fn() }));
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
    useHasPermission: (permission: PermissionEnum) => state.permissions.includes(permission),
    useHasAllPermissions: (required: PermissionEnum[]) =>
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
vi.mock('@/lib/api/client', () => ({ fetchApi: state.fetchApi }));

const SUBSCRIPTION_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PAYMENT_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const REFUND_IDS = ['cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'];
const items = REFUND_IDS.map((refundId) => ({
    refundId,
    refundAmount: 1800000,
    status: 'REQUESTED' as const,
    providerRejection: null,
    reason: 'REVOCATION',
    requestedAt: '2026-10-05T12:00:00.000Z',
    payment: { source: 'PAYMENT' as const, id: PAYMENT_ID, ref: PAYMENT_ENTITY_REF },
    providerRefundWindow: { open: true, closesAt: '2027-04-03T12:00:00.000Z' }
}));
const readResult = (listedItems: readonly SubscriptionOpenRefund[]) => ({
    data: { data: { items: listedItems } },
    status: 200
});
const settlementResult = {
    data: {
        data: {
            refundId: REFUND_IDS[1],
            status: 'EXECUTED',
            closedRequestedRefund: true,
            paymentOutcome: 'P3',
            coverageReleased: true
        }
    },
    status: 200
};
const getPath = `/api/v1/admin/billing-subscription/${SUBSCRIPTION_ID}/open-refunds`;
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
const copy = (path: string): string => {
    const value = readTranslation(es.subscriptionRevocation.openRefunds, path);
    return typeof value === 'string' ? value : path;
};
const closedSuccess = (
    readTranslation(es.subscriptionRevocation.settlement.success, 'closed') as string
).replace('{{amount}}', () => '$ 18.000,00');
const requiredPermissions = [
    PermissionEnum.BILLING_SUBSCRIPTION_INSPECT,
    PermissionEnum.BILLING_SETTLE_EXTERNAL
];

beforeEach(() => {
    state.permissions = [...requiredPermissions];
    state.fetchApi.mockReset();
});

describe('TEST:1711:11 AC:1711:11 RevocationOpenRefunds', () => {
    it('shows a fallback text when the provider rejection reason was never recorded (HOS-2893)', async () => {
        const failed = {
            ...items[0],
            status: 'FAILED' as const,
            providerRejection: {
                code: 'REJECTED',
                message: null,
                detail: null,
                rejectedAt: '2026-10-05T12:00:00.000Z'
            }
        };
        state.fetchApi.mockResolvedValue(readResult([failed]));
        renderList();

        const notice = await screen.findByTestId('subscription-revocation-failed-refund');
        expect(notice).toHaveTextContent(
            'Mercado Pago rechazó la devolución (sin detalle registrado).'
        );
        expect(notice).not.toHaveTextContent('null');
    });

    it('renders the fallback notice without doubled punctuation or a redundant detail', async () => {
        const failed = {
            ...items[0],
            status: 'FAILED' as const,
            providerRejection: {
                code: 'REJECTED',
                message: null,
                detail: null,
                rejectedAt: '2026-10-05T12:00:00.000Z'
            }
        };
        state.fetchApi.mockResolvedValue(readResult([failed]));
        renderList();

        const notice = await screen.findByTestId('subscription-revocation-failed-refund');
        expect(notice.textContent).not.toContain('..');
        expect(notice.textContent).not.toContain('sin detalle adicional');
    });

    it('does not double the period when the provider message already ends with one', async () => {
        const failed = {
            ...items[0],
            status: 'FAILED' as const,
            providerRejection: {
                code: 'REJECTED',
                message: 'Rechazado por el banco.',
                detail: 'Fondos insuficientes.',
                rejectedAt: '2026-10-05T12:00:00.000Z'
            }
        };
        state.fetchApi.mockResolvedValue(readResult([failed]));
        renderList();

        const notice = await screen.findByTestId('subscription-revocation-failed-refund');
        expect(notice.textContent).not.toContain('..');
        expect(notice).toHaveTextContent(
            'Rechazado por el banco. Detalle: Fondos insuficientes. No se reintenta'
        );
    });

    it('renders the exact fallback sentence when only the detail was recorded', async () => {
        const failed = {
            ...items[0],
            status: 'FAILED' as const,
            providerRejection: {
                code: 'REJECTED',
                message: null,
                detail: 'Fondos insuficientes',
                rejectedAt: '2026-10-05T12:00:00.000Z'
            }
        };
        state.fetchApi.mockResolvedValue(readResult([failed]));
        renderList();

        const notice = await screen.findByTestId('subscription-revocation-failed-refund');
        expect(notice).toHaveTextContent(
            ': Mercado Pago rechazó la devolución (sin detalle registrado). Detalle: Fondos insuficientes. No se reintenta sola'
        );
    });

    it.each([
        ['empty', ''],
        ['whitespace-only', '   ']
    ])('uses the fallback when the message and detail are %s', async (_label, blank) => {
        const failed = {
            ...items[0],
            status: 'FAILED' as const,
            providerRejection: {
                code: 'REJECTED',
                message: blank,
                detail: blank,
                rejectedAt: '2026-10-05T12:00:00.000Z'
            }
        };
        state.fetchApi.mockResolvedValue(readResult([failed]));
        renderList();

        const notice = await screen.findByTestId('subscription-revocation-failed-refund');
        expect(notice.textContent).not.toContain('..');
        expect(notice.textContent).not.toContain(': .');
        expect(notice).toHaveTextContent(
            ': Mercado Pago rechazó la devolución (sin detalle registrado). No se reintenta sola'
        );
    });

    it('trims the message before stripping its trailing period', async () => {
        const failed = {
            ...items[0],
            status: 'FAILED' as const,
            providerRejection: {
                code: 'REJECTED',
                message: 'Rechazado por el banco. ',
                detail: '',
                rejectedAt: '2026-10-05T12:00:00.000Z'
            }
        };
        state.fetchApi.mockResolvedValue(readResult([failed]));
        renderList();

        const notice = await screen.findByTestId('subscription-revocation-failed-refund');
        expect(notice.textContent).not.toContain('..');
        expect(notice).toHaveTextContent(
            ': Rechazado por el banco. Detalle: sin detalle adicional. No se reintenta sola'
        );
    });

    it('shows a provider rejection and sends its FAILED refund id without mismatch options', async () => {
        const failedRefundId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
        const failed = {
            ...items[0],
            refundId: failedRefundId,
            status: 'FAILED' as const,
            providerRejection: {
                code: 'REJECTED',
                message: 'Mercado Pago request failed (401)',
                detail: 'Unauthorized use of live credentials',
                rejectedAt: '2026-10-05T12:00:00.000Z'
            }
        };
        state.fetchApi.mockImplementation((input: { method?: string }) =>
            Promise.resolve(input.method === 'POST' ? settlementResult : readResult([failed]))
        );
        renderList();

        const notice = await screen.findByTestId('subscription-revocation-failed-refund');
        expect(notice).toHaveAttribute('data-refund-id', failedRefundId);
        expect(notice).toHaveTextContent('Mercado Pago request failed (401)');
        expect(notice).toHaveTextContent('Unauthorized use of live credentials');
        expect(notice).toHaveTextContent('MP rechazó la devolución de $ 18.000,00 el');
        expect(plainText(document.body)).not.toMatch(VISIBLE_UUID);

        const row = screen.getByTestId('subscription-revocation-open-refund');
        const settlement = within(row).getByTestId('subscription-revocation-settlement');
        fireEvent.change(within(settlement).getByLabelText('Comprobante o referencia'), {
            target: { value: 'provider-ref-failed' }
        });
        fireEvent.change(within(settlement).getByLabelText('Monto en pesos'), {
            target: { value: '12' }
        });
        fireEvent.click(within(settlement).getByRole('button', { name: /revisar/i }));
        fireEvent.click(within(settlement).getByRole('button', { name: /asentar/i }));

        // The list read, the settlement, and the read that refreshes the list afterwards.
        await waitFor(() => expect(state.fetchApi).toHaveBeenCalledTimes(3));
        expect(state.fetchApi.mock.calls[1]?.[0]).toMatchObject({
            method: 'POST',
            body: expect.objectContaining({ refundId: failedRefundId })
        });
        expect(state.fetchApi.mock.calls[1]?.[0].body).not.toHaveProperty('onAmountMismatch');
    });

    it('TEST:1711:11 AC:1711:11 loads each request and keeps the second request success after the list is read again', async () => {
        let listReads = 0;
        state.fetchApi.mockImplementation((input: { path: string; method?: string }) => {
            if (input.method === 'POST') return Promise.resolve(settlementResult);
            listReads += 1;
            return Promise.resolve(readResult(listReads === 1 ? items : []));
        });
        renderList();
        expect(
            await screen.findByTestId('subscription-revocation-open-refunds')
        ).toBeInTheDocument();
        await waitFor(() =>
            expect(screen.getAllByTestId('subscription-revocation-open-refund')).toHaveLength(2)
        );
        expect(state.fetchApi.mock.calls.filter(([input]) => input.method !== 'POST')).toHaveLength(
            1
        );

        for (const [index, refundId] of REFUND_IDS.entries()) {
            const row = screen.getAllByTestId('subscription-revocation-open-refund')[index];
            expect(row).toHaveAttribute('data-refund-id', refundId);
            const settlement = within(row as HTMLElement).getByTestId(
                'subscription-revocation-settlement'
            );
            expect(within(settlement).getByLabelText('Monto en pesos')).toHaveValue('18.000,00');
        }

        const secondRow = screen.getAllByTestId(
            'subscription-revocation-open-refund'
        )[1] as HTMLElement;
        const second = within(secondRow).getByTestId('subscription-revocation-settlement');
        fireEvent.change(within(second).getByLabelText('Comprobante o referencia'), {
            target: { value: 'provider-ref-2' }
        });
        fireEvent.click(within(second).getByRole('button', { name: 'Revisar asiento' }));
        fireEvent.click(within(second).getByRole('button', { name: 'Asentar ahora' }));
        const keptSuccess = () =>
            within(
                screen
                    .getAllByTestId('subscription-revocation-open-refund')
                    .find(
                        (row) => row.getAttribute('data-refund-id') === REFUND_IDS[1]
                    ) as HTMLElement
            ).getByRole('status');
        await waitFor(() => expect(keptSuccess()).toHaveTextContent(closedSuccess));
        // HOS-2788: the settlement is followed by a second read of the list.
        await waitFor(() => expect(listReads).toBe(2));
        expect(state.fetchApi.mock.calls).toEqual([
            [{ path: getPath }],
            [
                {
                    path: '/api/v1/admin/billing-refunds/external',
                    method: 'POST',
                    body: {
                        paymentId: PAYMENT_ID,
                        amount: 1800000,
                        channel: 'PROVIDER_PANEL',
                        reference: 'provider-ref-2',
                        reason: 'OUT_OF_FLOW_REFUND',
                        refundId: REFUND_IDS[1]
                    }
                }
            ],
            [{ path: getPath }]
        ]);
        expect(keptSuccess()).toHaveTextContent(closedSuccess);
    });

    it('TEST:1711:11 AC:1711:11 shows an empty list', async () => {
        state.fetchApi.mockResolvedValue(readResult([]));
        renderList();
        expect(
            await screen.findByTestId('subscription-revocation-open-refunds-empty')
        ).toHaveTextContent(copy('empty'));
    });

    it('TEST:1711:11 AC:1711:11 shows a failed read without retrying on its own, and offers to retry', async () => {
        state.fetchApi.mockRejectedValue(new ApiError('failed', { status: 500, body: {} }));
        renderList();
        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent(copy('loadError'));
        expect(state.fetchApi).toHaveBeenCalledTimes(1);
        state.fetchApi.mockResolvedValue(readResult([]));
        fireEvent.click(within(alert).getByRole('button'));
        expect(
            await screen.findByTestId('subscription-revocation-open-refunds-empty')
        ).toBeInTheDocument();
    });

    it.each([
        [PermissionEnum.BILLING_SETTLE_EXTERNAL, PermissionEnum.BILLING_CANCEL_SUBSCRIPTION],
        [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT]
    ])('TEST:1711:11 AC:1711:11 does not read when both required permissions are not present', async (...permissions) => {
        state.permissions = permissions;
        renderList();
        expect(
            screen.getByTestId('subscription-revocation-open-refunds-forbidden')
        ).toHaveTextContent(copy('noPermission'));
        expect(state.fetchApi).not.toHaveBeenCalled();
    });
});
