import { afterEach, describe, expect, it, vi } from 'vitest';
import { deleteListingVideo, getListingVideo } from '@/lib/media/listing-video-api';

vi.mock('@/lib/env', () => ({ getApiUrl: () => 'https://api.test' }));

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('listing-video-api (HOS-3066)', () => {
    it.each([
        ['accommodation', 'accommodations'],
        ['venue', 'venues'],
        ['experience', 'experiences']
    ] as const)('%s reads and deletes under its own protected collection', async (vertical, collection) => {
        const fetchMock = vi.fn(
            async () => new Response(JSON.stringify({ data: { video: null } }))
        );
        vi.stubGlobal('fetch', fetchMock);

        await getListingVideo({ vertical, listingId: 'l1' });
        await deleteListingVideo({ vertical, listingId: 'l1', assetId: 'a1' });

        expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
            `https://api.test/api/v1/protected/${collection}/l1/videos/uploads`,
            `https://api.test/api/v1/protected/${collection}/l1/videos/uploads/a1`
        ]);
    });

    it.each([
        [false, false],
        [true, true],
        [undefined, true]
    ] as const)('reads publiclyVisible %s as %s', async (sent, read) => {
        vi.stubGlobal(
            'fetch',
            vi.fn(
                async () =>
                    new Response(JSON.stringify({ data: { video: null, publiclyVisible: sent } }))
            )
        );

        expect(await getListingVideo({ vertical: 'venue', listingId: 'l1' })).toEqual({
            ok: true,
            data: { video: null, publiclyVisible: read }
        });
    });
});
