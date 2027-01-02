import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HostedVideoSection } from '@/components/host/editor/HostedVideoSection.client';

const api = vi.hoisted(() => ({
    get: vi.fn(),
    upload: vi.fn(),
    remove: vi.fn()
}));

vi.mock('@/lib/media/listing-video-api', () => ({
    getListingVideo: api.get,
    uploadListingVideo: api.upload,
    deleteListingVideo: api.remove
}));
vi.mock('@/components/host/editor/HostedVideoSection.module.css', () => ({
    default: new Proxy({} as Record<string, string>, { get: (_t, p) => String(p) })
}));
vi.mock('@/lib/i18n', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/lib/i18n')>()),
    createTranslations: () => ({
        t: (key: string, fallback?: string, params?: Record<string, unknown>) => {
            const raw = fallback ?? key;
            return Object.keys(params ?? {}).reduce(
                (acc, k) => acc.replace(new RegExp(`\\{\\{${k}\\}\\}`, 'g'), String(params?.[k])),
                raw
            );
        },
        tPlural: (key: string, count: number, params?: Record<string, unknown>) =>
            `${key}${count === 1 ? '_one' : '_other'}|${JSON.stringify({ ...params, count })}`
    })
}));

const VIDEO = {
    id: '44444444-4444-4444-8444-444444444444',
    processingState: 'READY',
    moderationState: 'PENDING',
    durationSeconds: 30,
    width: 1280,
    height: 720,
    bytes: 1000,
    rejectionReason: null,
    createdAt: '2026-12-06T00:00:00.000Z',
    previewUrl: 'https://res.cloudinary.com/x/v.mp4',
    posterUrl: 'https://res.cloudinary.com/x/p.jpg'
};

const file = (type: string, size = 10) => {
    const f = new File(['x'], 'clip.mp4', { type });
    Object.defineProperty(f, 'size', { value: size });
    return f;
};

beforeEach(() => {
    vi.clearAllMocks();
    api.get.mockResolvedValue({ ok: true, data: { video: null, publiclyVisible: false } });
});

