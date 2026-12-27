/**
 * @file ListingEditor.contact-and-hours.test.tsx
 * @description Contact, social, opening-hours and amenity groups of the listing owner editor: each PATCHes only its own payload group.
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ListingEditor } from '../../../src/components/listing/ListingEditor.client';
import {
    baseData,
    destinationOptions,
    phoneNumbers,
    renderEditor,
    WORK_EMAIL_ID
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

    it('lets the owner pick a different country code and recomposes the stored phone (HOS-371)', async () => {
        mockPatch.mockResolvedValueOnce({ ok: true, data: {} });
        renderEditor({ vertical: 'venue', sectionId: 'contact' });

        // The combobox trigger leads with the field name, then the selection.
        fireEvent.click(
            screen.getAllByRole('button', { name: /País: Argentina/ })[0] as HTMLElement
        );
        fireEvent.mouseDown(screen.getByRole('option', { name: /Brasil|Brazil/ }));

        fireEvent.change(phoneNumbers()[0], {
            target: { value: '11 91234 5678' }
        });
        fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

        await waitFor(() => expect(mockPatch).toHaveBeenCalledTimes(1));
        const body = mockPatch.mock.calls[0]?.[0]?.body as {
            contactInfo?: { mobilePhone?: string };
        };
        expect(body.contactInfo?.mobilePhone).toBe('+55 11 91234 5678');
    });

    describe('contact email accessibility (HOS-371)', () => {
        it('labels the email input with a real <label>, not just an aria-label', () => {
            const { container } = renderEditor({ vertical: 'venue', sectionId: 'contact' });

            // An `aria-label` alone leaves a sighted user staring at an
            // anonymous empty box (WCAG 3.3.2). `getByLabelText` matches both
            // mechanisms, so assert the <label> element exists and points at
            // the input — that is what distinguishes the two.
            const label = [...container.querySelectorAll('label')].find(
                (el) => el.textContent?.trim() === 'Email'
            );
            expect(label).toBeDefined();
            expect(label?.getAttribute('for')).toBe(WORK_EMAIL_ID);

            const input = container.querySelector(`#${WORK_EMAIL_ID}`);
            expect(input).toBeInstanceOf(HTMLInputElement);
            expect((input as HTMLInputElement).type).toBe('email');
        });

        it('still PATCHes the contactInfo group from the labelled email input', async () => {
            mockPatch.mockResolvedValueOnce({ ok: true, data: {} });
            renderEditor({ vertical: 'venue', sectionId: 'contact' });

            fireEvent.change(screen.getByLabelText('Email'), {
                target: { value: 'hola@laparrilla.test' }
            });
            fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

            await waitFor(() => expect(mockPatch).toHaveBeenCalledTimes(1));
            const body = mockPatch.mock.calls[0]?.[0]?.body as {
                contactInfo?: { workEmail?: string };
            };
            expect(body.contactInfo?.workEmail).toBe('hola@laparrilla.test');
        });
    });

    it('shows the price-on-request toggle for the experience vertical (no price select)', () => {
        renderEditor({ vertical: 'experience', sectionId: 'price' });
        expect(screen.queryByLabelText('Rango de precios')).toBeNull();
        expect(screen.getByLabelText('Precio a consultar')).toBeInTheDocument();
    });

    it('types a handle after the fixed domain, like the accommodation editor', async () => {
        renderEditor({ vertical: 'venue', sectionId: 'contact' });
        const input = screen.getByLabelText(/^Facebook/);
        fireEvent.change(input, { target: { value: 'mi.local' } });

        expect(input).toHaveValue('mi.local');
        expect(screen.getByText('facebook.com/')).toBeInTheDocument();
    });

    it('PATCHes the socialNetworks group when a social URL changes', async () => {
        mockPatch.mockResolvedValueOnce({ ok: true, data: {} });
        renderEditor({ vertical: 'venue', sectionId: 'contact' });

        fireEvent.change(screen.getByLabelText(/^Facebook/), {
            target: { value: 'https://facebook.com/x' }
        });
        fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

        await waitFor(() => expect(mockPatch).toHaveBeenCalledTimes(1));
        expect(mockPatch).toHaveBeenCalledWith({
            path: '/api/v1/protected/venues/abc',
            body: {
                // An empty member travels as `null`, not `undefined`: the column
                // is merged by the API (HOS-1262), so an omitted key would
                // leave a stored link in place.
                socialNetworks: {
                    facebook: 'https://facebook.com/x',
                    instagram: null,
                    twitter: null,
                    tiktok: null,
                    youtube: null,
                    linkedIn: null
                }
            }
        });
    });

    it('PATCHes openingHours when an open day is toggled closed', async () => {
        // HOS-906: an untouched day now defaults to CLOSED (dayOf()'s
        // honest default — see OpeningHoursSection.client.tsx), so a listing
        // must already carry an OPEN day to exercise toggling it closed. A
        // real saved listing always has a full, valid week after HOS-906,
        // so this fixture mirrors that instead of the never-configured
        // `openingHours: null` `baseData` starts from.
        mockPatch.mockResolvedValueOnce({ ok: true, data: {} });
        const withOpenMonday = {
            ...baseData,
            openingHours: {
                timezone: 'America/Argentina/Buenos_Aires',
                days: {
                    mon: { closed: false, shifts: [{ open: '09:00', close: '18:00' }] },
                    tue: { closed: true, shifts: [] },
                    wed: { closed: true, shifts: [] },
                    thu: { closed: true, shifts: [] },
                    fri: { closed: true, shifts: [] },
                    sat: { closed: true, shifts: [] },
                    sun: { closed: true, shifts: [] }
                }
            }
        } as unknown as ListingDetail;

        render(
            <ListingEditor
                vertical="venue"
                sectionId="openingHours"
                listingId="abc"
                locale="es"
                initialData={withOpenMonday}
                destinations={destinationOptions}
            />
        );

        fireEvent.click(screen.getByRole('switch', { name: 'Lunes abierto' }));
        fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

        await waitFor(() => expect(mockPatch).toHaveBeenCalledTimes(1));
        const call = mockPatch.mock.calls[0]?.[0] as {
            body: { openingHours?: { days?: Record<string, { closed: boolean }> } };
        };
        expect(call.body.openingHours?.days?.mon?.closed).toBe(true);
    });

    /**
     * HOS-906 regression — the bug this whole spec closes: a host who opens
     * the editor on a listing that never had opening hours configured
     * (`baseData` carries no `openingHours`, so every day starts at
     * `dayOf()`'s default), touches exactly ONE day, and saves. Before the
     * fix, the untouched six days rebuilt from `withDay()` as
     * `{ closed: false, shifts: [] }` and saved that ambiguous state
     * silently. Now every untouched day resolves CLOSED, so the save must
     * go through and every day in the payload must be a valid resolution —
     * never open with zero shifts.
     */
    it('HOS-906: touching a single day and saving succeeds, with every other day resolving closed', async () => {
        mockPatch.mockResolvedValueOnce({ ok: true, data: {} });
        renderEditor({ vertical: 'venue', sectionId: 'openingHours' });

        // Open Monday — the minimal real "configure one day" flow. Since
        // HOS-2446, unticking «Cerrado» on a day without shifts seeds the
        // default 09:00-18:00 shift, so no extra "add shift" click is needed.
        // Every other day is left untouched.
        fireEvent.click(screen.getByRole('switch', { name: 'Lunes abierto' }));
        fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

        await waitFor(() => expect(mockPatch).toHaveBeenCalledTimes(1));
        const call = mockPatch.mock.calls[0]?.[0] as {
            body: {
                openingHours?: {
                    days?: Record<string, { closed: boolean; shifts: Array<unknown> }>;
                };
            };
        };
        const days = call.body.openingHours?.days ?? {};
        expect(days.mon).toEqual({ closed: false, shifts: [{ open: '09:00', close: '18:00' }] });
        for (const [key, day] of Object.entries(days)) {
            if (key === 'mon') continue;
            expect(day).toEqual({ closed: true, shifts: [] });
        }
    });
    /*
     * The three HOS-372 media tests that lived here (featured upload, the
     * `media`-never-in-the-PATCH guard, and gallery removal) were retired by
     * HOS-1080, not weakened. Photos moved to their own route, which mounts
     * `PhotoSection` directly with no form and no Save — so this island cannot
     * reach media at all any more, and every behaviour they covered is asserted
     * where it now lives:
     *
     *  - upload / remove / featured, and the absence of a client-side Cloudinary
     *    delete: `host/editor/PhotoSection.verticals.test.tsx`;
     *  - `media` never travelling in the PATCH body, and `listMedia` never being
     *    called from a form section: `ListingEditor.payload.test.tsx`;
     *  - `PhotoSection` being imported by the `fotos` route and by no other:
     *    `test/pages/listing-editor-routes.test.ts`.
     */

    it('seeds amenity selection and PATCHes amenityIds/featureIds when toggled', async () => {
        mockPatch.mockResolvedValueOnce({ ok: true, data: {} });

        // HOS-190 slice 3: `amenityIds`/`featureIds` are now validated as real
        // UUIDs against `VenueOwnerUpdateInputSchema` before the PATCH
        // fires — short fixture ids like 'a1' used to be harmless (no
        // validation existed) but now fail `.uuid()` and silently block
        // submission. Use UUID-shaped fixture ids throughout.
        const AMENITY_A1 = '11111111-1111-4111-8111-111111111111';
        const AMENITY_A2 = '22222222-2222-4222-8222-222222222222';
        const FEATURE_F1 = '33333333-3333-4333-8333-333333333333';

        render(
            <ListingEditor
                vertical="venue"
                sectionId="amenities"
                listingId="abc"
                locale="es"
                initialData={
                    {
                        id: 'abc',
                        ownerId: 'owner-1',
                        name: 'La Parrilla',
                        slug: 'la-parrilla',
                        amenityIds: [AMENITY_A1]
                    } as unknown as ListingDetail
                }
                // SPEC-266: catalog items carry `slug` (no `name`). The amenity
                // label resolves via translateAmenityName, which humanizes the
                // slug when no i18n key exists (`wifi` → `Wifi`, `terraza` →
                // `Terraza`). Features render `t(featureNames.<slug>, slug)`,
                // which falls back to the raw slug.
                amenities={[
                    { id: AMENITY_A1, slug: 'wifi', category: null },
                    { id: AMENITY_A2, slug: 'terraza', category: null }
                ]}
                features={[{ id: FEATURE_F1, slug: 'pet_friendly', category: null }]}
            />
        );

        // a1 starts checked (seeded from initialData.amenityIds).
        expect(screen.getByLabelText('Wifi')).toBeChecked();
        expect(screen.getByLabelText('Terraza')).not.toBeChecked();

        // Select a second amenity and a feature.
        fireEvent.click(screen.getByLabelText('Terraza'));
        fireEvent.click(screen.getByLabelText('pet_friendly'));
        fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

        await waitFor(() => expect(mockPatch).toHaveBeenCalledTimes(1));
        const body = mockPatch.mock.calls[0]?.[0]?.body as {
            amenityIds?: string[];
            featureIds?: string[];
        };
        expect(body.amenityIds).toEqual([AMENITY_A1, AMENITY_A2]);
        expect(body.featureIds).toEqual([FEATURE_F1]);
    });

    it('carries an amenity toggled inside a COLLAPSED accordion through to the payload (HOS-371)', async () => {
        // The test above uses `category: null` amenities, which all land in the
        // single "Otros" bucket — and that bucket is first, therefore open. So
        // it proves "toggle → payload" but never "toggle from behind a closed
        // summary → payload", which is what the accordions actually introduced.
        //
        // <details> keeps its children in the DOM whether open or not, so the
        // checkbox is reachable either way. That is precisely the property worth
        // pinning: swapping <details> for conditional rendering would unmount it
        // and break the write path with no other test noticing.
        const WIFI = '11111111-1111-4111-8111-111111111111';
        const TERRAZA = '33333333-3333-4333-8333-333333333333';

        mockPatch.mockResolvedValueOnce({ ok: true, data: {} });
        const { container } = render(
            <ListingEditor
                vertical="venue"
                sectionId="amenities"
                listingId="abc"
                locale="es"
                initialData={
                    {
                        id: 'abc',
                        ownerId: 'owner-1',
                        name: 'La Parrilla',
                        slug: 'la-parrilla'
                    } as unknown as ListingDetail
                }
                amenities={[
                    { id: WIFI, slug: 'wifi', category: 'CONNECTIVITY' },
                    { id: TERRAZA, slug: 'terraza', category: 'OUTDOORS' }
                ]}
                features={[]}
            />
        );

        // Assert the group really IS collapsed before clicking — otherwise this
        // silently degrades into a duplicate of the test above.
        const outdoors = Array.from(container.querySelectorAll('details')).find((el) =>
            el.querySelector('summary')?.textContent?.includes('Exteriores')
        );
        expect(outdoors?.open).toBe(false);

        fireEvent.click(screen.getByLabelText('Terraza'));
        fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

        await waitFor(() => expect(mockPatch).toHaveBeenCalledTimes(1));
        const collapsedBody = mockPatch.mock.calls[0]?.[0]?.body as { amenityIds?: string[] };
        expect(collapsedBody.amenityIds).toEqual([TERRAZA]);
    });
});
