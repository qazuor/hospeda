import { describe, expect, it } from 'vitest';
import {
    computeInquiryPayloadHash,
    inquiryHashesMatch
} from '../../../src/services/conversation/inquiry-payload-hash.js';

describe('computeInquiryPayloadHash (HOS-2568)', () => {
    const base = { message: 'Hola', guestName: 'Ana', guestPhone: null };

    it('is deterministic and a 64-char hex SHA-256', () => {
        const a = computeInquiryPayloadHash({ payload: base }).hash;
        const b = computeInquiryPayloadHash({ payload: { ...base } }).hash;

        expect(a).toBe(b);
        expect(a).toMatch(/^[0-9a-f]{64}$/);
    });

    it('treats an absent phone and null phone alike', () => {
        const withNull = computeInquiryPayloadHash({ payload: base }).hash;
        const absent = computeInquiryPayloadHash({
            payload: { message: 'Hola', guestName: 'Ana' }
        }).hash;

        expect(absent).toBe(withNull);
    });

    it.each([
        ['message', { ...base, message: 'Hola!' }],
        ['name', { ...base, guestName: 'Ana B' }],
        ['phone', { ...base, guestPhone: '123' }],
        ['check-in', { ...base, checkIn: '2026-12-12' }],
        ['check-out', { ...base, checkOut: '2026-12-15' }],
        ['guests', { ...base, guests: 3 }],
        ['field boundary', { message: 'HolaAna', guestName: '', guestPhone: null }]
    ])('changes when the %s changes', (_label, other) => {
        expect(computeInquiryPayloadHash({ payload: other }).hash).not.toBe(
            computeInquiryPayloadHash({ payload: base }).hash
        );
    });
});

describe('computeInquiryPayloadHash with requested units (HOS-55)', () => {
    const base = {
        message: 'Hola',
        guestName: 'Ana',
        checkIn: '2026-12-12',
        checkOut: '2026-12-15',
        guests: 2
    };
    const unit = {
        unitGroupId: 'a1b2c3d4-e5f6-4a7b-8c9d-e0f1a2b3c4d5',
        name: 'Cabaña Coral',
        count: 2
    };
    const hashOf = (requestedUnits?: Array<typeof unit> | null) =>
        computeInquiryPayloadHash({ payload: { ...base, requestedUnits } }).hash;

    it.each([
        ['absent', undefined],
        ['null', null],
        ['empty', []]
    ])('hashes %s units exactly as before the field existed', (_label, units) => {
        // Frozen: sha256 of `["Hola","Ana",null,"2026-12-12","2026-12-15",2]`, the serialization
        // of the links mailed before HOS-55. Changing it breaks every link still in an inbox.
        expect(hashOf(units)).toBe(
            'bc9c0dd8d1593659a93c40afb2024a98286bb0f7cb9c97d8b66018bb0b9f33c1'
        );
    });

    it.each([
        ['the units are added', undefined],
        ['the group changes', [{ ...unit, unitGroupId: 'b2c3d4e5-f6a7-4b8c-9d0e-f1a2b3c4d5e6' }]],
        ['the count changes', [{ ...unit, count: 3 }]],
        ['the name changes', [{ ...unit, name: 'Cabaña Jade' }]],
        ['a line is added', [unit, { ...unit, name: 'Otra' }]]
    ])('changes when %s', (_label, other) => {
        expect(hashOf(other)).not.toBe(hashOf([unit]));
    });
});

describe('inquiryHashesMatch (HOS-2568)', () => {
    const expected = computeInquiryPayloadHash({
        payload: { message: 'Hola', guestName: 'Ana' }
    }).hash;

    it('matches an equal hash', () => {
        expect(inquiryHashesMatch({ expected, actual: expected }).matches).toBe(true);
    });

    it.each([
        ['absent', undefined],
        ['not a string', 42],
        ['wrong length', 'abc'],
        ['tampered', `${expected.startsWith('a') ? 'b' : 'a'}${expected.slice(1)}`]
    ])('rejects a %s claim', (_label, actual) => {
        expect(inquiryHashesMatch({ expected, actual }).matches).toBe(false);
    });
});
