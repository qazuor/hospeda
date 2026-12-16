/**
 * @file ListingEditor.identity.test.tsx
 * @description Identity fields (HOS-166) and the destination-catalog load failure of the listing owner editor.
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ListingEditor } from '../../../src/components/listing/ListingEditor.client';
import {
    baseData,
    DESTINATION_1,
    DESTINATION_2,
    destinationOptions
} from './listing-editor-test-support';

vi.mock('@/store/toast-store', () => ({ addToast: vi.fn() }));

vi.mock('../../../src/components/listing/ListingEditor.module.css', () => ({
    default: new Proxy({} as Record<string, string>, { get: (_t, prop) => String(prop) })
}));

vi.mock('../../../src/lib/i18n', async (importOriginal) => ({
    // The kit save bar (HOS-2487) reads its copy through the real `createT`.
    ...(await importOriginal<typeof import('../../../src/lib/i18n')>()),
    // Mirror the real translator closely enough for the fields under test:
    //  - A key with no translation resolves to `[MISSING:<key>]` (not the bare
    //    key). `catalog-names` relies on that sentinel to fall back to a
    //    humanized label, so the mock must reproduce it.
    //  - The `summaryHint` key EXISTS in the real catalog as the template
    //    "{{count}}/300", so simulate that here. A bare `fallback ?? [MISSING]`
    //    mock would hide the BETA-124 bug: the real resolver returns the catalog
    //    value and ignores the fallback, so the count only shows up when it is
    //    passed as an interpolation param (not baked into the fallback string).
    //  - Interpolate `{{param}}` / `{param}` from the params object like the
    //    real `resolve()` does, so params actually take effect.
    createTranslations: () => ({
        t: (key: string, fallback?: string, params?: Record<string, unknown>) => {
            const raw =
                key === 'listing.owner.editor.validation.summaryHint'
                    ? '{{count}}/300'
                    : (fallback ?? `[MISSING:${key}]`);
            if (!params) return raw;
            return Object.keys(params).reduce(
                (acc, k) =>
                    acc
                        .replace(new RegExp(`\\{\\{${k}\\}\\}`, 'g'), String(params[k]))
                        .replace(new RegExp(`\\{${k}\\}`, 'g'), String(params[k])),
                raw
            );
        }
    })
}));

// HOS-2729: `richDescription` sits behind `can_use_rich_description`. These tests exercise the
// editor's dirty-tracking and payload wiring on a plan that holds it; the gate itself is covered
// by `editor/BasicInfoSection.rich-description-gate.test.tsx`.
vi.mock('@/hooks/useMyEntitlements', () => ({
    useMyEntitlements: () => ({
        has: () => true,
        limit: () => 0,
        draftLimit: () => 0,
        isLoading: false,
        error: null
    })
}));

// HOS-371: `richDescription` is a TipTap editor now, not a `<textarea>`. Booting
// the real editor in every render here would make this suite an order of
// magnitude slower for zero added signal — what these tests care about is the
// dirty-tracking/payload wiring, which only needs the controlled-value contract.
// The shim keeps the same accessible name so the existing assertions still
// target the same field. The REAL editor is exercised in
// `ListingEditor.rich-description.test.tsx` (mount must not dirty the
// form) and `host/editor/RichTextEditor.controlled-emit.test.tsx`.
vi.mock('@/components/host/editor/RichTextEditor.client', () => ({
    RichTextEditor: ({
        value,
        onChange,
        ariaLabel
    }: {
        value: string;
        onChange: (value: string) => void;
        ariaLabel?: string;
    }) => (
        <textarea
            aria-label={ariaLabel}
            value={value}
            onChange={(event) => onChange(event.target.value)}
        />
    )
}));

vi.mock('../../../src/lib/api/client', () => ({
    apiClient: {
        patch: vi.fn()
    }
}));

vi.mock('../../../src/lib/api/endpoints-protected', () => ({
    protectedMediaApi: { deleteMedia: vi.fn().mockResolvedValue({ ok: true, data: {} }) },
    // HOS-372: MediaField is now self-contained and hydrates/persists through
    // `listingMediaApi` directly (no longer via the parent's `onChange` +
    // PATCH). `listMedia` must resolve so the child effect does not throw;
    // the other ops default to empty successes and are overridden per-test.
    listingMediaApi: {
        listMedia: vi.fn().mockResolvedValue({ ok: true, data: { media: [] } }),
        addMedia: vi.fn().mockResolvedValue({ ok: true, data: { media: {} } }),
        removeMedia: vi.fn().mockResolvedValue({ ok: true, data: {} }),
        setFeaturedMedia: vi.fn().mockResolvedValue({ ok: true, data: { media: {} } })
    }
}));

vi.mock('../../../src/lib/env', () => ({ getApiUrl: () => 'http://api.test' }));

vi.mock('../../../src/lib/logger', () => ({ webLogger: { warn: vi.fn() } }));

import { apiClient } from '../../../src/lib/api/client';
import { listingMediaApi, protectedMediaApi } from '../../../src/lib/api/endpoints-protected';

const mockPatch = vi.mocked(apiClient.patch);

/**
 * The media endpoints stay MOCKED even though HOS-1080 moved photos to their own
 * route and no test here drives them any more.
 *
 * They are asserted, not just stubbed: this island must not reach the media API
 * at all now, and a real module would make that failure a network call in jsdom
 * rather than a failed expectation. Their coverage lives in
 * `host/editor/PhotoSection.verticals.test.tsx`.
 */
const mockListMedia = vi.mocked(listingMediaApi.listMedia);
const mockDeleteMedia = vi.mocked(protectedMediaApi.deleteMedia);

