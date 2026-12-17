/**
 * HOS-3140: «Limpiar selección» + «Guardar» on «Continúa a la edición» failed
 * client-side with «Seleccioná una opción válida de la lista». The select
 * reported `''` on clear, and `''` fails `succeededByEventId: uuid().nullish()`.
 * A cleared select now reports `undefined`: it must pass the same validation the
 * edit form runs and travel as `null` in the update payload.
 */

import { EventUpdateInputSchema } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { buildEntityUpdatePayload } from '@/components/entity-pages/utils/build-update-payload';
import { validateFormWithZod } from '@/lib/validation/validate-form';

const SUCCESSOR = '00000000-0000-4000-8000-000000002028';
const t = (key: string) => key;

describe('event succession — clearing «Continúa a la edición» (HOS-3140)', () => {
    it('passes the edit form validation and sends { succeededByEventId: null }', () => {
        // Arrange: the value EntitySelectField reports on «Limpiar selección».
        const initialValues = { name: 'Fiesta 2027', succeededByEventId: SUCCESSOR };
        const values = { name: 'Fiesta 2027', succeededByEventId: undefined };

        // Act
        const errors = validateFormWithZod({ schema: EventUpdateInputSchema, data: values, t });
        const { payload } = buildEntityUpdatePayload({
            fieldIds: ['name', 'succeededByEventId'],
            values,
            initialValues,
            nullWhenClearedFieldIds: ['succeededByEventId']
        });

        // Assert
        expect(errors.succeededByEventId).toBeUndefined();
        expect(payload).toStrictEqual({ succeededByEventId: null });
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
