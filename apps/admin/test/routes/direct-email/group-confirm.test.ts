/**
 * @file group-confirm.test.ts
 * HOS-3832: the count that confirms a group send, and how long it takes.
 */
import { describe, expect, it } from 'vitest';
import {
    estimateMinutes,
    formatCount,
    isSendableCount,
    isTypedCount
} from '@/routes/_authed/comunicacion/correos/-components/group-confirm';

describe('isTypedCount', () => {
    it.each(['143', ' 143 '])('accepts %j for 143', (typed) => {
        expect(isTypedCount({ typed, count: 143 })).toBe(true);
    });

    it.each([
        '',
        ' ',
        '142',
        '1430',
        '143,0',
        '143.0',
        '143.',
        '1 43',
        '1.43',
        '0143',
        '+143',
        '1.43e2',
        '0x8f',
        '143 personas'
    ])('rejects %j for 143', (typed) => {
        expect(isTypedCount({ typed, count: 143 })).toBe(false);
    });

    it.each([
        ['1200', true],
        ['1.200', true],
        ['1,200', false],
        ['12.00', false],
        ['1 200', false],
        ['1.2', false],
        ['1200.0', false]
    ])('reads %j for 1200 as %s', (typed, expected) => {
        expect(isTypedCount({ typed, count: 1200 })).toBe(expected);
    });
});

it('writes the thousands dot', () => {
    expect([1, 143, 1200, 2000, 1234567].map((count) => formatCount({ count }))).toEqual([
        '1',
        '143',
        '1.200',
        '2.000',
        '1.234.567'
    ]);
});

it('allows from 1 to 2000 people', () => {
    expect([0, 1, 2000, 2001].map((count) => isSendableCount({ count }))).toEqual([
        false,
        true,
        true,
        false
    ]);
});

it('counts a started minute as a whole one', () => {
    expect([1, 50, 51, 143, 2000].map((count) => estimateMinutes({ count }))).toEqual([
        1, 1, 2, 3, 40
    ]);
});
