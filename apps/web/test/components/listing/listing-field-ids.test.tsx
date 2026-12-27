/**
 * @file listing-field-ids.test.tsx
 * @description HOS-385 AC-5 for the listing owner editor — proves the id
 * DERIVATION and the RENDER agree, by mounting the editor and resolving every
 * Zod key against the real DOM.
 *
 * Companion to `test/components/host/accommodation-field-ids.test.tsx`; the
 * reasoning for mounting rather than text-searching sources lives there. Two
 * things differ here.
 *
 * ## Both verticals, because the form's SHAPE branches
 *
 * `PriceSection` is the only section whose fields depend on the vertical:
 * venue edits `priceRange` + `menuUrl`, experience edits `priceFrom` +
 * `priceUnit`. So the schema, the key set and the exemptions are all
 * per-vertical, and a single-vertical run would leave half the price fields
 * unchecked while looking like full coverage.
 *
 * ## Nested keys have to be expanded
 *
 * `contactInfo` and `socialNetworks` are single OBJECT keys on the schema, but
 * `useZodForm` reports their failures as dotted paths (`contactInfo.workEmail`),
 * and those are the names `focusFirstInvalidField` receives. The object keys
 * themselves are exempt; their members are expanded from the two runtime key
 * arrays the editor already renders from, so this cannot cover a member the
 * editor does not claim to draw.
 */

import { ExperienceOwnerUpdateInputSchema, VenueOwnerUpdateInputSchema } from '@repo/schemas';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    LISTING_FIELD_ID_SUFFIXES,
    LISTING_FIELD_PREFIX
} from '@/components/listing/editor/field-ids';
import { CONTACT_KEYS, SOCIAL_KEYS } from '@/components/listing/editor/listing-edit-data';
import {
    LISTING_SECTION_PAYLOAD_KEYS,
    type ListingEditorFormSectionId
} from '@/components/listing/editor/listing-section-payload';
import { ListingEditor } from '@/components/listing/ListingEditor.client';
import { apiClient } from '@/lib/api/client';
import { buildFieldId } from '@/lib/forms/build-field-id';
import type { ListingDetail } from '@/lib/listing/owner-listings';

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

vi.mock('@/store/toast-store', () => ({ addToast: vi.fn() }));

vi.mock('@/lib/i18n', async (importOriginal) => ({
    // The kit save bar (HOS-2487) reads its copy through the real `createT`.
    ...(await importOriginal<typeof import('@/lib/i18n')>()),
    createTranslations: (_locale: string) => ({
        t: (_key: string, fallback?: string) => fallback ?? _key,
        tPlural: (_key: string, _count: number, fallback?: string) => fallback ?? _key
    })
}));

vi.mock('@/lib/api/client', () => ({
    apiClient: {
        patch: vi.fn()
    }
}));

vi.mock('@/lib/api/endpoints-protected', () => ({
    protectedMediaApi: { deleteMedia: vi.fn().mockResolvedValue({ ok: true, data: {} }) },
    listingMediaApi: {
        listMedia: vi.fn().mockResolvedValue({ ok: true, data: { media: [] } }),
        addMedia: vi.fn().mockResolvedValue({ ok: true, data: { media: {} } }),
        removeMedia: vi.fn().mockResolvedValue({ ok: true, data: {} }),
        setFeaturedMedia: vi.fn().mockResolvedValue({ ok: true, data: { media: {} } })
    }
}));

// HOS-2658: the editor mounts the shared translations section, which reads its
// pairs on mount. This suite checks field ids only, so the read never settles.
vi.mock('@/lib/api/endpoints-protected-translations', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/lib/api/endpoints-protected-translations')>()),
    listingTranslationsApi: {
        get: vi.fn(() => new Promise(() => undefined)),
        saveManual: vi.fn(),
        translateWithAi: vi.fn()
    }
}));

vi.mock('@/lib/env', () => ({ getApiUrl: () => 'http://api.test' }));
vi.mock('@/lib/logger', () => ({ webLogger: { warn: vi.fn() } }));

// NOTE: `RichTextEditor` is deliberately NOT mocked. The sibling suite stubs it
// with a bare `<textarea aria-label>` that carries NO id — which would make
// `richDescription` resolve to nothing here, or worse, resolve to an id the real
// component never renders. A mock kinder than the real component would immunise
// exactly the wiring this test exists to check.

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const DESTINATION_ID = '11111111-1111-4111-8111-111111111111';