describe('HostedVideoSection (HOS-2033)', () => {
    it('shows progress while uploading, then the review state', async () => {
        let finish: (value: unknown) => void = () => undefined;
        api.upload.mockImplementation(
            ({ onProgress }: { onProgress: (n: number) => void }) =>
                new Promise((resolve) => {
                    onProgress(40);
                    finish = resolve;
                })
        );
        render(
            <HostedVideoSection
                locale="es"
                vertical="accommodation"
                listingId="a1"
            />
        );
        await waitFor(() => expect(api.get).toHaveBeenCalled());

        fireEvent.change(screen.getByTestId('hosted-video-input'), {
            target: { files: [file('video/mp4')] }
        });

        expect(await screen.findByText('Subiendo video… 40%')).toBeTruthy();
        const bar = screen.getByRole('progressbar', { name: 'Subiendo video… 40%' });
        expect(bar).toHaveAttribute('value', '40');
        expect(bar).toHaveAttribute('max', '100');

        finish({ ok: true, data: VIDEO });
        expect(await screen.findByText(/En revisión/)).toBeTruthy();
    });

    it('rejects a non MP4 file on the client without calling the server', async () => {
        render(
            <HostedVideoSection
                locale="es"
                vertical="accommodation"
                listingId="a1"
            />
        );
        await waitFor(() => expect(api.get).toHaveBeenCalled());

        fireEvent.change(screen.getByTestId('hosted-video-input'), {
            target: { files: [file('video/quicktime')] }
        });

        expect(await screen.findByText('El archivo tiene que ser un video MP4.')).toBeTruthy();
        expect(api.upload).not.toHaveBeenCalled();
    });

    it('reads the description and the too-long error through the plural-aware translator', async () => {
        api.upload.mockResolvedValue({ ok: false, status: 422, reason: 'DURATION_TOO_LONG' });
        render(
            <HostedVideoSection
                locale="es"
                vertical="accommodation"
                listingId="a1"
            />
        );
        await waitFor(() => expect(api.get).toHaveBeenCalled());
        expect(
            screen.getByText(/^host\.properties\.editor\.hostedVideo\.description_other\|/)
        ).toBeTruthy();

        fireEvent.change(screen.getByTestId('hosted-video-input'), {
            target: { files: [file('video/mp4')] }
        });

        expect(
            await screen.findByText(
                /^host\.properties\.editor\.hostedVideo\.errors\.DURATION_TOO_LONG_other\|/
            )
        ).toBeTruthy();
    });

    it('shows the plan message when the server answers not entitled, and recovers to idle', async () => {
        api.upload.mockResolvedValue({
            ok: false,
            status: 403,
            reason: 'ENTITLEMENT_REQUIRED'
        });
        render(
            <HostedVideoSection
                locale="es"
                vertical="accommodation"
                listingId="a1"
            />
        );
        await waitFor(() => expect(api.get).toHaveBeenCalled());

        fireEvent.change(screen.getByTestId('hosted-video-input'), {
            target: { files: [file('video/mp4')] }
        });

        expect(await screen.findByText(/no incluye subir un video propio/)).toBeTruthy();
        expect(screen.getByText('Elegir video')).toBeTruthy();
    });

    it.each([
        ['accommodation', 'Esta propiedad ya tiene un video.'],
        ['venue', 'Este local ya tiene un video.'],
        ['experience', 'Esta experiencia ya tiene un video.']
    ] as const)('%s: reads and writes its own collection and names its listing when the slot is taken (HOS-3066)', async (vertical, message) => {
        api.upload.mockResolvedValue({ ok: false, status: 409, reason: 'VIDEO_QUOTA_REACHED' });
        render(
            <HostedVideoSection
                locale="es"
                vertical={vertical}
                listingId="l1"
            />
        );
        await waitFor(() => expect(api.get).toHaveBeenCalledWith({ vertical, listingId: 'l1' }));

        fireEvent.change(screen.getByTestId('hosted-video-input'), {
            target: { files: [file('video/mp4')] }
        });

        expect(await screen.findByText(message)).toBeTruthy();
        expect(api.upload).toHaveBeenCalledWith(
            expect.objectContaining({ vertical, listingId: 'l1' })
        );
    });

    it('lets the owner delete a rejected video and shows the reason', async () => {
        api.get.mockResolvedValue({
            ok: true,
            data: {
                video: { ...VIDEO, moderationState: 'REJECTED', rejectionReason: 'Con música' },
                publiclyVisible: false
            }
        });
        api.remove.mockResolvedValue({ ok: true, data: true });
        render(
            <HostedVideoSection
                locale="es"
                vertical="accommodation"
                listingId="a1"
            />
        );

        expect(await screen.findByText('No fue aprobado: Con música')).toBeTruthy();
        fireEvent.click(screen.getByText('Eliminar video'));

        await waitFor(() =>
            expect(api.remove).toHaveBeenCalledWith({
                vertical: 'accommodation',
                listingId: 'a1',
                assetId: VIDEO.id
            })
        );
        expect(await screen.findByText('Elegir video')).toBeTruthy();
    });

    it.each([
        [true, 'Publicado.', /Aprobado, pero tu plan actual/],
        [false, /Aprobado, pero tu plan actual/, 'Publicado.']
    ] as const)('an approved video with publiclyVisible %s says the truth', async (publiclyVisible, shown, hidden) => {
        api.get.mockResolvedValue({
            ok: true,
            data: { video: { ...VIDEO, moderationState: 'APPROVED' }, publiclyVisible }
        });
        render(
            <HostedVideoSection
                locale="es"
                vertical="accommodation"
                listingId="a1"
            />
        );

        expect(await screen.findByText(shown)).toBeTruthy();
        expect(screen.queryByText(hidden)).toBeNull();
    });

    it('explains a fragmented MP4 refusal', async () => {
        api.upload.mockResolvedValue({ ok: false, status: 422, reason: 'FRAGMENTED_MP4' });
        render(
            <HostedVideoSection
                locale="es"
                vertical="accommodation"
                listingId="a1"
            />
        );
        await waitFor(() => expect(api.get).toHaveBeenCalled());

        fireEvent.change(screen.getByTestId('hosted-video-input'), {
            target: { files: [file('video/mp4')] }
        });

        expect(await screen.findByText(/formato fragmentado/)).toBeTruthy();
    });
});
