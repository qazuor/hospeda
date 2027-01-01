/** Tests for the remainder settlement of a partially accepted refund (action 14, HOS-2406). */

import es from '@repo/i18n/locales/es/admin-billing.json';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/errors';
import { plainText } from '../../../../../test/helpers/payment-entity-ref';
import { renderWithQueries, stuckRefund } from '../../../../../test/helpers/stuck-refund';
import { buildRefundRemainderPath } from '../../hooks/useSettleRefundRemainder';
import { ProposedRefundsScreen } from '../ProposedRefundsScreen';
import { RefundRemainderSettlementForm } from '../RefundRemainderSettlementForm';

const state = vi.hoisted(() => ({
    permissions: [] as string[],
    settle: vi.fn(),
    read: vi.fn(),
    pending: false
}));

vi.mock('@/hooks/use-user-permissions', () => ({
    useUserPermissions: () => state.permissions,
    useHasPermission: (permission: string) => state.permissions.includes(permission)
}));
vi.mock('@/hooks/use-auth-context', () => ({ useAuthContext: () => ({ isLoading: false }) }));
vi.unmock('@/hooks/use-translations');
vi.mock('@/lib/api/client', () => ({ fetchApi: state.read }));
vi.mock('../../hooks/useProposedRefunds', () => ({
    useProposedRefunds: () => ({
        isLoading: false,
        isError: false,
        data: { items: [], pagination: { page: 1, pageSize: 50, total: 0, totalPages: 1 } },
        refetch: vi.fn()
    })
}));
// The screen also renders the stuck-refund list (HOS-2560); its own tests cover it.
vi.mock('../../hooks/useStuckRefunds', () => ({
    useStuckRefunds: () => ({
        isLoading: false,
        isError: false,
        data: { items: [], pagination: { page: 1, pageSize: 50, total: 0, totalPages: 1 } },
        refetch: vi.fn()
    })
}));
// The screen also renders «Retry with MP» (HOS-2516); its mutation is out of this test's scope.
vi.mock('../../hooks/useRetryRefundProviderCalls', () => ({
    useRetryRefundProviderCalls: () => ({ mutateAsync: vi.fn(), isPending: false })
}));
vi.mock('../../hooks/useSettleRefundRemainder', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    useSettleRefundRemainder: () => ({ mutateAsync: state.settle, isPending: state.pending })
}));

const REFUND_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const remainder = es.proposedRefunds.remainder;

function fill(input: { refundId?: string; amount?: string; reference?: string; note?: string }) {
    const set = (label: string, value: string | undefined) => {
        if (value !== undefined)
            fireEvent.change(screen.getByLabelText(label), { target: { value } });
    };
    set(remainder.refundId, input.refundId);
    set(remainder.amount, input.amount);
    set(remainder.reference, input.reference);
    set(remainder.note, input.note);
}