const BASE_DATA = {
    id: 'abc',
    ownerId: 'owner-1',
    name: 'La Parrilla',
    slug: 'la-parrilla',
    destinationId: DESTINATION_ID,
    description: 'Descripción original con suficiente longitud para pasar validación.',
    richDescription: 'old text'
} as unknown as ListingDetail;

type Vertical = 'venue' | 'experience';

/**
 * Renders EVERY form section of the editor at once (HOS-1080).
 *
 * Since the split, no single page holds all the fields — but the contract this
 * suite pins is about the editor as a whole: for every Zod key the API can
 * reject, SOME page must render a control `focusFirstInvalidField` can reach.
 * Mounting all eight sections side by side is how that whole is observed, and it
 * strengthens the assertion rather than weakening it: a key that lost its home
 * in the split resolves to nothing here, exactly as a key that never had one.
 */
/** Renders ONE section, for assertions that need a single Save button. */
function renderSection(
    vertical: Vertical,
    sectionId: ListingEditorFormSectionId,
    initialData = BASE_DATA
) {
    return render(
        <ListingEditor
            vertical={vertical}
            sectionId={sectionId}
            listingId="abc"
            locale="es"
            initialData={initialData}
            destinations={[{ id: DESTINATION_ID, name: 'Concepción del Uruguay' }]}
        />
    );
}

function renderEditor(vertical: Vertical) {
    const sectionIds = Object.keys(LISTING_SECTION_PAYLOAD_KEYS) as ListingEditorFormSectionId[];

    return render(
        sectionIds.map((sectionId) => (
            <ListingEditor
                key={sectionId}
                vertical={vertical}
                sectionId={sectionId}
                listingId="abc"
                locale="es"
                initialData={BASE_DATA}
                destinations={[{ id: DESTINATION_ID, name: 'Concepción del Uruguay' }]}
            />
        ))
    );
}

// ---------------------------------------------------------------------------
// The key set
// ---------------------------------------------------------------------------

/**
 * Schema keys the editor deliberately does NOT render as a single focusable
 * control, with the reason. Each is asserted below to resolve to nothing, so
 * this table cannot be used to hide a field that does render one.
 */
const NO_SINGLE_CONTROL: Readonly<Record<string, string>> = {
    // Object blocks — their members are expanded into dotted keys instead.
    contactInfo: 'JSONB block; members covered as dotted keys',
    socialNetworks: 'JSONB block; members covered as dotted keys',
    // HOS-2060: a per-key PATCH object. Its leaves render under dotted ids
    // (`ce-policies-minAge`, `ce-policies-smokingAllowed`, ...), several of
    // them checkbox groups with no single focus target.
    policies: 'JSONB block; leaf controls carry dotted ids',
    // HOS-2189: the venue address is a JSONB block (street, number, floor,
    // apartment, coordinates). Its leaves render under dotted ids
    // (`ce-location-street`, `ce-location-coordinates-lat`, ...); the block
    // itself has no single control to focus.
    location: 'JSONB block; leaf controls carry dotted ids',
    // Not exposed in this owner surface.
    videos: 'not exposed by this editor',
    // Owned by the translation panel, which edits a parallel i18n structure.
    nameI18n: 'translation panel, not a field control',
    summaryI18n: 'translation panel, not a field control',
    descriptionI18n: 'translation panel, not a field control',
    richDescriptionI18n: 'translation panel, not a field control',
    // Checkbox GROUPS — many controls, one key, no single focus target.
    amenityIds: 'checkbox group in CatalogPicker',
    // HOS-2061: per-amenity radio GROUPS (scope + availability for every
    // checked amenity), one key, no single focus target.
    amenityAttributes: 'per-amenity radio groups in CatalogPicker',
    featureIds: 'checkbox group in CatalogPicker',
    // Business lines are a checkbox group too (one key, many controls). The owner
    // editor gains it in HOS-1787 leaf 5.6; it stays exempt afterwards for the same
    // reason as amenityIds.
    businessLines: 'checkbox group of business lines',
    // A bare toggle with no id: it gates priceFrom/priceUnit rather than
    // carrying its own validation message.
    isPriceOnRequest: 'unlabelled toggle, carries no error of its own',
    // An intent flag, not a field: it only appears once a PUBLISHED listing is
    // renamed (HOS-784 stage 2), carries no validation of its own, and is never
    // persisted. There is no invalid state to focus, and the control does not
    // exist at all in the state this suite renders.
    refreshSlugFromName: 'conditional opt-in, carries no error of its own',
    // HOS-1787 leaf 5.3 / DEC-FAC-062 — the menu link moved out of `price` into
    // the carta. `VenueMenuLinkField` still renders the same `ce-menuUrl` id,
    // but it is mounted by the carta route, not by `ListingEditor`.
    menuUrl: 'edited by the carta section, not the price form',
    // HOS-3047: the SEO block (title + description) is edited by `SeoForm` on its
    // own editor page (`editar/seo`), not by `ListingEditor`, like `menuUrl` above.
    seo: 'edited by the SEO page (SeoForm), not ListingEditor',
    // HOS-2709: the legacy visibility column. The write schema still accepts it so an
    // old client does not 4xx, but the owner no longer chooses who sees the number:
    // the service normalizes every write to LOGGED_IN_ONLY and no control exists.
    whatsappVisibility: 'legacy column, no longer edited (HOS-2709)',
    // HOS-1040: the API accepts the season; its editor control ships with the UI run,
    // which has to drop these entries (the suite asserts they render nothing).
    seasonStart: 'season editor not built yet (HOS-1040 UI)',
    seasonEnd: 'season editor not built yet (HOS-1040 UI)',
    acceptsReservations: 'reservation switch not built yet (HOS-1040 UI)'
};

