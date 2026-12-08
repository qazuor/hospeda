import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HostedVideoSection } from '@/components/host/editor/HostedVideoSection.client';

const api = vi.hoisted(() => ({
    get: vi.fn(),
    upload: vi.fn(),
    remove: vi.fn()
}));

vi.mock('@/lib/media/accommodation-video-api', () => ({
    getAccommodationVideo: api.get,
    uploadAccommodationVideo: api.upload,
    deleteAccommodationVideo: api.remove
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
    api.get.mockResolvedValue({ ok: true, data: null });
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
                accommodationId="a1"
            />
        );
        await waitFor(() => expect(api.get).toHaveBeenCalled());

        fireEvent.change(screen.getByTestId('hosted-video-input'), {
            target: { files: [file('video/mp4')] }
        });

        expect(await screen.findByText('Subiendo video… 40%')).toBeTruthy();
        expect(document.querySelector('progress')?.getAttribute('value')).toBe('40');

        finish({ ok: true, data: VIDEO });
        expect(await screen.findByText(/En revisión/)).toBeTruthy();
    });

    it('rejects a non MP4 file on the client without calling the server', async () => {
        render(
            <HostedVideoSection
                locale="es"
                accommodationId="a1"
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
                accommodationId="a1"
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
                accommodationId="a1"
            />
        );
        await waitFor(() => expect(api.get).toHaveBeenCalled());

        fireEvent.change(screen.getByTestId('hosted-video-input'), {
            target: { files: [file('video/mp4')] }
        });

        expect(await screen.findByText(/no incluye subir un video propio/)).toBeTruthy();
        expect(screen.getByText('Elegir video')).toBeTruthy();
    });

    it('lets the owner delete a rejected video and shows the reason', async () => {
        api.get.mockResolvedValue({
            ok: true,
            data: { ...VIDEO, moderationState: 'REJECTED', rejectionReason: 'Con música' }
        });
        api.remove.mockResolvedValue({ ok: true, data: true });
        render(
            <HostedVideoSection
                locale="es"
                accommodationId="a1"
            />
        );

        expect(await screen.findByText('No fue aprobado: Con música')).toBeTruthy();
        fireEvent.click(screen.getByText('Eliminar video'));

        await waitFor(() =>
            expect(api.remove).toHaveBeenCalledWith({ accommodationId: 'a1', assetId: VIDEO.id })
        );
        expect(await screen.findByText('Elegir video')).toBeTruthy();
    });

    it('explains a fragmented MP4 refusal', async () => {
        api.upload.mockResolvedValue({ ok: false, status: 422, reason: 'FRAGMENTED_MP4' });
        render(
            <HostedVideoSection
                locale="es"
                accommodationId="a1"
            />
        );
        await waitFor(() => expect(api.get).toHaveBeenCalled());

        fireEvent.change(screen.getByTestId('hosted-video-input'), {
            target: { files: [file('video/mp4')] }
        });

        expect(await screen.findByText(/formato fragmentado/)).toBeTruthy();
    });
});
