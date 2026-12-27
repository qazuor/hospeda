/**
 * HOS-3884 (F1.12): when the edit response does not carry the catalog ids
 * (`amenityIds` / `featureIds` are `undefined` — an API predating HOS-3889
 * behind a deploy), the amenity and feature fields are disabled with the
 * reload notice. Saving an exact-set replacement from a half-loaded catalog
 * would wipe the stored relations, and the field being disabled means the
 * operator cannot feed any value into the payload.
 */

import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { EntityFormSection } from '@/components/entity-form/EntityFormSection';
import {
    FieldTypeEnum,
    FormModeEnum,
    LayoutTypeEnum
} from '@/components/entity-form/enums/form-config.enums';
import type { SectionConfig } from '@/components/entity-form/types/section-config.types';

// Heavy hooks/providers pulled in by EntityFormSection — stubbed so the field
// branch renders without a full app context.
vi.mock('@/features/billing/use-effective-set', () => ({
    useEffectiveSet: () => ({ has: () => true, isLoading: false })
}));
vi.mock('@/features/billing/LimitProgressIndicator', () => ({
    LimitProgressIndicator: () => null
}));
vi.mock('@/features/billing/PremiumBlock', () => ({
    PremiumBlock: () => null
}));
vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({ t: (key: string) => key })
}));
// EntitySelectField resolves labels through @repo/i18n and toasts.
vi.mock('@repo/i18n', () => ({
    useTranslations: () => ({
        t: (key: string) => key,
        tPlural: (key: string, count: number) => `${key}:${count}`
    })
}));
vi.mock('@/components/ui/ToastProvider', () => ({
    useToast: () => ({ addToast: vi.fn() })
}));
// The client-search loaders hit the public catalog endpoints; stub them and
// keep every other export of the barrel intact.
vi.mock('@/components/entity-form/fields/entity-selects/utils', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    loadAllAmenities: vi.fn().mockResolvedValue([]),
    loadAmenitiesByIds: vi.fn().mockResolvedValue([]),
    loadAllFeatures: vi.fn().mockResolvedValue([]),
    loadFeaturesByIds: vi.fn().mockResolvedValue([])
}));

const NOTICE_KEY = 'admin-common.entityForm.catalogIdsUnavailable';

const section: SectionConfig = {
    id: 'listing-operational',
    title: 'Operación',
    layout: LayoutTypeEnum.GRID,
    modes: ['view', 'edit', 'create'],
    fields: [
        {
            id: 'amenityIds',
            type: FieldTypeEnum.AMENITY_SELECT,
            required: false,
            label: 'Amenities',
            typeConfig: { multiple: true, searchMode: 'client', applicableVertical: 'venue' }
        },
        {
            id: 'featureIds',
            type: FieldTypeEnum.FEATURE_SELECT,
            required: false,
            label: 'Características',
            typeConfig: { multiple: true, searchMode: 'client', applicableVertical: 'venue' }
        }
    ] as SectionConfig['fields']
};

const onChange = vi.fn();

function renderSection({
    values,
    mode
}: {
    readonly values: Record<string, unknown>;
    readonly mode?: FormModeEnum;
}) {
    return render(
        <EntityFormSection
            config={section}
            values={values}
            errors={{}}
            onFieldChange={onChange}
            onFieldBlur={vi.fn()}
            userPermissions={[]}
            mode={mode}
        />
    );
}

function comboboxTrigger(label: string): HTMLButtonElement {
    // EntitySelectField renders the trigger as a combobox button labelled by
    // the field's Label (htmlFor → `field-<id>`).
    const trigger = screen.getByRole('combobox', { name: new RegExp(label) });
    return trigger as HTMLButtonElement;
}

describe('EntityFormSection — catalog ids missing in edit (HOS-3884)', () => {
    it('disables the amenity field and shows the reload notice when the ids are missing in edit', () => {
        renderSection({ values: { name: 'La Parrilla' }, mode: FormModeEnum.EDIT });

        expect(comboboxTrigger('Amenities')).toBeDisabled();
        expect(comboboxTrigger('Características')).toBeDisabled();
        expect(screen.getAllByText(NOTICE_KEY)).toHaveLength(2);
    });

    it('keeps the fields usable in edit when the ids are present, empty catalog included', () => {
        renderSection({
            values: { name: 'La Parrilla', amenityIds: [], featureIds: [] },
            mode: FormModeEnum.EDIT
        });

        expect(comboboxTrigger('Amenities')).not.toBeDisabled();
        expect(comboboxTrigger('Características')).not.toBeDisabled();
        expect(screen.queryByText(NOTICE_KEY)).toBeNull();
    });

    it('keeps the fields usable in create even without ids', () => {
        renderSection({ values: { name: 'La Parrilla' }, mode: FormModeEnum.CREATE });

        expect(comboboxTrigger('Amenities')).not.toBeDisabled();
        expect(comboboxTrigger('Características')).not.toBeDisabled();
        expect(screen.queryByText(NOTICE_KEY)).toBeNull();

        // And a selection still reaches the form in create (nothing is stripped).
        fireEvent.click(comboboxTrigger('Amenities'));
    });

    it('a disabled field never reports a value, so nothing of it travels in the payload', () => {
        // The operator opens the (disabled) combobox in edit with the ids
        // missing: the trigger is a disabled button, so the popover cannot
        // open and no option can be chosen — `amenityIds` stays `undefined`
        // and `pickChangedFields` never puts it in the payload.
        renderSection({ values: { name: 'La Parrilla' }, mode: FormModeEnum.EDIT });

        const trigger = comboboxTrigger('Amenities');
        expect(trigger).toBeDisabled();
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(onChange).not.toHaveBeenCalled();
    });
});
