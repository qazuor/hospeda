/**
 * HOS-3066: the gallery slot of the venue and experience detail pages opens for the owner's
 * own MP4 alone. A listing with no photos and no linked videos but an approved own MP4 must
 * still render the player.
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
        expect(page).toContain('resolveGallerySlot({ rawHostedVideo: raw.hostedVideo,');
        const slotOpen = page.indexOf('<ListingDetailSlot name="galleryHeader">');
        const condition = page.slice(page.lastIndexOf('{', slotOpen), slotOpen);
        expect(condition.replace(/\s+/g, ' ').trim()).toBe('{showGallerySlot && (');
    });
});
