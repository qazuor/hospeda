/**
 * Tests for the admin ban contract (HOS-2766 §6.10): `UserBanInputSchema` and
 * `UserBanResponseSchema`.
 */
import { describe, expect, it } from 'vitest';
import { UserBanInputSchema, UserBanResponseSchema } from '../../../src/index.js';

const inOneDay = () => new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

describe('UserBanInputSchema', () => {
    it('accepts a reason alone (permanent ban)', () => {
        // Act
        const result = UserBanInputSchema.safeParse({ reason: 'Spam' });

        // Assert
        expect(result.success).toBe(true);
    });

    it('accepts a reason with a future ISO expiry', () => {
        // Arrange
        const expiresAt = inOneDay();

        // Act
        const result = UserBanInputSchema.safeParse({ reason: 'Spam', expiresAt });

        // Assert
        expect(result.success).toBe(true);
        expect(result.data?.expiresAt).toBe(expiresAt);
    });

    it.each([
        ['missing', {}],
        ['empty', { reason: '' }],
        ['whitespace only', { reason: '   ' }],
        ['over 500 chars', { reason: 'x'.repeat(501) }]
    ])('rejects a %s reason', (_label, input) => {
        // Act
        const result = UserBanInputSchema.safeParse(input);

        // Assert
        expect(result.success).toBe(false);
        expect(result.error?.issues[0]?.path).toEqual(['reason']);
    });

    it('accepts a reason of exactly 500 chars', () => {
        // Act
        const result = UserBanInputSchema.safeParse({ reason: 'x'.repeat(500) });

        // Assert
        expect(result.success).toBe(true);
    });

    it('trims the reason', () => {
        // Act
        const result = UserBanInputSchema.safeParse({ reason: '  Spam  ' });

        // Assert
        expect(result.data?.reason).toBe('Spam');
    });

    it.each([
        ['a past date', new Date(Date.now() - 60_000).toISOString()],
        ['a non-ISO string', 'tomorrow'],
        ['a date without time', '2099-01-01']
    ])('rejects %s as expiresAt', (_label, expiresAt) => {
        // Act
        const result = UserBanInputSchema.safeParse({ reason: 'Spam', expiresAt });

        // Assert
        expect(result.success).toBe(false);
        expect(result.error?.issues[0]?.path).toEqual(['expiresAt']);
    });

    it('rejects unknown keys (no banned flag smuggled in)', () => {
        // Act
        const result = UserBanInputSchema.safeParse({ reason: 'Spam', banned: false });

        // Assert
        expect(result.success).toBe(false);
    });
});

describe('UserBanResponseSchema', () => {
    const userId = '7c9e6679-7425-40de-944b-e07fc1f90ae7';

    it('accepts a ban result', () => {
        // Act
        const result = UserBanResponseSchema.safeParse({
            userId,
            banned: true,
            banExpires: new Date(Date.now() + 60_000),
            revokedSessionCount: 3
        });

        // Assert
        expect(result.success).toBe(true);
    });

    it('accepts an unban result (no expiry, nothing revoked)', () => {
        // Act
        const result = UserBanResponseSchema.safeParse({
            userId,
            banned: false,
            banExpires: null,
            revokedSessionCount: 0
        });

        // Assert
        expect(result.success).toBe(true);
    });

    it.each([
        [
            'a non-UUID userId',
            { userId: 'abc', banned: true, banExpires: null, revokedSessionCount: 0 }
        ],
        ['a negative count', { userId, banned: true, banExpires: null, revokedSessionCount: -1 }],
        [
            'a fractional count',
            { userId, banned: true, banExpires: null, revokedSessionCount: 1.5 }
        ],
        ['a missing banExpires', { userId, banned: true, revokedSessionCount: 0 }]
    ])('rejects %s', (_label, input) => {
        // Act
        const result = UserBanResponseSchema.safeParse(input);

        // Assert
        expect(result.success).toBe(false);
    });
});
