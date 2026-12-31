/**
 * @file CoordinatesField.pin-suggestion.test.tsx
 * @description HOS-4567 — a hand-moved pin suggests its address, never writes it
 * on its own.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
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
    useTranslations: () => ({
        t: (key: string, params?: { address?: string }) =>
            params?.address ? `${key}:${params.address}` : key
    })
}));
vi.mock('@/components/entity-form/fields/CoordinatesMapView', () => ({
    CoordinatesMapView: ({ onMove }: { onMove: (lat: number, lng: number) => void }) => (
        <>
            <button
                type="button"
                onClick={() => onMove(-32.1, -58.1)}
            >
                move-a
            </button>
            <button
                type="button"
                onClick={() => onMove(-32.2, -58.2)}
            >
                move-b
            </button>
        </>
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

function Harness({ initial = {} }: { readonly initial?: Record<string, unknown> }) {
    const [values, setValues] = useState(initial);
    form.values = values;
    form.setFieldValue = (id, value) => setValues((prev) => ({ ...prev, [id]: value }));
    return (
        <>
            <CoordinatesField config={CONFIG} />
            <output data-testid="values">{JSON.stringify(values)}</output>
        </>
    );
}

const KEY = 'admin-entities.fields.coordinates';
const notice = (address: string) => `${KEY}.addressSuggestion:${address}`;
const applyName = `${KEY}.addressSuggestionApply`;
const values = () => JSON.parse(screen.getByTestId('values').textContent ?? '{}');
const move = async (name: 'move-a' | 'move-b') =>
    fireEvent.click(await screen.findByRole('button', { name }));
const settle = () => new Promise((resolve) => setTimeout(resolve, 1300));
const found = (street: string, number: string) => ({ street, number, displayName: street });
/** Holds the next reverse lookup until the returned function is called. */
function holdNext(result: ReturnType<typeof found>) {
    const held: { release?: () => Promise<void> } = {};
    vi.mocked(geocodeReverse).mockImplementationOnce(
        () =>
            new Promise((resolve) => {
                held.release = () =>
                    act(async () => {
                        resolve(result);
                        await new Promise((done) => setTimeout(done, 0));
                    });
            })
    );
    return held;
}
const search = () =>
    fireEvent.click(
        screen.getByRole('button', { name: new RegExp(`${KEY}.geocodingForwardLabel`) })
    );

beforeEach(() => {
    vi.mocked(geocodeReverse).mockReset().mockResolvedValue(found('Mitre', '100'));
    vi.mocked(geocodeForward).mockReset().mockResolvedValue(null);
});

describe('CoordinatesField — address of a moved pin (HOS-4567)', () => {
    it('offers it and fills the fields on apply, keeping the pin', async () => {
        render(<Harness />);
        await move('move-a');
        await screen.findByText(notice('Mitre 100'), {}, { timeout: 3000 });
        expect(values()['location.street']).toBeUndefined();
        const pin = values().meetingPointLat;

        fireEvent.click(screen.getByRole('button', { name: applyName }));

        expect(values()).toMatchObject({
            'location.street': 'Mitre',
            'location.number': '100',
            meetingPointLat: pin
        });
        expect(screen.queryByRole('button', { name: applyName })).toBeNull();
    });

    it('empties the number when the applied point has none', async () => {
        vi.mocked(geocodeReverse).mockResolvedValue({ street: 'Urquiza', displayName: 'Urquiza' });
        render(<Harness initial={{ 'location.street': 'Mitre', 'location.number': '500' }} />);
        await move('move-a');
        await screen.findByText(notice('Urquiza'), {}, { timeout: 3000 });

        fireEvent.click(screen.getByRole('button', { name: applyName }));

        expect(values()).toMatchObject({ 'location.street': 'Urquiza', 'location.number': '' });
    });

    it('leaves the typed address on dismiss', async () => {
        render(<Harness initial={{ 'location.street': 'Rocamora' }} />);
        await move('move-a');
        fireEvent.click(
            await screen.findByRole(
                'button',
                { name: `${KEY}.addressSuggestionDismiss` },
                { timeout: 3000 }
            )
        );

        expect(values()['location.street']).toBe('Rocamora');
        expect(screen.queryByText(notice('Mitre 100'))).toBeNull();
    });

    it('says nothing when the typed address matches', async () => {
        render(<Harness initial={{ 'location.street': 'mitre', 'location.number': '100' }} />);
        await move('move-a');
        await settle();

        expect(geocodeReverse).toHaveBeenCalledTimes(1);
        expect(screen.queryByRole('button', { name: applyName })).toBeNull();
    });

    it('says nothing, not even an error, without a street or when it fails', async () => {
        vi.mocked(geocodeReverse).mockResolvedValueOnce({ displayName: 'field' });
        render(<Harness />);
        await move('move-a');
        await settle();
        expect(geocodeReverse).toHaveBeenCalledTimes(1);
        vi.mocked(geocodeReverse).mockRejectedValueOnce(new Error('down'));
        await move('move-b');
        await settle();

        expect(geocodeReverse).toHaveBeenCalledTimes(2);
        expect(screen.queryByRole('button', { name: applyName })).toBeNull();
        expect(screen.queryByRole('alert')).toBeNull();
    });

    it('never shows the previous point when its answer arrives late', async () => {
        const first = holdNext(found('Mitre', '100'));
        const second = holdNext(found('Urquiza', '200'));
        render(<Harness />);
        await move('move-a');
        await waitFor(() => expect(first.release).toBeDefined(), { timeout: 3000 });
        await move('move-b');

        // A answers while B has no answer yet.
        await first.release?.();
        expect(screen.queryByText(notice('Mitre 100'))).toBeNull();

        await waitFor(() => expect(second.release).toBeDefined(), { timeout: 3000 });
        expect(screen.queryByText(notice('Mitre 100'))).toBeNull();
        await second.release?.();
        expect(screen.getByText(notice('Urquiza 200'))).toBeInTheDocument();
    });

    it('looks up only the last of two quick moves', async () => {
        render(<Harness />);
        await move('move-a');
        await new Promise((resolve) => setTimeout(resolve, 100));
        await move('move-b');
        await settle();

        expect(geocodeReverse).toHaveBeenCalledTimes(1);
        expect(geocodeReverse).toHaveBeenCalledWith(-32.2, -58.2, expect.anything());
    });

    it('says nothing after the address search moves the pin', async () => {
        vi.mocked(geocodeForward).mockResolvedValue({
            lat: -32.3,
            lng: -58.3,
            displayName: 'Elegida 9',
            matchedHouseNumber: '9'
        });
        render(<Harness initial={{ 'location.street': 'Elegida', 'location.number': '9' }} />);
        await move('move-a');
        await screen.findByText(notice('Mitre 100'), {}, { timeout: 3000 });

        search();
        await waitFor(() => expect(values().meetingPointLat).toBe(-32.3));
        await settle();

        expect(screen.queryByRole('button', { name: applyName })).toBeNull();
    });

    it('keeps the suggestion when the address search finds nothing', async () => {
        render(<Harness initial={{ 'location.street': 'Elegida' }} />);
        await move('move-a');
        await screen.findByText(notice('Mitre 100'), {}, { timeout: 3000 });

        search();
        await screen.findByText(`${KEY}.geocodingForwardNotFound`);

        expect(screen.getByText(notice('Mitre 100'))).toBeInTheDocument();
    });
});
