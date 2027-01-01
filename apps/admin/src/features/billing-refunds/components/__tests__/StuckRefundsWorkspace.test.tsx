/** Tests for the stuck-refund list and the forms that pick from it (HOS-2560). */

import es from '@repo/i18n/locales/es/admin-billing.json';
import type { StuckRefund } from '@repo/schemas';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { formatMinorUnits } from '@/lib/format-helpers';
import { plainText, VISIBLE_UUID } from '../../../../../test/helpers/payment-entity-ref';
import { renderWithQueries, stuckRefund } from '../../../../../test/helpers/stuck-refund';
import { buildStuckRefundsPath } from '../../hooks/useStuckRefunds';
import { formatStuckRefundAge } from '../../stuck-refund-format';
import { StuckRefundsWorkspace } from '../StuckRefundsWorkspace';

const state = vi.hoisted(() => ({
    permissions: [] as string[],
    items: [] as unknown[],
    failed: false,
    refetch: vi.fn(),
    read: vi.fn(),
    retry: vi.fn(),
    settle: vi.fn()
}));

function translate(key: string, params?: Record<string, unknown>): string {
    const text = key
        .split('.')
        .slice(1)
        .reduce<unknown>((obj, part) => (obj as Record<string, unknown> | undefined)?.[part], es) as
        | string
        | undefined;
    return Object.entries(params ?? {}).reduce(
        (out, [name, value]) => out.replace(`{{${name}}}`, String(value)),
        text ?? key
    );
}

vi.mock('@/hooks/use-user-permissions', () => ({
    useUserPermissions: () => state.permissions,
    useHasPermission: (permission: string) => state.permissions.includes(permission)
}));
vi.mock('@/hooks/use-auth-context', () => ({ useAuthContext: () => ({ isLoading: false }) }));
vi.unmock('@/hooks/use-translations');
vi.mock('@/lib/api/client', () => ({ fetchApi: state.read }));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ addToast: vi.fn() }) }));
vi.mock('../../hooks/useStuckRefunds', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    useStuckRefunds: () => ({
        isLoading: false,
        isError: state.failed,
        data: {
            items: state.items,
            pagination: {
                page: 1,
                pageSize: 50,
                total: state.items.length,
                totalPages: 1
            }
        },
        refetch: state.refetch
    })
}));
vi.mock('../../hooks/useRetryRefundProviderCalls', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    useRetryRefundProviderCalls: () => ({ mutateAsync: state.retry, isPending: false })
}));
vi.mock('../../hooks/useSettleRefundRemainder', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    useSettleRefundRemainder: () => ({ mutateAsync: state.settle, isPending: false })
}));

const RETRY_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SETTLE_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const NONE_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const copy = es.proposedRefunds;
const ACTION = new RegExp(`^(${Object.values(copy.stuck.actions).join('|')})$`);
const hoursAgo = (hours: number) => new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();

const stuck = (overrides: Partial<StuckRefund> = {}) =>
    stuckRefund({ createdAt: hoursAgo(40), oldestUnansweredAt: hoursAgo(2), ...overrides });

const row = (refundId: string) =>
    screen
        .getAllByTestId('stuck-refund')
        .find((element) => element.dataset.refundId === refundId) as HTMLElement;
const retryForm = () => screen.getByTestId('refund-provider-call-retry');
const settleForm = () => screen.getByTestId('refund-remainder-settlement');

beforeEach(() => {
    state.permissions = ['billing.refund', 'billing.settleExternal'];
    state.failed = false;
    state.refetch.mockReset();
    state.items = [
        stuck(),
        stuck({
            refundId: SETTLE_ID,
            oldestUnansweredAt: hoursAgo(30),
            acceptedAmountMinor: 4000,
            suggestedAction: 'SETTLE_REMAINDER'
        }),
        stuck({ refundId: NONE_ID, suggestedAction: null })
    ];
    state.retry.mockReset();
    state.settle.mockReset();
    state.read.mockReset();
});

