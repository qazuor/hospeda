/**
 * @file ListingEditor.location-finder.test.tsx
 * @description HOS-806 — the address search on the venue `ubicacion` page and
 * the experience `punto-de-encuentro` page, plus the experience address.
 *
 * Mounts the real editor and reads the real PATCH body. The geocoding hooks are
 * stubbed with one suggestion; the reverse lookup returns a label so the
 * «pin is at» reference can be asserted not to reach any input.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ListingEditor } from '../../../src/components/listing/ListingEditor.client';
import type { ListingDetail } from '../../../src/lib/listing/owner-listings';

vi.mock('@/hooks/useGeocoding', () => ({
    useGeocodingSearch: ({ query }: { readonly query: string }) => ({
        suggestions: query
            ? [{ label: 'Mitre 450, Colón', lat: -32.22, lng: -58.14, street: 'Mitre' }]
            : [],
        isLoading: false
    }),
    useGeocodingReverse: ({ enabled }: { readonly enabled: boolean }) => ({
        suggestion: enabled ? { label: 'Referencia del pin' } : null
    })
}));
vi.mock('@/components/host/editor/LocationPickerMap.client', () => ({
    LocationPickerMap: () => null
}));
vi.mock('@/store/toast-store', () => ({ addToast: vi.fn() }));
vi.mock('../../../src/components/listing/ListingEditor.module.css', () => ({
    default: new Proxy({} as Record<string, string>, { get: (_t, prop) => String(prop) })
}));
vi.mock('@/components/host/editor/RichTextEditor.client', () => ({
    RichTextEditor: () => null
}));
vi.mock('../../../src/lib/api/client', () => ({ apiClient: { patch: vi.fn() } }));
vi.mock('../../../src/lib/api/endpoints-protected', () => ({
    listingMediaApi: {
        listMedia: vi.fn().mockResolvedValue({ ok: true, data: { media: [] } })
    },
    protectedMediaApi: { deleteMedia: vi.fn() }
}));
vi.mock('../../../src/lib/env', () => ({ getApiUrl: () => 'http://api.test' }));
vi.mock('../../../src/lib/logger', () => ({ webLogger: { warn: vi.fn() } }));

import { apiClient } from '../../../src/lib/api/client';

const mockPatch = vi.mocked(apiClient.patch);
const DESTINATION = '11111111-1111-4111-8111-111111111111';

function renderEditor(vertical: 'venue' | 'experience', overrides: Record<string, unknown> = {}) {
    const initialData = {
        id: 'abc',
        ownerId: 'owner-1',
        name: 'Excursión a Colón',
        slug: 'excursion-a-colon',
        publicationStatus: 'DRAFT',
        destinationId: DESTINATION,
        description: 'Descripción original con suficiente longitud para pasar validación.',
        ...overrides
    } as unknown as ListingDetail;

    return render(
        <ListingEditor
            vertical={vertical}
            sectionId={vertical === 'venue' ? 'location' : 'meetingPoint'}
            listingId="abc"
            locale="es"
            initialData={initialData}
            destinations={[{ id: DESTINATION, name: 'Colón' }]}
        />
    );
}

const searchBox = () => screen.getByLabelText(/Buscar en el mapa/);
const pickSuggestion = () => {
    fireEvent.change(searchBox(), { target: { value: 'Mitre' } });
    fireEvent.click(screen.getByRole('button', { name: 'Mitre 450, Colón' }));
};
const save = async (): Promise<Record<string, unknown>> => {
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    await waitFor(() => expect(mockPatch).toHaveBeenCalledTimes(1));
    return JSON.parse(JSON.stringify(mockPatch.mock.calls[0]?.[0]?.body)) as Record<
        string,
        unknown
    >;
};

/** Whether `a` comes before `b` in document order. */
const precedes = (a: Element, b: Element) =>
    Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

describe('ListingEditor — address search (HOS-806)', () => {
    beforeEach(() => {
        mockPatch.mockReset();
        mockPatch.mockResolvedValue({ ok: true, data: {} });
    });

    it('venue: orders address, search and map', () => {
        const { container } = renderEditor('venue');

        const street = screen.getByLabelText(/^Calle/);
        expect(precedes(street, searchBox())).toBe(true);
        expect(precedes(searchBox(), screen.getByLabelText(/^Latitud/))).toBe(true);
        expect(container.querySelector('#editor-location')).not.toBeNull();
    });

    it('venue: a suggestion moves the pin and fills only what it returned', async () => {
        renderEditor('venue', { location: { number: '12' } });

        pickSuggestion();

        expect(screen.getByLabelText(/^Calle/)).toHaveValue('Mitre');
        expect(screen.getByLabelText(/^Número/)).toHaveValue('12');
        const body = await save();
        expect(body.location).toEqual({
            street: 'Mitre',
            coordinates: { lat: '-32.22', long: '-58.14' }
        });
    });

    it('experience: orders text, address, search, map and directions', () => {
        renderEditor('experience');

        const text = screen.getByLabelText('Dónde arranca la experiencia');
        const street = screen.getByLabelText(/^Calle/);
        const latitude = screen.getByLabelText(/^Latitud/);
        expect(precedes(text, street)).toBe(true);
        expect(precedes(street, searchBox())).toBe(true);
        expect(precedes(searchBox(), latitude)).toBe(true);
        expect(precedes(latitude, screen.getByLabelText(/^Cómo llegar/))).toBe(true);
    });

    it('experience: a suggestion moves the meeting-point pin and never its text', async () => {
        renderEditor('experience', { meetingPoint: 'Muelle 3' });

        pickSuggestion();

        expect(screen.getByLabelText('Dónde arranca la experiencia')).toHaveValue('Muelle 3');
        const body = await save();
        expect(body).toEqual({
            location: { street: 'Mitre' },
            meetingPointLat: -32.22,
            meetingPointLong: -58.14
        });
    });

    it('experience: changing only the number sends only the number', async () => {
        renderEditor('experience', { location: { street: 'Mitre', number: '10' } });

        fireEvent.change(screen.getByLabelText(/^Número/), { target: { value: '20' } });

        expect(await save()).toEqual({ location: { number: '20' } });
    });

    it("experience: emptying the address sends '' for each cleared member", async () => {
        renderEditor('experience', { location: { street: 'Mitre', number: '10' } });

        fireEvent.change(screen.getByLabelText(/^Calle/), { target: { value: '' } });
        fireEvent.change(screen.getByLabelText(/^Número/), { target: { value: '' } });

        expect(await save()).toEqual({ location: { street: '', number: '' } });
    });

    it('shows the pin reference as text, outside every input', () => {
        renderEditor('experience', { meetingPointLat: -32.4, meetingPointLong: -58.2 });

        expect(screen.getByText('Referencia del pin')).toBeInTheDocument();
        expect(screen.queryByDisplayValue('Referencia del pin')).toBeNull();
    });
});
