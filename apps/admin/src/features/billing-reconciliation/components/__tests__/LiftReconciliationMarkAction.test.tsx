/** Tests for the permission gated, explicit action 7 confirmation. */

import es from '@repo/i18n/locales/es/admin-billing.json';
import { PermissionEnum, type ReconciliationMarkListResponseSchema } from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';
import { ApiError } from '@/lib/errors';
import {
    MANUAL_PAYMENT_ENTITY_REF,
    PAYMENT_ENTITY_REF,
    plainText,
    VISIBLE_UUID
} from '../../../../../test/helpers/payment-entity-ref';
import { SUBSCRIPTION_ENTITY_REF } from '../../../../../test/helpers/subscription-entity-ref';
import { LiftReconciliationMarkAction } from '../LiftReconciliationMarkAction';

const state = vi.hoisted(() => ({
    permissions: ['billing.subscription.inspect'] as string[],
    mutateAsync: vi.fn()
}));
vi.mock('@/hooks/use-user-permissions', () => ({ useUserPermissions: () => state.permissions }));
vi.mock('@/hooks/use-auth-context', () => ({ useAuthContext: () => ({ isLoading: false }) }));
vi.unmock('@/hooks/use-translations');
vi.mock('@/components/ui/ToastProvider', () => ({
    useToast: () => ({ addToast: vi.fn() })
}));
vi.mock('../../hooks/useLiftReconciliationMark', () => ({
    useLiftReconciliationMarkMutation: () => ({ mutateAsync: state.mutateAsync, isPending: false })
}));

const paymentId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const resolvedId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
type Mark = z.infer<typeof ReconciliationMarkListResponseSchema>['items'][number];

const mark: Mark = {
    markId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    version: 7,
    reason: 'PAGO_TARDIO_RECHAZADO',
    reasonNumber: 7,
    refundConfirmation: true,
    defaultProposal: 'REFUND' as const,
    openedAt: '2026-10-18T12:00:00.000Z',
    subject: {
        kind: 'SUBSCRIPTION' as const,
        id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
        status: 'ACTIVE',
        ref: SUBSCRIPTION_ENTITY_REF
    },
    payments: [
        {
            source: 'PAYMENT' as const,
            paymentId,
            amountMinor: 12500,
            currency: 'ARS',
            status: 'SUCCEEDED',
            hungAt: '2026-10-17T12:00:00.000Z',
            resolvedAt: null,
            ref: PAYMENT_ENTITY_REF
        },
        {
            source: 'MANUAL_PAYMENT' as const,
            paymentId: resolvedId,
            amountMinor: 8000,
            currency: 'ARS',
            status: 'SETTLED',
            hungAt: '2026-10-16T12:00:00.000Z',
            resolvedAt: '2026-10-18T12:00:00.000Z',
            ref: MANUAL_PAYMENT_ENTITY_REF
        }
    ],
    paymentCount: 2,
    totalAmount: [{ currency: 'ARS', amountMinor: 20500 }],
    unknownAmountCount: 0,
    eventLink: null,
    liftRequiresRefund: false
};

function renderAction(overrides: Partial<Mark> = {}) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    return {
        invalidate,
        ...render(
            <QueryClientProvider client={queryClient}>
                <article data-testid="reconciliation-mark">
                    <p data-testid="mark-neighbor">Marca visible</p>
                    <LiftReconciliationMarkAction
                        mark={{ ...mark, ...overrides }}
                        locale="es"
                    />
                </article>
            </QueryClientProvider>
        )
    };
}

function tr(path: string) {
    return path
        .split('.')
        .slice(1)
        .reduce((obj: any, key) => obj?.[key], es);
}

beforeEach(() => {
    state.permissions = [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT];
    state.mutateAsync.mockReset().mockResolvedValue({});
});

