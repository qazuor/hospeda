/**
 * @file ListingLocationSection.pin-suggestion.test.tsx
 * @description HOS-4567 — a hand-moved pin suggests its address, never writes it
 * on its own. Runs the real geocoding hooks over a stubbed `fetch`.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ListingLocationSection } from '@/components/account/editor-fields/ListingLocationSection';
import { buildFoundAddressPatch } from '@/components/listing/editor/location-address-members';
import { createT } from '@/lib/i18n';

vi.mock('../../../../src/components/shared/feedback/Spinner.module.css', () => ({
    default: new Proxy({} as Record<string, string>, { get: (_target, prop) => String(prop) })
}));

vi.mock('@/components/host/editor/LocationPickerMap.client', () => ({
    LocationPickerMap: ({ onMove }: { onMove: (lat: number, lng: number) => void }) => (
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

const t = createT('es');
const apply = t('host.properties.editor.location.addressSuggestionApply');
const dismiss = t('host.properties.editor.location.addressSuggestionDismiss');
const notice = (address: string) =>
    t('host.properties.editor.location.addressSuggestion', undefined, { address });

const BY_LAT: Record<string, { street?: string; number?: string }> = {
    '-32.10000': { street: 'Mitre', number: '100' },
    '-32.20000': { street: 'Urquiza', number: '200' },
    '-32.30000': { street: 'Alberdi', number: '300' }
};
const answer = (body: unknown) => ({ ok: true, json: async () => body });
const fetchMock = vi.fn();

function reverseByPoint(url: string) {
    const lat = new URL(url, 'http://x').searchParams.get('lat') ?? '';
    const found = BY_LAT[lat];
    return Promise.resolve(
        answer({ suggestion: found ? { label: 'x', lat: 0, lng: 0, ...found } : null })
    );
}

const onPin = vi.fn();

function Harness({ street = '', number = '' }: { street?: string; number?: string }) {
    const [address, setAddress] = useState({ street, number });
    const [pin, setPin] = useState({ lat: '', long: '' });
    return (
        <>
            <ListingLocationSection
                locale="es"
                idPrefix="ce"
                title="Ubicación"
                helpId="section:accommodation.ubicacion"
                address={(['street', 'number'] as const).map((key) => ({
                    name: `location.${key}`,
                    label: key,
                    value: address[key],
                    onChange: (value: string) => setAddress((prev) => ({ ...prev, [key]: value }))
                }))}
                finder={{
                    onAddressFound: (found) =>
                        setAddress((prev) => ({ ...prev, ...buildFoundAddressPatch({ found }) }))
                }}
                pin={{
                    mapLabel: 'Mapa',
                    lat: { name: 'lat', value: pin.lat },
                    long: { name: 'long', value: pin.long },
                    onChange: (next) => {
                        onPin(next);
                        setPin(next);
                    }
                }}
            />
            <output data-testid="state">{JSON.stringify(address)}</output>
        </>
    );
}

const address = () => JSON.parse(screen.getByTestId('state').textContent ?? '{}');
const move = async (name: 'move-a' | 'move-b') =>
    fireEvent.click(await screen.findByRole('button', { name }));
/** Past the debounce, so the answer for the last move has arrived. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 800));
/** Latitudes the reverse geocoder was asked about. */
const reverseLats = () =>
    fetchMock.mock.calls
        .map(([url]) => new URL(String(url), 'http://x'))
        .filter((url) => url.pathname.endsWith('/reverse'))
        .map((url) => url.searchParams.get('lat'));
/** Holds the next request until the returned function is called. */
function holdNext() {
    const held: { release?: () => Promise<void> } = {};
    fetchMock.mockImplementationOnce(
        (url: string) =>
            new Promise((resolve) => {
                held.release = () =>
                    act(async () => {
                        resolve(await reverseByPoint(url));
                        await new Promise((done) => setTimeout(done, 0));
                    });
            })
    );
    return held;
}

beforeEach(() => {
    fetchMock.mockReset().mockImplementation(reverseByPoint);
    onPin.mockReset();
    vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
    vi.unstubAllGlobals();
});

