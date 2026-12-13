import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CloudinaryProvider } from '../cloudinary.provider.js';
import { supportsVideoDelivery } from '../types.js';

const { mockConfig, mockUploadStream, mockDestroy, mockUrl } = vi.hoisted(() => ({
    mockConfig: vi.fn(),
    mockUploadStream: vi.fn(),
    mockDestroy: vi.fn(),
    mockUrl: vi.fn()
}));

vi.mock('cloudinary', () => ({
    v2: {
        config: mockConfig,
        url: mockUrl,
        uploader: { upload_stream: mockUploadStream, destroy: mockDestroy },
        api: { delete_resources_by_prefix: vi.fn(), ping: vi.fn() }
    }
}));

const CONFIG = { cloudName: 'test-cloud', apiKey: 'k', apiSecret: 's' };

describe('CloudinaryProvider video support (HOS-2033)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('uploads a video as an authenticated asset and surfaces its duration', async () => {
        // Arrange
        mockUploadStream.mockImplementation(
            (_o: unknown, cb: (e: Error | null, r: unknown) => void) => ({
                on: vi.fn(),
                end: () =>
                    setImmediate(() =>
                        cb(null, {
                            secure_url: 'https://x/v.mp4',
                            public_id: 'hospeda/accommodations/a/video/v1',
                            width: 1280,
                            height: 720,
                            format: 'mp4',
                            bytes: 10,
                            duration: 12.5
                        })
                    )
            })
        );
        const provider = new CloudinaryProvider(CONFIG);

        // Act
        const result = await provider.upload({
            file: Buffer.from('x'),
            folder: 'hospeda/accommodations/a',
            resourceType: 'video',
            deliveryType: 'authenticated'
        });

        // Assert
        const sent = mockUploadStream.mock.calls[0]?.[0] as Record<string, unknown>;
        expect(sent.resource_type).toBe('video');
        expect(sent.type).toBe('authenticated');
        expect(result.durationSeconds).toBe(12.5);
    });

    it('does not send a type for the default public upload (image behaviour unchanged)', async () => {
        mockUploadStream.mockImplementation(
            (_o: unknown, cb: (e: Error | null, r: unknown) => void) => ({
                on: vi.fn(),
                end: () =>
                    setImmediate(() =>
                        cb(null, { secure_url: 'u', public_id: 'p', width: 1, height: 1 })
                    )
            })
        );
        await new CloudinaryProvider(CONFIG).upload({
            file: Buffer.from('x'),
            folder: 'hospeda/a'
        });
        expect(mockUploadStream.mock.calls[0]?.[0]).not.toHaveProperty('type');
    });

    it('destroys a video with resource_type video, the provider default would leave it behind', async () => {
        mockDestroy.mockResolvedValue({ result: 'ok' });

        const result = await new CloudinaryProvider(CONFIG).delete({
            publicId: 'hospeda/a/video/v1',
            resourceType: 'video',
            deliveryType: 'authenticated'
        });

        expect(mockDestroy).toHaveBeenCalledWith('hospeda/a/video/v1', {
            invalidate: true,
            resource_type: 'video',
            type: 'authenticated'
        });
        expect(result).toEqual({ wasPresent: true });
    });

    it('treats an already absent video as deleted (idempotent)', async () => {
        mockDestroy.mockResolvedValue({ result: 'not found' });
        const result = await new CloudinaryProvider(CONFIG).delete({
            publicId: 'p',
            resourceType: 'video'
        });
        expect(result).toEqual({ wasPresent: false });
    });

    it('builds signed, capped playback and poster URLs without any network call', () => {
        mockUrl.mockImplementation(
            (id: string, o: { format: string }) => `signed:${id}.${o.format}`
        );
        const provider = new CloudinaryProvider(CONFIG);

        const delivery = provider.buildVideoDelivery({ publicId: 'hospeda/a/video/v1' });

        expect(delivery).toEqual({
            playbackUrl: 'signed:hospeda/a/video/v1.mp4',
            posterUrl: 'signed:hospeda/a/video/v1.jpg'
        });
        const [, playbackOptions] = mockUrl.mock.calls[0] as [string, Record<string, unknown>];
        expect(playbackOptions).toMatchObject({
            resource_type: 'video',
            type: 'authenticated',
            sign_url: true
        });
        expect(JSON.stringify(playbackOptions.transformation)).toContain('720');
        expect(JSON.stringify(playbackOptions.transformation)).toContain('"end_offset":"60"');
        expect(supportsVideoDelivery(provider)).toBe(true);
        expect(supportsVideoDelivery({})).toBe(false);
    });
});
