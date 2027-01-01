import es from '@repo/i18n/locales/es/admin-billing.json';
import { PermissionEnum, type SubscriptionPayment } from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    PAYMENT_ENTITY_REF,
    plainText,
    VISIBLE_UUID
} from '../../../../../test/helpers/payment-entity-ref';
import { SUBSCRIPTION_ENTITY_REF } from '../../../../../test/helpers/subscription-entity-ref';
import { SubscriptionRefundsScreen } from '../SubscriptionRefundsScreen';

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
    useHasPermission: (permission: PermissionEnum) => state.permissions.includes(permission)
}));
vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({
        locale: 'es',
        t: (key: string, values?: Record<string, string>) => {
            const value = readTranslation(es, key.replace(/^admin-billing\./, ''));
            return typeof value === 'string'
                ? value.replace(
                      /\{\{?(\w+)\}?\}/g,
                      (_m, name: string) => values?.[name] ?? `{{${name}}}`
                  )
                : key;
        }
    })
}));
vi.mock('@/lib/api/client', () => ({ fetchApi: state.fetchApi }));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ addToast: vi.fn() }) }));

const SUBSCRIPTION_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const OK_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const REFUNDED_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const PARTIAL_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const REFUND_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const payment = (overrides: Partial<SubscriptionPayment>): SubscriptionPayment => ({
    id: OK_ID,
    amount: 1800000,
    currency: 'ARS',
    status: 'SUCCEEDED',
    factAt: '2026-10-01T13:00:00.000Z',
    refundedAmount: 0,
    settleable: true,
    ref: PAYMENT_ENTITY_REF,
    ...overrides
});
const PAYMENTS: SubscriptionPayment[] = [
    payment({ id: OK_ID }),
    payment({ id: REFUNDED_ID, status: 'REFUNDED', refundedAmount: 1800000, settleable: false }),
    payment({ id: PARTIAL_ID, status: 'PARTIALLY_REFUNDED', refundedAmount: 300000 })
];
const copy = (path: string): string => {
    const value = readTranslation(es.subscriptionRefunds, path);
    return typeof value === 'string' ? value : path;
};
const renderScreen = () => {
    const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    return render(
        <QueryClientProvider client={client}>
            <SubscriptionRefundsScreen subscriptionId={SUBSCRIPTION_ID} />
        </QueryClientProvider>
    );
};
const row = (id: string) =>
    screen
        .getAllByTestId('subscription-refunds-payment')
        .find((element) => element.getAttribute('data-payment-id') === id) as HTMLElement;
const listResponse = (items: SubscriptionPayment[]) => ({
    data: { data: { subscription: SUBSCRIPTION_ENTITY_REF, items } },
    status: 200
});

