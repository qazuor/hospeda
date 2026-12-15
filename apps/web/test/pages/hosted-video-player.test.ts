/**
 * HOS-2033: source-level contract of the public own-MP4 player. It is an Astro file, so the
 * contract is pinned by reading it: poster first, no autoplay, no bytes before play.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(resolve(__dirname, '../../src', path), 'utf8');

describe('HostedVideoPlayer', () => {
    const source = read('components/listing/HostedVideoPlayer.astro');
    // The markup only: the frontmatter docblock names the very words the assertions forbid.
    const player = source.slice(source.indexOf('---', 3) + 3);

    it('uses native controls, inline playback and a poster', () => {
        expect(player).toMatch(/<video[\s\S]*\bcontrols\b/);
        expect(player).toContain('playsinline');
        expect(player).toContain('poster={video.posterUrl}');
    });

    it('never autoplays and never preloads the bytes', () => {
        expect(player).not.toMatch(/\bautoplay\b/);
        expect(player).toContain('preload="none"');
    });

    it('is mounted on the accommodation detail page before the linked videos', () => {
        const page = read('pages/[lang]/alojamientos/[slug].astro');
        expect(page.indexOf('<HostedVideoPlayer')).toBeGreaterThan(-1);
        expect(page.indexOf('<HostedVideoPlayer')).toBeLessThan(
            page.indexOf('<ListingVideoSection')
        );
    });

    it.each([
        ['pages/[lang]/comer-y-salir/[slug].astro', 'venue'],
        ['pages/[lang]/experiencias/[slug].astro', 'experience']
    ])('is mounted on %s with its own wording, before the linked videos (HOS-3066)', (path, scope) => {
        const page = read(path);
        expect(page).toContain(
            `<HostedVideoPlayer video={gallerySlot.hostedVideo} locale={locale} scope="${scope}" />`
        );
        expect(page).toContain(
            'const gallerySlot = resolveGallerySlot({ rawHostedVideo: raw.hostedVideo,'
        );
        expect(page.indexOf('<HostedVideoPlayer')).toBeLessThan(
            page.indexOf('<ListingVideoSection')
        );
    });

    it('names each vertical with its own static keys (no key assembled at runtime)', () => {
        for (const key of [
            'accommodations.detail.videos.hostedTitle',
            'venue.detail.videos.hostedTitle',
            'venue.detail.videos.hostedPlay',
            'experience.detail.videos.hostedTitle',
            'experience.detail.videos.hostedPlay'
        ]) {
            expect(source).toContain(`'${key}'`);
        }
    });

    it('is not read from the session: the page payload is shared-cached', () => {
        expect(source).not.toMatch(/Astro\.locals|Astro\.cookies|getSession/);
    });
});
