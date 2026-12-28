/**
 * HOS-3875: the event location form sent keys its strict API schemas refuse, so
 * no location could be created and none with a city could be edited.
 */
import { EventLocationCreateInputSchema, EventLocationUpdateInputSchema } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { FieldTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import { filterSectionsByMode } from '@/components/entity-form/utils/section-filter.utils';
import { unflattenValues } from '@/components/entity-form/utils/unflatten-values.utils';
import { createEventLocationConsolidatedConfig } from '@/features/event-locations/config';

const t = ((key: string) => key) as Parameters<typeof createEventLocationConsolidatedConfig>[0];

const fieldsOf = (mode: 'view' | 'edit' | 'create') =>
    filterSectionsByMode(createEventLocationConsolidatedConfig(t).sections, mode).flatMap(
        ({ fields }) => fields
    );

/** What each field emits when the operator fills it. */
const SAMPLE: Readonly<Record<string, unknown>> = {
    placeName: 'Teatro Municipal',
    slug: 'teatro-municipal',
    destinationId: '22222222-2222-4222-8222-222222222222',
    street: 'San Martín',
    number: '450',
    floor: '1',
    apartment: 'A',
    coordinates: { lat: '-32.482500', long: '-58.237200' },
    lifecycleState: 'ACTIVE'
};

describe('event location form', () => {
    it.each([
        ['create', EventLocationCreateInputSchema],
        ['edit', EventLocationUpdateInputSchema]
    ] as const)('sends in %s only what the API schema accepts', (mode, schema) => {
        const ids = fieldsOf(mode).map(({ id }) => id);

        expect([...ids].sort()).toEqual(Object.keys(SAMPLE).sort());
        const payload = unflattenValues(Object.fromEntries(ids.map((id) => [id, SAMPLE[id]])));
        expect(schema.safeParse(payload).error?.issues).toBeUndefined();
    });

    it('edits the coordinates as one map field', () => {
        const coordinates = fieldsOf('edit').find(({ id }) => id === 'coordinates');

        expect(coordinates?.type).toBe(FieldTypeEnum.COORDINATES);
    });

    it('shows the city of the destination in the detail page only', () => {
        const city = (mode: 'view' | 'edit' | 'create') =>
            fieldsOf(mode).filter(({ label }) => label === 'Ciudad');

        expect(city('view').map(({ id }) => id)).toEqual(['cityDestination.name']);
        expect(city('edit')).toEqual([]);
        expect(city('create')).toEqual([]);
    });
});
