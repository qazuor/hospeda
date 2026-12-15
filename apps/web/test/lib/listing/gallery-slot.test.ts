/**
 * HOS-3066: the gallery slot of the venue and experience detail pages opens for the owner's
 * own MP4 alone. A listing with no photos and no linked videos but an approved own MP4 must
 * still render the player.
 *
 * `.astro` files cannot be rendered under Vitest in this repo (`experimental_AstroContainer`
 * fails to transform them; see `PartnerMentionsSection.test.ts`), so the rendered outcome is
 * proven as a chain whose every link is pinned:
 *   1. `resolveGallerySlot` opens the slot and hands back the video (evaluated here);
 *   2. the page opens the slot on that decision alone;
 *   3. inside the slot the player is mounted UNCONDITIONALLY (brace depth 0 relative to the
 *      slot: no `{cond && …}` or ternary around it) and receives the helper's OWN output,
 *      `gallerySlot.hostedVideo`, bound once and never rebound: no intermediate variable can
 *      drop the video between the decision and the player;
 *   4. the player's markup is gated on `video` and nothing else.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveGallerySlot } from '../../../src/lib/listing/gallery-slot';

const HOSTED_VIDEO = {
    id: '44444444-4444-4444-8444-444444444444',
    durationSeconds: 30,
    width: 1280,
    height: 720,
    playbackUrl: 'https://res.cloudinary.com/demo/video/authenticated/s--x--/v1/clip.mp4',
    posterUrl: 'https://res.cloudinary.com/demo/video/authenticated/s--x--/v1/clip.jpg'
};

const PLAYER = resolve(__dirname, '../../../src/components/listing/HostedVideoPlayer.astro');

/** The body of the page's gallery slot, from its opening tag to its closing tag. */
const gallerySlotBody = (page: string): string => {
    const open = page.indexOf('<ListingDetailSlot name="galleryHeader">');
    const close = page.indexOf('</ListingDetailSlot>', open);
    expect(open).toBeGreaterThan(-1);
    expect(close).toBeGreaterThan(open);
    return page.slice(open, close);
};

/** JSX expression depth (`{` minus `}`) of `source` up to `index`. */
const braceDepthAt = (source: string, index: number): number => {
    let depth = 0;
    for (const char of source.slice(0, index)) {
        if (char === '{') depth += 1;
        else if (char === '}') depth -= 1;
    }
    return depth;
};

const PAGES = [
    ['venue', 'pages/[lang]/comer-y-salir/[slug].astro'],
    ['experience', 'pages/[lang]/experiencias/[slug].astro']
] as const;

describe('resolveGallerySlot (HOS-3066)', () => {
    it.each(PAGES)('%s: only an own MP4, no photos, no linked videos → the slot renders it', () => {
        // Act
        const slot = resolveGallerySlot({
            rawHostedVideo: HOSTED_VIDEO,
            imageCount: 0,
            linkedVideoCount: 0
        });

        // Assert
        expect(slot.show).toBe(true);
        expect(slot.hostedVideo?.playbackUrl).toBe(HOSTED_VIDEO.playbackUrl);
    });

    it('no media at all, or an unusable own MP4 → no slot', () => {
        expect(
            resolveGallerySlot({ rawHostedVideo: undefined, imageCount: 0, linkedVideoCount: 0 })
                .show
        ).toBe(false);
        expect(
            resolveGallerySlot({
                rawHostedVideo: { ...HOSTED_VIDEO, playbackUrl: 'http://insecure/clip.mp4' },
                imageCount: 0,
                linkedVideoCount: 0
            })
        ).toEqual({ hostedVideo: undefined, show: false });
    });

    it('photos or linked videos still open the slot without an own MP4', () => {
        expect(
            resolveGallerySlot({ rawHostedVideo: null, imageCount: 2, linkedVideoCount: 0 }).show
        ).toBe(true);
        expect(
            resolveGallerySlot({ rawHostedVideo: null, imageCount: 0, linkedVideoCount: 1 }).show
        ).toBe(true);
    });

    it.each(
        PAGES
    )('%s page gates its gallery slot on resolveGallerySlot alone', (_vertical, path) => {
        // Arrange
        const page = readFileSync(resolve(__dirname, '../../../src', path), 'utf8');

        // Assert: the slot opens on the helper's decision, fed with the API's raw value.
        expect(page).toContain(
            'const gallerySlot = resolveGallerySlot({ rawHostedVideo: raw.hostedVideo,'
        );
        const slotOpen = page.indexOf('<ListingDetailSlot name="galleryHeader">');
        const condition = page.slice(page.lastIndexOf('{', slotOpen), slotOpen);
        expect(condition.replace(/\s+/g, ' ').trim()).toBe('{gallerySlot.show && (');
    });

    it.each(
        PAGES
    )('%s, MP4 as the only media: the slot opens AND renders the player inside it', (vertical, path) => {
        // Arrange
        const page = readFileSync(resolve(__dirname, '../../../src', path), 'utf8');
        const player = readFileSync(PLAYER, 'utf8');
        const markup = player.slice(player.indexOf('---', 3) + 3);

        // Act: what the page computes for a listing whose only media is its own MP4.
        const slot = resolveGallerySlot({
            rawHostedVideo: HOSTED_VIDEO,
            imageCount: 0,
            linkedVideoCount: 0
        });

        // Assert 1: the slot opens with the video.
        expect(slot.show).toBe(true);
        expect(slot.hostedVideo).toBeDefined();

        // Assert 2 + 3: inside that slot the player is mounted with no condition around it.
        const body = gallerySlotBody(page);
        const mount = body.indexOf(
            `<HostedVideoPlayer video={gallerySlot.hostedVideo} locale={locale} scope="${vertical}" />`
        );
        expect(mount).toBeGreaterThan(-1);
        expect(braceDepthAt(body, mount)).toBe(0);
        // The helper's output is bound once and is the only video the player can receive.
        expect(page.match(/\bgallerySlot\s*=/g)).toHaveLength(1);
        expect(
            [...page.matchAll(/<HostedVideoPlayer\b[^>]*\bvideo=\{([^}]*)\}/g)].map(
                (match) => match[1]
            )
        ).toEqual(['gallerySlot.hostedVideo']);

        // Assert 4: the player renders whenever it receives a video, and only that gates it.
        expect(markup.trim().startsWith('{video && (')).toBe(true);
    });
});
