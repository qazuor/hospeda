/**
 * Field-trait projection of venue and experience listings (videos HOS-2258, formatted
 * description HOS-2729). Split out of `public-listing-projector.test.ts` to keep both files
 * within the project's 500-line budget.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({ effectiveSet: vi.fn() })
}));

import { projectPublicListing } from '../../src/utils/public-listing-projector';

describe.each([
    'venue',
    'experience'
] as const)('projectPublicListing: %s videos trait', (vertical) => {
    const videos = [{ url: 'https://youtu.be/dQw4w9WgXcQ', moderationState: 'APPROVED' }];
    const listing = {
        id: 'v',
        ownerId: 'owner',
        videos,
        description: 'Pizzas con https://youtu.be/dQw4w9WgXcQ',
        media: { featuredImage: { url: 'https://img/1.jpg' }, gallery: [], videos }
    };
    const statesWith = (videosState: 'available' | 'locked') =>
        new Map([
            ['basicInfo', { state: 'available', traits: new Map<string, string>() }],
            [
                'media',
                {
                    state: 'available',
                    traits: new Map([['videos', videosState]])
                }
            ]
        ]);

    it('drops both the top-level and the nested videos while the trait is locked', () => {
        const projected = projectPublicListing({
            vertical,
            listing,
            states: statesWith('locked')
        });

        expect(projected).not.toHaveProperty('videos');
        expect((projected.media as { videos: unknown }).videos).toEqual([]);
        expect(projected.media).toHaveProperty('featuredImage');
    });

    it('keeps both copies when the trait is available', () => {
        const projected = projectPublicListing({
            vertical,
            listing,
            states: statesWith('available')
        });

        expect(projected.videos).toEqual(videos);
        expect((projected.media as { videos: unknown }).videos).toEqual(videos);
    });

    it('never rewrites the owner description (AC-12)', () => {
        const projected = projectPublicListing({
            vertical,
            listing,
            states: statesWith('locked')
        });

        expect(projected.description).toBe(listing.description);
    });

    it('does not break when media is absent, null or not an object', () => {
        for (const media of [undefined, null, 'x', ['a']]) {
            const { media: _omit, ...rest } = listing;
            const input = media === undefined ? rest : { ...rest, media };
            expect(() =>
                projectPublicListing({
                    vertical: 'venue',
                    listing: input,
                    states: statesWith('locked')
                })
            ).not.toThrow();
        }
    });
});

describe.each([
    'venue',
    'experience'
] as const)('projectPublicListing: %s richDescription trait (HOS-2729)', (vertical) => {
    const listing = {
        id: 'v',
        ownerId: 'owner',
        description: 'Plain text',
        richDescription: '**Formatted** text',
        richDescriptionI18n: { es: '**Formatted** text' }
    };
    const statesWith = (richState: 'available' | 'locked') =>
        new Map([
            ['translations', { state: 'available', traits: new Map<string, string>() }],
            [
                'basicInfo',
                {
                    state: 'available',
                    traits: new Map([['richDescription', richState]])
                }
            ]
        ]);

    it('drops the formatted description and its i18n sibling while the trait is locked', () => {
        const projected = projectPublicListing({
            vertical,
            listing,
            states: statesWith('locked')
        });

        expect(projected).not.toHaveProperty('richDescription');
        expect(projected).not.toHaveProperty('richDescriptionI18n');
        expect(projected.description).toBe('Plain text');
    });

    it('keeps both when the trait is available', () => {
        const projected = projectPublicListing({
            vertical,
            listing,
            states: statesWith('available')
        });

        expect(projected.richDescription).toBe('**Formatted** text');
        expect(projected.richDescriptionI18n).toEqual({ es: '**Formatted** text' });
    });
});
