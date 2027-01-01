import { PermissionEnum } from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
    PAYMENT_ENTITY_REF,
    plainText,
    VISIBLE_UUID
} from '../../../../../test/helpers/payment-entity-ref';
import { SUBSCRIPTION_ENTITY_REF } from '../../../../../test/helpers/subscription-entity-ref';
import { ReconciliationMarksScreen } from '../ReconciliationMarksScreen';

function renderScreen() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
        <QueryClientProvider client={client}>
            <ReconciliationMarksScreen />
        </QueryClientProvider>
    );
}

const query = vi.hoisted(() => ({
    current: { isLoading: false, isError: false, data: undefined as any, refetch: vi.fn() }
}));
vi.mock('../../hooks/useLiftReconciliationMark', () => ({
    useLiftReconciliationMarkMutation: () => ({ mutateAsync: vi.fn(), isPending: false })
}));
vi.mock('../../hooks/useReconciliationMarks', () => ({
    useReconciliationMarks: () => query.current
}));
vi.mock('../../hooks/useSettleExternal', () => ({
    useSettleExternalRefund: () => ({ mutateAsync: vi.fn(), isPending: false }),
    useSettleExternalCharge: () => ({ mutateAsync: vi.fn(), isPending: false })
}));
vi.unmock('@/hooks/use-translations');
const permissions = vi.hoisted(() => ({ current: ['billing.subscription.inspect'] as string[] }));
vi.mock('@/hooks/use-user-permissions', () => ({
    useUserPermissions: () => permissions.current,
    useHasPermission: (permission: PermissionEnum) => permissions.current.includes(permission)
}));
vi.mock('@/hooks/use-auth-context', () => ({ useAuthContext: () => ({ isLoading: false }) }));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ addToast: vi.fn() }) }));

const subject = {
    kind: 'SUBSCRIPTION',
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    status: 'GRACE_PERIOD',
    ref: SUBSCRIPTION_ENTITY_REF
};
const payment = (id: string) => ({
    source: 'PAYMENT',
    paymentId: id,
    amountMinor: 12500,
    currency: 'ARS',
    status: 'SUCCEEDED',
    hungAt: '2026-01-01T00:00:00.000Z',
    resolvedAt: null,
    ref: { ...PAYMENT_ENTITY_REF, id }
});
const marks = [
    {
        markId: '11111111-1111-4111-8111-111111111111',
        version: 3,
        reason: 'PAGO_TARDIO_RECHAZADO',
        reasonNumber: 7,
        refundConfirmation: true,
        defaultProposal: 'REFUND',
        openedAt: '2026-01-01T00:00:00.000Z',
        subject,
        payments: [
            payment('22222222-2222-4222-8222-222222222222'),
            payment('33333333-3333-4333-8333-333333333333')
        ],
        paymentCount: 2,
        totalAmount: [{ currency: 'ARS', amountMinor: 25000 }],
        unknownAmountCount: 0,
        eventLink: { markId: '11111111-1111-4111-8111-111111111111' },
        liftRequiresRefund: false
    },
    {
        markId: '44444444-4444-4444-8444-444444444444',
        version: 3,
        reason: 'DIVERGENCIA_DE_MONTO',
        reasonNumber: 5,
        refundConfirmation: false,
        defaultProposal: 'NO_REFUND',
        openedAt: '2026-01-02T00:00:00.000Z',
        subject,
        payments: [],
        paymentCount: 0,
        totalAmount: [],
        unknownAmountCount: 0,
        eventLink: null,
        liftRequiresRefund: false
    },
    {
        markId: '55555555-5555-4555-8555-555555555555',
        version: 3,
        reason: 'REEMBOLSO_POR_CONFIRMAR',
        reasonNumber: 2,
        refundConfirmation: true,
        defaultProposal: 'REFUND_DIFFERENCE',
        openedAt: '2026-01-03T00:00:00.000Z',
        subject,
        payments: [payment('66666666-6666-4666-8666-666666666666')],
        paymentCount: 1,
        totalAmount: [{ currency: 'ARS', amountMinor: 12500 }],
        unknownAmountCount: 0,
        eventLink: null,
        liftRequiresRefund: false
    },
    {
        markId: '77777777-7777-4777-8777-777777777777',
        version: 3,
        reason: 'TRANSICION_NO_DECLARADA',
        reasonNumber: 9,
        refundConfirmation: false,
        defaultProposal: 'NONE',
        openedAt: '2026-01-04T00:00:00.000Z',
        subject: { ...subject, status: null },
        payments: [],
        paymentCount: 0,
        totalAmount: [],
        unknownAmountCount: 0,
        eventLink: null,
        liftRequiresRefund: false
    }
];

