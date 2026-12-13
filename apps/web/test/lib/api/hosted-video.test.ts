import { describe, expect, it } from 'vitest';
import { readHostedVideo } from '@/lib/api/hosted-video';

const VALID = {
    durationSeconds: 30,
    width: 1280,
    height: 720,
    playbackUrl: 'https://res.cloudinary.com/x/video.mp4',
    posterUrl: 'https://res.cloudinary.com/x/poster.jpg'
};

describe('readHostedVideo (HOS-2033)', () => {
    it('keeps a complete https projection', () => {
        expect(readHostedVideo(VALID)).toEqual(VALID);
    });

    it('drops anything incomplete or not https instead of rendering a broken player', () => {
        expect(readHostedVideo(undefined)).toBeUndefined();
        expect(readHostedVideo({ ...VALID, playbackUrl: 'http://x/v.mp4' })).toBeUndefined();
        expect(readHostedVideo({ ...VALID, posterUrl: 'javascript:alert(1)' })).toBeUndefined();
        expect(readHostedVideo({ ...VALID, width: '1280' })).toBeUndefined();
    });
});
