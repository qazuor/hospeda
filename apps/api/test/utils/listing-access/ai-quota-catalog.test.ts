import { describe, expect, it } from 'vitest';
import { CHAT_FEATURE_BY_ENTITY_TYPE } from '../../../src/services/ai-context';
import {
    AI_ENTITLEMENT_KEY_BY_FEATURE,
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

    it('maps whatsapp_assistant to its own access key and monthly limit (HOS-2185 T-044)', () => {
        // Assert
        expect(AI_ENTITLEMENT_KEY_BY_FEATURE.whatsapp_assistant).toBe('whatsapp_assistant_access');
        expect(AI_LIMIT_KEY_BY_FEATURE.whatsapp_assistant).toBe(
            'max_whatsapp_interactions_per_month'
        );
    });

    it('does not quota-map the per-step feature (steps are metered, not limited)', () => {
        // Assert
        expect('whatsapp_assistant_step' in AI_ENTITLEMENT_KEY_BY_FEATURE).toBe(false);
        expect('whatsapp_assistant_step' in AI_LIMIT_KEY_BY_FEATURE).toBe(false);
    });
});
