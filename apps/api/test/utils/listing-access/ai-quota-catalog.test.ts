import { describe, expect, it } from 'vitest';
import { CHAT_FEATURE_BY_ENTITY_TYPE } from '../../../src/services/ai-context';
import {
    AI_LIMIT_KEY_BY_FEATURE,
    OWNER_CHAT_LIMIT_BY_ENTITY_TYPE,
    TOURIST_CHAT_QUOTA_FEATURES
} from '../../../src/utils/listing-access/ai-quota-catalog';

describe('ai-quota-catalog (HOS-2674)', () => {
    it('TOURIST_CHAT_QUOTA_FEATURES equals the set of CHAT_FEATURE_BY_ENTITY_TYPE values', () => {
        // Arrange + Act
        const expected = new Set(Object.values(CHAT_FEATURE_BY_ENTITY_TYPE));

        // Assert: a fourth chat vertical must fail here instead of getting its own balance.
        expect(new Set(TOURIST_CHAT_QUOTA_FEATURES)).toEqual(expected);
        expect(TOURIST_CHAT_QUOTA_FEATURES).toHaveLength(expected.size);
    });

    it('OWNER_CHAT_LIMIT_BY_ENTITY_TYPE matches the per-feature limit key of each vertical', () => {
        for (const [entityType, feature] of Object.entries(CHAT_FEATURE_BY_ENTITY_TYPE)) {
            expect(
                OWNER_CHAT_LIMIT_BY_ENTITY_TYPE[
                    entityType as keyof typeof OWNER_CHAT_LIMIT_BY_ENTITY_TYPE
                ]
            ).toBe(AI_LIMIT_KEY_BY_FEATURE[feature as keyof typeof AI_LIMIT_KEY_BY_FEATURE]);
        }
    });
});