describe('HOS-2929 subscription refunds screen', () => {
    beforeEach(() => {
        state.permissions = [
            PermissionEnum.BILLING_SUBSCRIPTION_INSPECT,
            PermissionEnum.BILLING_SETTLE_EXTERNAL
        ];
        state.fetchApi.mockReset();
        state.fetchApi.mockResolvedValue(listResponse(PAYMENTS));
    });

    it('reads the payments of the subscription from the admin endpoint', async () => {
        renderScreen();
        await screen.findAllByTestId('subscription-refunds-payment');
        expect(state.fetchApi).toHaveBeenCalledWith({
            path: `/api/v1/admin/billing-subscription/${SUBSCRIPTION_ID}/payments`
        });
    });

    it('offers the settlement form only on settleable payments and explains the others', async () => {
        renderScreen();
        await screen.findAllByTestId('subscription-refunds-payment');
        expect(row(OK_ID).getAttribute('data-settleable')).toBe('true');
        expect(
            within(row(OK_ID)).getByTestId('subscription-refunds-settlement-form')
        ).toBeInTheDocument();
        expect(
            within(row(PARTIAL_ID)).getByTestId('subscription-refunds-settlement-form')
        ).toBeInTheDocument();
        expect(
            within(row(REFUNDED_ID)).queryByTestId('subscription-refunds-settlement-form')
        ).not.toBeInTheDocument();
        expect(
            within(row(REFUNDED_ID)).getByTestId('subscription-refunds-not-settleable')
        ).toHaveTextContent(copy('notSettleable').replace('{{status}}', copy('statuses.REFUNDED')));
    });

    it('prefills the refundable remainder and the provider panel channel', async () => {
        renderScreen();
        await screen.findAllByTestId('subscription-refunds-payment');
        const form = within(row(PARTIAL_ID));
        expect(form.getByLabelText('Monto en pesos')).toHaveValue('15.000,00');
        expect(form.getByLabelText('Canal de devolución')).toHaveValue('PROVIDER_PANEL');
    });

    it('hides the form behind the settlement permission', async () => {
        state.permissions = [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT];
        renderScreen();
        await screen.findAllByTestId('subscription-refunds-payment');
        expect(
            within(row(OK_ID)).getByTestId('subscription-refunds-settle-forbidden')
        ).toHaveTextContent(copy('settleNoPermission'));
        expect(
            screen.queryByTestId('subscription-refunds-settlement-form')
        ).not.toBeInTheDocument();
    });

    it('does not read anything without the inspection permission', () => {
        state.permissions = [PermissionEnum.BILLING_SETTLE_EXTERNAL];
        renderScreen();
        expect(screen.getByTestId('subscription-refunds-forbidden')).toHaveTextContent(
            copy('noPermission')
        );
        expect(state.fetchApi).not.toHaveBeenCalled();
    });

    it('says whose subscription it is and names each payment without an id', async () => {
        renderScreen();
        await screen.findAllByTestId('subscription-refunds-payment');
        const subject = screen.getByTestId('subscription-refunds-subject');
        expect(plainText(subject)).toContain('Ana Pérez · Profesional');
        expect(plainText(subject)).toContain('ana@example.test');
        for (const id of [OK_ID, REFUNDED_ID, PARTIAL_ID])
            expect(plainText(row(id))).toContain('ana@example.test · Profesional');
        expect(plainText(document.body)).not.toMatch(VISIBLE_UUID);
    });

    it('shows the empty state, still saying whose subscription it is', async () => {
        state.fetchApi.mockResolvedValue(listResponse([]));
        renderScreen();
        expect(plainText(await screen.findByTestId('subscription-refunds-subject'))).toContain(
            'Ana Pérez · Profesional'
        );
        expect(await screen.findByTestId('subscription-refunds-empty')).toHaveTextContent(
            copy('empty')
        );
    });

    it('shows a load error with a retry, and offers nothing to settle meanwhile', async () => {
        state.fetchApi.mockRejectedValue(new Error('boom'));
        renderScreen();
        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent(copy('loadError'));
        expect(screen.queryByTestId('subscription-refunds-settlement-form')).toBeNull();
        state.fetchApi.mockResolvedValue(listResponse(PAYMENTS));
        fireEvent.click(within(alert).getByRole('button'));
        expect(await screen.findAllByTestId('subscription-refunds-payment')).toHaveLength(3);
    });

    it('settles a payment through the external refund endpoint and keeps the success text', async () => {
        renderScreen();
        await screen.findAllByTestId('subscription-refunds-payment');
        state.fetchApi.mockReset();
        state.fetchApi.mockImplementation(async ({ method }: { method?: string }) =>
            method === 'POST'
                ? {
                      data: {
                          data: {
                              refundId: REFUND_ID,
                              status: 'EXECUTED',
                              closedRequestedRefund: false,
                              paymentOutcome: 'P3',
                              coverageReleased: true
                          }
                      },
                      status: 200
                  }
                : listResponse([
                      payment({
                          id: OK_ID,
                          status: 'REFUNDED',
                          refundedAmount: 1800000,
                          settleable: false
                      })
                  ])
        );
        const scope = within(row(OK_ID));
        fireEvent.change(scope.getByLabelText('Comprobante o referencia'), {
            target: { value: 'mp-panel-77' }
        });
        fireEvent.click(scope.getByRole('button', { name: 'Revisar asiento' }));
        fireEvent.click(scope.getByRole('button', { name: 'Asentar ahora' }));
        await waitFor(() =>
            expect(state.fetchApi.mock.calls.find(([call]) => call.method === 'POST')?.[0]).toEqual(
                {
                    path: '/api/v1/admin/billing-refunds/external',
                    method: 'POST',
                    body: {
                        paymentId: OK_ID,
                        amount: 1800000,
                        channel: 'PROVIDER_PANEL',
                        reference: 'mp-panel-77',
                        reason: 'OUT_OF_FLOW_REFUND'
                    }
                }
            )
        );
        expect(await screen.findByTestId('subscription-refunds-settled')).toHaveTextContent(
            copy('settled').replace('{{amount}}', () => '$ 18.000,00')
        );
        await waitFor(() =>
            expect(
                within(row(OK_ID)).queryByTestId('subscription-refunds-settlement-form')
            ).not.toBeInTheDocument()
        );
        expect(within(row(OK_ID)).queryByTestId('subscription-refunds-not-settleable')).toBeNull();
    });
    it('makes the form usable again with the new remainder after a partial settlement', async () => {
        renderScreen();
        await screen.findAllByTestId('subscription-refunds-payment');
        let afterPartial = false;
        state.fetchApi.mockReset();
        state.fetchApi.mockImplementation(async ({ method }: { method?: string }) => {
            if (method === 'POST') {
                afterPartial = true;
                return {
                    data: {
                        data: {
                            refundId: REFUND_ID,
                            status: 'EXECUTED',
                            closedRequestedRefund: false,
                            paymentOutcome: 'P4',
                            coverageReleased: false
                        }
                    },
                    status: 200
                };
            }
            return listResponse([
                payment({
                    id: OK_ID,
                    status: afterPartial ? 'PARTIALLY_REFUNDED' : 'SUCCEEDED',
                    refundedAmount: afterPartial ? 500000 : 0
                })
            ]);
        });
        const first = within(row(OK_ID));
        fireEvent.change(first.getByLabelText('Monto en pesos'), { target: { value: '5000' } });
        fireEvent.change(first.getByLabelText('Comprobante o referencia'), {
            target: { value: 'mp-panel-1' }
        });
        fireEvent.click(first.getByRole('button', { name: 'Revisar asiento' }));
        fireEvent.click(first.getByRole('button', { name: 'Asentar ahora' }));

        expect(await screen.findByTestId('subscription-refunds-settled')).toHaveTextContent(
            copy('settled').replace('{{amount}}', () => '$ 5.000,00')
        );
        await waitFor(() =>
            expect(within(row(OK_ID)).getByLabelText('Monto en pesos')).toHaveValue('13.000,00')
        );
        expect(
            within(row(OK_ID)).getByRole('button', { name: 'Revisar asiento' })
        ).toBeInTheDocument();
        expect(within(row(OK_ID)).getByLabelText('Comprobante o referencia')).toHaveValue('');
        expect(screen.getByTestId('subscription-refunds-settled')).toBeInTheDocument();
    });
});
