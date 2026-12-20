/**
 * @file AdditionalDestinationsField.test.tsx
 * @description Additional destinations of an experience (HOS-2640): the field,
 * its wiring in the basic-info section, the initial seeding, the PATCH diff and
 * the section ownership of the key.
 */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AdditionalDestinationsField } from '../../../../src/components/listing/editor/AdditionalDestinationsField.client';
import { BasicInfoSection } from '../../../../src/components/listing/editor/BasicInfoSection.client';
import { buildListingInitialEditData } from '../../../../src/components/listing/editor/listing-initial-data';
import { buildPatchPayload } from '../../../../src/components/listing/editor/listing-patch-payload';
import { restrictPayloadToSection } from '../../../../src/components/listing/editor/listing-section-payload';
import type { ListingDetail } from '../../../../src/lib/listing/owner-listings';
import { buildEditData } from './edit-data-fixture';

vi.mock('../../../../src/lib/i18n', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/lib/i18n')>()),
    createTranslations: () => ({
        t: (key: string, fallback?: string, params?: Record<string, unknown>) => {
            const raw = fallback ?? `[MISSING:${key}]`;
            if (!params) return raw;
            return Object.keys(params).reduce(
                (acc, k) => acc.replaceAll(`{{${k}}}`, String(params[k])),
                raw
            );
        }
    })
}));

vi.mock('@/components/host/editor/RichTextEditor.client', () => ({
    RichTextEditor: () => <textarea aria-label="rich" />
}));

vi.mock('@/components/host/editor/PlanEntitlementGate.client', () => ({
    PlanEntitlementGate: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    PlanEntitlementHint: () => null
}));

const DESTINATIONS = [
    { id: 'd1', name: 'Colon' },
    { id: 'd2', name: 'Concepcion' },
    { id: 'd3', name: 'Gualeguaychu' },
    { id: 'd4', name: 'Parana' },
    { id: 'd5', name: 'Victoria' },
    { id: 'd6', name: 'Federacion' }
];

function renderField(
    overrides: Partial<React.ComponentProps<typeof AdditionalDestinationsField>> = {}
) {
    const onChange = vi.fn();
    const utils = render(
        <AdditionalDestinationsField
            locale="es"
            destinations={DESTINATIONS}
            primaryDestinationId="d1"
            selectedIds={[]}
            onChange={onChange}
            {...overrides}
        />
    );
    return { onChange, ...utils };
}

describe('AdditionalDestinationsField', () => {
    it('explains the primary is the base and shows the count', () => {
        renderField({ selectedIds: ['d2'] });

        expect(screen.getByText(/también aparece en el listado de cada destino/)).toBeTruthy();
        expect(screen.getByText(/2 de 5 destinos/)).toBeTruthy();
        expect(screen.getByText('Concepcion')).toBeTruthy();
    });

    it('excludes the primary and the chosen ones from the add options', () => {
        renderField({ selectedIds: ['d2'] });

        const select = screen.getByRole('combobox', { name: /Agregar un destino/ });
        const names = within(select)
            .getAllByRole('option')
            .map((option) => option.textContent);

        expect(names).not.toContain('Colon');
        expect(names).not.toContain('Concepcion');
        expect(names).toContain('Gualeguaychu');
    });

    it('adds the picked destination to the end of the list', () => {
        const { onChange } = renderField({ selectedIds: ['d2'] });

        fireEvent.change(screen.getByRole('combobox', { name: /Agregar un destino/ }), {
            target: { value: 'd3' }
        });
        fireEvent.click(screen.getByRole('button', { name: 'Agregar el destino elegido' }));

        expect(onChange).toHaveBeenCalledWith(['d2', 'd3']);
    });

    it('keeps the add button disabled until something is picked', () => {
        renderField();

        expect(
            (
                screen.getByRole('button', {
                    name: 'Agregar el destino elegido'
                }) as HTMLButtonElement
            ).disabled
        ).toBe(true);
    });

    it('removes one destination', () => {
        const { onChange } = renderField({ selectedIds: ['d2', 'd3'] });

        fireEvent.click(screen.getByRole('button', { name: 'Quitar Concepcion' }));

        expect(onChange).toHaveBeenCalledWith(['d3']);
    });

    it('disables adding when primary + additional reach 5', () => {
        const { onChange } = renderField({ selectedIds: ['d2', 'd3', 'd4', 'd5'] });

        const select = screen.getByRole('combobox', { name: /Agregar un destino/ });
        expect((select as HTMLSelectElement).disabled).toBe(true);
        expect(
            (
                screen.getByRole('button', {
                    name: 'Agregar el destino elegido'
                }) as HTMLButtonElement
            ).disabled
        ).toBe(true);
        expect(screen.getByText(/5 de 5 destinos/)).toBeTruthy();
        expect(onChange).not.toHaveBeenCalled();
    });

    it('still lets the owner remove when at the limit', () => {
        const { onChange } = renderField({ selectedIds: ['d2', 'd3', 'd4', 'd5'] });

        fireEvent.click(screen.getByRole('button', { name: 'Quitar Victoria' }));

        expect(onChange).toHaveBeenCalledWith(['d2', 'd3', 'd4']);
    });
});