/**
 * Exempt keys that still render a GROUP CONTAINER at their derived id.
 *
 * `businessLines` is a checkbox group: its `<fieldset>` carries the derived id
 * (HOS-1787 leaf 5.6) but is not a focusable single control, so the focus move
 * has nothing to land on there — exactly the reason it stays in
 * `NO_SINGLE_CONTROL`. Asserted to be a non-focusable `<fieldset>` instead of
 * "nothing at all".
 */
const GROUP_CONTAINER_KEYS = new Set(['businessLines']);

const SCHEMA_BY_VERTICAL = {
    venue: VenueOwnerUpdateInputSchema,
    experience: ExperienceOwnerUpdateInputSchema
} as const;

/** Every Zod path the editor can be handed for a vertical, dotted paths expanded. */
function allKeysFor(vertical: Vertical): string[] {
    return [
        ...Object.keys(SCHEMA_BY_VERTICAL[vertical].shape),
        ...CONTACT_KEYS.map((key) => `contactInfo.${key}`),
        ...SOCIAL_KEYS.map((key) => `socialNetworks.${key}`)
    ];
}

function focusableKeysFor(vertical: Vertical): string[] {
    return allKeysFor(vertical).filter((key) => !(key in NO_SINGLE_CONTROL));
}

/** The id the editor must render for a key — derived exactly as the sections do. */
function idFor(name: string): string {
    return buildFieldId({
        prefix: LISTING_FIELD_PREFIX,
        name,
        suffix: LISTING_FIELD_ID_SUFFIXES[name]
    });
}

/**
 * Whether an element is something a user can be sent to.
 *
 * Deliberately not `element.focus()` + `activeElement`: jsdom's focus model does
 * not honour `contenteditable`, so `richDescription` would fail for a jsdom
 * limitation rather than a real defect.
 */
