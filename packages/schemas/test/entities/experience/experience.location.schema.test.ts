/**
 * @file experience.location.schema.test.ts
 * @description HOS-806 — the optional experience postal address: accepted on
 * write without coordinates, tolerant on read, and present on every tier.
 */

import { describe, expect, it } from 'vitest';
import { LISTING_SECTIONS } from '../../../src/catalog/listing-sections.js';
import {
    ExperienceAdminSchema,
    ExperienceProtectedSchema,
    ExperiencePublicSchema
} from '../../../src/entities/experience/experience.access.schema.js';
import {
    ExperienceOwnerUpdateInputSchema,
    ExperienceUpdateInputSchema
} from '../../../src/entities/experience/experience.crud.schema.js';
import { ExperienceAddressSchema } from '../../../src/entities/experience/experience.schema.js';

const ADDRESS = { street: 'Av. Costanera', number: '1234', floor: '1', apartment: 'B' };

describe('experience address (HOS-806)', () => {
    it('never stores coordinates: the pin lives in meetingPointLat/Long only', () => {
        const parsed = ExperienceAddressSchema.parse({
            ...ADDRESS,
            coordinates: { lat: '-32.48', long: '-58.23' }
        });

        expect(parsed).toEqual(ADDRESS);
    });

    it("accepts '' so a stored member can be cleared (HOS-910)", () => {
        expect(ExperienceAddressSchema.safeParse({ street: '', number: '' }).success).toBe(true);
    });

    it('rejects a street below the shared minimum', () => {
        expect(ExperienceAddressSchema.safeParse({ street: 'a' }).success).toBe(false);
    });

    it.each([
        ['owner PATCH', ExperienceOwnerUpdateInputSchema],
        ['admin PATCH', ExperienceUpdateInputSchema]
    ])('keeps a partial address on the %s without injecting other keys', (_name, schema) => {
        const parsed = schema.parse({ location: { number: '99' } });

        expect(parsed).toEqual({ location: { number: '99' } });
    });

    it.each([
        ['public', ExperiencePublicSchema],
        ['protected', ExperienceProtectedSchema],
        ['admin', ExperienceAdminSchema]
    ])('returns the address on the %s read, tolerating legacy bounds', (_name, schema) => {
        const parsed = schema.shape.location.parse({ street: 'a', number: '1' });

        expect(parsed).toEqual({ street: 'a', number: '1' });
    });

    it('belongs to the meeting-point section and is not behind the directions trait', () => {
        const section = LISTING_SECTIONS.experience.find((s) => s.id === 'meetingPoint');
        const traitFields = (section && 'traits' in section ? section.traits : []).flatMap(
            (trait) => trait.fields ?? []
        );

        expect(section?.fields).toContain('location');
        expect(traitFields).not.toContain('location');
    });
});
