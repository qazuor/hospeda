import { describe, expect, it } from 'vitest';
import { VenueTypeEnumSchema } from '../../src/enums/venue-type.schema.js';

// Values (database order included) and the generic schema cases:
// test/enums/enums.snapshot.test.ts.
describe('VenueTypeEnumSchema missing value (HOS-2917)', () => {
    const messageFor = (input: unknown): string | undefined => {
        const result = VenueTypeEnumSchema.safeParse(input);
        return result.success ? undefined : result.error.issues[0]?.message;
    };

    it('reports an absent type as a required field, not an invalid choice', () => {
        expect(messageFor(undefined)).toBe('zodError.enums.venueType.required');
        expect(messageFor('')).toBe('zodError.enums.venueType.required');
    });

    it('still reports a wrong value as invalid', () => {
        expect(messageFor('NOT_A_TYPE')).toBe('zodError.enums.venueType.invalid');
    });
});
