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
        expect(formatArgentinePhone({ phone: '+543435123456' })).toBe('+54 343 512-3456');
    });

    it('formats a mobile number keeping the 9', () => {
        expect(formatArgentinePhone({ phone: '+5493442123456' })).toBe('+54 9 3442 12-3456');
    });

    it('ignores existing separators', () => {
        expect(formatArgentinePhone({ phone: '+54 (3442) 00-0000' })).toBe('+54 3442 00-0000');
    });

    it('returns anything it cannot classify unchanged', () => {
        expect(formatArgentinePhone({ phone: '03442 123' })).toBe('03442 123');
        expect(formatArgentinePhone({ phone: '+1 555 0100' })).toBe('+1 555 0100');
    });
});