describe('BasicInfoSection wiring (HOS-2640)', () => {
    function renderSection(vertical: 'venue' | 'experience', onFieldChange = vi.fn()) {
        render(
            <BasicInfoSection
                locale="es"
                vertical={vertical}
                data={buildEditData({
                    destinationId: 'd1',
                    additionalDestinationIds: ['d2']
                })}
                destinations={DESTINATIONS}
                destinationsLoadFailed={false}
                errors={{}}
                onFieldChange={onFieldChange}
            />
        );
        return onFieldChange;
    }

    it('renders the field only for an experience', () => {
        renderSection('experience');
        expect(screen.queryByTestId('additional-destinations')).not.toBeNull();
    });

    it('does not render the field for a venue', () => {
        renderSection('venue');
        expect(screen.queryByTestId('additional-destinations')).toBeNull();
    });

    it('drops a destination from the additional list when it becomes the primary', () => {
        const onFieldChange = renderSection('experience');

        fireEvent.change(screen.getByRole('combobox', { name: /Ciudad \/ Destino/ }), {
            target: { value: 'd2' }
        });

        expect(onFieldChange).toHaveBeenCalledWith('destinationId', 'd2');
        expect(onFieldChange).toHaveBeenCalledWith('additionalDestinationIds', []);
    });

    it('leaves the additional list alone when the new primary is not in it', () => {
        const onFieldChange = renderSection('experience');

        fireEvent.change(screen.getByRole('combobox', { name: /Ciudad \/ Destino/ }), {
            target: { value: 'd3' }
        });

        expect(onFieldChange).toHaveBeenCalledTimes(1);
        expect(onFieldChange).toHaveBeenCalledWith('destinationId', 'd3');
    });
});

describe('initial data seeding (HOS-2640)', () => {
    const seed = (extra: Record<string, unknown>) =>
        buildListingInitialEditData({
            initialData: { name: 'X', destinationId: 'd1', ...extra } as unknown as ListingDetail
        });

    it('seeds the ids from additionalDestinations', () => {
        const data = seed({
            additionalDestinations: [
                { id: 'd2', name: 'Concepcion', slug: 'concepcion' },
                { id: 'd3', name: 'Gualeguaychu', slug: 'gualeguaychu' }
            ]
        });

        expect(data.additionalDestinationIds).toEqual(['d2', 'd3']);
    });

    it('reads absent or malformed read-backs as an empty list', () => {
        expect(seed({}).additionalDestinationIds).toEqual([]);
        expect(seed({ additionalDestinations: 'x' }).additionalDestinationIds).toEqual([]);
        expect(
            seed({ additionalDestinations: [null, { name: 'no id' }] }).additionalDestinationIds
        ).toEqual([]);
    });
});

describe('PATCH payload (HOS-2640)', () => {
    // The shared fixture leaves out the experience checklists.
    const baseline = buildEditData({
        additionalDestinationIds: ['d2'],
        whatToBring: [],
        requirements: [],
        meetingPointDirections: []
    });

    it('omits the key when the list is unchanged', () => {
        const payload = buildPatchPayload({
            current: { ...baseline },
            baseline,
            vertical: 'experience'
        });
        expect('additionalDestinationIds' in payload).toBe(false);
    });

    it('sends the replacement list when it changed', () => {
        const payload = buildPatchPayload({
            current: { ...baseline, additionalDestinationIds: ['d2', 'd3'] },
            baseline,
            vertical: 'experience'
        });
        expect(payload.additionalDestinationIds).toEqual(['d2', 'd3']);
    });

    it('sends [] to clear the list', () => {
        const payload = buildPatchPayload({
            current: { ...baseline, additionalDestinationIds: [] },
            baseline,
            vertical: 'experience'
        });
        expect(payload.additionalDestinationIds).toEqual([]);
    });

    it('never sends it for a venue, even if the state differs', () => {
        const payload = buildPatchPayload({
            current: { ...baseline, additionalDestinationIds: ['d2', 'd3'] },
            baseline,
            vertical: 'venue'
        });
        expect('additionalDestinationIds' in payload).toBe(false);
    });

    it('travels with the basic-info section only', () => {
        const payload = { additionalDestinationIds: ['d2'], destinationId: 'd1' };

        expect(restrictPayloadToSection({ payload, sectionId: 'basicInfo' })).toEqual(payload);
        expect(restrictPayloadToSection({ payload, sectionId: 'price' })).toEqual({});
    });
});
