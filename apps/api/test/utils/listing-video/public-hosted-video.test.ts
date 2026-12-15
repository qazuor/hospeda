/**
 * HOS-3066: the public projection of a venue or experience own MP4. Published only when the
 * row is READY + APPROVED + live AND the owner still holds the vertical key; fail closed.
 */
import { InMemoryImageProvider } from '@repo/media/test-utils';
import { VerticalEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const OWNER = '11111111-1111-4111-8111-111111111111';
const LISTING = '33333333-3333-4333-8333-333333333333';

let candidate: Record<string, unknown> | null = null;
let eligible = true;
let provider: InMemoryImageProvider | null = new InMemoryImageProvider();
const eligibilityCalls: Array<Record<string, unknown>> = [];

vi.mock('../../../src/services/media', () => ({ getMediaProvider: () => provider }));
vi.mock('../../../src/utils/listing-access/listing-video-eligibility', () => ({
    canUploadListingVideo: async (input: Record<string, unknown>) => {
        eligibilityCalls.push(input);
        return { eligible };
    }
}));
vi.mock('@repo/db', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/db')>()),
    venueVideoAssetModel: { findPublicCandidate: async () => candidate },
    experienceVideoAssetModel: { findPublicCandidate: async () => candidate }
}));

const { resolvePublicListingHostedVideo } = await import(
    '../../../src/utils/listing-video/public-hosted-video'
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
    eligibilityCalls.length = 0;
});

describe.each([
    VerticalEnum.VENUE,
    VerticalEnum.EXPERIENCE
] as const)('resolvePublicListingHostedVideo — %s (HOS-3066)', (vertical) => {
    const resolve = () =>
        resolvePublicListingHostedVideo({ vertical, listingId: LISTING, ownerId: OWNER });

    it('returns only the public fields, checking the vertical key of the owner', async () => {
        const video = await resolve();
        expect(video).toMatchObject({ id: READY.id, durationSeconds: 30 });
        expect(Object.keys(video ?? {}).sort()).toEqual(
            ['durationSeconds', 'height', 'id', 'playbackUrl', 'posterUrl', 'width'].sort()
        );
        expect(eligibilityCalls).toEqual([{ vertical, ownerId: OWNER, listingId: LISTING }]);
    });

    it('carries nothing when the owner has no key (no plan, no add-on)', async () => {
        eligible = false;
        expect(await resolve()).toBeUndefined();
    });

    it.each([
        ['pending review', { moderationState: 'PENDING' }],
        ['rejected', { moderationState: 'REJECTED' }],
        ['still reserved', { processingState: 'RESERVED' }],
        ['failed', { processingState: 'FAILED' }],
        ['deleted', { deletedAt: new Date(0) }]
    ])('carries nothing for a candidate that is %s', async (_label, patch) => {
        candidate = { ...READY, ...patch };
        expect(await resolve()).toBeUndefined();
    });

    it('carries nothing without an owner, a provider or a video', async () => {
        expect(
            await resolvePublicListingHostedVideo({
                vertical,
                listingId: LISTING,
                ownerId: null
            })
        ).toBeUndefined();
        candidate = null;
        expect(await resolve()).toBeUndefined();
        candidate = READY;
        provider = null;
        expect(await resolve()).toBeUndefined();
    });
});
