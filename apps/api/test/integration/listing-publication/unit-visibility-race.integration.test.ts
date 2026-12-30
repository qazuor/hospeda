/**
 * Publishing a unit against the edits that take away what it needs (HOS-4483), over the real routes
 * and a real database: one of the two waits for the other and is refused. Only the image provider
 * is replaced.
 */
import { accommodationMedia, accommodations, eq, getDb } from '@repo/db';
import {
    LimitKeyEnum,
    PermissionEnum,
    PublicationStatusEnum,
    RoleEnum,
    VerticalEnum
} from '@repo/schemas';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const doubles = vi.hoisted(() => {
    // Before any import: the environment is validated once.
    vi.stubEnv('HOSPEDA_ALLOW_MOCK_ACTOR', 'true');
    return { deleteFile: vi.fn() };
});
vi.mock('../../../src/services/media', () => ({
    getMediaProvider: () => ({ delete: doubles.deleteFile }),
    initializeMediaProvider: () => undefined
}));

import { withPublicationLock } from '../../../../../packages/verticals/src/publication/publication-lock';
import { applyUnitVisibility } from '../../../../../packages/verticals/src/publication/unit-publication';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { getListingPublicationPorts } from '../../../src/utils/listing-publication/ports';
import { testDb } from '../../e2e/setup/test-database';
import { createOwner, ensureAccommodationCatalog } from './publication-routes.helpers';
import { ownerWithPlan, type SeededUnits, seedUnits } from './unit-publication.helpers';
import { callAs, countWaiting, publishedOf, unitOwner } from './unit-visibility.helpers';

const app = initApp();
const { DRAFT, PUBLISHED } = PublicationStatusEnum;
let ownerId: string;

beforeAll(async () => {
    await testDb.setup();
    validateApiEnv();
});
beforeEach(async () => {
    await testDb.clean();
    await ensureAccommodationCatalog();
    ownerId = await unitOwner();
    doubles.deleteFile.mockReset().mockResolvedValue({ wasPresent: true });
});
afterAll(async () => testDb.teardown());

const call = (method: string, path: string, body?: unknown) =>
    callAs(app, { id: ownerId }, method, path, body);

/** Starts `second` while something is written and not committed; it must wait for it. */
async function startWaiting<T>(second: () => Promise<T>): Promise<{ readonly answer: Promise<T> }> {
    let ended = false;
    const running = second().finally(() => {
        ended = true;
    });
    await vi.waitUntil(async () => ended || (await countWaiting()) > 0, { timeout: 10_000 });
    expect(ended).toBe(false);
    // Inside an object: an async function would wait for it, and nothing would ever be committed.
    return { answer: running };
}