describe('StuckRefundsWorkspace', () => {
    it('lists each stuck refund with its calls, age, accepted amount and one suggested action', () => {
        // Act
        renderWithQueries(<StuckRefundsWorkspace />);

        // Assert
        expect(screen.getAllByTestId('stuck-refund')).toHaveLength(3);
        const settle = row(SETTLE_ID);
        expect(within(settle).getByTestId('stuck-refund-calls')).toHaveTextContent('hace 30 h');
        // The currency format uses a non-breaking space, which the matcher does not equate with ' '.
        const accepted = copy.stuck.accepted.replace(
            '{{amount}}',
            formatMinorUnits({ amountMinor: 4000, currency: 'ARS' })
        );
        expect(within(settle).getByTestId('stuck-refund-accepted').textContent).toBe(accepted);
        // The other button of the row copies the payment id.
        expect(within(settle).getAllByRole('button')).toHaveLength(2);
        expect(
            within(settle).getByRole('button', { name: copy.stuck.actions.SETTLE_REMAINDER })
        ).toBeTruthy();
        expect(
            within(row(RETRY_ID)).getByRole('button', { name: copy.stuck.actions.RETRY })
        ).toBeTruthy();
        expect(within(row(RETRY_ID)).queryByTestId('stuck-refund-accepted')).toBeNull();
        expect(within(row(NONE_ID)).queryByRole('button', { name: ACTION })).toBeNull();
        expect(row(NONE_ID)).toHaveTextContent(copy.stuck.noAction);
    });

    it('shows the empty state when nothing is stuck', () => {
        state.items = [];
        renderWithQueries(<StuckRefundsWorkspace />);
        expect(screen.getByTestId('stuck-refunds-empty')).toHaveTextContent(copy.stuck.empty);
    });

    it('picks the refund in «Retry with MP» and focuses its selector when the row action is clicked', async () => {
        // Arrange
        state.retry.mockResolvedValue({
            refundId: RETRY_ID,
            status: 'EXECUTED',
            calls: [],
            execution: 'EXECUTED'
        });
        renderWithQueries(<StuckRefundsWorkspace />);

        // Act
        fireEvent.click(
            within(row(RETRY_ID)).getByRole('button', { name: copy.stuck.actions.RETRY })
        );

        // Assert: the selector holds the refund and has the focus; the review sends it.
        const select = within(retryForm()).getByLabelText(copy.picker.label) as HTMLSelectElement;
        expect(select.value).toBe(RETRY_ID);
        await waitFor(() => expect(document.activeElement).toBe(select));
        fireEvent.click(
            within(retryForm()).getByRole('button', { name: copy.providerRetry.review })
        );
        fireEvent.click(
            within(retryForm()).getByRole('button', { name: copy.providerRetry.confirm })
        );
        await waitFor(() => expect(state.retry).toHaveBeenCalledWith({ refundId: RETRY_ID }));
    });

    it('picks the refund in the remainder settlement when its row action is clicked', () => {
        renderWithQueries(<StuckRefundsWorkspace />);
        fireEvent.click(
            within(row(SETTLE_ID)).getByRole('button', {
                name: copy.stuck.actions.SETTLE_REMAINDER
            })
        );
        const select = within(settleForm()).getByLabelText(copy.picker.label) as HTMLSelectElement;
        expect(select.value).toBe(SETTLE_ID);
        expect(
            (within(retryForm()).getByLabelText(copy.picker.label) as HTMLSelectElement).value
        ).toBe('');
    });

    it('offers every stuck refund in the selectors', () => {
        renderWithQueries(<StuckRefundsWorkspace />);
        const select = within(retryForm()).getByLabelText(copy.picker.label);
        const options = within(select).getAllByRole('option');
        expect(options.map((option) => (option as HTMLOptionElement).value)).toEqual([
            '',
            RETRY_ID,
            SETTLE_ID,
            NONE_ID
        ]);
    });

    it('hides the settle button and form from who may not run action 14', () => {
        // Arrange
        state.permissions = ['billing.refund'];

        // Act
        renderWithQueries(<StuckRefundsWorkspace />);

        // Assert
        expect(within(row(SETTLE_ID)).queryByRole('button', { name: ACTION })).toBeNull();
        expect(screen.queryByTestId('refund-remainder-settlement')).toBeNull();
        expect(screen.queryByTestId('refund-remainder-settlement-by-id')).toBeNull();
        expect(within(row(RETRY_ID)).getByRole('button', { name: ACTION })).toBeTruthy();
    });

    it('goes back to the review step instead of confirming a blank id when the list drops the picked refund', async () => {
        // Arrange: pick a refund and reach the confirm step.
        const { rerender } = renderWithQueries(<StuckRefundsWorkspace />);
        fireEvent.click(
            within(row(RETRY_ID)).getByRole('button', { name: copy.stuck.actions.RETRY })
        );
        fireEvent.click(
            within(retryForm()).getByRole('button', { name: copy.providerRetry.review })
        );
        expect(
            within(retryForm()).getByRole('button', { name: copy.providerRetry.confirm })
        ).toBeTruthy();

        // Act: a refetch settles that refund, so it leaves the list and the picker empties.
        state.items = [stuck({ refundId: SETTLE_ID, suggestedAction: 'SETTLE_REMAINDER' })];
        rerender(<StuckRefundsWorkspace />);

        // Assert: no confirm button is left to send an empty id.
        await waitFor(() =>
            expect(
                within(retryForm()).queryByRole('button', { name: copy.providerRetry.confirm })
            ).toBeNull()
        );
        expect(state.retry).not.toHaveBeenCalled();
    });

    it('keeps the by-id fallback, which still submits a typed refund id', async () => {
        // Arrange
        const typed = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
        state.retry.mockResolvedValue({
            refundId: typed,
            status: 'EXECUTED',
            calls: [],
            execution: 'EXECUTED'
        });
        state.read.mockResolvedValue({ data: stuck({ refundId: typed }) });
        renderWithQueries(<StuckRefundsWorkspace />);
        const fallback = within(screen.getByTestId('refund-operate-by-id'));
        const byId = within(screen.getByTestId('refund-provider-call-retry-by-id'));
        expect(fallback.getByText(copy.operateById.title)).toBeTruthy();

        // Act
        fireEvent.change(byId.getByLabelText(copy.providerRetry.refundId), {
            target: { value: 'not-a-uuid' }
        });
        const review = byId.getByRole('button', { name: copy.providerRetry.review });
        expect(review).toBeDisabled();
        fireEvent.change(byId.getByLabelText(copy.providerRetry.refundId), {
            target: { value: typed }
        });
        fireEvent.click(review);
        fireEvent.click(await byId.findByRole('button', { name: copy.providerRetry.confirm }));

        // Assert
        await waitFor(() => expect(state.retry).toHaveBeenCalledWith({ refundId: typed }));
        expect(screen.getByTestId('refund-remainder-settlement-by-id')).toBeTruthy();
    });
});