describe('TEST:1620:9 actionable reconciliation marks screen', () => {
    it('renders each mark in API order with its own payments, proposal, total and event link', () => {
        query.current = {
            isLoading: false,
            isError: false,
            refetch: vi.fn(),
            data: { items: marks, pagination: { page: 1, pageSize: 50, total: 4, totalPages: 1 } }
        };
        renderScreen();
        const articles = screen.getAllByTestId('reconciliation-mark');
        expect(articles).toHaveLength(4);
        expect(articles.map((article) => article.getAttribute('data-mark-id'))).toEqual(
            marks.map((mark) => mark.markId)
        );
        const reasonSeven = within(articles[0]!);
        expect(reasonSeven.getByTestId('reconciliation-mark-reason')).toHaveTextContent(
            '7 · Pago tardío rechazado'
        );
        expect(reasonSeven.getByTestId('reconciliation-mark-subject-status')).toHaveTextContent(
            'Estado de la fila: En período de gracia'
        );
        expect(articles[0]).toBeInTheDocument();
        expect(reasonSeven.queryByTestId('reconciliation-mark-action14')).not.toBeInTheDocument();
        expect(reasonSeven.getByTestId('reconciliation-mark-event-link')).toHaveAttribute(
            'href',
            `/clientes/conciliacion/${marks[0]!.markId}/events`
        );
        const payments = reasonSeven.getAllByTestId('reconciliation-mark-payment');
        expect(payments).toHaveLength(2);
        for (const item of payments) {
            expect(item).toHaveTextContent(/· Acreditado ·/);
            expect(plainText(item)).toContain('$ 12.500,00 del 03/12/2026');
            expect(plainText(item)).toContain('Ana Pérez · ana@example.test · Profesional');
        }
        expect(reasonSeven.getByTestId('reconciliation-mark-payment-count')).toHaveTextContent('2');
        expect(reasonSeven.getByTestId('reconciliation-mark-total')).toHaveTextContent('250,00');
        expect(reasonSeven.getByTestId('reconciliation-mark-proposal')).toHaveTextContent(
            'Devolver'
        );
        expect(reasonSeven.getByText('Hay plata del cliente que devolver')).toBeInTheDocument();
        const reasonFive = within(articles[1]!);
        expect(reasonFive.queryByTestId('reconciliation-mark-event-link')).not.toBeInTheDocument();
        expect(
            within(articles[3]!).getByTestId('reconciliation-mark-subject-status')
        ).toHaveTextContent('Estado de la fila: Sujeto no resuelto');
    });

    describe('TEST:1697:13 AC:1697:5 screen integration', () => {
        it('renders the lift action inside each article when the actor has its permission', () => {
            permissions.current = [
                PermissionEnum.BILLING_SUBSCRIPTION_INSPECT,
                PermissionEnum.BILLING_LIFT_RECONCILIATION_MARK
            ];
            query.current = {
                isLoading: false,
                isError: false,
                refetch: vi.fn(),
                data: {
                    items: marks,
                    pagination: { page: 1, pageSize: 50, total: 4, totalPages: 1 }
                }
            };
            renderScreen();
            const articles = screen.getAllByTestId('reconciliation-mark');
            expect(articles).toHaveLength(4);
            for (const article of articles) {
                expect(within(article).getByTestId('reconciliation-mark-lift')).toBeInTheDocument();
            }
            permissions.current = [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT];
        });
    });

    it('says whose each mark is: subscription, add-on without one, or one that is gone', () => {
        const withRef = (index: number, kind: string, ref: object) => ({
            ...marks[index]!,
            subject: { ...subject, kind, ref }
        });
        query.current = {
            isLoading: false,
            isError: false,
            refetch: vi.fn(),
            data: {
                items: [
                    marks[0],
                    withRef(1, 'ADDON_INSTANCE', {
                        type: 'addonInstance',
                        id: subject.id,
                        name: 'Ana Pérez · Destacado',
                        context: [
                            { kind: 'text', value: 'ana@example.test' },
                            { kind: 'withoutSubscription' }
                        ],
                        status: 'ok'
                    }),
                    withRef(2, 'SUBSCRIPTION', {
                        type: 'subscription',
                        id: subject.id,
                        name: null,
                        context: [],
                        status: 'missing'
                    })
                ],
                pagination: { page: 1, pageSize: 50, total: 3, totalPages: 1 }
            }
        };
        renderScreen();

        const [subscription, addon, gone] = screen.getAllByTestId('reconciliation-mark-subject');
        expect(plainText(subscription!)).toContain('Suscripción:Ana Pérez · Profesional');
        expect(plainText(subscription!)).toContain('ana@example.test · Alojamiento · Mensual');
        expect(within(subscription!).getByRole('link')).toBeInTheDocument();
        expect(plainText(addon!)).toBe(
            'Complemento:Ana Pérez · Destacadoana@example.test · sin suscripción'
        );
        expect(within(addon!).queryByRole('link')).not.toBeInTheDocument();
        expect(plainText(gone!)).toBe('Suscripción:Suscripción que ya no existe');
        for (const article of screen.getAllByTestId('reconciliation-mark'))
            expect(plainText(article)).not.toMatch(VISIBLE_UUID);
    });

    it('shows the empty state', () => {
        query.current = {
            isLoading: false,
            isError: false,
            refetch: vi.fn(),
            data: { items: [], pagination: { page: 1, pageSize: 50, total: 0, totalPages: 0 } }
        };
        renderScreen();
        expect(screen.getByText('No hay marcas abiertas.')).toBeInTheDocument();
    });

    it('shows an error and lets staff retry', () => {
        query.current = { isLoading: false, isError: true, refetch: vi.fn(), data: undefined };
        renderScreen();
        expect(screen.getByRole('alert')).toHaveTextContent(
            'No se pudieron cargar las marcas abiertas.'
        );
        expect(screen.getByRole('button', { name: 'Reintentar' })).toBeInTheDocument();
    });

    it('renders action 14 inside an eligible mark article when permitted', () => {
        permissions.current = [
            PermissionEnum.BILLING_SUBSCRIPTION_INSPECT,
            PermissionEnum.BILLING_SETTLE_EXTERNAL
        ];
        const eligible = {
            ...marks[0]!,
            reason: 'REEMBOLSO_FUERA_DEL_FLUJO',
            reasonNumber: 18,
            payments: [payment('99999999-9999-4999-8999-999999999999')],
            paymentCount: 1
        };
        query.current = {
            isLoading: false,
            isError: false,
            refetch: vi.fn(),
            data: {
                items: [eligible],
                pagination: { page: 1, pageSize: 50, total: 1, totalPages: 1 }
            }
        };
        renderScreen();
        const article = screen.getByTestId('reconciliation-mark');
        expect(article).toBeInTheDocument();
        expect(within(article).getByTestId('reconciliation-mark-action14')).toHaveAttribute(
            'data-reason',
            'REEMBOLSO_FUERA_DEL_FLUJO'
        );
    });

    it('b) keeps the seeded mark article visible while hiding action 14 without its permission', () => {
        permissions.current = [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT];
        const eligible = { ...marks[0]!, reason: 'REEMBOLSO_FUERA_DEL_FLUJO', reasonNumber: 18 };
        query.current = {
            isLoading: false,
            isError: false,
            refetch: vi.fn(),
            data: {
                items: [eligible],
                pagination: { page: 1, pageSize: 50, total: 1, totalPages: 1 }
            }
        };
        renderScreen();
        const article = screen.getByTestId('reconciliation-mark');
        expect(article).toBeInTheDocument();
        expect(
            within(article).queryByTestId('reconciliation-mark-action14')
        ).not.toBeInTheDocument();
    });
});