describe('publishing a unit against taking away what it needs', () => {
    let seeded: SeededUnits;
    let mediaId: string;
    beforeEach(async () => {
        seeded = await seedUnits({ ownerId, status: DRAFT, drafts: 1, complete: true });
        // Published with no unit yet: what is judged is the unit that goes out.
        await getDb()
            .update(accommodations)
            .set({ publicationStatus: PUBLISHED })
            .where(eq(accommodations.id, seeded.listingId));
        const [row] = await getDb()
            .select({ id: accommodationMedia.id })
            .from(accommodationMedia)
            .where(eq(accommodationMedia.unitGroupId, seeded.groupId));
        mediaId = row?.id ?? '';
    });

    /** Publishes the unit, and runs `second` before the publication is committed. */
    async function publishThen<T>(second: () => Promise<T>): Promise<T> {
        const { unitOfWork, clock } = getListingPublicationPorts();
        const vertical = VerticalEnum.ACCOMMODATION;
        const { answer } = await withPublicationLock({
            unitOfWork,
            userId: ownerId,
            vertical,
            work: async (tx) => {
                const listing = await tx.readListing({ vertical, listingId: seeded.listingId });
                if (!listing) throw new Error('Listing not found');
                const result = await applyUnitVisibility({
                    tx,
                    clock,
                    listing,
                    publish: seeded.drafts,
                    hide: []
                });
                expect(result.applied).toBe(true);
                return startWaiting(second);
            }
        });
        return answer;
    }

    it('published first: the last photo stays and its file is not touched', async () => {
        const answer = await publishThen(() =>
            call('DELETE', `${seeded.listingId}/media/${mediaId}`)
        );

        expect(answer).toMatchObject({
            status: 409,
            error: { code: 'PUBLISHED_UNIT_REQUIREMENT', details: { missing: ['photo'] } }
        });
        expect(doubles.deleteFile).not.toHaveBeenCalled();
        expect(await publishedOf(seeded.listingId)).toEqual(seeded.drafts);
    });

    it('published first: the price stays', async () => {
        const answer = await publishThen(() =>
            call('PATCH', `${seeded.listingId}/unit-groups/${seeded.groupId}`, {
                version: 1,
                price: null
            })
        );

        expect(answer).toMatchObject({
            status: 409,
            error: { code: 'PUBLISHED_UNIT_REQUIREMENT', details: { missing: ['price'] } }
        });
    });

    it.each([
        [
            'price',
            () =>
                call('PATCH', `${seeded.listingId}/unit-groups/${seeded.groupId}`, {
                    version: 1,
                    price: null
                })
        ],
        ['photo', () => call('DELETE', `${seeded.listingId}/media/${mediaId}`)]
    ])('at the same time as removing the %s: only one of the two wins', async (missing, take) => {
        const publishUnit = () =>
            call('POST', `${seeded.listingId}/units/visibility`, {
                publish: seeded.drafts,
                hide: []
            });
        let running: Promise<Awaited<ReturnType<typeof call>>>[] = [];
        await getDb().transaction(async (tx) => {
            await tx
                .select({ id: accommodations.id })
                .from(accommodations)
                .where(eq(accommodations.id, seeded.listingId))
                .for('update');
            running = [take(), publishUnit()];
            await vi.waitUntil(async () => (await countWaiting()) === 2, { timeout: 15_000 });
        });
        const [taken, published] = await Promise.all(running);

        const refused = taken?.error ?? published?.error;
        expect([taken?.status, published?.status]).toEqual(
            refused === taken?.error ? [409, 200] : [200, 422]
        );
        expect(refused).toMatchObject(
            refused === taken?.error
                ? { code: 'PUBLISHED_UNIT_REQUIREMENT', details: { missing: [missing] } }
                : {
                      code: 'UNIT_INCOMPLETE',
                      details: { units: [{ id: seeded.drafts[0], missing: [missing] }] }
                  }
        );
    });
});

it('waits for the owner of the listing, whoever asks, and refuses if it changed hands', async () => {
    const seeded = await seedUnits({ ownerId, published: 1, drafts: 1 });
    const buyer = await ownerWithPlan({ [LimitKeyEnum.MAX_COMPLEX_UNITS]: 5 }, 'COMPLEX', [
        'edit_accommodation_info'
    ]);
    const staff = {
        id: (await createOwner()).id,
        role: RoleEnum.ADMIN,
        permissions: [
            PermissionEnum.LISTING_FOREIGN_CONTENT_EDIT,
            PermissionEnum.ACCOMMODATION_UPDATE_ANY,
            PermissionEnum.ACCOMMODATION_VIEW_ALL
        ]
    };
    const change = () =>
        callAs(app, staff, 'POST', `${seeded.listingId}/units/visibility`, {
            publish: seeded.drafts,
            hide: []
        });

    // Nothing holds the listing: only the lock of its owner can stop the request.
    const { answer } = await withPublicationLock({
        unitOfWork: getListingPublicationPorts().unitOfWork,
        userId: ownerId,
        vertical: VerticalEnum.ACCOMMODATION,
        work: async () => {
            const waiting = await startWaiting(change);
            await getDb()
                .update(accommodations)
                .set({ ownerId: buyer })
                .where(eq(accommodations.id, seeded.listingId));
            return waiting;
        }
    });

    expect(await answer).toMatchObject({ status: 404, error: { code: 'NOT_FOUND' } });
    expect(await publishedOf(seeded.listingId)).toEqual(seeded.published);
    expect((await change()).status).toBe(200);
});
