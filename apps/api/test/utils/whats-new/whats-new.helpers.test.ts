/**
 * @file whats-new.helpers.test.ts
 *
 * Unit tests for the pure What's New server helper functions (SPEC-175 T-005).
 *
 * Covers (per SPEC-175 §12.5):
 * - filterEntriesByRole: absent roles, empty array, matching, non-matching.
 * - computeSeen: baseline boundary, above-baseline unseen, explicit seenIds.
 * - resolveEntryLocale: es-only field with en/pt requests (fallback to es).
 *
 * @see SPEC-175 §6.5, §6.7, §12.5
 */
import type { WhatsNewEntry } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    computeSeen,
    filterEntriesByPublishedAt,
    filterEntriesByRole,
    resolveEntryLocale
} from '../../../src/utils/whats-new/whats-new.helpers';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const makeEntry = (overrides: Partial<WhatsNewEntry> = {}): WhatsNewEntry => ({
    id: 'test-entry',
    publishedAt: '2026-05-01T00:00:00Z',
    highlight: false,
    section: 'traveler',
    title: { es: 'Título' },
    body: { es: 'Cuerpo de la entrada.' },
    ...overrides
});

// ---------------------------------------------------------------------------
// filterEntriesByRole
// ---------------------------------------------------------------------------

describe('filterEntriesByRole', () => {
    const universal = makeEntry({ id: 'universal', roles: undefined });
    const emptyRoles = makeEntry({ id: 'empty-roles', roles: [] });
    const adminOnly = makeEntry({ id: 'admin-only', roles: ['ADMIN', 'SUPER_ADMIN'] });
    const hostOnly = makeEntry({ id: 'host-only', roles: ['HOST'] });
    const multiRole = makeEntry({ id: 'multi', roles: ['HOST', 'EDITOR'] });

    it('should return all entries when role is HOST and roles field is absent', () => {
        const result = filterEntriesByRole({ entries: [universal], roles: ['HOST'] });
        expect(result).toHaveLength(1);
        expect(result[0]?.id).toBe('universal');
    });

    it('should return all entries when role is HOST and roles is empty array', () => {
        const result = filterEntriesByRole({ entries: [emptyRoles], roles: ['HOST'] });
        expect(result).toHaveLength(1);
    });

    it('should return ADMIN-targeted entry for ADMIN role', () => {
        const result = filterEntriesByRole({ entries: [adminOnly], roles: ['ADMIN'] });
        expect(result).toHaveLength(1);
    });

    it('should exclude ADMIN-targeted entry for HOST role', () => {
        const result = filterEntriesByRole({ entries: [adminOnly], roles: ['HOST'] });
        expect(result).toHaveLength(0);
    });

    it('should exclude HOST-targeted entry for EDITOR role', () => {
        const result = filterEntriesByRole({ entries: [hostOnly], roles: ['EDITOR'] });
        expect(result).toHaveLength(0);
    });

    it('should include multi-role entry when actor role matches one of the roles', () => {
        const result = filterEntriesByRole({ entries: [multiRole], roles: ['HOST'] });
        expect(result).toHaveLength(1);
    });

    it('should include multi-role entry when actor role is EDITOR', () => {
        const result = filterEntriesByRole({ entries: [multiRole], roles: ['EDITOR'] });
        expect(result).toHaveLength(1);
    });

    it('should exclude multi-role entry when actor role is ADMIN (not in list)', () => {
        const result = filterEntriesByRole({ entries: [multiRole], roles: ['ADMIN'] });
        expect(result).toHaveLength(0);
    });

    it('should return empty array when role is null', () => {
        const result = filterEntriesByRole({ entries: [universal, adminOnly], roles: null });
        expect(result).toHaveLength(0);
    });

    it('should return empty array when role is undefined', () => {
        const result = filterEntriesByRole({
            entries: [universal, adminOnly],
            roles: undefined
        });
        expect(result).toHaveLength(0);
    });

    it('should return empty array when entries is empty', () => {
        const result = filterEntriesByRole({ entries: [], roles: ['HOST'] });
        expect(result).toHaveLength(0);
    });

    it('should handle mixed entries and return only applicable ones', () => {
        const result = filterEntriesByRole({
            entries: [universal, adminOnly, hostOnly, multiRole],
            roles: ['HOST']
        });
        // universal, hostOnly, multiRole — not adminOnly
        expect(result).toHaveLength(3);
        expect(result.map((e) => e.id)).toEqual(
            expect.arrayContaining(['universal', 'host-only', 'multi'])
        );
        expect(result.map((e) => e.id)).not.toContain('admin-only');
    });
});

// ---------------------------------------------------------------------------
// filterEntriesByPublishedAt (HOS-1216)
// ---------------------------------------------------------------------------

