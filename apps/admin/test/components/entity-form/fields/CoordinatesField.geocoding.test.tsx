/**
 * @file CoordinatesField.geocoding.test.tsx
 * @description HOS-806 — the city taken from the selected destination, and the
 * point stored in two number form values. Also pins that a plain coordinates
 * field still emits its own `{ lat, long }` value.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FieldTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import { CoordinatesField } from '@/components/entity-form/fields/CoordinatesField';
import { loadDestinationGeocodeContext } from '@/components/entity-form/fields/entity-selects/utils/destination-api.utils';
import { geocodeForward } from '@/components/entity-form/fields/nominatim-geocoding';
import type { FieldConfig } from '@/components/entity-form/types/field-config.types';
import { getFieldValueIds } from '@/components/entity-form/utils/field-value-ids.utils';
import { buildEntityUpdatePayload } from '@/components/entity-pages/utils/build-update-payload';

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
    CoordinatesMapView: () => null
}));
vi.mock('@/components/entity-form/fields/nominatim-geocoding', () => ({
    geocodeForward: vi.fn(),
    geocodeReverse: vi.fn()
}));
vi.mock('@/components/entity-form/fields/entity-selects/utils/destination-api.utils', () => ({
    loadDestinationGeocodeContext: vi.fn()
}));

const MAPPED: FieldConfig = {
    id: 'meetingPointLat',
    type: FieldTypeEnum.COORDINATES,
    label: 'Coordinates',
    typeConfig: {
        type: 'COORDINATES',
        valueMapping: { lat: 'meetingPointLat', long: 'meetingPointLong' },
        addressFields: { street: 'location.street', destinationId: 'destinationId' }
    }
} as unknown as FieldConfig;

/** Renders the field over a live values object, like the entity form does. */
function Harness({
    initial,
    config = MAPPED,
    onChange
}: {
    readonly initial: Record<string, unknown>;
    readonly config?: FieldConfig;
    readonly onChange?: (value: unknown) => void;
}) {
    const [values, setValues] = useState(initial);
    form.values = values;
    form.setFieldValue = (id, value) => setValues((prev) => ({ ...prev, [id]: value }));
    return (
        <>
            <CoordinatesField
                config={config}
                onChange={onChange}
            />
            <output data-testid="values">{JSON.stringify(values)}</output>
        </>
    );
}

const values = () => JSON.parse(screen.getByTestId('values').textContent ?? '{}');
const latInput = () => screen.getByLabelText('admin-entities.fields.coordinates.latLabel');
const locate = () =>
    screen.getByRole('button', {
        name: /admin-entities.fields.coordinates.geocodingForwardLabel/
    });

