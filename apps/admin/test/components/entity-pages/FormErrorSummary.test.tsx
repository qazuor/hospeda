/**
 * FormErrorSummary (HOS-3892, AC-F1-5.1): a rule that crosses fields has no
 * field to render under, so the summary is the only place it can be read.
 */

import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { useEntityFormContext } from '@/components/entity-form/context/EntityFormContext';
import { FieldTypeEnum, LayoutTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import { EntityFormProvider } from '@/components/entity-form/providers/EntityFormProvider';
import type { EntityConfig } from '@/components/entity-form/types/entity-config.types';
import type { SectionConfig } from '@/components/entity-form/types/section-config.types';
import { FormErrorSummary } from '@/components/entity-pages/FormErrorSummary';

const section: SectionConfig = {
    id: 'range',
    title: 'Rango',
    layout: LayoutTypeEnum.GRID,
    fields: [
        { id: 'from', type: FieldTypeEnum.TEXT, label: 'Desde' },
        { id: 'to', type: FieldTypeEnum.TEXT, label: 'Hasta' }
    ]
};

const config: EntityConfig = {
    id: 'range',
    entityType: 'range',
    sections: [section],
    viewSections: [],
    editSections: [section],
    routes: { base: '/r', view: '/r/$id', edit: '/r/$id/edit', sections: {}, editSections: {} },
    permissions: { view: [], edit: [], create: [], delete: [] }
};

const rangeSchema = z
    .object({ from: z.number(), to: z.number() })
    .refine((value) => value.to >= value.from, { message: 'El rango está invertido.' });

function SaveAndSummary() {
    const { errors, save } = useEntityFormContext();
    return (
        <>
            <FormErrorSummary
                errors={errors}
                sections={[section]}
            />
            <button
                type="button"
                onClick={() => void save().catch(() => undefined)}
            >
                Guardar
            </button>
        </>
    );
}

describe('FormErrorSummary', () => {
    it('shows a failed cross-field rule when saving, without a field name', async () => {
        // Arrange
        const onSave = vi.fn();
        render(
            <EntityFormProvider
                config={config}
                initialValues={{ from: 5, to: 1 }}
                userPermissions={[]}
                onSave={onSave}
                zodSchema={rangeSchema}
            >
                <SaveAndSummary />
            </EntityFormProvider>
        );

        // Act
        await act(async () => {
            fireEvent.click(screen.getByText('Guardar'));
        });

        // Assert
        expect(onSave).not.toHaveBeenCalled();
        expect(screen.getByRole('listitem').textContent).toBe('El rango está invertido.');
    });

    it('keeps the field name on field errors', () => {
        // Act
        render(
            <FormErrorSummary
                errors={{ from: 'Falta' }}
                sections={[section]}
            />
        );

        // Assert
        expect(screen.getByRole('listitem').textContent).toBe('Desde: Falta');
    });
});
