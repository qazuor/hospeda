import { describe, expect, it } from 'vitest';
import { formatArgentinePhone } from '../src/phone';

const fmt = (phone: string) => formatArgentinePhone({ phone });

describe('formatArgentinePhone', () => {
    it('formats a 4-digit-area landline (HOS-2753)', () => {
        expect(fmt('+543442000000')).toBe('+54 3442 00-0000');
    });

    it('resolves the area by subscriber range: Parana 343 vs Nogoya 3435', () => {
        expect(fmt('+543435431234')).toBe('+54 343 543-1234');
        expect(fmt('+543435451234')).toBe('+54 3435 45-1234');
    });

    it('resolves overlapping prefixes: 2202 vs 220, 348 vs 3482', () => {
        expect(fmt('+542202412345')).toBe('+54 2202 41-2345');
        expect(fmt('+543484123456')).toBe('+54 348 412-3456');
        expect(fmt('+543482123456')).toBe('+54 3482 12-3456');
    });

    it('formats Rio Gallegos 2966 and CABA 11', () => {
        expect(fmt('+542966422345')).toBe('+54 2966 42-2345');
        expect(fmt('+541145678901')).toBe('+54 11 4567-8901');
    });

    it('formats a mobile keeping the 9', () => {
        expect(fmt('+5493442123456')).toBe('+54 9 3442 12-3456');
    });

    it('ignores existing separators', () => {
        expect(fmt('+54 (3442) 00-0000')).toBe('+54 3442 00-0000');
    });

    it('returns invalid or non-Argentine input unchanged', () => {
        for (const phone of [
            '',
            'abc',
            '+54',
            '+5434420',
            '+1 555 0100',
            '03442 15 123456',
            '3442 15-123456'
        ]) {
            expect(fmt(phone)).toBe(phone);
        }
    });
});
