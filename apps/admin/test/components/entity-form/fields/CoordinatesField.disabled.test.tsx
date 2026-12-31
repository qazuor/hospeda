/**
 * @file CoordinatesField.disabled.test.tsx
 * @description HOS-4569 — a disabled coordinates field never moves its pin,
 * whatever the map reports.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FieldTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import { CoordinatesField } from '@/components/entity-form/fields/CoordinatesField';
import { geocodeReverse } from '@/components/entity-form/fields/nominatim-geocoding';
import type { FieldConfig } from '@/components/entity-form/types/field-config.types';

const form = vi.hoisted(() => ({
    values: {} as Record<string, unknown>,
    setFieldValue: (_id: string, _value: unknown) => {}
}));

vi.mock('@/components/entity-form/context/EntityFormContext', () => ({
    useEntityFormContext: () => form
}));
vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({ t: (key: string) => key })
}));
vi.mock('@/components/entity-form/fields/CoordinatesMapView', () => ({
    CoordinatesMapView: ({ onMove }: { onMove: (lat: number, lng: number) => void }) => (
        <button
            type="button"
            onClick={() => onMove(-32.1, -58.1)}
        >
            map-move
        </button>
    )
}));
vi.mock('@/components/entity-form/fields/nominatim-geocoding', () => ({
    geocodeForward: vi.fn(),
    geocodeReverse: vi.fn()
}));

const CONFIG = {
    id: 'meetingPointLat',
    type: FieldTypeEnum.COORDINATES,
    label: 'Coordinates',
    typeConfig: {
        type: 'COORDINATES',
        valueMapping: { lat: 'meetingPointLat', long: 'meetingPointLong' },
        addressFields: { street: 'location.street', number: 'location.number' }
    }
} as unknown as FieldConfig;

function Harness({ disabled }: { readonly disabled: boolean }) {
    const [values, setValues] = useState<Record<string, unknown>>({});
    form.values = values;
    form.setFieldValue = (id, value) => setValues((prev) => ({ ...prev, [id]: value }));
    return (
        <>
            <CoordinatesField
                config={CONFIG}
                disabled={disabled}
            />
            <output data-testid="values">{JSON.stringify(values)}</output>
        </>
    );
}

const values = () => JSON.parse(screen.getByTestId('values').textContent ?? '{}');
const moveOnMap = async () =>
    fireEvent.click(await screen.findByRole('button', { name: 'map-move' }));

beforeEach(() => {
    vi.mocked(geocodeReverse).mockReset().mockResolvedValue(null);
});

describe('CoordinatesField — disabled (HOS-4569)', () => {
    it('moves the pin when enabled', async () => {
        render(<Harness disabled={false} />);

        await moveOnMap();

        expect(values()).toMatchObject({ meetingPointLat: -32.1, meetingPointLong: -58.1 });
        // Positive control for the disabled case below: an enabled move does ask.
        await new Promise((resolve) => setTimeout(resolve, 1300));
        expect(geocodeReverse).toHaveBeenCalled();
    });

    it('keeps the pin and asks no geocoder when disabled', async () => {
        render(<Harness disabled />);

        await moveOnMap();
        await new Promise((resolve) => setTimeout(resolve, 1300));

        expect(values()).toEqual({});
        expect(geocodeReverse).not.toHaveBeenCalled();
    });
});
