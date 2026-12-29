import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@repo/i18n', () => ({
    useTranslations: () => ({
        t: (key: string, params?: Record<string, unknown>) =>
            params?.field === undefined ? key : `${key}:${String(params.field)}`
    }),
    trans: { es: {} }
}));

import { FieldTypeEnum, LayoutTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import type { SectionConfig } from '@/components/entity-form/types/section-config.types';
import { FormErrorSummary } from '@/components/entity-pages/FormErrorSummary';
import { focusFieldElement } from '@/components/entity-pages/utils/go-to-field';

const sections: SectionConfig[] = [
    {
        id: 'basic',
        title: 'Basic',
        layout: LayoutTypeEnum.GRID,
        fields: [{ id: 'title', type: FieldTypeEnum.TEXT, label: 'Title' }]
    },
    {
        id: 'contact',
        title: 'Contact',
        layout: LayoutTypeEnum.GRID,
        fields: [{ id: 'location', type: FieldTypeEnum.TEXT, label: 'Location' }]
    }
];

const summaryErrors = {
    title: 'Falta el título',
    'location.city': 'Ciudad inválida',
    _form: 'Error general del formulario',
    'unknown.field': 'Error de un campo ajeno'
};

afterEach(() => {
    document.body.innerHTML = '';
});

describe('FormErrorSummary — each on-screen error links to its field (HOS-3900)', () => {
    it('renders an Ir a {campo} button for every entry whose field is on screen', () => {
        const goToField = vi.fn();
        render(
            <FormErrorSummary
                errors={summaryErrors}
                sections={sections}
                onGoToField={goToField}
            />
        );

        expect(screen.getByRole('button', { name: 'error.form.go-to-field:Title' })).toBeDefined();
        expect(
            screen.getByRole('button', { name: 'error.form.go-to-field:Location' })
        ).toBeDefined();
    });

    it('clicking the button asks to go to the on-screen field id', () => {
        const goToField = vi.fn();
        render(
            <FormErrorSummary
                errors={summaryErrors}
                sections={sections}
                onGoToField={goToField}
            />
        );

        fireEvent.click(screen.getByRole('button', { name: 'error.form.go-to-field:Title' }));
        expect(goToField).toHaveBeenCalledWith('title');

        fireEvent.click(screen.getByRole('button', { name: 'error.form.go-to-field:Location' }));
        // The error path `location.city` has no field of its own: the link
        // targets the `location` field the form renders.
        expect(goToField).toHaveBeenCalledWith('location');
        expect(goToField).toHaveBeenCalledTimes(2);
    });

    it('keeps the form-level and undeclared entries as plain text', () => {
        const goToField = vi.fn();
        render(
            <FormErrorSummary
                errors={summaryErrors}
                sections={sections}
                onGoToField={goToField}
            />
        );

        expect(screen.getByText('Error general del formulario')).toBeDefined();
        expect(screen.getByText('Error de un campo ajeno')).toBeDefined();
        expect(screen.getAllByRole('button')).toHaveLength(2);
        expect(goToField).not.toHaveBeenCalled();
    });

    it('renders no buttons without an onGoToField handler', () => {
        render(
            <FormErrorSummary
                errors={summaryErrors}
                sections={sections}
            />
        );

        expect(screen.queryAllByRole('button')).toHaveLength(0);
    });
});

describe('focusFieldElement (HOS-3900)', () => {
    it('focuses the input behind the field id', () => {
        document.body.innerHTML = '<div><input id="field-title" /></div>';

        expect(focusFieldElement('title')).toBe(true);
        expect(document.activeElement?.id).toBe('field-title');
    });

    it('focuses a non-focusable container by giving it a tabindex', () => {
        document.body.innerHTML = '<div id="field-editor"><p>rich text</p></div>';

        expect(focusFieldElement('editor')).toBe(true);
        const wrapper = document.getElementById('field-editor');
        expect(wrapper?.getAttribute('tabindex')).toBe('-1');
        expect(document.activeElement?.id).toBe('field-editor');
    });

    it('reports a missing field instead of throwing', () => {
        expect(focusFieldElement('missing')).toBe(false);
    });
});
