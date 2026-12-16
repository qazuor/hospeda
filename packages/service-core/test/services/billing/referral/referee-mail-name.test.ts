import { describe, expect, it } from 'vitest';
import {
    ANONYMOUS_REFEREE,
    resolveRefereeMailName
} from '../../../../src/services/billing/referral/mask-first-name.js';

describe('HOS-3103 the referee name a referrer mail may print', () => {
    it.each([
        ['María José Pérez', 'María'],
        ["D'Angelo", "D'Angelo"],
        ['Jean-Luc Picard', 'Jean-Luc'],
        ['  Zoë ', 'Zoë']
    ])('prints the masked first name of %s', (firstName, expected) => {
        // Arrange
        // Act
        const { name } = resolveRefereeMailName({ firstName, locale: 'es' });
        // Assert
        expect(name).toBe(expected);
    });

    it.each([
        ['a URL-like name', 'evil.example'],
        ['a URL with a scheme', 'https://evil.example'],
        ['a phone number', '1155550000'],
        ['digits inside a name', 'Ana123'],
        ['an emoji', 'Ana🎉'],
        ['a lone emoji', '🎉'],
        ['punctuation', 'Ana!'],
        ['a doubled hyphen', 'Ana--Bel'],
        ['an email', 'ana@example.test'],
        ['nothing', null],
        ['a blank value', '   ']
    ])('reads %s as anonymous', (_label, firstName) => {
        // Arrange
        // Act
        const names = (['es', 'en', 'pt'] as const).map(
            (locale) => resolveRefereeMailName({ firstName, locale }).name
        );
        // Assert
        expect(names).toEqual([ANONYMOUS_REFEREE.es, ANONYMOUS_REFEREE.en, ANONYMOUS_REFEREE.pt]);
    });

    it('keeps the hostile text of a compound name out: only the masked first word is judged', () => {
        // "Visit evil.example" masks to "Visit", which is letters only and harmless.
        expect(resolveRefereeMailName({ firstName: 'Visit evil.example', locale: 'en' })).toEqual({
            name: 'Visit'
        });
        expect(resolveRefereeMailName({ firstName: 'evil.example now', locale: 'en' })).toEqual({
            name: 'Someone'
        });
    });

    it('cuts an over-long name at the masked length and keeps it only if it is letters', () => {
        expect(
            Array.from(resolveRefereeMailName({ firstName: 'A'.repeat(80), locale: 'es' }).name)
        ).toHaveLength(30);
    });
});
