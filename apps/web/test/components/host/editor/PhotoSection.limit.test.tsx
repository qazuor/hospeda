/**
 * @file PhotoSection.limit.test.tsx
 * @description HOS-724 — an upload refused by the plan's photo cap surfaces the
 * photo-specific notice with both ways out, RENDERED, not just dispatched.
 *
 * ## Why this file exists next to `PhotoSection.test.tsx`
 *
 * That suite mocks `@/store/toast-store` away entirely and substitutes
 * `createTranslations` with a hand-rolled fallback map, so a toast asserted
 * there is a call object, never a rendered element, and every string is written
 * by the test itself. Both would hide exactly the regressions this change is
 * about: a CTA landing in the wrong slot, a URL that lost its `?focus=`, or
 * copy that silently degraded to the generic fallback.
 *
 * So here the toast store, the toast renderer, and the translator are all REAL,
 * and `ToastViewport` is mounted alongside the section — the assertions read the
 * DOM the host would actually see. Only the network edges are mocked.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ServiceErrorCode } from '@repo/schemas';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PhotoSectionProps } from '@/components/host/editor/PhotoSection.client';
import { PhotoSection } from '@/components/host/editor/PhotoSection.client';
import { ToastViewport } from '@/components/ui/ToastViewport.client';
import { createTranslations } from '@/lib/i18n';
import { clearToasts } from '@/store/toast-store';

const { mockListMedia, mockAddMedia, mockUploadEntityImage, mockOffers } = vi.hoisted(() => ({
    mockListMedia: vi.fn(),
    mockAddMedia: vi.fn(),
    mockUploadEntityImage: vi.fn(),
    mockOffers: vi.fn()
}));

// HOS-2677: the add-on catalog read. Default: nothing on sale (a failed read), so the
// pre-existing assertions keep describing the plan-only toast.
vi.mock('@/lib/api/endpoints-protected-addons', () => ({
    billingAddonApi: { offers: mockOffers }
}));

vi.mock('@/lib/api/endpoints-protected', () => ({
    listingPhotoAllowanceApi: {
        // HOS-2495: the cap is the listing's photo allowance.
        getAllowance: vi.fn(() =>
            Promise.resolve({
                ok: true,
                data: {
                    limitKey: 'max_photos_per_accommodation',
                    status: 'LIMITED',
                    cap: 15,
                    source: 'EFFECTIVE_SET',
                    used: 0,
                    hiddenCount: 0,
                    coverAllowed: true,
                    breakdown: null
                }
            })
        )
    },
    accommodationMediaApi: {
        listMedia: mockListMedia,
        addMedia: mockAddMedia,
        removeMedia: vi.fn(),
        setFeaturedMedia: vi.fn(),
        reorderMedia: vi.fn(),
        updateMedia: vi.fn()
    },
    protectedMediaApi: { deleteMedia: vi.fn() }
}));

vi.mock('@/lib/media/upload-entity', () => ({
    uploadEntityImage: mockUploadEntityImage
}));

const ACC_ID = 'acc-uuid-123';

const defaultProps: PhotoSectionProps = {
    locale: 'es',
    vertical: 'accommodation',
    listingId: ACC_ID
};

const PLAN_HREF = '/es/mi-cuenta/suscripcion/';
const ADDONS_HREF = '/es/mi-cuenta/complementos/?product=photo-pack#addons-accommodation';

/** The exact 403 body the API sends when the plan photo cap is full. */
function makeLimitReached() {
    return Promise.resolve({
        ok: false as const,
        error: {
            status: 403,
            code: 'LIMIT_REACHED',
            // The API's own hardcoded Spanish sentence. It must NOT be what the
            // host ends up reading.
            message: 'Has alcanzado el límite de 15 fotos por alojamiento. Actualiza tu plan.',
            details: {
                limitKey: 'max_photos_per_accommodation',
                currentCount: 15,
                maxAllowed: 15,
                usagePercent: 100,
                upgradeAudience: 'host'
            }
        }
    });
}

/** Any other upload failure: a 500 with no limit semantics at all. */
function makePlainFailure() {
    return Promise.resolve({
        ok: false as const,
        error: { status: 500, code: 'INTERNAL_ERROR', message: 'Server exploded' }
    });
}

