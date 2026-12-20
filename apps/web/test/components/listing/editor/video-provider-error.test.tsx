import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { VideoSection as AccommodationVideoSection } from '@/components/host/editor/VideoSection.client';
import { ListingVideoWidget } from '@/components/listing/editor/ListingVideoWidget.client';

/**
 * HOS-3177: a link from a site the server does not accept answers a 400 whose
 * `details` name the row. The editor must print the localized reason next to
 * that link field instead of the generic «No se pudieron guardar los videos».
 * The i18n here is the REAL catalogue (no t mock) so the assertion is the text
 * the owner reads.
 */

const { patchMock, updateMock } = vi.hoisted(() => ({
    patchMock: vi.fn(),
    updateMock: vi.fn()
}));

vi.mock('@/lib/api/client', () => ({ apiClient: { patch: patchMock } }));
vi.mock('@/lib/api/endpoints-protected', () => ({
    accommodationEditApi: { update: updateMock }
}));
vi.mock('@/lib/forms/use-unsaved-changes-guard', () => ({ useUnsavedChangesGuard: vi.fn() }));
vi.mock('@/store/toast-store', () => ({ addToast: vi.fn() }));

const PROVIDER_KEY = 'zodError.common.media.video.url.providerNotAllowed';
const ES_MESSAGE = 'Solo se aceptan links de YouTube, Vimeo o Dailymotion';
const GENERIC = 'No se pudieron guardar los videos';

const refusal = (field: string) => ({
    ok: false,
    error: {
        status: 400,
        code: 'VALIDATION_ERROR',
        message: 'Validation failed',
        details: [{ field, messageKey: PROVIDER_KEY }]
    }
});

async function typeLink(url: string) {
    fireEvent.click(screen.getByRole('button', { name: 'Agregar video' }));
    const input = screen.getByLabelText('Enlace del video');
    fireEvent.change(input, { target: { value: url } });
    fireEvent.blur(input);
    return input;
}

describe('owner video links: provider refusal (HOS-3177)', () => {
    beforeEach(() => {
        patchMock.mockReset();
        updateMock.mockReset();
    });

    it('accommodation: shows the localized reason on the link field (media.videos.0.url)', async () => {
        updateMock.mockResolvedValue(refusal('media.videos.0.url'));
        render(
            <AccommodationVideoSection
                locale="es"
                accommodationId="acc-1"
                initialVideos={[]}
            />
        );

        await typeLink('https://www.tiktok.com/@x/video/1');

        await waitFor(() => expect(screen.getByText(ES_MESSAGE)).toBeTruthy());
        expect(screen.queryByText(GENERIC)).toBeNull();
    });

    it.each([
        'venue',
        'experience'
    ] as const)('%s: shows the reason on the link field (videos.0.url)', async (vertical) => {
        patchMock.mockResolvedValue(refusal('videos.0.url'));
        render(
            <ListingVideoWidget
                locale="es"
                vertical={vertical}
                listingId="listing-1"
                initialVideos={[]}
            />
        );

        const input = await typeLink('https://www.tiktok.com/@x/video/1');

        await waitFor(() => expect(screen.getByText(ES_MESSAGE)).toBeTruthy());
        expect(input.getAttribute('aria-invalid')).toBe('true');
        expect(screen.queryByText(GENERIC)).toBeNull();
    });

    it('keeps the generic banner when the 400 names no row', async () => {
        patchMock.mockResolvedValue({ ok: false, error: { status: 400 } });
        render(
            <ListingVideoWidget
                locale="es"
                vertical="venue"
                listingId="listing-1"
                initialVideos={[]}
            />
        );

        await typeLink('https://www.tiktok.com/@x/video/1');

        expect(await screen.findByText(GENERIC)).toBeTruthy();
    });
});
