import { describe, expect, it } from 'vitest';
import { InMemoryImageProvider } from '../mock-provider.js';
import { buildMp4 } from '../test-mp4.js';

describe('InMemoryImageProvider video support (HOS-2033)', () => {
    it('reports the container duration for a video upload and none for an image', async () => {
        const provider = new InMemoryImageProvider();

        const video = await provider.upload({
            file: buildMp4({ durationSeconds: 30 }),
            folder: 'hospeda/a',
            publicId: 'v',
            resourceType: 'video'
        });
        const image = await provider.upload({
            file: Buffer.from('i'),
            folder: 'hospeda/a',
            publicId: 'i'
        });

        expect(video.durationSeconds).toBe(30);
        expect(image.durationSeconds).toBeUndefined();
        expect(provider.buildVideoDelivery({ publicId: video.publicId }).playbackUrl).toContain(
            video.publicId
        );
    });
});