async function uploadOneGalleryPhoto() {
    render(
        <>
            <PhotoSection {...defaultProps} />
            <ToastViewport />
        </>
    );
    await waitFor(() => expect(mockListMedia).toHaveBeenCalled());

    const galleryInput = document.querySelector('#gallery-image-input') as HTMLInputElement;
    // The input stays disabled until the media list resolves.
    await waitFor(() => expect(galleryInput).toBeEnabled());
    const file = new File(['img'], 'photo.jpg', { type: 'image/jpeg' });
    fireEvent.change(galleryInput, { target: { files: [file] } });
}

describe('HOS-724 — photo upload refused by the plan cap', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        clearToasts();
        mockOffers.mockResolvedValue({
            ok: false,
            error: { status: 500, code: 'X', message: 'x' }
        });
        mockListMedia.mockReturnValue(Promise.resolve({ ok: true, data: { media: [] } }));
        mockUploadEntityImage.mockReturnValue(
            Promise.resolve({
                url: 'https://cdn.example.com/new.jpg',
                publicId: 'hospeda/accommodations/abc/new',
                width: 800,
                height: 600
            })
        );
    });

    afterEach(() => {
        clearToasts();
    });

    it('renders the photo-specific copy instead of the raw API sentence', async () => {
        mockAddMedia.mockReturnValue(makeLimitReached());
        await uploadOneGalleryPhoto();

        const { t } = createTranslations('es');
        const expected = t('billing.limit.max_photos_per_accommodation.title');

        // Sanity: the key really is in the locale file. Without this the
        // assertion below could pass with both sides resolving to the same
        // "[MISSING: ...]" placeholder.
        expect(expected).not.toContain('MISSING');
        expect(expected).not.toBe('Límite del plan alcanzado'); // the generic title

        // Rendered, in the DOM — not merely dispatched to the store.
        await waitFor(() => {
            expect(screen.getAllByText(expected).length).toBeGreaterThan(0);
        });
        // The API's own Spanish sentence must not be what the host reads.
        expect(screen.queryByText(/Actualiza tu plan\.$/)).not.toBeInTheDocument();
    });

    it('resolves the same photo-specific title in en and pt', () => {
        for (const locale of ['en', 'pt'] as const) {
            const title = createTranslations(locale).t(
                'billing.limit.max_photos_per_accommodation.title'
            );
            expect(title).not.toContain('MISSING');
            expect(title).not.toBe(createTranslations(locale).t('billing.limit.generic.title'));
        }
    });

    it("pins the hook's 'LIMIT_REACHED' literal against the enum it stands for", () => {
        // The island cannot import `@repo/billing` (its barrel pulls
        // `@repo/logger`, which reads the process environment at module scope
        // and kills hydration), so `photo-section-model.ts` (split out of
        // `use-photo-section.ts` by HOS-2489) matches the code as a string. A test runs in node and CAN import the enum — so the literal
        // is checked against its source here rather than left to drift.
        const source = readFileSync(
            resolve(__dirname, '../../../../src/components/host/editor/photo-section-model.ts'),
            'utf8'
        );

        expect(ServiceErrorCode.LIMIT_REACHED).toBe('LIMIT_REACHED');
        expect(source).toContain(`error.code === '${ServiceErrorCode.LIMIT_REACHED}'`);
        // ...and the status it is paired with, which is the other half.
        expect(source).toContain('error.status === 403');
    });

    it('offers the plan upgrade as the only action when no add-on is on sale, and no link to the removed add-on page (HOS-1637)', async () => {
        // HOS-724 put an add-on offer (`/mi-cuenta/addons/?focus=…`) in the
        // primary slot. That page was removed with the old billing (HOS-1637,
        // AC:B13a:20). HOS-2677 brings the offer back against the new store,
        // but only when the catalog sells one: with none, the plan upgrade is
        // the toast's single action, as here.
        mockAddMedia.mockReturnValue(makeLimitReached());
        await uploadOneGalleryPhoto();

        const { t } = createTranslations('es');
        const planLabel = t('billing.limit.max_photos_per_accommodation.cta');

        const planLink = await screen.findByRole('link', { name: planLabel });
        expect(planLink).toHaveAttribute('href', PLAN_HREF);
        expect(planLink.className).toContain('actionPrimary');
        expect(document.body.innerHTML).not.toContain('mi-cuenta/addons');
    });

    it('leads with the catalog add-on and puts the plan change second (HOS-2677)', async () => {
        mockOffers.mockResolvedValue({
            ok: true,
            data: {
                items: [
                    {
                        productId: '11111111-1111-4111-8111-111111111111',
                        addonVersionId: '22222222-2222-4222-8222-222222222222',
                        slug: 'photo-pack',
                        name: 'Pack de fotos',
                        description: null,
                        chargeKind: 'PERIODICO',
                        cycle: 'monthly',
                        price: 150000,
                        currency: 'ARS',
                        compatibleVerticals: ['accommodation'],
                        grantedKeys: ['max_photos_per_accommodation'],
                        scopeType: 'LISTING',
                        validity: 'WHILE_SUBSCRIPTION_ALIVE',
                        validityDays: null,
                        freeUnderGrantVerticals: []
                    }
                ]
            }
        });
        mockAddMedia.mockReturnValue(makeLimitReached());
        await uploadOneGalleryPhoto();

        const planLabel = createTranslations('es').t(
            'billing.limit.max_photos_per_accommodation.cta'
        );
        const planLink = await screen.findByRole('link', { name: planLabel });
        expect(planLink).toHaveAttribute('href', PLAN_HREF);
        expect(planLink.className).toContain('actionSecondary');

        const addonLink = await screen.findByRole('link', { name: /Ampliar con .*\(/ });
        expect(addonLink).toHaveAttribute('href', ADDONS_HREF);
        expect(addonLink.className).toContain('actionPrimary');
        // Add-on before plan, in DOM order.
        expect(
            addonLink.compareDocumentPosition(planLink) & Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy();
    });

    it('does not add the photo to the gallery', async () => {
        mockAddMedia.mockReturnValue(makeLimitReached());
        await uploadOneGalleryPhoto();

        await screen.findByRole('link', {
            name: createTranslations('es').t('billing.limit.max_photos_per_accommodation.cta')
        });
        expect(screen.queryAllByRole('img')).toHaveLength(0);
    });

    it('stops the batch at the cap instead of firing one toast per remaining file', async () => {
        mockAddMedia.mockReturnValue(makeLimitReached());

        render(
            <>
                <PhotoSection {...defaultProps} />
                <ToastViewport />
            </>
        );
        await waitFor(() => expect(mockListMedia).toHaveBeenCalled());

        const galleryInput = document.querySelector('#gallery-image-input') as HTMLInputElement;
        // The input stays disabled until the media list resolves.
        await waitFor(() => expect(galleryInput).toBeEnabled());
        const files = [1, 2, 3].map(
            (n) => new File(['img'], `photo-${n}.jpg`, { type: 'image/jpeg' })
        );
        fireEvent.change(galleryInput, { target: { files } });

        await waitFor(() => expect(mockAddMedia).toHaveBeenCalledTimes(1));
        expect(
            await screen.findAllByRole('link', {
                name: createTranslations('es').t('billing.limit.max_photos_per_accommodation.cta')
            })
        ).toHaveLength(1);
    });
});