describe('filterEntriesByPublishedAt', () => {
    const now = '2026-05-01T00:00:00Z';

    it('should exclude an entry scheduled for the future', () => {
        const entry = makeEntry({ id: 'future', publishedAt: '2026-06-01T00:00:00Z' });
        const result = filterEntriesByPublishedAt({ entries: [entry], now });
        expect(result).toHaveLength(0);
    });

    it('should include an entry published exactly at `now` (boundary)', () => {
        const entry = makeEntry({ id: 'exact-now', publishedAt: now });
        const result = filterEntriesByPublishedAt({ entries: [entry], now });
        expect(result).toHaveLength(1);
        expect(result[0]?.id).toBe('exact-now');
    });

    it('should include an entry published in the past', () => {
        const entry = makeEntry({ id: 'past', publishedAt: '2026-01-01T00:00:00Z' });
        const result = filterEntriesByPublishedAt({ entries: [entry], now });
        expect(result).toHaveLength(1);
    });

    it('should keep only past and boundary entries out of a mixed catalog', () => {
        const past = makeEntry({ id: 'past', publishedAt: '2026-01-01T00:00:00Z' });
        const boundary = makeEntry({ id: 'boundary', publishedAt: now });
        const future = makeEntry({ id: 'future', publishedAt: '2030-01-01T00:00:00Z' });
        const result = filterEntriesByPublishedAt({ entries: [past, boundary, future], now });
        expect(result.map((e) => e.id)).toEqual(['past', 'boundary']);
    });

    it('should default `now` to the current instant when omitted', () => {
        const past = makeEntry({ id: 'long-past', publishedAt: '2020-01-01T00:00:00Z' });
        const future = makeEntry({ id: 'far-future', publishedAt: '2099-01-01T00:00:00Z' });
        const result = filterEntriesByPublishedAt({ entries: [past, future] });
        expect(result.map((e) => e.id)).toEqual(['long-past']);
    });

    it('should return an empty array for an empty entries list', () => {
        const result = filterEntriesByPublishedAt({ entries: [], now });
        expect(result).toHaveLength(0);
    });

    // -------------------------------------------------------------------------
    // Unresolved 'on-promotion' marker (HOS-1214 AC-15, F-3c/F-3d)
    //
    // This is a REGRESSION test, not a coverage test. `new Date('on-promotion')`
    // is `Invalid Date`, so `.getTime()` is `NaN`, and the CURRENT predicate
    // (`publishedAt <= now`) happens to exclude it because every comparison
    // against `NaN` is `false`. A logically-equivalent-looking rewrite —
    // `!(publishedAt > now)` — is a no-op for every REAL date, but flips this
    // one case: `NaN > now` is also `false`, so `!false` is `true`, and the
    // unresolved marker becomes VISIBLE to every user. This test exists
    // specifically to catch that rewrite. It was verified to go RED under the
    // rewrite (mutating `filterEntriesByPublishedAt` to use `!(... > nowMs)`)
    // and to pass again once reverted — see the HOS-1214 implementation report.
    // -------------------------------------------------------------------------
    it('should exclude an entry carrying the unresolved on-promotion marker (HOS-1214 AC-15)', () => {
        const marker = makeEntry({ id: 'unresolved', publishedAt: 'on-promotion' });
        const result = filterEntriesByPublishedAt({ entries: [marker], now });
        expect(result).toHaveLength(0);
    });

    it('should exclude the marker even when it is the ONLY entry and no real date is present', () => {
        const marker = makeEntry({ id: 'only-marker', publishedAt: 'on-promotion' });
        const result = filterEntriesByPublishedAt({ entries: [marker] });
        expect(result).toHaveLength(0);
    });

    it('should exclude the marker while keeping real past/boundary entries visible in a mixed catalog', () => {
        const marker = makeEntry({ id: 'unresolved', publishedAt: 'on-promotion' });
        const past = makeEntry({ id: 'past', publishedAt: '2026-01-01T00:00:00Z' });
        const future = makeEntry({ id: 'future', publishedAt: '2030-01-01T00:00:00Z' });
        const result = filterEntriesByPublishedAt({ entries: [marker, past, future], now });
        expect(result.map((e) => e.id)).toEqual(['past']);
    });
});

// ---------------------------------------------------------------------------
// computeSeen
// ---------------------------------------------------------------------------

describe('computeSeen', () => {
    const baselineAt = '2026-05-01T00:00:00Z';

    it('should return true when entry.publishedAt equals baselineAt (boundary)', () => {
        const entry = makeEntry({ id: 'boundary', publishedAt: '2026-05-01T00:00:00Z' });
        expect(computeSeen({ entry, seenIds: [], baselineAt })).toBe(true);
    });

    it('should return true when entry.publishedAt is before baselineAt', () => {
        const entry = makeEntry({ id: 'before', publishedAt: '2026-01-01T00:00:00Z' });
        expect(computeSeen({ entry, seenIds: [], baselineAt })).toBe(true);
    });

    it('should return false when entry.publishedAt is after baselineAt and id not in seenIds', () => {
        const entry = makeEntry({ id: 'after', publishedAt: '2026-06-01T00:00:00Z' });
        expect(computeSeen({ entry, seenIds: [], baselineAt })).toBe(false);
    });

    it('should return true when entry.publishedAt is after baselineAt but id is in seenIds', () => {
        const entry = makeEntry({ id: 'after-seen', publishedAt: '2026-06-01T00:00:00Z' });
        expect(computeSeen({ entry, seenIds: ['after-seen', 'other'], baselineAt })).toBe(true);
    });

    it('should return false when id is not in seenIds and publishedAt is after baseline', () => {
        const entry = makeEntry({ id: 'unseen', publishedAt: '2026-12-01T00:00:00Z' });
        expect(computeSeen({ entry, seenIds: ['something-else'], baselineAt })).toBe(false);
    });

    it('should check seenIds before baseline comparison (short-circuit)', () => {
        // Even if publishedAt > baselineAt, seenIds wins
        const entry = makeEntry({ id: 'future', publishedAt: '2030-01-01T00:00:00Z' });
        expect(computeSeen({ entry, seenIds: ['future'], baselineAt })).toBe(true);
    });
});