describe('TEST:1697:13 AC:1697:5 lift action', () => {
    it('hides the button without its permission while the neighbor remains visible', () => {
        state.permissions = [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT];
        const article = renderAction();
        expect(
            within(screen.getByTestId('reconciliation-mark')).getByTestId('mark-neighbor')
        ).toBeInTheDocument();
        expect(article.getByTestId('reconciliation-mark')).toBeInTheDocument();
        expect(screen.queryByTestId('reconciliation-mark-lift')).not.toBeInTheDocument();
    });

    it('opens the confirmation with the mark reason and system proposal', () => {
        state.permissions = [PermissionEnum.BILLING_LIFT_RECONCILIATION_MARK];
        renderAction();
        fireEvent.click(screen.getByTestId('reconciliation-mark-lift'));
        const dialog = screen.getByTestId('reconciliation-mark-lift-dialog');
        expect(within(dialog).getByText('7 · Pago tardío rechazado')).toBeInTheDocument();
        expect(
            within(dialog).getByText(
                `${tr('admin-billing.reconciliationMarks.proposal')}: ${tr('admin-billing.reconciliationMarks.proposals.refund')}`
            )
        ).toBeInTheDocument();
        expect(
            within(dialog).getByText(
                (_, element) =>
                    element?.tagName === 'P' &&
                    element.textContent?.includes(tr('admin-billing.reconciliationMarks.total')) ===
                        true
            )
        ).toBeInTheDocument();
    });

    it('says whose mark it is before confirming (HOS-4572)', () => {
        state.permissions = [PermissionEnum.BILLING_LIFT_RECONCILIATION_MARK];
        renderAction();
        fireEvent.click(screen.getByTestId('reconciliation-mark-lift'));
        const subject = within(screen.getByTestId('reconciliation-mark-lift-dialog')).getByTestId(
            'reconciliation-mark-subject-text'
        );
        expect(plainText(subject)).toBe(
            'Suscripción: Ana Pérez · Profesional · ana@example.test · Alojamiento · Mensual · Activa'
        );
    });

    it('shows unresolved payments unchecked and resolved payments without a checkbox', () => {
        state.permissions = [PermissionEnum.BILLING_LIFT_RECONCILIATION_MARK];
        renderAction();
        fireEvent.click(screen.getByTestId('reconciliation-mark-lift'));
        const checkboxes = screen.getAllByTestId('reconciliation-mark-lift-without-refund');
        expect(checkboxes).toHaveLength(1);
        expect(checkboxes[0]).not.toBeChecked();
        const label = checkboxes[0]!.closest('label') as HTMLElement;
        expect(plainText(label)).toBe(
            '$ 12.500,00 del 03/12/2026 · Ana Pérez · ana@example.test · Profesional · tarjeta · Resolver sin devolver'
        );
        const dialog = screen.getByTestId('reconciliation-mark-lift-dialog');
        expect(plainText(dialog)).not.toContain('pago manual');
        expect(plainText(dialog)).not.toMatch(VISIBLE_UUID);
    });

    it('adds the known amount to a manual payment whose receipt kept none', () => {
        state.permissions = [PermissionEnum.BILLING_LIFT_RECONCILIATION_MARK];
        renderAction({ payments: [{ ...mark.payments[1]!, resolvedAt: null }] });
        fireEvent.click(screen.getByTestId('reconciliation-mark-lift'));
        const label = screen
            .getByTestId('reconciliation-mark-lift-without-refund')
            .closest('label') as HTMLElement;
        expect(plainText(label)).toBe(
            'Pago del 20/11/2026 · Ana Pérez · ana@example.test · Profesional · pago manual · $ 80,00 · Resolver sin devolver'
        );
    });

    it('says a payment that is gone no longer exists instead of showing its id', () => {
        state.permissions = [PermissionEnum.BILLING_LIFT_RECONCILIATION_MARK];
        renderAction({
            payments: [
                {
                    ...mark.payments[0]!,
                    ref: {
                        type: 'payment',
                        id: paymentId,
                        name: null,
                        context: [],
                        status: 'missing'
                    }
                }
            ]
        });
        fireEvent.click(screen.getByTestId('reconciliation-mark-lift'));
        const label = screen
            .getByTestId('reconciliation-mark-lift-without-refund')
            .closest('label') as HTMLElement;
        expect(plainText(label)).toContain('Pago que ya no existe');
        expect(plainText(label)).not.toMatch(VISIBLE_UUID);
    });

    it('confirms an empty resolution list against the version the person saw', async () => {
        state.permissions = [PermissionEnum.BILLING_LIFT_RECONCILIATION_MARK];
        renderAction();
        fireEvent.click(screen.getByTestId('reconciliation-mark-lift'));
        fireEvent.click(screen.getByTestId('reconciliation-mark-lift-confirm'));
        await waitFor(() =>
            expect(state.mutateAsync).toHaveBeenCalledWith({
                markId: mark.markId,
                expectedVersion: 7,
                resolveWithoutRefund: []
            })
        );
    });

    it('sends only the payment the person marked', async () => {
        state.permissions = [PermissionEnum.BILLING_LIFT_RECONCILIATION_MARK];
        renderAction();
        fireEvent.click(screen.getByTestId('reconciliation-mark-lift'));
        fireEvent.click(screen.getByTestId('reconciliation-mark-lift-without-refund'));
        fireEvent.click(screen.getByTestId('reconciliation-mark-lift-confirm'));
        await waitFor(() =>
            expect(state.mutateAsync).toHaveBeenCalledWith({
                markId: mark.markId,
                expectedVersion: 7,
                resolveWithoutRefund: [{ source: 'PAYMENT', paymentId }]
            })
        );
    });

    it('shows a known reason from es in an alert and uses generic copy for an unknown reason', async () => {
        state.permissions = [PermissionEnum.BILLING_LIFT_RECONCILIATION_MARK];
        state.mutateAsync.mockRejectedValueOnce(
            new ApiError('Conflict', {
                status: 409,
                body: { error: { reason: 'MARK_HAS_UNRESOLVED_PAYMENTS' } }
            })
        );
        const view = renderAction();
        fireEvent.click(screen.getByTestId('reconciliation-mark-lift'));
        fireEvent.click(screen.getByTestId('reconciliation-mark-lift-confirm'));
        expect(await screen.findByTestId('reconciliation-mark-lift-error')).toHaveTextContent(
            tr('admin-billing.reconciliationMarks.lift.reasons.MARK_HAS_UNRESOLVED_PAYMENTS')
        );
        view.unmount();
        renderAction();
        fireEvent.click(screen.getByTestId('reconciliation-mark-lift'));
        state.mutateAsync.mockRejectedValueOnce(
            new ApiError('Conflict', {
                status: 409,
                body: { error: { reason: 'SOME_FUTURE_REASON' } }
            })
        );
        fireEvent.click(screen.getByTestId('reconciliation-mark-lift-confirm'));
        expect(await screen.findByTestId('reconciliation-mark-lift-error')).toHaveTextContent(
            tr('admin-billing.reconciliationMarks.lift.error')
        );
    });

    it('invalidates the list after a version conflict', async () => {
        state.permissions = [PermissionEnum.BILLING_LIFT_RECONCILIATION_MARK];
        const view = renderAction();
        state.mutateAsync.mockRejectedValueOnce(
            new ApiError('Conflict', {
                status: 409,
                body: { error: { reason: 'MARK_VERSION_CONFLICT' } }
            })
        );
        fireEvent.click(screen.getByTestId('reconciliation-mark-lift'));
        fireEvent.click(screen.getByTestId('reconciliation-mark-lift-confirm'));
        expect(await screen.findByTestId('reconciliation-mark-lift-error')).toHaveTextContent(
            tr('admin-billing.reconciliationMarks.lift.reasons.MARK_VERSION_CONFLICT')
        );
        await waitFor(() =>
            expect(view.invalidate).toHaveBeenCalledWith({
                queryKey: ['billing-reconciliation', 'marks']
            })
        );
    });
});