function isFocusableControl(element: HTMLElement): boolean {
    return (
        ['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON'].includes(element.tagName) ||
        element.getAttribute('contenteditable') === 'true' ||
        element.hasAttribute('tabindex')
    );
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('listing editor — derived field ids (HOS-385 AC-5)', () => {
    afterEach(() => {
        vi.clearAllMocks();
    });

    for (const vertical of ['venue', 'experience'] as const) {
        describe(vertical, () => {
            const focusable = focusableKeysFor(vertical);

            it('reads, validates, saves and clears the existing nested website field', async () => {
                vi.mocked(apiClient.patch).mockResolvedValue({ ok: true, data: {} });
                renderSection(vertical, 'contact', {
                    ...BASE_DATA,
                    contactInfo: { website: 'https://old.example' }
                });
                const website = screen.getByLabelText(/^Sitio web/);
                const save = async () => {
                    await act(async () => {
                        fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
                    });
                };
                expect(website).toHaveValue('https://old.example');

                fireEvent.change(website, { target: { value: 'ftp://example.com' } });
                await save();
                expect(website).toHaveAttribute('aria-invalid', 'true');
                expect(apiClient.patch).not.toHaveBeenCalled();

                fireEvent.change(website, { target: { value: 'http://new.example/path' } });
                await save();
                await waitFor(() => expect(apiClient.patch).toHaveBeenCalledTimes(1));
                expect(vi.mocked(apiClient.patch).mock.calls[0]?.[0]).toMatchObject({
                    body: { contactInfo: { website: 'http://new.example/path' } }
                });

                fireEvent.change(website, { target: { value: '' } });
                await save();
                await waitFor(() => expect(apiClient.patch).toHaveBeenCalledTimes(2));
                expect(vi.mocked(apiClient.patch).mock.calls[1]?.[0]).toMatchObject({
                    body: { contactInfo: { website: null } }
                });
            });

            it('should cover every schema key exactly once', () => {
                const exemptHere = allKeysFor(vertical).filter((key) => key in NO_SINGLE_CONTROL);
                expect(focusable.length).toBeGreaterThan(0);
                expect(focusable.length + exemptHere.length).toBe(allKeysFor(vertical).length);
            });

            for (const key of focusable) {
                it(`should render a focusable control at "${idFor(key)}" for "${key}"`, () => {
                    renderEditor(vertical);

                    const element = document.getElementById(idFor(key));

                    expect(
                        element,
                        `Nothing renders id "${idFor(key)}" (derived from Zod key "${key}"). ` +
                            'focusFirstInvalidField would silently do nothing for this field.'
                    ).not.toBeNull();
                    expect(
                        isFocusableControl(element as HTMLElement),
                        `id "${idFor(key)}" resolves to a <${(element as HTMLElement).tagName.toLowerCase()}>, ` +
                            'which cannot take focus.'
                    ).toBe(true);
                    // Exactly one home. A duplicate id across two sections would
                    // make the focus move land on whichever happened to render
                    // first — arbitrary, and invisible until a host reports it.
                    expect(
                        document.querySelectorAll(`[id="${idFor(key)}"]`),
                        `id "${idFor(key)}" is rendered by more than one section.`
                    ).toHaveLength(1);
                });
            }

            it('should render no control for any exempt key', () => {
                renderEditor(vertical);

                for (const key of allKeysFor(vertical).filter((k) => k in NO_SINGLE_CONTROL)) {
                    const element = document.getElementById(idFor(key));

                    if (GROUP_CONTAINER_KEYS.has(key) && vertical === 'venue') {
                        // HOS-2488: the id sits on a wrapper around the kit's
                        // `<fieldset>` group, which takes no id of its own.
                        expect(
                            element?.querySelector('fieldset'),
                            `"${key}" should wrap a group container`
                        ).not.toBeNull();
                        expect(
                            isFocusableControl(element as HTMLElement),
                            `"${key}" is exempt, so its container must not take focus.`
                        ).toBe(false);
                        continue;
                    }

                    expect(
                        element,
                        `"${key}" is listed as having no single control, but id "${idFor(key)}" ` +
                            'resolves. Remove it from NO_SINGLE_CONTROL so it gets covered.'
                    ).toBeNull();
                }
            });
        });
    }

    it('should focus the offending control on a failed submit', () => {
        // The two halves above are each proven in isolation: the sections
        // RENDER `buildFieldId(key)`, and `focusFirstInvalidField` RESOLVES
        // `buildFieldId(key)`. Neither proves the editor hands the hook the
        // right namespace — with `fieldIdPrefix: 'acc'` both would still pass
        // and focus would silently do nothing, which is precisely the failure
        // HOS-385 exists to remove. So assert the round trip once, end to end.
        // One section, not all eight: eight mounted forms would each render a
        // "Guardar" and the query below would be ambiguous. `summary` lives on
        // basic info, so that is the page whose round trip is asserted.
        renderSection('venue', 'basicInfo');

        // `summary` has a 10-character minimum. It is not the first field on
        // the page, which is the point: the helper picks the first INVALID
        // control in document order, not the first control.
        fireEvent.change(document.getElementById(idFor('summary')) as HTMLElement, {
            target: { value: 'corto' }
        });
        fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

        expect(document.activeElement?.id).toBe(idFor('summary'));
    });
});