describe('HOS-724 — an upload failure that is NOT the cap', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        clearToasts();
        mockListMedia.mockReturnValue(Promise.resolve({ ok: true, data: { media: [] } }));
        mockUploadEntityImage.mockReturnValue(
            Promise.resolve({
                url: 'https://cdn.example.com/new.jpg',
                publicId: 'hospeda/accommodations/abc/new',
                width: 800,
                height: 600
            })
        );
    });

    afterEach(() => {
        clearToasts();
    });

    it('shows the plain error and offers NOTHING to buy', async () => {
        mockAddMedia.mockReturnValue(makePlainFailure());
        await uploadOneGalleryPhoto();

        await waitFor(() => {
            // HOS-1218: localized copy for the code, never the API's English text.
            expect(
                screen.getAllByText(
                    'Algo salió mal del lado nuestro. Intentá de nuevo en un momento.'
                ).length
            ).toBeGreaterThan(0);
        });
        expect(screen.queryByText('Server exploded')).not.toBeInTheDocument();

        // No CTA of any kind: an add-on offer bolted onto a 500 would be a
        // misdiagnosis, and a plan-upgrade link would be one too.
        expect(screen.queryAllByRole('link')).toHaveLength(0);
        expect(document.body.innerHTML).not.toContain('extra-photos-20');
        expect(document.body.innerHTML).not.toContain('mi-cuenta/addons');
    });
});
