/**
 * @file listing-editor-test-support.tsx
 * @description Fixtures and render helpers shared by the `ListingEditor*.test.tsx` suites that
 * were split out of the original single file (500-line cap). The `vi.mock` calls cannot live
 * here (they are hoisted per test file), so each suite declares its own.
 */

import { render } from '@testing-library/react';
import { LISTING_FIELD_PREFIX } from '@/components/listing/editor/field-ids';
import { buildFieldId } from '@/lib/forms/build-field-id';
import type { ListingEditorFormSectionId } from '../../../src/components/listing/editor/listing-section-payload';
import { ListingEditor } from '../../../src/components/listing/ListingEditor.client';
import type { ListingDetail } from '../../../src/lib/listing/owner-listings';

/**
 * Derived rather than written out (HOS-385): the section builds this id with
 * `buildFieldId`, so hardcoding it here would let the test and the markup drift
 * apart again — the exact failure mode this spec removes.
 */
export const WORK_EMAIL_ID = buildFieldId({
    prefix: LISTING_FIELD_PREFIX,
    name: 'contactInfo.workEmail'
});

// destinationId is `.uuid()`-validated on the domain schema (mirrors the
// amenityIds/featureIds UUID requirement in the seeding test below) — use
// UUID-shaped fixture ids throughout, not short human-readable ones.
export const DESTINATION_1 = '11111111-1111-4111-8111-111111111111';
export const DESTINATION_2 = '22222222-2222-4222-8222-222222222222';

export const baseData = {
    id: 'abc',
    ownerId: 'owner-1',
    name: 'La Parrilla',
    slug: 'la-parrilla',
    destinationId: DESTINATION_1,
    description: 'Descripción original con suficiente longitud para pasar validación.',
    richDescription: 'old text'
} as unknown as ListingDetail;

export const newDraftData = {
    ...baseData,
    description: '',
    priceFrom: null,
    priceUnit: null,
    isPriceOnRequest: false
} as ListingDetail;

export const destinationOptions = [
    { id: DESTINATION_1, name: 'Concepción del Uruguay' },
    { id: DESTINATION_2, name: 'Colón' }
];

/**
 * Renders the listing editor for one vertical and section with the shared fixture data.
 *
 * @param input - Receive-object.
 * @param input.vertical - Listing vertical being edited.
 * @param input.sectionId - Form section to open; defaults to `basicInfo`.
 * @returns The Testing Library render result.
 */
export function renderEditor({
    vertical,
    sectionId = 'basicInfo'
}: {
    readonly vertical: 'venue' | 'experience';
    readonly sectionId?: ListingEditorFormSectionId;
}) {
    return render(
        <ListingEditor
            vertical={vertical}
            sectionId={sectionId}
            listingId="abc"
            locale="es"
            initialData={baseData}
            // A non-empty destination catalog keeps this default helper free of
            // the HOS-260 empty-catalog `role="alert"` message, which would
            // otherwise collide with (and resolve before) the API-error alerts
            // several tests below assert on.
            destinations={destinationOptions}
        />
    );
}

/**
 * The save failure's banner: the save bar's own `role="alert"` line. Owner
 * decision 7 (Mi cuenta UI epic) removed the duplicate form-level notice, so
 * this also asserts no alert stands outside the bar and the fields.
 *
 * @returns The banner; throws until it renders (for `waitFor`).
 */
export function formBanner(): HTMLElement {
    const strays = Array.from(
        document.querySelectorAll<HTMLElement>('[role="alert"]:not([id])')
    ).filter((el) => !el.closest('[data-editor-save-signal]'));
    if (strays.length > 0) throw new Error('a form-level alert duplicates the save bar');
    const banner = document.querySelector<HTMLElement>('[data-editor-save-signal] [role="alert"]');
    if (!banner) throw new Error('no save-bar banner yet');
    return banner;
}

/** The phone number inputs in DOM order: main, landline, WhatsApp (HOS-2497). */
export function phoneNumbers(): HTMLInputElement[] {
    return Array.from(document.querySelectorAll<HTMLInputElement>('input[type="tel"]'));
}
