import { describe, expect, it } from 'vitest';
import {
    EXPERIENCE_MAX_ADDITIONAL_DESTINATIONS,
    EXPERIENCE_MAX_DESTINATIONS,
    ExperienceAdditionalDestinationIdsSchema,
    ExperienceOwnerUpdateInputSchema
} from '../../../src/entities/experience/index.js';

const uuid = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;

describe('experience additional destinations schema (HOS-2640)', () => {
    it('caps the total at 5: the primary plus 4 additional', () => {
        expect(EXPERIENCE_MAX_DESTINATIONS).toBe(5);
        expect(EXPERIENCE_MAX_ADDITIONAL_DESTINATIONS).toBe(4);
    });

    it('accepts 0 to 4 distinct UUIDs', () => {
        for (const count of [0, 1, 4]) {
            const ids = Array.from({ length: count }, (_, i) => uuid(i));
            expect(ExperienceAdditionalDestinationIdsSchema.safeParse(ids).success).toBe(true);
        }
    });

    it('rejects a 5th additional destination with the tooMany key', () => {
        const result = ExperienceAdditionalDestinationIdsSchema.safeParse(
            Array.from({ length: 5 }, (_, i) => uuid(i))
        );

        expect(result.success).toBe(false);
        expect(JSON.stringify(result.error?.issues)).toContain(
            'zodError.experience.additionalDestinationIds.tooMany'
        );
    });

    it('rejects duplicates and non-UUIDs', () => {
        expect(ExperienceAdditionalDestinationIdsSchema.safeParse([uuid(1), uuid(1)]).success).toBe(
            false
        );
        expect(ExperienceAdditionalDestinationIdsSchema.safeParse(['nope']).success).toBe(false);
    });

    it('is accepted by the owner update schema and kept (not stripped)', () => {
        const parsed = ExperienceOwnerUpdateInputSchema.parse({
            additionalDestinationIds: [uuid(1)]
        });

        expect(parsed.additionalDestinationIds).toEqual([uuid(1)]);
    });
});
