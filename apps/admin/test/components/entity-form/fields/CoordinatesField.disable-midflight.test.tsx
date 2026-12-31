/**
 * @file CoordinatesField.disable-midflight.test.tsx
 * @description HOS-4570 — a lookup started before the field turned disabled
 * (pages pass `isSaving`) never writes into it.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FieldTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import { CoordinatesField } from '@/components/entity-form/fields/CoordinatesField';
import {
    geocodeForward,
    geocodeReverse
} from '@/components/entity-form/fields/nominatim-geocoding';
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
    CoordinatesMapView: () => null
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

function Harness({ initial }: { readonly initial: Record<string, unknown> }) {
    const [values, setValues] = useState(initial);
    const [disabled, setDisabled] = useState(false);
    form.values = values;
    form.setFieldValue = (id, value) => setValues((prev) => ({ ...prev, [id]: value }));
    return (
        <>
            <CoordinatesField
                config={CONFIG}
                disabled={disabled}
            />
            <button
                type="button"
                onClick={() => setDisabled((prev) => !prev)}
            >
                toggle-disabled
            </button>
            <output data-testid="values">{JSON.stringify(values)}</output>
        </>
    );
}

const KEY = 'admin-entities.fields.coordinates';
const values = () => JSON.parse(screen.getByTestId('values').textContent ?? '{}');
const button = (key: string) => screen.getByRole('button', { name: new RegExp(`${KEY}.${key}`) });
const toggleDisabled = () =>
    fireEvent.click(screen.getByRole('button', { name: 'toggle-disabled', hidden: true }));

/** Makes the next call of `fn` wait until the returned release is called. */
function hold<T>(fn: typeof geocodeForward | typeof geocodeReverse, result: T) {
    let release: () => Promise<void> = async () => {};
    vi.mocked(fn).mockImplementationOnce(
        () =>
            new Promise((resolve) => {
                release = () =>
                    act(async () => {
                        resolve(result as never);
                        await new Promise((done) => setTimeout(done, 0));
                    });
            })
    );
    return () => release();
}

const FORWARD = { lat: -32.3, lng: -58.3, displayName: 'Mitre 100', matchedHouseNumber: '100' };
const REVERSE = { street: 'Urquiza', number: '50', displayName: 'Urquiza 50' };

beforeEach(() => {
    vi.mocked(geocodeForward).mockReset();
    vi.mocked(geocodeReverse).mockReset();
});

describe('CoordinatesField — disabled while a lookup runs (HOS-4570)', () => {
    it('writes the found point when the field stays enabled', async () => {
        const release = hold(geocodeForward, FORWARD);
        render(<Harness initial={{ 'location.street': 'Mitre' }} />);

        fireEvent.click(button('geocodingForwardLabel'));
        await release();

        expect(values()).toMatchObject({ meetingPointLat: -32.3, meetingPointLong: -58.3 });
    });

    it('drops a forward result that lands after the field turned disabled', async () => {
        const release = hold(geocodeForward, FORWARD);
        render(<Harness initial={{ 'location.street': 'Mitre' }} />);

        fireEvent.click(button('geocodingForwardLabel'));
        toggleDisabled();
        await release();

        expect(values()).toEqual({ 'location.street': 'Mitre' });
    });

    it('opens the address preview when the field stays enabled', async () => {
        const release = hold(geocodeReverse, REVERSE);
        render(<Harness initial={{ meetingPointLat: -32.1, meetingPointLong: -58.1 }} />);

        fireEvent.click(button('geocodingReverseLabel'));
        await release();

        expect(screen.getByRole('button', { name: `${KEY}.reverseDialogConfirm` })).toBeTruthy();
    });

    it('opens no address preview for a reverse result that lands after disable', async () => {
        const release = hold(geocodeReverse, REVERSE);
        render(<Harness initial={{ meetingPointLat: -32.1, meetingPointLong: -58.1 }} />);

        fireEvent.click(button('geocodingReverseLabel'));
        toggleDisabled();
        await release();

        expect(screen.queryByRole('button', { name: `${KEY}.reverseDialogConfirm` })).toBeNull();
    });

    it('closes an open address preview when the field turns disabled', async () => {
        const release = hold(geocodeReverse, REVERSE);
        render(<Harness initial={{ meetingPointLat: -32.1, meetingPointLong: -58.1 }} />);
        fireEvent.click(button('geocodingReverseLabel'));
        await release();
        expect(screen.getByRole('button', { name: `${KEY}.reverseDialogConfirm` })).toBeTruthy();

        toggleDisabled();

        expect(screen.queryByRole('button', { name: `${KEY}.reverseDialogConfirm` })).toBeNull();
    });

    it('leaves the search usable again once the field is re-enabled', async () => {
        const release = hold(geocodeForward, FORWARD);
        render(<Harness initial={{ 'location.street': 'Mitre' }} />);
        fireEvent.click(button('geocodingForwardLabel'));
        toggleDisabled();
        await release();

        toggleDisabled();

        expect(button('geocodingForwardLabel')).toBeEnabled();
    });
});