describe('RefundRemainderSettlementForm', () => {
    beforeEach(() => {
        state.permissions = [];
        state.settle.mockReset();
        state.read.mockReset();
        state.read.mockResolvedValue({ data: stuckRefund() });
        state.pending = false;
    });

    it('sends the remainder in cents with the trimmed reference, after a review step', async () => {
        // Arrange
        state.settle.mockResolvedValue({
            refundId: REFUND_ID,
            status: 'EXECUTED',
            acceptedAmount: 400000,
            remainderAmount: 200050,
            paymentOutcome: 'P4',
            coverageReleased: false
        });
        renderWithQueries(<RefundRemainderSettlementForm />);

        // Act
        fill({
            refundId: ` ${REFUND_ID} `,
            amount: '2.000,50',
            reference: ' mp-99 ',
            note: 'panel'
        });
        fireEvent.click(screen.getByRole('button', { name: remainder.review }));
        const confirmation = (await screen.findByTestId('refund-remainder-confirmation'))
            .textContent;
        const whose = plainText(screen.getByTestId('stuck-refund-text'));
        fireEvent.click(await screen.findByRole('button', { name: remainder.confirm }));

        // Assert
        expect(whose).toContain('Ana Pérez · ana@example.test · Profesional');
        expect(confirmation).toContain('mp-99');
        expect(confirmation).not.toContain(REFUND_ID);
        expect(confirmation?.replace(/\s/g, ' ')).toContain('$ 2.000,50');
        await waitFor(() =>
            expect(state.settle).toHaveBeenCalledWith({
                refundId: REFUND_ID,
                body: { amount: 200050, reference: 'mp-99', note: 'panel' }
            })
        );
        expect((await screen.findByRole('status')).textContent).toContain('4.000,00');
    });

    it.each([
        ['1234,56', 123456],
        ['1.234', 123400],
        ['0,1', 10]
    ])('sends the amount "%s" as %i cents, the same it showed', async (amount, minor) => {
        // Arrange
        state.settle.mockResolvedValue({ acceptedAmount: 0, remainderAmount: minor });
        renderWithQueries(<RefundRemainderSettlementForm />);

        // Act
        fill({ refundId: REFUND_ID, amount, reference: 'mp-1' });
        fireEvent.click(screen.getByRole('button', { name: remainder.review }));
        fireEvent.click(await screen.findByRole('button', { name: remainder.confirm }));

        // Assert
        await waitFor(() => expect(state.settle.mock.calls[0]?.[0].body.amount).toBe(minor));
    });

    it('sends nothing when the cents come with a dot', () => {
        // Arrange
        renderWithQueries(<RefundRemainderSettlementForm />);

        // Act
        fill({ refundId: REFUND_ID, amount: '1234.56', reference: 'mp-1' });
        fireEvent.click(screen.getByRole('button', { name: remainder.review }));

        // Assert
        expect(screen.queryByRole('button', { name: remainder.confirm })).toBeNull();
        expect(screen.getByTestId('refund-amount-hint').textContent).toBe(
            es.refundAmountField.howToWrite
        );
        expect(state.settle).not.toHaveBeenCalled();
    });

    it('does not let settle a refund that is not stuck (HOS-4608)', async () => {
        state.read.mockRejectedValue(
            new ApiError('Conflict', {
                status: 409,
                body: { error: { reason: 'REFUND_NOT_STUCK' } }
            })
        );
        renderWithQueries(<RefundRemainderSettlementForm />);

        fill({ refundId: REFUND_ID, amount: '20', reference: 'mp-1' });
        fireEvent.click(screen.getByRole('button', { name: remainder.review }));

        expect(await screen.findByRole('alert')).toHaveTextContent(
            es.proposedRefunds.operateById.notStuck
        );
        expect(screen.queryByRole('button', { name: remainder.confirm })).toBeNull();
    });

    it('keeps review disabled without a valid refund id, amount or reference', () => {
        // Arrange
        renderWithQueries(<RefundRemainderSettlementForm />);
        const review = () => screen.getByRole('button', { name: remainder.review });

        // Act
        fill({ refundId: 'not-a-uuid', amount: '20', reference: 'mp-1' });
        const badId = (review() as HTMLButtonElement).disabled;
        fill({ refundId: REFUND_ID, amount: '0' });
        const zero = (review() as HTMLButtonElement).disabled;
        fill({ amount: '20', reference: '  ' });
        const blank = (review() as HTMLButtonElement).disabled;
        fill({ reference: 'mp-1' });
        const ok = (review() as HTMLButtonElement).disabled;

        // Assert
        expect([badId, zero, blank, ok]).toEqual([true, true, true, false]);
        expect(state.settle).not.toHaveBeenCalled();
    });

    it.each([
        ['REMAINDER_AMOUNT_MISMATCH', remainder.rejections.REMAINDER_AMOUNT_MISMATCH],
        ['ACCEPTED_PART_NOT_ACCREDITED', remainder.rejections.ACCEPTED_PART_NOT_ACCREDITED],
        ['REMAINDER_NOT_FOUND_AT_PROVIDER', remainder.rejections.REMAINDER_NOT_FOUND_AT_PROVIDER],
        ['OTHER_REFUND_CALL_UNANSWERED', remainder.rejections.OTHER_REFUND_CALL_UNANSWERED],
        [
            'UNCITED_PROVIDER_REFUND_ON_CHARGE',
            remainder.rejections.UNCITED_PROVIDER_REFUND_ON_CHARGE
        ],
        ['REFUND_RETRY_IN_PROGRESS', remainder.rejections.REFUND_RETRY_IN_PROGRESS],
        ['REFUND_CALL_UNANSWERED', remainder.rejections.REFUND_CALL_UNANSWERED],
        ['REFUND_NOT_CONFIRMED', remainder.rejections.REFUND_NOT_CONFIRMED],
        ['REFUND_HAS_NO_ACCEPTED_CALL', remainder.rejections.REFUND_HAS_NO_ACCEPTED_CALL],
        [
            'EXTERNAL_REFERENCE_ALREADY_SETTLED',
            es.reconciliationMarks.action14.rejections.EXTERNAL_REFERENCE_ALREADY_SETTLED
        ]
    ])('shows the localized message of %s and goes back to the form', async (reason, message) => {
        // Arrange
        state.settle.mockRejectedValue(
            new ApiError('Conflict', { status: 409, body: { error: { reason } } })
        );
        renderWithQueries(<RefundRemainderSettlementForm />);

        // Act
        fill({ refundId: REFUND_ID, amount: '20', reference: 'mp-1' });
        fireEvent.click(screen.getByRole('button', { name: remainder.review }));
        fireEvent.click(await screen.findByRole('button', { name: remainder.confirm }));

        // Assert
        expect((await screen.findByRole('alert')).textContent).toBe(message);
        expect(screen.getByRole('button', { name: remainder.review })).toBeTruthy();
    });

    it('is shown on the proposed-refunds screen only to who may run action 14', () => {
        // Arrange
        state.permissions = ['billing.refund'];

        // Act
        const { unmount } = renderWithQueries(<ProposedRefundsScreen />);
        const hidden = screen.queryByTestId('refund-remainder-settlement');
        unmount();
        state.permissions = ['billing.refund', 'billing.settleExternal'];
        renderWithQueries(<ProposedRefundsScreen />);

        // Assert
        expect(hidden).toBeNull();
        expect(screen.getByTestId('refund-remainder-settlement')).toBeTruthy();
        expect(screen.getByTestId('proposed-refunds-empty')).toBeTruthy();
    });

    it('builds the remainder path', () => {
        expect(buildRefundRemainderPath({ refundId: REFUND_ID })).toBe(
            `/api/v1/admin/billing-refunds/${REFUND_ID}/settle-remainder`
        );
    });
});
