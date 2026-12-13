import { describe, expect, it } from 'vitest';
import { ExperienceTypeEnumSchema } from '../../src/enums/experience-type.schema.js';

describe('ExperienceTypeEnumSchema missing value (HOS-2917)', () => {
    const messageFor = (input: unknown): string | undefined => {
        const result = ExperienceTypeEnumSchema.safeParse(input);
        return result.success ? undefined : result.error.issues[0]?.message;
    };

    it('reports an absent type as a required field, not an invalid choice', () => {
        expect(messageFor(undefined)).toBe('zodError.enums.experienceType.required');
        expect(messageFor('')).toBe('zodError.enums.experienceType.required');
    });

    it('still reports a wrong value as invalid', () => {
        expect(messageFor('NOT_A_TYPE')).toBe('zodError.enums.experienceType.invalid');
    });
});
