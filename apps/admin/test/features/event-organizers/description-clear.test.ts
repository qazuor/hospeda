/**
 * HOS-3888 (F1.17): clearing an event organizer's description must actually
 * clear it. The schema is `min(10).nullish()`, so an empty string is rejected
 * and the form blocks; the normalizer used to ignore `null` as well. The form
 * side of the fix is `sendNullWhenCleared: true` on the field, which makes the
 * cleared value travel as `null` in the update payload.
 */

import { EventOrganizerUpdateInputSchema } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import type { SectionConfig } from '@/components/entity-form/types/section-config.types';
import { filterSectionsByMode } from '@/components/entity-form/utils/section-filter.utils';
import { buildEntityUpdatePayload } from '@/components/entity-pages/utils/build-update-payload';
import { createEventOrganizerConsolidatedConfig } from '@/features/event-organizers/config/eventOrganizer-consolidated.config';

const t = (key: string) => key;

/**
 * Mirrors `EntityPageBase.handleSave`: the field ids and the null-when-cleared
 * ids come from the REAL event-organizer edit sections, so dropping
 * `sendNullWhenCleared` from the description field turns this red.
 */
const saveLikeEntityPageBase = ({
    values,
    initialValues
}: {
    readonly values: Record<string, unknown>;
    readonly initialValues: Record<string, unknown>;
}): Record<string, unknown> | null => {
    const config = createEventOrganizerConsolidatedConfig(t as never);
    const editSections = filterSectionsByMode(config.sections, 'edit') as SectionConfig[];
    const allFields = editSections.flatMap((section) => section.fields);
    const { payload } = buildEntityUpdatePayload({
        fieldIds: allFields.map((field) => field.id),
        values,
        initialValues,
        nullWhenClearedFieldIds: allFields
            .filter((field) => field.sendNullWhenCleared)
            .map((field) => field.id)
    });
    return payload;
};

describe('event organizer description clearing (HOS-3888)', () => {
    const descriptionField = createEventOrganizerConsolidatedConfig(t as never)
        .sections.flatMap((section) => section.fields)
        .find((field) => field.id === 'description');

    it('the description field sends null when cleared', () => {
        expect(descriptionField).toBeDefined();
        expect(descriptionField?.sendNullWhenCleared).toBe(true);
    });

    it('a cleared description travels as { description: null } in the payload', () => {
        const initialValues = {
            name: 'Municipalidad de Ceres',
            description: 'Organizadora de la fiesta tradicional de Ceres desde 1995.'
        };
        // A cleared TEXTAREA reports the empty string.
        const values = { name: 'Municipalidad de Ceres', description: '' };

        const payload = saveLikeEntityPageBase({ values, initialValues });

        expect(payload).toEqual({ description: null });
    });

    it('an unchanged description does not travel', () => {
        const description = 'Organizadora de la fiesta tradicional de Ceres desde 1995.';
        const values = { name: 'Municipalidad de Ceres', description };
        const initialValues = { name: 'Municipalidad de Ceres', description };

        const payload = saveLikeEntityPageBase({ values, initialValues });

        expect(payload).toBeNull();
    });

    it('the update schema accepts description null and rejects the empty string', () => {
        const withNull = EventOrganizerUpdateInputSchema.safeParse({ description: null });
        const withEmpty = EventOrganizerUpdateInputSchema.safeParse({ description: '' });

        expect(withNull.success).toBe(true);
        expect(withEmpty.success).toBe(false);
    });
});