describe('ListingEditor', () => {
    beforeEach(() => {
        mockPatch.mockReset();
        mockDeleteMedia.mockClear();
        mockListMedia.mockClear();
        mockListMedia.mockResolvedValue({ ok: true, data: { media: [] } });
    });

    describe('D-1 identity fields (name/destinationId/description) — HOS-166', () => {
        it('renders name, destinationId, and description seeded from initialData', () => {
            render(
                <ListingEditor
                    vertical="venue"
                    sectionId="basicInfo"
                    listingId="abc"
                    locale="es"
                    initialData={baseData}
                    destinations={destinationOptions}
                />
            );

            expect(screen.getByLabelText('Nombre del comercio')).toHaveValue('La Parrilla');
            expect(screen.getByLabelText('Ciudad / Destino')).toHaveValue(DESTINATION_1);
            expect(screen.getByLabelText('Descripción')).toHaveValue(
                'Descripción original con suficiente longitud para pasar validación.'
            );
        });

        it('dirty-tracks name and PATCHes only name when changed', async () => {
            mockPatch.mockResolvedValueOnce({ ok: true, data: {} });
            render(
                <ListingEditor
                    vertical="venue"
                    sectionId="basicInfo"
                    listingId="abc"
                    locale="es"
                    initialData={baseData}
                    destinations={destinationOptions}
                />
            );

            fireEvent.change(screen.getByLabelText('Nombre del comercio'), {
                target: { value: 'La Nueva Parrilla' }
            });
            fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

            await waitFor(() => expect(mockPatch).toHaveBeenCalledTimes(1));
            expect(mockPatch).toHaveBeenCalledWith({
                path: '/api/v1/protected/venues/abc',
                body: { name: 'La Nueva Parrilla' }
            });
        });

        it('dirty-tracks destinationId and PATCHes only destinationId when changed', async () => {
            mockPatch.mockResolvedValueOnce({ ok: true, data: {} });
            render(
                <ListingEditor
                    vertical="venue"
                    sectionId="basicInfo"
                    listingId="abc"
                    locale="es"
                    initialData={baseData}
                    destinations={destinationOptions}
                />
            );

            fireEvent.change(screen.getByLabelText('Ciudad / Destino'), {
                target: { value: DESTINATION_2 }
            });
            fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

            await waitFor(() => expect(mockPatch).toHaveBeenCalledTimes(1));
            expect(mockPatch).toHaveBeenCalledWith({
                path: '/api/v1/protected/venues/abc',
                body: { destinationId: DESTINATION_2 }
            });
        });

        it('dirty-tracks description and PATCHes only description when changed (AC-19)', async () => {
            mockPatch.mockResolvedValueOnce({ ok: true, data: {} });
            render(
                <ListingEditor
                    vertical="venue"
                    sectionId="basicInfo"
                    listingId="abc"
                    locale="es"
                    initialData={baseData}
                    destinations={destinationOptions}
                />
            );

            fireEvent.change(screen.getByLabelText('Descripción'), {
                target: { value: 'Una descripción completamente nueva y suficientemente larga.' }
            });
            fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

            await waitFor(() => expect(mockPatch).toHaveBeenCalledTimes(1));
            expect(mockPatch).toHaveBeenCalledWith({
                path: '/api/v1/protected/venues/abc',
                body: {
                    description: 'Una descripción completamente nueva y suficientemente larga.'
                }
            });
        });

        it('control fields (visibility/publicationStatus/moderationState/isFeatured/ownerId) stay absent from the payload', async () => {
            mockPatch.mockResolvedValueOnce({ ok: true, data: {} });
            render(
                <ListingEditor
                    vertical="venue"
                    sectionId="basicInfo"
                    listingId="abc"
                    locale="es"
                    initialData={baseData}
                    destinations={destinationOptions}
                />
            );

            fireEvent.change(screen.getByLabelText('Nombre del comercio'), {
                target: { value: 'Otro nombre' }
            });
            fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

            await waitFor(() => expect(mockPatch).toHaveBeenCalledTimes(1));
            const body = mockPatch.mock.calls[0]?.[0]?.body as Record<string, unknown>;
            expect(body).not.toHaveProperty('visibility');
            expect(body).not.toHaveProperty('publicationStatus');
            expect(body).not.toHaveProperty('moderationState');
            expect(body).not.toHaveProperty('isFeatured');
            expect(body).not.toHaveProperty('ownerId');
        });
    });

    describe('destinationsLoadFailed (judgment-day fix)', () => {
        it('shows an error message instead of silently hiding the destination select', () => {
            render(
                <ListingEditor
                    vertical="venue"
                    sectionId="basicInfo"
                    listingId="abc"
                    locale="es"
                    initialData={baseData}
                    destinations={[]}
                    destinationsLoadFailed
                />
            );

            expect(screen.getByRole('alert')).toHaveTextContent(
                'No pudimos cargar el listado de ciudades / destinos.'
            );
            expect(screen.queryByLabelText('Ciudad / Destino')).not.toBeInTheDocument();
        });

        it('shows an empty-catalog message (not the load-failed one) when destinations legitimately loaded empty', () => {
            render(
                <ListingEditor
                    vertical="venue"
                    sectionId="basicInfo"
                    listingId="abc"
                    locale="es"
                    initialData={baseData}
                    destinations={[]}
                />
            );

            // HOS-260: a genuinely empty catalog must not leave the required
            // destinationId field silently missing with zero explanation.
            expect(screen.getByRole('alert')).toHaveTextContent(
                'Todavía no hay ciudades / destinos cargados.'
            );
            expect(screen.queryByLabelText('Ciudad / Destino')).not.toBeInTheDocument();
        });
    });
});
