/** HOS-2893: the provider rejection of a FAILED refund is read tolerantly from its idempotency key. */
import { describe, expect, it, vi } from 'vitest';
import { readRefundRejection } from '../../../src/routes/billing-subscription/admin/read-open-refunds-rejection';

const REFUND_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

describe('readRefundRejection', () => {
    it('reads a full-shape rejection unchanged', () => {
        const warn = vi.fn();
        const result = readRefundRejection({
            result: {
                outcome: 'REJECTED',
                code: 'REJECTED',
                message: 'Mercado Pago request failed (401)',
                cause: { httpStatus: 401, message: 'Unauthorized' }
            },
            refundId: REFUND_ID,
            warn
        });
        expect(result).toEqual({
            code: 'REJECTED',
            message: 'Mercado Pago request failed (401)',
            detail: 'HTTP 401 · Unauthorized'
        });
        expect(warn).not.toHaveBeenCalled();
    });

    it('keeps a legacy rejection that recorded no message (written before ab2b784d31)', () => {
        const warn = vi.fn();
        const result = readRefundRejection({
            result: { code: 'REJECTED', outcome: 'REJECTED' },
            refundId: REFUND_ID,
            warn
        });
        expect(result).toEqual({ code: 'REJECTED', message: null, detail: null });
        expect(warn).not.toHaveBeenCalled();
    });

    it('treats an empty message as not recorded', () => {
        const result = readRefundRejection({
            result: { outcome: 'REJECTED', message: '' },
            refundId: REFUND_ID,
            warn: vi.fn()
        });
        expect(result).toEqual({ code: null, message: null, detail: null });
    });

    it.each([
        ['a string', 'REJECTED'],
        ['an array', ['REJECTED']],
        ['a wrong code type', { outcome: 'REJECTED', code: 42 }],
        ['no result', undefined]
    ])('hides a malformed result (%s) and logs a warning', (_label, result) => {
        const warn = vi.fn();
        expect(readRefundRejection({ result, refundId: REFUND_ID, warn })).toBeNull();
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn.mock.calls[0]?.[0]).toMatchObject({ refundId: REFUND_ID });
    });
});