describe('HOS-4575 whose stuck refund it is', () => {
    const WHOSE =
        '$ 12.500,00 del 03/12/2026 · Ana Pérez · ana@example.test · Profesional · tarjeta';
    const optionTexts = () =>
        within(within(retryForm()).getByLabelText(copy.picker.label))
            .getAllByRole('option')
            .map(plainText);

    it('says the person, the plan and the payment of each row, with no id', () => {
        renderWithQueries(<StuckRefundsWorkspace />);

        const text = plainText(within(row(RETRY_ID)).getByTestId('stuck-refund-payment'));
        expect(text).toContain('$ 12.500,00 del 03/12/2026');
        expect(text).toContain('Ana Pérez · ana@example.test · Profesional');
        expect(plainText(row(RETRY_ID))).not.toMatch(VISIBLE_UUID);
    });

    it('tells two refunds of the same person apart by amount and by date', () => {
        state.items = [
            stuck({ createdAt: '2026-12-05T15:00:00.000Z' }),
            stuck({
                refundId: SETTLE_ID,
                amountMinor: 20000,
                createdAt: '2026-12-05T15:00:00.000Z'
            }),
            stuck({ refundId: NONE_ID, createdAt: '2026-12-09T15:00:00.000Z' })
        ];
        renderWithQueries(<StuckRefundsWorkspace />);

        const [, first, otherAmount, otherDate] = optionTexts();
        expect(first).toContain(
            'Devolución de $ 100,00 · Ana Pérez · ana@example.test · Profesional · pago: $ 12.500,00 del 03/12/2026 · creada el '
        );
        expect(otherAmount).toContain('Devolución de $ 200,00 · Ana Pérez');
        expect(new Set([first, otherAmount, otherDate]).size).toBe(3);
        expect(optionTexts().join()).not.toMatch(/[0-9a-f]{8}/);
    });

    it('repeats them before retrying, with no id and no idempotency key', () => {
        renderWithQueries(<StuckRefundsWorkspace />);
        fireEvent.click(within(row(RETRY_ID)).getByRole('button', { name: ACTION }));
        fireEvent.click(
            within(retryForm()).getByRole('button', { name: copy.providerRetry.review })
        );

        const text = plainText(within(retryForm()).getByTestId('stuck-refund-text'));
        expect(text).toBe(`Devolución de $ 100,00Pago que se devuelve: ${WHOSE}`);
        expect(plainText(retryForm())).not.toMatch(VISIBLE_UUID);
        expect(screen.getByTestId('refund-provider-call-retry-confirmation')).not.toHaveTextContent(
            /clave/
        );
    });

    it('repeats them before settling the remainder, with no id', () => {
        renderWithQueries(<StuckRefundsWorkspace />);
        fireEvent.click(within(row(SETTLE_ID)).getByRole('button', { name: ACTION }));
        const form = within(settleForm());
        fireEvent.change(form.getByLabelText(copy.remainder.amount), { target: { value: '60' } });
        fireEvent.change(form.getByLabelText(copy.remainder.reference), {
            target: { value: 'mp-1' }
        });
        fireEvent.click(form.getByRole('button', { name: copy.remainder.review }));

        expect(plainText(form.getByTestId('stuck-refund-text'))).toContain(WHOSE);
        expect(plainText(settleForm())).not.toMatch(VISIBLE_UUID);
    });

    it('keeps the by-id fields folded, and names a typed refund the list does not hold (HOS-4608)', async () => {
        const typed = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
        state.read.mockResolvedValue({ data: stuck({ refundId: typed }) });
        renderWithQueries(<StuckRefundsWorkspace />);
        expect(screen.getByTestId('refund-operate-by-id')).not.toHaveAttribute('open');
        const byId = within(screen.getByTestId('refund-provider-call-retry-by-id'));

        fireEvent.change(byId.getByLabelText(copy.providerRetry.refundId), {
            target: { value: typed.toUpperCase() }
        });
        fireEvent.click(byId.getByRole('button', { name: copy.providerRetry.review }));

        expect(plainText(await byId.findByTestId('stuck-refund-text'))).toContain(WHOSE);
        // The refunds of the list are already named: picking one reads nothing.
        state.read.mockClear();
        fireEvent.click(within(row(RETRY_ID)).getByRole('button', { name: ACTION }));
        fireEvent.click(
            within(retryForm()).getByRole('button', { name: copy.providerRetry.review })
        );
        expect(within(retryForm()).getByTestId('stuck-refund-text')).toBeTruthy();
        expect(state.read).not.toHaveBeenCalled();
    });

    it('does not say there is nothing to pick when the list failed, nor offer an older answer', () => {
        state.failed = true;
        renderWithQueries(<StuckRefundsWorkspace />);

        expect(optionTexts()).toHaveLength(1);
        expect(retryForm()).toHaveTextContent(copy.picker.loadFailed);
        expect(retryForm()).not.toHaveTextContent(copy.picker.empty);
        fireEvent.click(
            within(screen.getByTestId('stuck-refunds')).getByRole('button', { name: copy.retry })
        );
        expect(state.refetch).toHaveBeenCalledTimes(1);
    });
});

describe('stuck-refund helpers', () => {
    it('builds the list path', () => {
        expect(buildStuckRefundsPath({ page: 2, pageSize: 50 })).toBe(
            '/api/v1/admin/billing-refunds/stuck?page=2&pageSize=50'
        );
    });

    it('formats the age in minutes, hours or days', () => {
        const now = new Date('2026-11-22T12:00:00.000Z');
        const age = (since: string) => formatStuckRefundAge({ since, now, t: translate });
        expect(age('2026-11-22T11:50:00.000Z')).toBe('hace 10 min');
        expect(age('2026-11-21T06:00:00.000Z')).toBe('hace 30 h');
        expect(age('2026-11-18T12:00:00.000Z')).toBe('hace 4 d');
    });
});