describe('HOS-2179 D1 a held-charge mark closes only through a refund', () => {
    const heldCharge = {
        reason: 'COBRO_DUPLICADO',
        reasonNumber: 20,
        subject: {
            kind: 'ADDON_INSTANCE' as const,
            id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
            status: 'ACTIVE',
            ref: SUBSCRIPTION_ENTITY_REF
        },
        liftRequiresRefund: true
    };

    it('disables the lift and explains that a refund closes it', () => {
        // Arrange
        state.permissions = [PermissionEnum.BILLING_LIFT_RECONCILIATION_MARK];

        // Act
        renderAction(heldCharge);
        fireEvent.click(screen.getByTestId('reconciliation-mark-lift'));

        // Assert
        expect(screen.getByTestId('reconciliation-mark-lift')).toBeDisabled();
        expect(screen.getByTestId('reconciliation-mark-lift-requires-refund')).toHaveTextContent(
            tr('admin-billing.reconciliationMarks.lift.requiresRefund')
        );
        expect(screen.queryByTestId('reconciliation-mark-lift-dialog')).not.toBeInTheDocument();
        expect(
            screen.queryByTestId('reconciliation-mark-lift-without-refund')
        ).not.toBeInTheDocument();
        expect(state.mutateAsync).not.toHaveBeenCalled();
    });

    it('keeps the lift open for a mark without that flag', () => {
        state.permissions = [PermissionEnum.BILLING_LIFT_RECONCILIATION_MARK];

        renderAction({ ...heldCharge, liftRequiresRefund: false });

        expect(screen.getByTestId('reconciliation-mark-lift')).toBeEnabled();
        expect(
            screen.queryByTestId('reconciliation-mark-lift-requires-refund')
        ).not.toBeInTheDocument();
    });

    it('hides the disabled lift without its permission', () => {
        state.permissions = [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT];

        renderAction(heldCharge);

        expect(screen.queryByTestId('reconciliation-mark-lift')).not.toBeInTheDocument();
    });

    it('translates the server refusal if it still arrives', async () => {
        state.permissions = [PermissionEnum.BILLING_LIFT_RECONCILIATION_MARK];
        state.mutateAsync.mockRejectedValue(
            new ApiError('Conflict', {
                status: 409,
                body: { error: { reason: 'MARK_CLOSES_ONLY_BY_REFUND' } }
            })
        );

        renderAction();
        fireEvent.click(screen.getByTestId('reconciliation-mark-lift'));
        fireEvent.click(screen.getByTestId('reconciliation-mark-lift-confirm'));

        await waitFor(() =>
            expect(screen.getByTestId('reconciliation-mark-lift-error')).toHaveTextContent(
                tr('admin-billing.reconciliationMarks.lift.reasons.MARK_CLOSES_ONLY_BY_REFUND')
            )
        );
    });
});

