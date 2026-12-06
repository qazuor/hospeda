import { describe, expect, it } from 'vitest';
import { formatArgentinePhone } from '../src/phone';

describe('formatArgentinePhone', () => {
    it('formats a 4-digit-area landline (HOS-2753)', () => {
        expect(formatArgentinePhone({ phone: '+543442000000' })).toBe('+54 3442 00-0000');
    });

    it('formats a 2-digit-area landline (Buenos Aires)', () => {
        expect(formatArgentinePhone({ phone: '+541145678901' })).toBe('+54 11 4567-8901');
    });

    it('formats a 3-digit-area landline', () => {
        expect(formatArgentinePhone({ phone: '+543431123456' })).toBe('+54 343 112-3456');
    });

    it('formats a mobile number keeping the 9', () => {
        expect(formatArgentinePhone({ phone: '+5493442123456' })).toBe('+54 9 3442 12-3456');
    });

    it('does not take a 4-digit code for its 3-digit lookalike (Rio Gallegos 2966)', () => {
        expect(formatArgentinePhone({ phone: '+542966422345' })).toBe('+54 2966 42-2345');
        expect(formatArgentinePhone({ phone: '+542901422345' })).toBe('+54 2901 42-2345');
    });

    it('keeps 3-digit codes (Rosario 341, Cordoba 351)', () => {
        expect(formatArgentinePhone({ phone: '+543414123456' })).toBe('+54 341 412-3456');
        expect(formatArgentinePhone({ phone: '+543514123456' })).toBe('+54 351 412-3456');
    });

    it('resolves both sides of an overlapping prefix (ENACOM table)', () => {
        expect(formatArgentinePhone({ phone: '+542202412345' })).toBe('+54 2202 41-2345');
        expect(formatArgentinePhone({ phone: '+542201412345' })).toBe('+54 220 141-2345');
        expect(formatArgentinePhone({ phone: '+543484123456' })).toBe('+54 348 412-3456');
        expect(formatArgentinePhone({ phone: '+543482123456' })).toBe('+54 3482 12-3456');
    });

    it('leaves an unassigned prefix unchanged', () => {
        expect(formatArgentinePhone({ phone: '+542000123456' })).toBe('+542000123456');
        expect(formatArgentinePhone({ phone: '+543999123456' })).toBe('+543999123456');
    });

    it('leaves legacy domestic forms and unknown prefixes unchanged', () => {
        for (const phone of [
            '03442 15 123456',
            '3442 15-123456',
            '+545112345678',
            '+541234567890'
        ]) {
            expect(formatArgentinePhone({ phone })).toBe(phone);
        }
    });

    it('ignores existing separators', () => {
        expect(formatArgentinePhone({ phone: '+54 (3442) 00-0000' })).toBe('+54 3442 00-0000');
    });

    it('returns anything it cannot classify unchanged', () => {
        expect(formatArgentinePhone({ phone: '03442 123' })).toBe('03442 123');
        expect(formatArgentinePhone({ phone: '+1 555 0100' })).toBe('+1 555 0100');
    });
});
