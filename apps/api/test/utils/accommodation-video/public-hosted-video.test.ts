import { InMemoryImageProvider } from '@repo/media/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const OWNER = '11111111-1111-4111-8111-111111111111';
const LISTING = '33333333-3333-4333-8333-333333333333';

let candidate: Record<string, unknown> | null = null;
let eligible = true;
let provider: InMemoryImageProvider | null = new InMemoryImageProvider();

vi.mock('../../../src/services/media', () => ({ getMediaProvider: () => provider }));
vi.mock('../../../src/utils/listing-access/accommodation-video-eligibility', () => ({
    canUploadAccommodationVideo: async () => ({ eligible })
}));
vi.mock('@repo/db', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/db')>()),
    accommodationVideoAssetModel: { findLiveByAccommodation: async () => candidate }
}));

const { resolvePublicHostedVideo } = await import(
    '../../../src/utils/accommodation-video/public-hosted-video'
);

const READY = {
    id: '44444444-4444-4444-8444-444444444444',
    processingState: 'READY',
    moderationState: 'APPROVED',
    deletedAt: null,
    providerPublicId: 'hospeda/x/video/t1',
    durationMs: 30_400,
    width: 1280,
    height: 720
};

beforeEach(() => {
    candidate = READY;
    eligible = true;
    provider = new InMemoryImageProvider();
});

describe('resolvePublicHostedVideo (HOS-2033)', () => {
    it('returns only the public fields of an approved, ready video of an eligible owner', async () => {
        const video = await resolvePublicHostedVideo({ accommodationId: LISTING, ownerId: OWNER });
        expect(video).toMatchObject({
            id: READY.id,
            durationSeconds: 30,
            width: 1280,
            height: 720
        });
        expect(Object.keys(video ?? {}).sort()).toEqual(
            ['durationSeconds', 'height', 'id', 'playbackUrl', 'posterUrl', 'width'].sort()
        );
    });

    it.each([
        ['pending review', { moderationState: 'PENDING' }],
        ['rejected', { moderationState: 'REJECTED' }],
        ['still reserved (upload in flight)', { processingState: 'RESERVED' }],
        ['failed', { processingState: 'FAILED' }],
        ['deleted', { deletedAt: new Date(0) }],
        ['missing duration', { durationMs: null }]
    ])('carries nothing for a candidate that is %s, even for an entitled owner', async (_label, patch) => {
        candidate = { ...READY, ...patch };
        expect(
            await resolvePublicHostedVideo({ accommodationId: LISTING, ownerId: OWNER })
        ).toBeUndefined();
    });

    it('carries nothing when the listing has no video at all', async () => {
        candidate = null;
        expect(
            await resolvePublicHostedVideo({ accommodationId: LISTING, ownerId: OWNER })
        ).toBeUndefined();
    });

    it('carries nothing after the owner lost the entitlement (downgrade)', async () => {
        eligible = false;
        expect(
            await resolvePublicHostedVideo({ accommodationId: LISTING, ownerId: OWNER })
        ).toBeUndefined();
    });

    it('fails closed without an owner, without a provider, or with an incomplete row', async () => {
        expect(
            await resolvePublicHostedVideo({ accommodationId: LISTING, ownerId: null })
        ).toBeUndefined();
        provider = null;
        expect(
            await resolvePublicHostedVideo({ accommodationId: LISTING, ownerId: OWNER })
        ).toBeUndefined();
        provider = new InMemoryImageProvider();
        candidate = { ...READY, durationMs: null };
        expect(
            await resolvePublicHostedVideo({ accommodationId: LISTING, ownerId: OWNER })
        ).toBeUndefined();
    });
});