// ---------------------------------------------------------------------------
// resolveEntryLocale
// ---------------------------------------------------------------------------

describe('resolveEntryLocale', () => {
    describe('when the field has only es (required)', () => {
        const field = { es: 'Título en español' };

        it('should return es when locale is "en" and en is absent', () => {
            expect(resolveEntryLocale({ field, locale: 'en' })).toBe('Título en español');
        });

        it('should return es when locale is "pt" and pt is absent', () => {
            expect(resolveEntryLocale({ field, locale: 'pt' })).toBe('Título en español');
        });

        it('should return es when locale is "es"', () => {
            expect(resolveEntryLocale({ field, locale: 'es' })).toBe('Título en español');
        });

        it('should return es when locale is null', () => {
            expect(resolveEntryLocale({ field, locale: null })).toBe('Título en español');
        });

        it('should return es when locale is undefined', () => {
            expect(resolveEntryLocale({ field, locale: undefined })).toBe('Título en español');
        });
    });

    describe('when the field has es and en', () => {
        const field = { es: 'Título', en: 'Title' };

        it('should return en when locale is "en"', () => {
            expect(resolveEntryLocale({ field, locale: 'en' })).toBe('Title');
        });

        it('should return es when locale is "pt" and pt is absent', () => {
            expect(resolveEntryLocale({ field, locale: 'pt' })).toBe('Título');
        });

        it('should return es when locale is "es"', () => {
            expect(resolveEntryLocale({ field, locale: 'es' })).toBe('Título');
        });
    });

    describe('when the field has es and pt', () => {
        const field = { es: 'Título', pt: 'Título PT' };

        it('should return pt when locale is "pt"', () => {
            expect(resolveEntryLocale({ field, locale: 'pt' })).toBe('Título PT');
        });

        it('should return es when locale is "en" and en is absent', () => {
            expect(resolveEntryLocale({ field, locale: 'en' })).toBe('Título');
        });
    });

    describe('when the field has all three locales', () => {
        const field = { es: 'Título ES', en: 'Title EN', pt: 'Título PT' };

        it('should return en for en locale', () => {
            expect(resolveEntryLocale({ field, locale: 'en' })).toBe('Title EN');
        });

        it('should return pt for pt locale', () => {
            expect(resolveEntryLocale({ field, locale: 'pt' })).toBe('Título PT');
        });

        it('should return es for es locale', () => {
            expect(resolveEntryLocale({ field, locale: 'es' })).toBe('Título ES');
        });
    });
});

// ---------------------------------------------------------------------------
// section independence and provider audience (HOS-2985)
// ---------------------------------------------------------------------------

describe('filterEntriesByRole with sections (HOS-2985)', () => {
    it('lets roles alone decide visibility: section never widens or narrows it', () => {
        // Arrange
        const hostVenue = makeEntry({ id: 'a', section: 'venue', roles: ['HOST'] });
        const universalOwners = makeEntry({ id: 'b', section: 'all-owners' });

        // Act
        const forHost = filterEntriesByRole({
            entries: [hostVenue, universalOwners],
            roles: ['HOST']
        });
        const forUser = filterEntriesByRole({
            entries: [hostVenue, universalOwners],
            roles: ['USER']
        });

        // Assert
        expect(forHost.map((e) => e.id)).toEqual(['a', 'b']);
        expect(forUser.map((e) => e.id)).toEqual(['b']);
    });

    it('shows a provider entry only to an audience carrying the provider marker, ignoring roles', () => {
        // Arrange
        const entry = makeEntry({ id: 'p', section: 'provider', roles: ['HOST'] });
        const noRoles = makeEntry({ id: 'q', section: 'provider' });

        // Act
        const host = filterEntriesByRole({ entries: [entry, noRoles], roles: ['HOST'] });
        const provider = filterEntriesByRole({
            entries: [entry, noRoles],
            roles: ['USER', 'PROVIDER']
        });

        // Assert
        expect(host).toEqual([]);
        expect(provider.map((e) => e.id)).toEqual(['p', 'q']);
    });

    it('does not let the provider marker open entries of other sections', () => {
        // Arrange
        const hostOnly = makeEntry({ id: 'h', section: 'accommodation', roles: ['HOST'] });

        // Act
        const result = filterEntriesByRole({ entries: [hostOnly], roles: ['PROVIDER'] });

        // Assert
        expect(result).toEqual([]);
    });
});
