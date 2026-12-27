/**
 * HOS-3066: a listing whose only media is its own MP4 must still render the player. The
 * player lives in the description slot, so that slot has to open for the video alone.
 *
 * `.astro` files cannot be rendered under Vitest in this repo, so the wiring is pinned by
 * reading the pages.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(resolve(__dirname, '../../../src', path), 'utf8');

const PAGES = [
    [
        'venue',
        'pages/[lang]/comer-y-salir/[slug].astro',
        '{(hasDescriptionSection || hasVideos) && ('
    ],
    [
        'experience',
        'pages/[lang]/experiencias/[slug].astro',
        '{(hasDescriptionSection || hostedVideo || videos.length > 0) && ('
    ]
] as const;

describe('own MP4 wiring (HOS-3066)', () => {
    it.each(PAGES)('%s page renders the player for an MP4-only listing', (vertical, path, gate) => {
        // Arrange
        const page = read(path);
        const slot =
            page.match(
                /<ListingDetailSlot name="description"[^>]*>([\s\S]*?)<\/ListingDetailSlot>/
            )?.[1] ?? '';

        // Assert: the slot opens for a video alone and mounts the player with it.
        expect(page).toContain('const hostedVideo = readHostedVideo(raw.hostedVideo);');
        expect(page).toContain(gate);
        expect(slot).toContain(
            `<HostedVideoPlayer video={hostedVideo} locale={locale} scope="${vertical}" />`
        );
    });

    it('the player is gated on the video and nothing else', () => {
        const player = read('components/listing/HostedVideoPlayer.astro');
        const markup = player.slice(player.indexOf('---', 3) + 3);

        expect(markup.trim().startsWith('{video && (')).toBe(true);
    });
});