describe('ListingLocationSection — address of a moved pin (HOS-4567)', () => {
    it('offers it and fills street and number on apply, without moving the pin', async () => {
        render(<Harness />);
        await move('move-a');
        await screen.findByText(notice('Mitre 100'), {}, { timeout: 3000 });
        expect(address()).toEqual({ street: '', number: '' });
        onPin.mockClear();

        fireEvent.click(screen.getByRole('button', { name: apply }));

        expect(address()).toEqual({ street: 'Mitre', number: '100' });
        expect(onPin).not.toHaveBeenCalled();
        expect(screen.queryByRole('button', { name: apply })).toBeNull();
    });

    it('empties the number when the applied point has none', async () => {
        fetchMock.mockResolvedValueOnce(answer({ suggestion: { label: 'x', street: 'Urquiza' } }));
        render(
            <Harness
                street="Mitre"
                number="500"
            />
        );
        await move('move-a');
        await screen.findByText(notice('Urquiza'), {}, { timeout: 3000 });

        fireEvent.click(screen.getByRole('button', { name: apply }));

        expect(address()).toEqual({ street: 'Urquiza', number: '' });
    });

    it('leaves the typed address on dismiss', async () => {
        render(
            <Harness
                street="Rocamora"
                number="5"
            />
        );
        await move('move-a');
        fireEvent.click(await screen.findByRole('button', { name: dismiss }, { timeout: 3000 }));

        expect(address()).toEqual({ street: 'Rocamora', number: '5' });
        expect(screen.queryByText(notice('Mitre 100'))).toBeNull();
    });

    it('says nothing when the typed address matches', async () => {
        render(
            <Harness
                street="mitre"
                number="100"
            />
        );
        await move('move-a');
        await settle();

        expect(fetchMock).toHaveBeenCalled();
        expect(screen.queryByRole('button', { name: apply })).toBeNull();
    });

    it('says nothing when the geocoder has no street or fails', async () => {
        fetchMock.mockResolvedValueOnce(answer({ suggestion: { label: 'x', number: '1' } }));
        render(<Harness />);
        await move('move-a');
        await settle();
        expect(reverseLats()).toEqual(['-32.10000']);
        expect(screen.queryByRole('button', { name: apply })).toBeNull();

        fetchMock.mockRejectedValueOnce(new Error('down'));
        await move('move-b');
        await settle();
        expect(reverseLats()).toEqual(['-32.10000', '-32.20000']);
        expect(screen.queryByRole('button', { name: apply })).toBeNull();
    });

    it('never shows the previous point when its answer arrives late', async () => {
        const first = holdNext();
        const second = holdNext();
        render(<Harness />);
        await move('move-a');
        await waitFor(() => expect(first.release).toBeDefined(), { timeout: 3000 });
        await move('move-b');

        // A answers while B has no answer yet (B is still debouncing).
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

        expect(reverseLats()).toEqual(['-32.20000']);
    });

    it('says nothing after an address is picked from the search', async () => {
        const picked = {
            label: 'Elegida 9',
            lat: -32.3,
            lng: -58.3,
            street: 'Elegida',
            number: '9'
        };
        fetchMock.mockImplementation((url: string) =>
            url.includes('/autocomplete')
                ? Promise.resolve(answer({ suggestions: [picked] }))
                : reverseByPoint(url)
        );
        render(<Harness />);
        await move('move-a');
        await screen.findByText(notice('Mitre 100'), {}, { timeout: 3000 });

        fireEvent.change(
            screen.getByLabelText(new RegExp(t('host.properties.editor.location.searchOnMap'))),
            { target: { value: 'Elegida 9' } }
        );
        fireEvent.click(await screen.findByRole('button', { name: 'Elegida 9' }));
        await settle();

        // The picked point was looked up, and its address differs from the typed one.
        expect(reverseLats()).toContain('-32.30000');
        expect(address()).toEqual({ street: 'Elegida', number: '9' });
        expect(screen.queryByRole('button', { name: apply })).toBeNull();
    });

    it('offers it after «use my location»', async () => {
        vi.stubGlobal('navigator', {
            ...navigator,
            geolocation: {
                getCurrentPosition: (ok: (position: unknown) => void) =>
                    ok({ coords: { latitude: -32.3, longitude: -58.3 } })
            }
        });
        render(<Harness />);
        fireEvent.click(
            screen.getByRole('button', {
                name: t('host.properties.editor.location.useMyLocation')
            })
        );

        await screen.findByText(notice('Alberdi 300'), {}, { timeout: 3000 });
    });

    it('says nothing for coordinates typed by hand', async () => {
        render(<Harness />);
        fireEvent.click(screen.getByText(t('account.editorFields.location.enterCoordinates')));
        fireEvent.change(
            screen.getByLabelText(new RegExp(t('account.editorFields.location.latitude'))),
            { target: { value: '-32.1' } }
        );
        fireEvent.change(
            screen.getByLabelText(new RegExp(t('account.editorFields.location.longitude'))),
            { target: { value: '-58.1' } }
        );
        await settle();

        expect(screen.queryByRole('button', { name: apply })).toBeNull();
    });
});
