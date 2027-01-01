/** Why a complex or hotel was not published, as what its owner can do (HOS-55). */

import { describe, expect, it } from 'vitest';
import type { ApiError } from '@/lib/api/types';
import { createTranslations } from '@/lib/i18n';
import { resolveUnitListing } from '@/lib/publish/unit-listing';
import {
    describeIncompleteUnits,
    readUnitPublishRefusal
} from '@/lib/publish/unit-publish-refusal';

const read = (error: Partial<ApiError>) =>
    readUnitPublishRefusal({ error: { status: 409, message: 'x', ...error } });
const limit = (maxAllowed: number, currentCount: number) =>
    read({
        status: 403,
        code: 'LIMIT_REACHED',
        details: { limitKey: 'max_complex_units', currentCount, maxAllowed }
    });

describe('readUnitPublishRefusal', () => {
    it('asks for a unit plan with a maximum of 0 (AC-4.4)', () => {
        expect(limit(0, 0)).toEqual({ kind: 'noPlan' });
    });

    it('gives the numbers of a full plan (AC-4.3)', () => {
        expect(limit(2, 1)).toEqual({ kind: 'overCap', max: 2, used: 1 });
    });

    it('offers the plans when the trial was used (AC-15.3)', () => {
        expect(read({ status: 403, code: 'FORBIDDEN', message: 'subscription_required' })).toEqual({
            kind: 'subscriptionRequired'
        });
    });

    it.each([
        [{ status: 409, code: 'NEW_PAID_SIGNUPS_FROZEN' }, 'paused'],
        [{ code: 'ALREADY_EXISTS', reason: 'DUPLICATE_LOCATION' }, 'duplicateLocation'],
        [{ code: 'ALREADY_EXISTS' }, 'stateChanged'],
        [{ code: 'LAST_OPERATIVE_UNIT' }, 'allInRepair'],
        [{ status: 404, code: 'NOT_FOUND' }, 'gone'],
        [{ status: 400, code: 'VALIDATION_ERROR' }, 'other'],
        [{ status: 429, code: 'RATE_LIMIT_EXCEEDED' }, 'other']
    ])('reads %o as %s', (error, kind) => {
        expect(read(error)).toEqual({ kind });
    });
});

describe('describeIncompleteUnits', () => {
    const names = new Map([
        ['a', 'Coral 1'],
        ['b', 'Coral 2'],
        ['c', 'Ceibo 1']
    ]);

    it('tells together the units that lack the same, in every language', () => {
        const incomplete = [
            { id: 'a', missing: ['price'] },
            { id: 'b', missing: ['price'] },
            { id: 'c', missing: ['photo'] }
        ];
        for (const locale of ['es', 'en', 'pt'] as const) {
            const { t } = createTranslations(locale);
            const text = describeIncompleteUnits({ incomplete, names, locale, t });
            expect(text).toMatch(/^Coral 1 (y|and|e) Coral 2: [^{}]+\. Ceibo 1: [^{}]+$/);
        }
    });

    it('says nothing of a unit it cannot name', () => {
        const { t } = createTranslations('es');
        const incomplete = [{ id: 'z', missing: ['price'] }];
        expect(describeIncompleteUnits({ incomplete, names, locale: 'es', t })).toBeNull();
    });
});

describe('resolveUnitListing', () => {
    const { t } = createTranslations('es');

    it('is nothing for a common listing', () => {
        const facts = { unitNoun: null, publicationStatus: 'DRAFT' };
        expect(resolveUnitListing({ listing: { ...facts, family: 'SINGLE' }, t })).toBeUndefined();
        expect(resolveUnitListing({ listing: facts, t })).toBeUndefined();
    });

    it('brings the word the owner chose', () => {
        const listing = {
            family: 'COMPLEX',
            unitNoun: 'CABIN',
            publicationStatus: 'DRAFT'
        } as const;
        expect(resolveUnitListing({ listing, t })).toEqual({
            family: 'COMPLEX',
            words: { noun: 'cabaña', nouns: 'cabañas', gender: 'feminine' },
            publicationStatus: 'DRAFT'
        });
    });
});
