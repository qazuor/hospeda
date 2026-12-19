import { describe, expect, it } from 'vitest';
import {
    isAllowedOwnerVideoUrl,
    ownerVideoUrl,
    resolveOwnerVideoProvider
} from '../../src/common/owner-video-url.schema.js';

describe('resolveOwnerVideoProvider (HOS-3168)', () => {
    it.each([
        ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'youtube'],
        ['https://m.youtube.com/watch?v=dQw4w9WgXcQ', 'youtube'],
        ['https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ', 'youtube'],
        ['https://www.youtube.com/shorts/dQw4w9WgXcQ', 'youtube'],
        ['https://youtu.be/dQw4w9WgXcQ', 'youtube'],
        ['http://vimeo.com/123456789', 'vimeo'],
        ['https://player.vimeo.com/video/123456789', 'vimeo'],
        ['https://www.dailymotion.com/video/x7tgad0', 'dailymotion'],
        ['https://www.dailymotion.com/embed/video/x7tgad0', 'dailymotion'],
        ['https://dai.ly/x7tgad0', 'dailymotion']
    ])('classifies %s as %s', (url, provider) => {
        expect(resolveOwnerVideoProvider({ url })).toBe(provider);
    });

    it.each([
        'https://example.com/video.mp4',
        'https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ',
        'https://youtube.com@evil.com/watch?v=dQw4w9WgXcQ',
        'https://evilyoutube.com/watch?v=dQw4w9WgXcQ',
        'https://www.youtube.com/',
        'https://www.youtube.com/watch',
        'https://vimeo.com/channels/staffpicks',
        'https://www.dailymotion.com/playlist/x6hqre',
        'https://res.cloudinary.com/hospeda/video/upload/v1/clip.mp4',
        'javascript:alert(1)',
        'data:text/html;base64,AAAA',
        'not a url',
        ''
    ])('rejects %s', (url) => {
        expect(resolveOwnerVideoProvider({ url })).toBeNull();
        expect(isAllowedOwnerVideoUrl({ url })).toBe(false);
    });
});

describe('ownerVideoUrl (HOS-3168)', () => {
    const schema = ownerVideoUrl('zodError.test.invalid');

    it('accepts an allowlisted link', () => {
        expect(schema.safeParse('https://youtu.be/dQw4w9WgXcQ').success).toBe(true);
    });

    it('uses the invalid key for a non-http(s) string', () => {
        const result = schema.safeParse('javascript:alert(1)');
        expect(result.error?.issues.map((issue) => issue.message)).toEqual([
            'zodError.test.invalid'
        ]);
    });

    it('uses the provider key for a well-formed foreign URL', () => {
        const result = schema.safeParse('https://example.com/a.mp4');
        expect(result.error?.issues.map((issue) => issue.message)).toEqual([
            'zodError.common.media.video.url.providerNotAllowed'
        ]);
    });
});
