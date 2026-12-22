import { NewsletterDynamicEntityTypeEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    addClaims,
    claimedIds,
    withoutClaimed
} from '../../../../src/services/newsletter/dynamic/block-claims.js';

const EXPERIENCE = NewsletterDynamicEntityTypeEnum.EXPERIENCE;
const ACCOMMODATION = NewsletterDynamicEntityTypeEnum.ACCOMMODATION;

describe('block-claims', () => {
    it('removes claimed ids and keeps the order of the rest', () => {
        const claims = addClaims({ claims: new Set(), entityType: EXPERIENCE, ids: ['b', 'd'] });
        expect(
            withoutClaimed({ claims, entityType: EXPERIENCE, ids: ['a', 'b', 'c', 'd'] })
        ).toEqual(['a', 'c']);
    });

    it('never mixes claims of different entity types', () => {
        const claims = addClaims({ claims: new Set(), entityType: EXPERIENCE, ids: ['a'] });
        expect(withoutClaimed({ claims, entityType: ACCOMMODATION, ids: ['a'] })).toEqual(['a']);
        expect(claimedIds({ claims, entityType: ACCOMMODATION })).toEqual([]);
        expect(claimedIds({ claims, entityType: EXPERIENCE })).toEqual(['a']);
    });

    it('does not mutate the previous claims', () => {
        const before = new Set<string>();
        addClaims({ claims: before, entityType: EXPERIENCE, ids: ['a'] });
        expect(before.size).toBe(0);
    });
});
