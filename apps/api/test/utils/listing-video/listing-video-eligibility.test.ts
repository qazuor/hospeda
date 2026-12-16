/**
 * HOS-3066: the upload right of each vertical is its OWN catalog key, from the owner's plan
 * of that vertical or from a live add-on scoped to that exact listing. Never a role.
 */
import { VerticalEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const OWNER = '11111111-1111-4111-8111-111111111111';
const LISTING = '33333333-3333-4333-8333-333333333333';
const ADDON_VERSION = '55555555-5555-4555-8555-555555555555';

let planKeys: string[] = [];
let sources: unknown[] = [];
let addonKeys: string[] = [];
const planCalls: Array<Record<string, unknown>> = [];
const coverageCalls: Array<Record<string, unknown>> = [];

vi.mock('../../../src/utils/listing-access/owner-has-entitlement', () => ({
    ownerHasEntitlement: async (input: { key: string } & Record<string, unknown>) => {
        planCalls.push(input);
        return { has: planKeys.includes(input.key) };
    }
}));
vi.mock('../../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({
        billing: {
            coverage: async (input: Record<string, unknown>) => {
                coverageCalls.push(input);
                return { covered: true, sources };
            }
        }
    })
}));
vi.mock('@repo/db', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/db')>()),
    planCatalogModel: {
        findAddonVersionEffects: async () => ({
            entitlements: addonKeys.map((key) => ({ key }))
        })
    }
}));

const { canUploadListingVideo, LISTING_VIDEO_UPLOAD_KEY } = await import(
    '../../../src/utils/listing-access/listing-video-eligibility'
);

const addon = (target: string) => ({
    type: 'ADDON',
    scope: 'LISTING',
    target,
    reference: { kind: 'ADDON_VERSION', addonVersionId: ADDON_VERSION }
});

beforeEach(() => {
    planKeys = [];
    sources = [];
    addonKeys = [];
    planCalls.length = 0;
    coverageCalls.length = 0;
});

describe('canUploadListingVideo (HOS-3066)', () => {
    it('maps each vertical to its own key', () => {
        expect(LISTING_VIDEO_UPLOAD_KEY).toEqual({
            accommodation: 'can_upload_accommodation_video',
            venue: 'can_upload_venue_video',
            experience: 'can_upload_experience_video'
        });
    });

    it.each([
        [VerticalEnum.VENUE, 'can_upload_venue_video'],
        [VerticalEnum.EXPERIENCE, 'can_upload_experience_video']
    ] as const)('%s: eligible by plan when the owner holds the vertical key', async (vertical, key) => {
        planKeys = [key];
        const result = await canUploadListingVideo({
            vertical,
            ownerId: OWNER,
            listingId: LISTING
        });
        expect(result).toEqual({ eligible: true });
        expect(planCalls).toEqual([{ ownerId: OWNER, vertical, key }]);
    });

    it('a venue owner holding only the ACCOMMODATION key is not eligible', async () => {
        planKeys = ['can_upload_accommodation_video'];
        addonKeys = ['can_upload_accommodation_video'];
        sources = [addon(LISTING)];
        expect(
            await canUploadListingVideo({
                vertical: VerticalEnum.VENUE,
                ownerId: OWNER,
                listingId: LISTING
            })
        ).toEqual({ eligible: false });
    });

    it('eligible through a live add-on scoped to THIS listing and granting the key', async () => {
        sources = [addon(LISTING)];
        addonKeys = ['can_upload_experience_video'];
        expect(
            await canUploadListingVideo({
                vertical: VerticalEnum.EXPERIENCE,
                ownerId: OWNER,
                listingId: LISTING
            })
        ).toEqual({ eligible: true });
        expect(coverageCalls).toEqual([{ userId: OWNER, vertical: VerticalEnum.EXPERIENCE }]);
    });

    it('not eligible through an add-on that targets another listing', async () => {
        sources = [addon('66666666-6666-4666-8666-666666666666')];
        addonKeys = ['can_upload_venue_video'];
        expect(
            await canUploadListingVideo({
                vertical: VerticalEnum.VENUE,
                ownerId: OWNER,
                listingId: LISTING
            })
        ).toEqual({ eligible: false });
    });
});
