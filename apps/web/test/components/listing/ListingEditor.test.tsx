/**
 * @file ListingEditor.test.tsx
 * @description Payload wiring of the listing owner operational editor (SPEC-249 T-012): the save button stays disabled until a field changes, and submitting PATCHes the per-vertical endpoint with only the dirty field group.
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { addToast } from '@/store/toast-store';
import { ListingEditor } from '../../../src/components/listing/ListingEditor.client';
import {
    baseData,
    destinationOptions,
    formBanner,
    newDraftData,
    phoneNumbers,
    renderEditor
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

    it.each([
        'venue',
        'experience'
    ] as const)('opens an empty-description %s draft and saves its first description', async (vertical) => {
        mockPatch.mockResolvedValueOnce({ ok: true, data: {} });
        render(
            <ListingEditor
                vertical={vertical}
                sectionId="basicInfo"
                listingId="abc"
                locale="es"
                initialData={newDraftData}
                destinations={destinationOptions}
            />
        );
        const description = screen.getByLabelText('Descripción');
        expect(description).toHaveValue('');
        const text = 'A complete description entered after the draft was created.';
        fireEvent.change(description, { target: { value: text } });
        fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
        await waitFor(() => expect(mockPatch).toHaveBeenCalledOnce());
        expect(mockPatch.mock.calls[0]?.[0]?.body).toEqual({ description: text });
    });

    it('opens an unpriced experience draft and saves its first price and unit', async () => {
        mockPatch.mockResolvedValueOnce({ ok: true, data: {} });
        render(
            <ListingEditor
                vertical="experience"
                sectionId="price"
                listingId="abc"
                locale="es"
                initialData={newDraftData}
            />
        );
        expect(screen.getByLabelText(/Precio desde/)).toHaveValue(null);
        fireEvent.change(screen.getByLabelText(/Precio desde/), { target: { value: '15000' } });
        fireEvent.change(screen.getByLabelText('Unidad de precio'), {
            target: { value: 'per_person' }
        });
        fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
        await waitFor(() => expect(mockPatch).toHaveBeenCalledOnce());
        expect(mockPatch.mock.calls[0]?.[0]?.body).toMatchObject({
            priceFrom: 1500000,
            priceUnit: 'per_person'
        });
    });

    /*
     * This used to assert the save button was DISABLED with nothing to save.
     * Adopting the shared `ActionBar` reversed that on purpose (HOS-190: "Save"
     * always visibly does something), so the invariant worth keeping is not the
     * disabled attribute — it is that pressing Save with no changes still sends
     * no request. Asserting only the toast would pass just as well if the editor
     * PATCHed an empty body alongside it.
     */
    it('marks the form hydrated only from a mount effect, never in the markup (HOS-1080)', async () => {
        // The E2E suite's hydration gate. Every control in every section is
        // server-rendered, so "visible and editable" is true long before React
        // attaches a handler — the HOS-371 class of bug, where an edit lands on
        // a node React is not listening to and Save silently sends nothing.
        //
        // Two halves, and both matter. The attribute must be ABSENT from what
        // the component renders (otherwise it ships in the SSR HTML and gates
        // nothing), and PRESENT once mounted. `renderToStaticMarkup` is the only
        // way to observe the first half: `render()` runs effects, so it can
        // never tell a server-rendered attribute from an effect-set one.
        const { renderToStaticMarkup } = await import('react-dom/server');

        const ssr = renderToStaticMarkup(
            <ListingEditor
                vertical="venue"
                sectionId="basicInfo"
                listingId="abc"
                locale="es"
                initialData={baseData}
                destinations={destinationOptions}
            />
        );
        expect(ssr).not.toContain('data-hydrated');

        const { container } = renderEditor({ vertical: 'venue' });
        await waitFor(() =>
            expect(container.querySelector('form')).toHaveAttribute('data-hydrated', 'true')
        );
    });

    it('never touches the media endpoints from a form section (HOS-1080)', async () => {
        // Photos are their own route now, mounting `PhotoSection` directly. A
        // form section that still hydrated media would be paying for two extra
        // requests per page and could overwrite rows the owner just saved —
        // the HOS-372 failure, reintroduced by the split rather than fixed by it.
        renderEditor({ vertical: 'venue' });

        await waitFor(() =>
            expect(document.querySelector('[data-editor-save-signal="bar"]')).not.toBeNull()
        );
        expect(mockListMedia).not.toHaveBeenCalled();
        expect(mockDeleteMedia).not.toHaveBeenCalled();
    });

    it('tells a validation error on the field and in the bar only (P-253)', async () => {
        renderEditor({ vertical: 'venue' });

        fireEvent.change(screen.getByLabelText('Resumen'), { target: { value: 'a' } });
        fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

        expect(await screen.findByRole('alert', { name: '' })).toBeInTheDocument();
        expect(screen.getByLabelText('Resumen')).toHaveAttribute('aria-invalid', 'true');
        expect(mockPatch).not.toHaveBeenCalled();
        expect(addToast).not.toHaveBeenCalled();
    });

    it('reports an Enter submit in the save bar too (P-252)', async () => {
        mockPatch.mockResolvedValueOnce({ ok: true, data: {} });
        const { container } = renderEditor({ vertical: 'venue' });

        fireEvent.change(screen.getByLabelText('Descripción ampliada'), {
            target: { value: 'new text' }
        });
        fireEvent.submit(container.querySelector('form') as HTMLFormElement);

        await waitFor(() =>
            expect(container.querySelector('[data-status="saved"]')).not.toBeNull()
        );
        expect(addToast).not.toHaveBeenCalled();
    });

    it('answers a no-op save with a toast instead of a request', () => {
        renderEditor({ vertical: 'venue' });

        // Clean: the save bar is hidden (HOS-2487), but Enter in a field still
        // submits, and that must visibly answer (HOS-190).
        expect(screen.queryByRole('button', { name: 'Guardar cambios' })).toBeNull();
        fireEvent.submit(document.querySelector('form') as HTMLFormElement);

        expect(mockPatch).not.toHaveBeenCalled();
        expect(addToast).toHaveBeenCalledWith(
            expect.objectContaining({ type: 'info', message: 'No hay cambios para guardar' })
        );
    });

    it('renders the summary counter interpolated, not the literal {{count}} template (BETA-124)', () => {
        renderEditor({ vertical: 'venue' });

        // Summary starts empty → the kit counter reads "0 de 300 caracteres"
        // (HOS-2488), never a raw "{{...}}" template (BETA-124).
        const hint = screen.getByText('0 de 300 caracteres');
        expect(hint).toBeInTheDocument();
        expect(hint.textContent).not.toContain('{{');

        // Typing a valid-length summary updates the interpolated counter.
        fireEvent.change(screen.getByLabelText('Resumen'), {
            target: { value: 'hello world!' }
        });
        expect(screen.getByText('12 de 300 caracteres')).toBeInTheDocument();
    });

    it('PATCHes the venue endpoint with only the dirty field on submit', async () => {
        mockPatch.mockResolvedValueOnce({ ok: true, data: {} });
        renderEditor({ vertical: 'venue' });

        fireEvent.change(screen.getByLabelText('Descripción ampliada'), {
            target: { value: 'new text' }
        });
        fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

        await waitFor(() => expect(mockPatch).toHaveBeenCalledTimes(1));
        expect(mockPatch).toHaveBeenCalledWith({
            path: '/api/v1/protected/venues/abc',
            body: { richDescription: 'new text' }
        });
        // Success is told by the save bar alone (P-252): no toast, and Save is
        // disabled because nothing changed.
        await waitFor(() =>
            expect(screen.getByRole('button', { name: 'Guardar cambios' })).toBeDisabled()
        );
        expect(vi.mocked(addToast)).not.toHaveBeenCalled();
    });

    it('PATCHes the experience endpoint for the experience vertical', async () => {
        mockPatch.mockResolvedValueOnce({ ok: true, data: {} });
        renderEditor({ vertical: 'experience' });

        fireEvent.change(screen.getByLabelText('Descripción ampliada'), {
            target: { value: 'changed' }
        });
        fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

        await waitFor(() => expect(mockPatch).toHaveBeenCalledTimes(1));
        expect(mockPatch).toHaveBeenCalledWith({
            path: '/api/v1/protected/experiences/abc',
            body: { richDescription: 'changed' }
        });
    });

    it('shows an error message when the PATCH fails', async () => {
        mockPatch.mockResolvedValueOnce({ ok: false, error: { status: 500, message: 'boom' } });
        renderEditor({ vertical: 'venue' });

        fireEvent.change(screen.getByLabelText('Descripción ampliada'), {
            target: { value: 'x' }
        });
        fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

        await waitFor(() => formBanner());
    });

    it('surfaces the REAL API error message on PATCH failure, not a fixed banner string (HOS-190 regression)', async () => {
        // Regression guard: the `else` branch used to discard `result.error`
        // entirely and always render the same hardcoded string
        // ("No se pudieron guardar los cambios."), so a distinctive
        // server-side message (e.g. a uniqueness conflict) was invisible to
        // the owner. `handleApiError` now surfaces the actual message.
        mockPatch.mockResolvedValueOnce({
            ok: false,
            error: { status: 409, message: 'Ese teléfono ya está en uso' }
        });
        renderEditor({ vertical: 'venue', sectionId: 'contact' });

        // HOS-371: the phone is a country-code combobox + local number pair now,
        // so the editable control is the phone number input; the dial code comes
        // from the combobox and is recomposed into the stored string.
        fireEvent.change(phoneNumbers()[0], {
            target: { value: '9 11 1234 5678' }
        });
        fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

        const alert = await waitFor(() => formBanner());
        expect(alert.textContent).toBe('Ese teléfono ya está en uso');
        expect(alert.textContent).not.toBe('No se pudieron guardar los cambios.');
    });

    it('shows the fixed localized banner, never the API message, on a 5xx PATCH failure (HOS-2312)', async () => {
        mockPatch.mockResolvedValueOnce({
            ok: false,
            error: { status: 500, message: 'An unexpected error occurred' }
        });
        renderEditor({ vertical: 'venue', sectionId: 'contact' });
        fireEvent.change(phoneNumbers()[0], {
            target: { value: '9 11 1234 5678' }
        });
        fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

        const alert = await waitFor(() => formBanner());
        expect(alert.textContent).toBe('No se pudieron guardar los cambios.');
    });

    it('sends priceFrom as undefined (not null) when cleared, so the PATCH succeeds (experience)', async () => {
        // Regression guard: `ExperienceSchema.priceFrom` is
        // `z.number().int().nonnegative()` — NOT `.nullable()` — so clearing
        // the field used to build `payload.priceFrom = priceFrom ?? null`,
        // sending an explicit `null` the domain schema rejects. There was no
        // client-side validation to catch this before submit, so the PATCH
        // always fired and only failed against the real API. The fix sends
        // `undefined` (omit the key = "no change") instead.
        //
        // HOS-258: `priceFrom` is now SEEDED from `initialData` and then
        // cleared, instead of being typed in and cleared within the same
        // session. Since PR 1 the payload is a diff against the last persisted
        // snapshot, so typing 500 and deleting it again returns the field to
        // its original value and produces no change at all — that setup
        // exercised the old dirty-Set mechanism, not the null-vs-undefined
        // contract this test is about. The assertion below is unchanged.
        mockPatch.mockResolvedValueOnce({ ok: true, data: {} });
        render(
            <ListingEditor
                vertical="experience"
                sectionId="price"
                listingId="abc"
                locale="es"
                initialData={{ ...baseData, priceFrom: 50000 } as unknown as ListingDetail}
                destinations={destinationOptions}
            />
        );

        // HOS-809: the row stores 50000 centavos, the field shows $ 500.
        const priceFromInput = screen.getByLabelText(/Precio desde/);
        expect(priceFromInput).toHaveValue(500);
        fireEvent.change(priceFromInput, { target: { value: '' } });
        fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

        await waitFor(() => expect(mockPatch).toHaveBeenCalledTimes(1));
        const body = mockPatch.mock.calls[0]?.[0]?.body as { priceFrom?: number | null };
        expect(body.priceFrom).toBeUndefined();
    });

    it('PATCHes only the priceRange field group when the price tier changes (venue)', async () => {
        mockPatch.mockResolvedValueOnce({ ok: true, data: {} });
        renderEditor({ vertical: 'venue', sectionId: 'price' });

        fireEvent.change(screen.getByLabelText('Rango de precios'), { target: { value: 'MID' } });
        fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

        await waitFor(() => expect(mockPatch).toHaveBeenCalledTimes(1));
        expect(mockPatch).toHaveBeenCalledWith({
            path: '/api/v1/protected/venues/abc',
            body: { priceRange: 'MID' }
        });
    });

    it('PATCHes the contactInfo group when a contact field changes', async () => {
        mockPatch.mockResolvedValueOnce({ ok: true, data: {} });
        renderEditor({ vertical: 'venue', sectionId: 'contact' });

        // HOS-371: the local number is recomposed with the combobox's dial code
        // (defaulting to Argentina) into the single `mobilePhone` string the
        // backend stores — the same `<dialCode> <number>` shape the
        // accommodation editor writes and `InternationalPhoneRegex` validates.
        fireEvent.change(phoneNumbers()[0], {
            target: { value: '9 11 1234 5678' }
        });
        fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

        await waitFor(() => expect(mockPatch).toHaveBeenCalledTimes(1));
        // HOS-1190: `contactInfo` is MERGED server-side now, so an empty member
        // travels as an explicit `null` — under merge an omitted key means
        // "keep the stored value", which would make a clear un-saveable.
        // `website` is not part of this owner surface (SPEC-253 AC-4) and is
        // therefore absent rather than nulled.
        expect(mockPatch).toHaveBeenCalledWith({
            path: '/api/v1/protected/venues/abc',
            body: {
                contactInfo: {
                    mobilePhone: '+54 9 11 1234 5678',
                    workEmail: null
                }
            }
        });
    });
});
