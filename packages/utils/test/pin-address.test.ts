import { describe, expect, it } from 'vitest';
import { resolvePinAddressSuggestion } from '../src/pin-address';

const found = { street: 'Avenida San Martín', number: '123' };

describe('resolvePinAddressSuggestion (HOS-4567)', () => {
    it('suggests when the fields are empty', () => {
        expect(resolvePinAddressSuggestion({ typed: { street: '', number: '' }, found })).toEqual({
            ...found,
            label: 'Avenida San Martín 123'
        });
    });

    it('ignores case, accents, spacing and street-type abbreviations', () => {
        const typed = { street: '  av.  san martin ', number: '123' };
        expect(resolvePinAddressSuggestion({ typed, found })).toBeNull();
    });

    it('suggests when only the number differs', () => {
        const typed = { street: 'Av. San Martín', number: '125' };
        expect(resolvePinAddressSuggestion({ typed, found })?.number).toBe('123');
    });

    it('does not count a missing geocoded number as a difference', () => {
        const typed = { street: 'Mitre', number: '50' };
        expect(resolvePinAddressSuggestion({ typed, found: { street: 'Calle Mitre' } })).toBeNull();
    });

    it('says nothing without a street', () => {
        const typed = { street: '', number: '' };
        expect(resolvePinAddressSuggestion({ typed, found: { number: '1' } })).toBeNull();
    });

    it('compares a single address field as street plus number', () => {
        expect(
            resolvePinAddressSuggestion({
                typed: { street: 'Av. San Martín 123, Centro' },
                found
            })
        ).toBeNull();
        expect(resolvePinAddressSuggestion({ typed: { street: 'Mitre 1' }, found })?.street).toBe(
            'Avenida San Martín 123'
        );
    });
});