describe('HOS-2780 D-6 AC-13b the chargeback outcome choice', () => {
    const chargeback = { reason: 'CONTRACARGO', reasonNumber: 17, payments: [], paymentCount: 0 };

    it('asks how a CONTRACARGO mark ended and blocks the lift until one is chosen', () => {
        // Arrange
        state.permissions = [PermissionEnum.BILLING_LIFT_RECONCILIATION_MARK];

        // Act
        renderAction(chargeback);
        fireEvent.click(screen.getByTestId('reconciliation-mark-lift'));

        // Assert
        const choice = screen.getByTestId('reconciliation-mark-lift-chargeback-outcome');
        expect(
            within(choice).getByText(
                tr('admin-billing.reconciliationMarks.lift.chargebackOutcome.upheld')
            )
        ).toBeInTheDocument();
        expect(within(choice).getByText('Contracargo firme')).toBeInTheDocument();
        expect(within(choice).getByText('Revertido a favor de Hospeda')).toBeInTheDocument();
        expect(screen.getByTestId('reconciliation-mark-lift-outcome-UPHELD')).not.toBeChecked();
        expect(screen.getByTestId('reconciliation-mark-lift-outcome-REVERSED')).not.toBeChecked();
        expect(screen.getByTestId('reconciliation-mark-lift-confirm')).toBeDisabled();
        fireEvent.click(screen.getByTestId('reconciliation-mark-lift-confirm'));
        expect(state.mutateAsync).not.toHaveBeenCalled();
    });

    it.each([
        'UPHELD',
        'REVERSED'
    ] as const)('sends %s once the person chooses it', async (outcome) => {
        // Arrange
        state.permissions = [PermissionEnum.BILLING_LIFT_RECONCILIATION_MARK];
        renderAction(chargeback);
        fireEvent.click(screen.getByTestId('reconciliation-mark-lift'));

        // Act
        fireEvent.click(screen.getByTestId(`reconciliation-mark-lift-outcome-${outcome}`));
        fireEvent.click(screen.getByTestId('reconciliation-mark-lift-confirm'));

        // Assert
        await waitFor(() =>
            expect(state.mutateAsync).toHaveBeenCalledWith({
                markId: mark.markId,
                expectedVersion: 7,
                resolveWithoutRefund: [],
                chargebackOutcome: outcome
            })
        );
    });

    it('asks nothing for a mark of another reason and sends no outcome', async () => {
        // Arrange
        state.permissions = [PermissionEnum.BILLING_LIFT_RECONCILIATION_MARK];
        renderAction({ reason: 'COBRO_DUPLICADO', reasonNumber: 20 });

        // Act
        fireEvent.click(screen.getByTestId('reconciliation-mark-lift'));

        // Assert
        expect(
            screen.queryByTestId('reconciliation-mark-lift-chargeback-outcome')
        ).not.toBeInTheDocument();
        expect(screen.getByTestId('reconciliation-mark-lift-confirm')).toBeEnabled();
        fireEvent.click(screen.getByTestId('reconciliation-mark-lift-confirm'));
        await waitFor(() =>
            expect(state.mutateAsync).toHaveBeenCalledWith({
                markId: mark.markId,
                expectedVersion: 7,
                resolveWithoutRefund: []
            })
        );
    });

    it('translates the server refusal for a missing outcome', async () => {
        // Arrange
        state.permissions = [PermissionEnum.BILLING_LIFT_RECONCILIATION_MARK];
        state.mutateAsync.mockRejectedValue(
            new ApiError('Unprocessable Entity', {
                status: 422,
                body: { error: { reason: 'CHARGEBACK_OUTCOME_REQUIRED' } }
            })
        );
        renderAction(chargeback);
        fireEvent.click(screen.getByTestId('reconciliation-mark-lift'));

        // Act
        fireEvent.click(screen.getByTestId('reconciliation-mark-lift-outcome-UPHELD'));
        fireEvent.click(screen.getByTestId('reconciliation-mark-lift-confirm'));

        // Assert
        expect(await screen.findByTestId('reconciliation-mark-lift-error')).toHaveTextContent(
            tr('admin-billing.reconciliationMarks.lift.reasons.CHARGEBACK_OUTCOME_REQUIRED')
        );
    });
});
