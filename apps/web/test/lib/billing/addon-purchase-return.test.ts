import { describe, expect, it } from 'vitest';
import { parseReturnOrderRequestId } from '@/lib/billing/addon-purchase-return';

describe('addon purchase return parameter', () => {
    it('accepts only one valid order identity', () => {
        expect(
            parseReturnOrderRequestId({ search: '?compra=123e4567-e89b-42d3-a456-426614174000' })
        ).toBe('123e4567-e89b-42d3-a456-426614174000');
        expect(parseReturnOrderRequestId({ search: '?compra=invalid' })).toBeNull();
    });

    it('HOS-3179 reads the purchase when Mercado Pago glues its own query with a second «?»', () => {
        const id = '123e4567-e89b-42d3-a456-426614174000';
        expect(
            parseReturnOrderRequestId({
                search: `?compra=${id}?preapproval_id=f5374b125a7a4a40bdb52719f38e2848`
            })
        ).toBe(id);
        expect(parseReturnOrderRequestId({ search: `?compra=${id}&preapproval_id=abc` })).toBe(id);
    });

    it('HOS-3179 still rejects a value that is not a purchase id before the second «?»', () => {
        const id = '123e4567-e89b-42d3-a456-426614174000';
        expect(parseReturnOrderRequestId({ search: `?compra=${id}abc` })).toBeNull();
        expect(parseReturnOrderRequestId({ search: '?compra=?preapproval_id=abc' })).toBeNull();
        expect(parseReturnOrderRequestId({ search: '' })).toBeNull();
    });
});
