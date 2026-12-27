import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ListingVideoWidget } from '@/components/listing/editor/ListingVideoWidget.client';

const { patchMock } = vi.hoisted(() => ({ patchMock: vi.fn() }));

vi.mock('@/lib/api/client', () => ({ apiClient: { patch: patchMock } }));
vi.mock('@/lib/forms/use-unsaved-changes-guard', () => ({ useUnsavedChangesGuard: vi.fn() }));
vi.mock('@/store/toast-store', () => ({ addToast: vi.fn() }));
vi.mock('@/lib/i18n', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/lib/i18n')>()),
    createTranslations: () => ({
        t: (key: string, fallback?: string, params?: Record<string, unknown>) =>
            Object.entries(params ?? {}).reduce(
                (acc, [k, v]) => acc.replace(`{{${k}}}`, String(v)),
                fallback ?? key
            )
    })
}));

// The own-MP4 block has its own suite; here only where it is drawn matters.
vi.mock('@/components/host/editor/HostedVideoSection.client', () => ({
    HostedVideoSection: () => <div data-testid="hosted-video-slot" />
}));

const mount = (vertical: 'venue' | 'experience' = 'venue') =>
    render(
        <ListingVideoWidget
            locale="es"
            vertical={vertical}
            listingId="listing-1"
            initialVideos={[]}
        />
    );

async function addAndSubmit(url: string) {
    fireEvent.click(screen.getByRole('button', { name: 'Agregar video' }));
    const input = screen.getByLabelText('Enlace del video');
    fireEvent.change(input, { target: { value: url } });
    // HOS-2489: no Save button; leaving the field commits the list.
    fireEvent.blur(input);
}

describe('ListingVideoWidget (HOS-2258)', () => {
    beforeEach(() => {
        patchMock.mockReset();
    });

    it.each([
        { vertical: 'venue', resource: 'venues' },
        { vertical: 'experience', resource: 'experiences' }
    ] as const)('PATCHes $resource with a top-level videos array', async ({
        vertical,
        resource
    }) => {
        patchMock.mockResolvedValue({ ok: true });
        mount(vertical);

        await addAndSubmit('https://youtu.be/dQw4w9WgXcQ');

        await waitFor(() => expect(patchMock).toHaveBeenCalledTimes(1));
        expect(patchMock).toHaveBeenCalledWith({
            path: `/api/v1/protected/${resource}/listing-1`,
            body: { videos: [{ url: 'https://youtu.be/dQw4w9WgXcQ' }] }
        });
    });

    it('answers a clear message on a 403 and stores nothing', async () => {
        patchMock.mockResolvedValue({ ok: false, error: { status: 403 } });
        mount();

        await addAndSubmit('https://youtu.be/dQw4w9WgXcQ');

        expect(await screen.findByRole('alert')).toHaveTextContent(
            'Tu plan no incluye videos. No se guardó nada.'
        );
    });

    it('draws the own-MP4 block inside the videos card', () => {
        mount();

        expect(screen.getByTestId('hosted-video-slot').closest('section')).toContainElement(
            screen.getByRole('button', { name: 'Agregar video' })
        );
    });

    it('stops adding rows at six', () => {
        mount();
        for (let i = 0; i < 6; i += 1) {
            fireEvent.click(screen.getByRole('button', { name: 'Agregar video' }));
        }

        expect(screen.getByRole('button', { name: 'Agregar video' })).toBeDisabled();
    });
});
