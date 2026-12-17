/**
 * HOS-3140: «Limpiar selección» + «Guardar» on «Continúa a la edición» failed
 * client-side with «Seleccioná una opción válida de la lista». The select
 * reported `''` on clear, and `''` fails `succeededByEventId: uuid().nullish()`.
 * A cleared select now reports `undefined`: it must pass the same validation the
 * edit form runs and travel as `null` in the update payload.
 */

import { EventUpdateInputSchema } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import type { SectionConfig } from '@/components/entity-form/types/section-config.types';
import { filterSectionsByMode } from '@/components/entity-form/utils/section-filter.utils';
import { buildEntityUpdatePayload } from '@/components/entity-pages/utils/build-update-payload';
import { createEventConsolidatedConfig } from '@/features/events/config';
import { validateFormWithZod } from '@/lib/validation/validate-form';

const SUCCESSOR = '00000000-0000-4000-8000-000000002028';
const t = (key: string) => key;

/**
 * Mirrors `EntityPageBase.handleSave`: the field ids and the null-when-cleared
 * ids come from the REAL event edit sections (as `useEventPage` builds them),
 * so dropping `sendNullWhenCleared` from the event config turns this red.
 */
const saveLikeEntityPageBase = async ({
    values,
    initialValues,
    mutateAsync
}: {
    readonly values: Record<string, unknown>;
    readonly initialValues: Record<string, unknown>;
    readonly mutateAsync: (payload: Record<string, unknown>) => Promise<unknown>;
}) => {
    const config = createEventConsolidatedConfig(t as never, 'event-1');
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
    if (payload) await mutateAsync(payload);
};

describe('event succession — clearing «Continúa a la edición» (HOS-3140)', () => {
    it('passes the edit form validation and the mutation receives { succeededByEventId: null }', async () => {
        // Arrange: the value EntitySelectField reports on «Limpiar selección».
        const initialValues = { name: 'Fiesta 2027', succeededByEventId: SUCCESSOR };
        const values = { name: 'Fiesta 2027', succeededByEventId: undefined };
        const mutateAsync = vi.fn().mockResolvedValue(undefined);

        // Act
        const errors = validateFormWithZod({ schema: EventUpdateInputSchema, data: values, t });
        await saveLikeEntityPageBase({ values, initialValues, mutateAsync });

        // Assert
        expect(errors.succeededByEventId).toBeUndefined();
        expect(mutateAsync).toHaveBeenCalledTimes(1);
        expect(mutateAsync).toHaveBeenCalledWith({ succeededByEventId: null });
    });

    it('documents why the empty string could not be saved', () => {
        // Act
        const errors = validateFormWithZod({
            schema: EventUpdateInputSchema,
            data: { name: 'Fiesta 2027', succeededByEventId: '' },
            t
        });

        // Assert
        expect(errors.succeededByEventId).toBeDefined();
    });
});