describe('CoordinatesField — value mapping (HOS-806)', () => {
    it('shows the stored numbers', () => {
        render(<Harness initial={{ meetingPointLat: -32.5, meetingPointLong: -58.2 }} />);

        expect(latInput()).toHaveValue('-32.5');
    });

    it('writes numbers, keeping a half-typed value on screen', () => {
        render(<Harness initial={{}} />);

        fireEvent.change(latInput(), { target: { value: '-' } });
        expect(latInput()).toHaveValue('-');
        fireEvent.change(latInput(), { target: { value: '-32.' } });

        expect(latInput()).toHaveValue('-32.');
        expect(values().meetingPointLat).toBe(-32);
    });

    it('reads a comma as the decimal separator', () => {
        render(<Harness initial={{ meetingPointLat: -32, meetingPointLong: -58 }} />);

        fireEvent.change(latInput(), { target: { value: '-32,48' } });

        expect(latInput()).toHaveValue('-32,48');
        expect(values().meetingPointLat).toBe(-32.48);
    });

    it('keeps the pin and says so when the text is not a number', () => {
        render(<Harness initial={{ meetingPointLat: -32.5, meetingPointLong: -58.2 }} />);

        fireEvent.change(latInput(), { target: { value: '32° S' } });

        expect(latInput()).toHaveValue('32° S');
        expect(values()).toMatchObject({ meetingPointLat: -32.5, meetingPointLong: -58.2 });
        expect(screen.getByRole('alert')).toHaveTextContent(
            'admin-entities.fields.coordinates.invalidNumber'
        );
    });

    it('writes null only for an emptied input', () => {
        render(<Harness initial={{ meetingPointLat: -32.5, meetingPointLong: -58.2 }} />);

        fireEvent.change(latInput(), { target: { value: '' } });

        expect(values()).toMatchObject({ meetingPointLat: null, meetingPointLong: -58.2 });
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('leaves no pin when emptied', () => {
        render(<Harness initial={{ meetingPointLat: -32.5, meetingPointLong: -58.2 }} />);

        fireEvent.click(
            screen.getByRole('button', {
                name: /admin-entities.fields.coordinates.clearLabel/
            })
        );

        expect(values()).toMatchObject({ meetingPointLat: null, meetingPointLong: null });
    });

    it('sends both columns on save', () => {
        const { ids } = getFieldValueIds({ field: MAPPED });

        const { payload } = buildEntityUpdatePayload({
            fieldIds: ids,
            values: { meetingPointLat: -32.4, meetingPointLong: null },
            initialValues: { meetingPointLat: -32.5, meetingPointLong: -58.2 }
        });

        expect(payload).toEqual({ meetingPointLat: -32.4, meetingPointLong: null });
    });
});

describe('CoordinatesField — city from the destination (HOS-806)', () => {
    beforeEach(() => {
        vi.mocked(geocodeForward).mockReset().mockResolvedValue(null);
        vi.mocked(loadDestinationGeocodeContext)
            .mockReset()
            .mockImplementation(async ({ id }) => ({
                name: `City ${id}`,
                state: 'Entre Ríos',
                country: 'Argentina',
                center: { lat: -31, lng: -58 }
            }));
    });

    it('searches in the destination selected right now', async () => {
        render(<Harness initial={{ 'location.street': 'Mitre', destinationId: 'a' }} />);
        fireEvent.click(locate());
        await waitFor(() =>
            expect(geocodeForward).toHaveBeenLastCalledWith(
                expect.objectContaining({
                    street: 'Mitre',
                    city: 'City a',
                    state: 'Entre Ríos',
                    locality: 'City a',
                    near: { lat: -31, lng: -58 }
                })
            )
        );

        // The destination changes without saving.
        form.setFieldValue('destinationId', 'b');
        await waitFor(() => expect(values().destinationId).toBe('b'));
        fireEvent.click(locate());

        await waitFor(() =>
            expect(geocodeForward).toHaveBeenLastCalledWith(
                expect.objectContaining({ city: 'City b' })
            )
        );
    });

    it('waits for a street before searching in a destination', () => {
        render(<Harness initial={{ destinationId: 'a' }} />);

        expect(locate()).toBeDisabled();
    });

    it('does not search without the city when the destination cannot be read', async () => {
        vi.mocked(loadDestinationGeocodeContext).mockResolvedValue(null);
        render(<Harness initial={{ 'location.street': 'Mitre', destinationId: 'a' }} />);

        fireEvent.click(locate());

        await screen.findByText('admin-entities.fields.coordinates.geocodingDestinationError');
        expect(geocodeForward).not.toHaveBeenCalled();
    });
});

describe('CoordinatesField — unmapped (shared with accommodation and POIs)', () => {
    it('emits its own { lat, long } value and writes no sibling', () => {
        const onChange = vi.fn();
        const plain = {
            id: 'coordinates',
            type: FieldTypeEnum.COORDINATES,
            label: 'Coordinates',
            typeConfig: { type: 'COORDINATES' }
        } as unknown as FieldConfig;
        render(
            <Harness
                initial={{}}
                config={plain}
                onChange={onChange}
            />
        );

        fireEvent.change(latInput(), { target: { value: '-32.5' } });

        expect(onChange).toHaveBeenCalledWith({ lat: '-32.5', long: '' });
        expect(values()).toEqual({});
    });
});
