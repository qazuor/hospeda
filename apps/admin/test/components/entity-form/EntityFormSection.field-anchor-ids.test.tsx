/**
 * @file EntityFormSection.field-anchor-ids.test.tsx
 * @description HOS-3904 revision H3: `focusFieldElement` looks an element up
 * by `field-<id>`, but four field families never put that id on the DOM —
 * coordinates (uses `-lat`/`-long`), i18n text (`-es`/`-en`/`-pt`), and the
 * image/gallery uploaders (only `htmlFor` on their labels). For exactly those
 * types the section's grid cell carries the id, so «Ir a {campo}» reaches
 * them; field types that already render `field-<id>` themselves are excluded,
 * so the DOM keeps every id unique.
 */

import { render, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@repo/i18n', () => ({
    useTranslations: () => ({
        t: (key: string, params?: Record<string, unknown>) =>
            params?.field === undefined ? key : `${key}:${String(params.field)}`,
        tPlural: (key: string) => key
    }),
    trans: { es: {} }
}));

vi.mock('@/components/ui/ToastProvider', () => ({
    useToast: () => ({ addToast: vi.fn() })
}));

vi.mock('@/features/billing/use-effective-set', () => ({
    useEffectiveSet: () => ({ has: () => true, isLoading: false })
}));

// The Leaflet map of the coordinates field never loads under jsdom: the stub
// keeps the test on the id/focus wiring it actually asserts.
vi.mock('@/components/entity-form/fields/CoordinatesMapView', () => ({
    CoordinatesMapView: () => <div data-testid="stub-map" />
}));

import { EntityFormSection } from '@/components/entity-form/EntityFormSection';
import { FieldTypeEnum, LayoutTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import { EntityFormProvider } from '@/components/entity-form/providers/EntityFormProvider';
import type { EntityConfig } from '@/components/entity-form/types/entity-config.types';
import type { SectionConfig } from '@/components/entity-form/types/section-config.types';
import { focusFieldElement } from '@/components/entity-pages/utils/go-to-field';

// ---------------------------------------------------------------------------
// Fixtures — one section holding every family under test plus a plain text
// field that DOES render its own `field-<id>` on its input.
// ---------------------------------------------------------------------------

const section: SectionConfig = {
    id: 'media-contact',
    title: 'Media',
    layout: LayoutTypeEnum.GRID,
    fields: [
        { id: 'title', type: FieldTypeEnum.TEXT, label: 'Title' },
        { id: 'coords', type: FieldTypeEnum.COORDINATES, label: 'Coordinates' },
        { id: 'name', type: FieldTypeEnum.I18N_TEXT, label: 'Name' },
        { id: 'cover', type: FieldTypeEnum.IMAGE, label: 'Cover' },
        { id: 'gallery', type: FieldTypeEnum.GALLERY, label: 'Gallery' }
    ]
};

const entityConfig: EntityConfig = {
    id: 'accommodation',
    entityType: 'accommodation',
    sections: [section],
    viewSections: [],
    editSections: [section],
    routes: {
        base: '/catalogo/alojamientos',
        view: '/catalogo/alojamientos/$id',
        edit: '/catalogo/alojamientos/$id/edit',
        sections: {},
        editSections: {}
    },
    permissions: { view: [], edit: [], create: [], delete: [] }
};

/** CoordinatesField needs the form context (geocoder writes back into it). */
function renderSection() {
    return render(
        <EntityFormProvider
            config={entityConfig}
            initialValues={{}}
            userPermissions={[]}
        >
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

describe('EntityFormSection — the grid cell anchors fields without their own field-<id> (H3)', () => {
    it('carries field-<id> on the container of coordinates, i18n, image and gallery fields', async () => {
        renderSection();

        // The four lazy families mount after their chunk resolves.
        await waitFor(() => {
            expect(document.getElementById('field-gallery')).not.toBeNull();
        });

        for (const id of ['coords', 'name', 'cover', 'gallery']) {
            const container = document.getElementById(`field-${id}`);
            expect(container, `#${field(id)} must exist`).not.toBeNull();
            expect(document.querySelectorAll(`#field-${id}`)).toHaveLength(1);
        }
    });

    it('keeps every DOM id unique and never duplicates the text field own id', async () => {
        renderSection();

        await waitFor(() => {
            expect(document.getElementById('field-gallery')).not.toBeNull();
        });

        // TextField renders `field-title` on the input itself — exactly once,
        // with no second copy on the container.
        expect(document.querySelectorAll('#field-title')).toHaveLength(1);

        const seen = new Set<string>();
        for (const element of document.querySelectorAll('[id]')) {
            expect(seen.has(element.id), `duplicate id #${element.id}`).toBe(false);
            seen.add(element.id);
        }
    });

    it('lets focusFieldElement reach the field through the container', async () => {
        renderSection();

        await waitFor(() => {
            expect(document.getElementById('field-name')).not.toBeNull();
        });

        // i18n field: the container is not focusable, so focus lands on its
        // first focusable descendant — the `es` input.
        expect(focusFieldElement('name')).toBe(true);
        const container = document.getElementById('field-name') as HTMLElement;
        expect(container.contains(document.activeElement)).toBe(true);

        // A field that is not mounted at all still reports false.
        expect(focusFieldElement('missing')).toBe(false);
    });
});

function field(id: string): string {
    return `field-${id}`;
}
