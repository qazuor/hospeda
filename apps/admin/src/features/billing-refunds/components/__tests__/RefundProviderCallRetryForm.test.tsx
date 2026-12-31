/** Tests for «Retry with MP» over a confirmed refund stuck on an unanswered provider call (HOS-2516). */

import es from '@repo/i18n/locales/es/admin-billing.json';
import type { RefundProviderCallRetryResponse } from '@repo/schemas';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/errors';
import { plainText, VISIBLE_UUID } from '../../../../../test/helpers/payment-entity-ref';
import { renderWithQueries, stuckRefund } from '../../../../../test/helpers/stuck-refund';
import { buildRefundProviderCallRetryPath } from '../../hooks/useRetryRefundProviderCalls';
import {
    RefundProviderCallRetryForm,
    readRetryRejection,
    retrySummaryKey
} from '../RefundProviderCallRetryForm';

const state = vi.hoisted(() => ({ retry: vi.fn(), read: vi.fn(), pending: false }));

vi.unmock('@/hooks/use-translations');
vi.mock('@/lib/api/client', () => ({ fetchApi: state.read }));
vi.mock('../../hooks/useRetryRefundProviderCalls', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    useRetryRefundProviderCalls: () => ({ mutateAsync: state.retry, isPending: state.pending })
}));

const REFUND_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const KEY = `refund:${REFUND_ID}:1`;
const copy = es.proposedRefunds.providerRetry;

function response(
    overrides: Partial<RefundProviderCallRetryResponse> = {}
): RefundProviderCallRetryResponse {
    return {
        refundId: REFUND_ID,
        status: 'EXECUTED',
        calls: [{ idempotencyKey: KEY, outcome: 'SENT' }],
        execution: 'EXECUTED',
        ...overrides
    };
}

function rejection(reason: string, status = 409): ApiError {
    return new ApiError('Rejected', { status, body: { error: { reason } } });
}

async function submit(refundId = REFUND_ID) {
    renderWithQueries(<RefundProviderCallRetryForm />);
    fireEvent.change(screen.getByLabelText(copy.refundId), { target: { value: refundId } });
    fireEvent.click(screen.getByRole('button', { name: copy.review }));
    fireEvent.click(await screen.findByRole('button', { name: copy.confirm }));
}

beforeEach(() => {
    state.retry.mockReset();
    state.read.mockReset();
    state.read.mockResolvedValue({ data: stuckRefund() });
    state.pending = false;
});

describe('RefundProviderCallRetryForm', () => {
    it('keeps review disabled until the refund id is a UUID', () => {
        renderWithQueries(<RefundProviderCallRetryForm />);
        const review = screen.getByRole('button', { name: copy.review });
        expect(review).toBeDisabled();
        fireEvent.change(screen.getByLabelText(copy.refundId), { target: { value: 'nope' } });
        expect(review).toBeDisabled();
        fireEvent.change(screen.getByLabelText(copy.refundId), {
            target: { value: ` ${REFUND_ID} ` }
        });
        expect(review).toBeEnabled();
    });

    it('asks for confirmation before sending, then sends the trimmed refund id', async () => {
        // Arrange
        state.retry.mockResolvedValue(response());
        renderWithQueries(<RefundProviderCallRetryForm />);
        fireEvent.change(screen.getByLabelText(copy.refundId), {
            target: { value: ` ${REFUND_ID} ` }
        });

        // Act
        fireEvent.click(screen.getByRole('button', { name: copy.review }));

        // Assert: nothing was sent yet, and the confirmation says whose refund it is.
        const text = plainText(await screen.findByTestId('stuck-refund-text'));
        expect(text).toContain('Devolución de $ 100,00');
        expect(text).toContain('Ana Pérez · ana@example.test · Profesional');
        expect(text).not.toMatch(VISIBLE_UUID);
        expect(state.read.mock.calls[0]?.[0].path).toBe(
            `/api/v1/admin/billing-refunds/stuck/${REFUND_ID}`
        );
        expect(state.retry).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: copy.confirm }));
        await waitFor(() => expect(state.retry).toHaveBeenCalledWith({ refundId: REFUND_ID }));
        expect(await screen.findByRole('status')).toHaveTextContent(copy.summary.EXECUTED);
        expect(screen.getByRole('status')).toHaveTextContent('Llamada 1');
        expect(screen.getByRole('status')).not.toHaveTextContent(REFUND_ID);
        expect(screen.getByRole('status')).toHaveTextContent(copy.calls.SENT);
    });

    it('goes back without sending', async () => {
        renderWithQueries(<RefundProviderCallRetryForm />);
        fireEvent.change(screen.getByLabelText(copy.refundId), { target: { value: REFUND_ID } });
        fireEvent.click(screen.getByRole('button', { name: copy.review }));
        fireEvent.click(await screen.findByRole('button', { name: copy.back }));
        expect(state.retry).not.toHaveBeenCalled();
        expect(screen.getByRole('button', { name: copy.review })).toBeEnabled();
    });

    it('shows each call outcome when a call is still unanswered', async () => {
        state.retry.mockResolvedValue(
            response({
                status: 'CONFIRMED',
                execution: null,
                calls: [{ idempotencyKey: KEY, outcome: 'AWAITING_PROVIDER_ANSWER' }]
            })
        );
        await submit();
        const status = await screen.findByRole('status');
        expect(status).toHaveTextContent(copy.summary.STILL_UNANSWERED);
        expect(status).toHaveTextContent(copy.calls.AWAITING_PROVIDER_ANSWER);
    });

    it('names the retry-specific rejections', async () => {
        state.retry.mockRejectedValue(rejection('REFUND_HAS_NO_UNANSWERED_CALL'));
        await submit();
        expect(await screen.findByRole('alert')).toHaveTextContent(
            copy.rejections.REFUND_HAS_NO_UNANSWERED_CALL
        );
    });

    it('reuses action 13 copy for the shared rejections', async () => {
        state.retry.mockRejectedValue(rejection('ADMINISTRATIVE_ACTION_FORBIDDEN', 403));
        await submit();
        expect(await screen.findByRole('alert')).toHaveTextContent(
            es.proposedRefunds.rejections.ADMINISTRATIVE_ACTION_FORBIDDEN
        );
    });
});

