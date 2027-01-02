/**
 * «Ir a {campo}» reaches every field type (HOS-3904).
 *
 * Walks the whole `FieldTypeEnum`, so a new type cannot be left out: each one must put
 * `field-<id>` on the DOM exactly once, on its own control or on the grid cell.
 */

import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../helpers/render-with-providers';

vi.mock('@/features/billing/use-effective-set', () => ({
    useEffectiveSet: () => ({ has: () => true, isLoading: false })
}));

vi.mock('@/lib/api/client', () => ({
    // With a schema the real client returns the payload already out of its envelope.
    fetchApi: vi.fn(async ({ schema }: { readonly schema?: unknown }) => ({
        data: schema ? { items: [] } : { success: true, data: { items: [] } }
    }))
}));

// Leaflet does not load under jsdom.
vi.mock('@/components/entity-form/fields/CoordinatesMapView', () => ({
    CoordinatesMapView: () => null
}));

import { EntityFormSection } from '@/components/entity-form/EntityFormSection';
import { FieldTypeEnum, LayoutTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import { EntityFormProvider } from '@/components/entity-form/providers/EntityFormProvider';
import type { EntityConfig } from '@/components/entity-form/types/entity-config.types';
import type { SectionConfig } from '@/components/entity-form/types/section-config.types';
import { focusFieldElement } from '@/components/entity-pages/utils/go-to-field';

function renderField(type: FieldTypeEnum) {
    const section: SectionConfig = {
        id: 'probe-section',
        title: 'Probe',
        layout: LayoutTypeEnum.GRID,
        fields: [
            {
                id: 'probe',
                type,
                label: 'Probe',
                typeConfig: { options: [{ value: 'one', label: 'One' }] }
            } as SectionConfig['fields'][number]
        ]
    };
    const config: EntityConfig = {
        id: 'probe',
        entityType: 'probe',
        sections: [section],
        viewSections: [],
        editSections: [section],
        routes: { base: '/', view: '/', edit: '/', sections: {}, editSections: {} },
        permissions: { view: [], edit: [], create: [], delete: [] }
    };
    renderWithProviders(
        <EntityFormProvider
            config={config}
            initialValues={{}}
            userPermissions={[]}
        >
            <button type="button">summary</button>
            <EntityFormSection
                config={section}
                values={{}}
                errors={{}}
                onFieldChange={vi.fn()}
                onFieldBlur={vi.fn()}
            />
        </EntityFormProvider>
    );
}

describe('EntityFormSection: every field type can take the focus from the summary', () => {
    it.each(Object.values(FieldTypeEnum))('%s', async (type) => {
        renderField(type);
        // The lazy fields and the editor replace their placeholder first.
        await waitFor(() => {
            expect(document.querySelector('.animate-pulse, [aria-busy="true"]')).toBeNull();
        });
        screen.getByRole('button', { name: 'summary' }).focus();

        await waitFor(() => {
            expect(document.querySelectorAll('[id="field-probe"]')).toHaveLength(1);
            expect(focusFieldElement('probe')).toBe(true);
            expect(document.getElementById('field-probe')).toContainElement(
                document.activeElement as HTMLElement
            );
        });
    });
});
