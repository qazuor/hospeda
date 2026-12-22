/**
 * Unit tests for the gap decision of a translation run (HOS-3199).
 */
import { computeTranslationSourceHash } from '@repo/service-core';
import { describe, expect, it } from 'vitest';
import { isStaleMachinePair, shouldTranslatePair } from '../translation-pair-refresh.js';

const CURRENT = computeTranslationSourceHash({ text: 'Playas y termas' }).hash;
const OLD = computeTranslationSourceHash({ text: 'Playas' }).hash;
const AT = '2026-12-01T00:00:00.000Z';

describe('isStaleMachinePair', () => {
    it('is stale for an AI pair whose sourceHash differs from the current one', () => {
        // Arrange
        const pairMeta = { autoTranslated: true, translatedAt: AT, sourceHash: OLD };

        // Act
        const stale = isStaleMachinePair({ pairMeta, currentSourceHash: CURRENT });

        // Assert
        expect(stale).toBe(true);
    });

    it('is not stale for an AI pair in sync with the current source', () => {
        // Arrange
        const pairMeta = { autoTranslated: true, translatedAt: AT, sourceHash: CURRENT };

        // Act / Assert
        expect(isStaleMachinePair({ pairMeta, currentSourceHash: CURRENT })).toBe(false);
    });

    it('is never stale for a manual pair, even with an old sourceHash', () => {
        // Arrange
        const pairMeta = { autoTranslated: false, translatedAt: AT, sourceHash: OLD };

        // Act / Assert
        expect(isStaleMachinePair({ pairMeta, currentSourceHash: CURRENT })).toBe(false);
    });

    it('is never stale without meta or without a sourceHash', () => {
        // Arrange
        const noHash = { autoTranslated: true, translatedAt: AT };

        // Act / Assert
        expect(isStaleMachinePair({ pairMeta: undefined, currentSourceHash: CURRENT })).toBe(false);
        expect(isStaleMachinePair({ pairMeta: noHash, currentSourceHash: CURRENT })).toBe(false);
    });
});

describe('shouldTranslatePair', () => {
    it('never translates a manual pair, filled or empty', () => {
        // Arrange
        const pairMeta = { autoTranslated: false, translatedAt: AT, sourceHash: OLD };

        // Act / Assert
        for (const value of ['Hand written', '']) {
            expect(
                shouldTranslatePair({
                    value,
                    pairMeta,
                    currentSourceHash: CURRENT,
                    refreshStale: true
                })
            ).toBe(false);
        }
    });

    it('never translates a filled pair without meta', () => {
        // Act
        const result = shouldTranslatePair({
            value: 'Typed before HOS-3199',
            pairMeta: undefined,
            currentSourceHash: CURRENT,
            refreshStale: true
        });

        // Assert
        expect(result).toBe(false);
    });

    it('translates an empty pair without meta', () => {
        // Act / Assert
        expect(
            shouldTranslatePair({
                value: '  ',
                pairMeta: undefined,
                currentSourceHash: CURRENT,
                refreshStale: false
            })
        ).toBe(true);
    });

    it('skips an in-sync machine pair', () => {
        // Arrange
        const pairMeta = { autoTranslated: true, translatedAt: AT, sourceHash: CURRENT };

        // Act / Assert
        expect(
            shouldTranslatePair({
                value: 'Beaches and hot springs',
                pairMeta,
                currentSourceHash: CURRENT,
                refreshStale: true
            })
        ).toBe(false);
    });

    it('re-translates a stale machine pair only when refreshStale is set', () => {
        // Arrange
        const pairMeta = { autoTranslated: true, translatedAt: AT, sourceHash: OLD };
        const base = { value: 'Beaches', pairMeta, currentSourceHash: CURRENT };

        // Act / Assert
        expect(shouldTranslatePair({ ...base, refreshStale: true })).toBe(true);
        expect(shouldTranslatePair({ ...base, refreshStale: false })).toBe(false);
    });
});