describe('HOS-4608 a refund operated by id is named before it is confirmed', () => {
    const byId = es.proposedRefunds.operateById;
    const review = () => {
        fireEvent.change(screen.getByLabelText(copy.refundId), { target: { value: REFUND_ID } });
        fireEvent.click(screen.getByRole('button', { name: copy.review }));
    };
    const confirmButton = () => screen.queryByRole('button', { name: copy.confirm });
    const retryRead = () => screen.queryByRole('button', { name: es.proposedRefunds.retry });

    it('offers no confirm button while the refund is being read', async () => {
        let answer: (value: unknown) => void = () => undefined;
        state.read.mockReturnValue(
            new Promise((resolve) => {
                answer = resolve;
            })
        );
        renderWithQueries(<RefundProviderCallRetryForm />);
        review();

        expect(await screen.findByText(byId.loading)).toBeInTheDocument();
        expect(confirmButton()).toBeNull();
        answer({ data: stuckRefund() });
        await waitFor(() => expect(confirmButton()).not.toBeNull());
    });

    it.each([
        ['REFUND_NOT_FOUND', 404, byId.notFound],
        ['REFUND_NOT_STUCK', 409, byId.notStuck]
    ])('says it with words and does not let confirm on %s', async (reason, status, message) => {
        state.read.mockRejectedValue(rejection(reason, status));
        renderWithQueries(<RefundProviderCallRetryForm />);
        review();

        expect(await screen.findByRole('alert')).toHaveTextContent(message);
        expect(confirmButton()).toBeNull();
        expect(retryRead()).toBeNull();
    });

    it.each([
        ['a server error', new ApiError('Boom', { status: 500, body: {} })],
        ['a 404 that does not name the refund', new ApiError('Gone', { status: 404, body: {} })],
        ['a network failure', new Error('offline')]
    ])('offers to read again after %s, without calling it missing', async (_name, error) => {
        state.read.mockRejectedValueOnce(error);
        renderWithQueries(<RefundProviderCallRetryForm />);
        review();

        expect(await screen.findByRole('alert')).toHaveTextContent(byId.loadFailed);
        expect(confirmButton()).toBeNull();
        fireEvent.click(retryRead() as HTMLElement);
        expect(await screen.findByTestId('stuck-refund-text')).toBeInTheDocument();
        expect(screen.queryByRole('alert')).toBeNull();
    });

    it('forgets the read, even one still travelling, when another id is typed', async () => {
        let answer: (value: unknown) => void = () => undefined;
        state.read.mockReturnValue(
            new Promise((resolve) => {
                answer = resolve;
            })
        );
        renderWithQueries(<RefundProviderCallRetryForm />);
        review();
        await screen.findByText(byId.loading);
        fireEvent.change(screen.getByLabelText(copy.refundId), {
            target: { value: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' }
        });
        answer({ data: stuckRefund() });

        await waitFor(() => expect(screen.queryByText(byId.loading)).toBeNull());
        expect(confirmButton()).toBeNull();
        expect(screen.getByRole('button', { name: copy.review })).toBeEnabled();
    });

    it('never confirms the answer of another refund', async () => {
        state.read.mockResolvedValue({
            data: stuckRefund({ refundId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' })
        });
        renderWithQueries(<RefundProviderCallRetryForm />);
        review();

        await waitFor(() => expect(screen.getByLabelText(copy.refundId)).toBeInTheDocument());
        await waitFor(() => expect(screen.queryByText(byId.loading)).toBeNull());
        expect(confirmButton()).toBeNull();
    });
});

describe('retry helpers', () => {
    it('builds the encoded administrative path', () => {
        expect(buildRefundProviderCallRetryPath({ refundId: REFUND_ID })).toBe(
            `/api/v1/admin/billing-refunds/${REFUND_ID}/retry-provider-calls`
        );
    });

    it('summarizes every status of the response', () => {
        const base = 'admin-billing.proposedRefunds.providerRetry.summary';
        expect(retrySummaryKey({ response: response() })).toBe(`${base}.EXECUTED`);
        expect(
            retrySummaryKey({
                response: response({
                    status: 'FAILED',
                    execution: null,
                    calls: [{ idempotencyKey: KEY, outcome: 'PROVIDER_REJECTED_FAILED' }]
                })
            })
        ).toBe(`${base}.FAILED`);
        expect(
            retrySummaryKey({
                response: response({
                    status: 'CONFIRMED',
                    execution: 'NOT_ACCREDITED_KEPT_CONFIRMED'
                })
            })
        ).toBe(`${base}.WAITING_ACCREDITATION`);
        expect(
            retrySummaryKey({
                response: response({
                    status: 'CONFIRMED',
                    execution: null,
                    calls: [{ idempotencyKey: KEY, outcome: 'PROVIDER_KEY_CONFLICT' }]
                })
            })
        ).toBe(`${base}.STILL_UNANSWERED`);
        expect(
            retrySummaryKey({
                response: response({
                    status: 'CONFIRMED',
                    execution: 'NOT_ACCREDITED_KEPT_CONFIRMED',
                    calls: [{ idempotencyKey: KEY, outcome: 'FOUND_AT_PROVIDER' }]
                })
            })
        ).toBe(`${base}.WAITING_ACCREDITATION`);
        // Only RF3 ran again: every call was already accepted.
        expect(
            retrySummaryKey({
                response: response({
                    status: 'CONFIRMED',
                    execution: 'NOT_ACCREDITED_KEPT_CONFIRMED',
                    calls: []
                })
            })
        ).toBe(`${base}.WAITING_ACCREDITATION`);
    });

    it('maps a concurrent retry to its own advice', () => {
        expect(readRetryRejection({ error: rejection('REFUND_RETRY_IN_PROGRESS', 409) })).toBe(
            'admin-billing.proposedRefunds.providerRetry.rejections.REFUND_RETRY_IN_PROGRESS'
        );
    });

    it('maps a call too old to retry to the panel advice', () => {
        expect(readRetryRejection({ error: rejection('REFUND_CALL_TOO_OLD_TO_RETRY', 409) })).toBe(
            'admin-billing.proposedRefunds.providerRetry.rejections.REFUND_CALL_TOO_OLD_TO_RETRY'
        );
    });

    it('HOS-2538 sends a call too old to retry to action 14, never to the manual §8.1/§8.2 writes', () => {
        // Arrange
        const copy = es.proposedRefunds.providerRetry.rejections.REFUND_CALL_TOO_OLD_TO_RETRY;
        const remainderTitle = es.proposedRefunds.remainder.title;

        expect(copy).not.toMatch(/§8\.1|§8\.2/);
        expect(copy).toMatch(/14/);
        expect(copy).toContain(remainderTitle.split(' ').slice(0, 2).join(' '));
    });

    it('maps the past-window refusal to its own advice and a 500 to the server error', () => {
        expect(readRetryRejection({ error: rejection('REFUND_PAST_PROVIDER_WINDOW', 422) })).toBe(
            'admin-billing.proposedRefunds.providerRetry.rejections.REFUND_PAST_PROVIDER_WINDOW'
        );
        expect(readRetryRejection({ error: new ApiError('Boom', { status: 500, body: {} }) })).toBe(
            'admin-billing.proposedRefunds.serverError'
        );
    });
});
