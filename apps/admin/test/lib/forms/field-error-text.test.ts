/**
 * HOS-4276 (AC-F4-2.2): whatever shape an error comes in, the field shows its message.
 */
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { fieldErrorsText, fieldErrorText } from '@/lib/forms';

describe('fieldErrorText', () => {
    it('returns a text as it is', () => {
        expect(fieldErrorText({ errors: 'Required' })).toBe('Required');
        expect(fieldErrorText({ errors: ['Required', 'Too short'] })).toBe('Required');
    });

    it('returns the message of a Zod issue, never "[object Object]"', () => {
        // Arrange
        const result = z.string().min(3, 'Too short').safeParse('a');
        // Act
        const text = fieldErrorText({ errors: result.error?.issues });
        // Assert
        expect(text).toBe('Too short');
    });

    it('returns the message of an Error', () => {
        expect(fieldErrorText({ errors: [new Error('Failed')] })).toBe('Failed');
    });

    it('looks inside nested lists and skips what cannot be read', () => {
        expect(
            fieldErrorText({
                errors: [
                    undefined,
                    null,
                    '  ',
                    [],
                    [[{ message: '' }], [{ message: 'Deep' }]],
                    'Late'
                ]
            })
        ).toBe('Deep');
    });

    it.each([
        ['no errors', undefined],
        ['null', null],
        ['an empty list', []],
        ['nested empty lists', [[], [[]]]],
        ['an empty text', ''],
        ['an object without a message', [{ code: 'invalid' }]],
        ['a message that is not a text', [{ message: { nested: true } }]],
        ['a boolean and a number', [true, 3]]
    ])('returns undefined for %s', (_name, errors) => {
        expect(fieldErrorText({ errors })).toBeUndefined();
    });
});

describe('fieldErrorsText', () => {
    it('joins every message, texts and Zod issues alike', () => {
        const issues = z.object({ a: z.string('No a'), b: z.string('No b') }).safeParse({})
            .error?.issues;
        expect(fieldErrorsText({ errors: ['Required', issues] })).toBe('Required, No a, No b');
    });

    it.each([
        undefined,
        [],
        [undefined, ''],
        [[], { code: 'x' }]
    ])('returns undefined when there is nothing to read (%j)', (errors) => {
        expect(fieldErrorsText({ errors })).toBeUndefined();
    });
});
